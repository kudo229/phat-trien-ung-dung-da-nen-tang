// Service chịu trách nhiệm kết nối trực tiếp tới Groq API (OpenAI-compatible) để sinh JSON thực đơn & bài tập.
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { GroqDebugFile } from './groq-debug.js';
import type { CreatePlanDto } from './dto/create-plan.dto.js';
import type { DailyTargetDto } from './dto/meal-plan-response.dto.js';
import { buildPlanPrompt } from './gemini.service.js';
import {
  planRepairInstructions,
  type PlanValidationIssue,
} from './plan-diagnostics.js';

// Lỗi nội dung trả về từ Groq (JSON bị hỏng cú pháp hoặc trả về rỗng/chưa xong do cắt ngang).
export class GroqContentError extends Error {
  constructor(readonly code: 'INVALID_JSON' | 'INCOMPLETE_OUTPUT') {
    super(
      code === 'INVALID_JSON'
        ? 'Groq trả JSON không hợp lệ'
        : 'Groq trả kết quả rỗng hoặc chưa hoàn tất',
    );
  }
}

// Lỗi HTTP khi gọi API Groq (vd: 401 sai key, 429 quá giới hạn, 500 lỗi máy chủ Groq).
export class GroqRequestError extends Error {
  constructor(readonly status: number) {
    // Tuyệt đối không đính kèm body lỗi từ provider vì có thể lặp lại dữ liệu hồ sơ nhạy cảm.
    super(`Groq HTTP ${status}`);
  }
}

@Injectable()
export class GroqPlanService {
  readonly providerName = 'groq' as const; // Tên nhà cung cấp AI dùng để gắn nhãn log & cảnh báo.
  readonly budget: { perCallMs: number; totalMs: number }; // Giới hạn thời gian chờ (1 lần gọi & tổng các lần thử lại).
  readonly enabled: boolean; // true nếu PLAN_AI_PROVIDER=groq trong .env.
  private readonly key: string; // GROQ_API_KEY bí mật lấy từ .env / Render Environment.
  private readonly model: string; // Tên model Groq sử dụng (mặc định: openai/gpt-oss-120b).
  private readonly debug: GroqDebugFile; // Ghi file debug khi bật GROQ_DEBUG_RESPONSES=true ở môi trường dev.
  private readonly traces = new WeakMap<object, string>(); // Lưu mã trace cho từng response JSON để đối chiếu log.

  constructor(config: ConfigService) {
    // Đọc cấu hình provider từ biến môi trường (mặc định là 'groq').
    const provider = config.get<string>('PLAN_AI_PROVIDER') || 'groq';
    if (!['gemini', 'groq'].includes(provider))
      throw new Error('PLAN_AI_PROVIDER phải là gemini hoặc groq');
    this.enabled = provider === 'groq';
    this.key = config.get<string>('GROQ_API_KEY')?.trim() || '';
    this.model = config.get<string>('GROQ_MODEL') || 'openai/gpt-oss-120b';
    this.debug = new GroqDebugFile(
      config.get<string>('NODE_ENV') !== 'production' &&
        config.get<string>('GROQ_DEBUG_RESPONSES') === 'true',
      this.key,
    );
    // Đọc cấu hình thời gian chờ tối đa (ms) từ .env, đảm bảo là số nguyên dương.
    const readMs = (name: string, fallback: number) => {
      const value = Number(config.get<string>(name) || fallback);
      if (!Number.isInteger(value) || value <= 0)
        throw new Error(`${name} phải là số nguyên dương`);
      return value;
    };
    const perCallMs = readMs('GROQ_TIMEOUT_MS', 60_000); // Mặc định 60 giây cho mỗi lần gọi Groq.
    this.budget = {
      perCallMs,
      totalMs: Math.max(perCallMs, readMs('GROQ_TOTAL_TIMEOUT_MS', 90_000)), // Tổng tối đa 90 giây (kể cả gọi lại).
    };
  }

  // Kiểm tra đã cấu hình GROQ_API_KEY chưa (nếu chưa -> PlanService tự chuyển sang thực đơn mẫu).
  get isConfigured(): boolean {
    return Boolean(this.key);
  }

  // Ghi thông tin kết quả kiểm định (thành công/thất bại) vào file debug nếu đang bật chế độ debug.
  async debugValidation(
    raw: unknown,
    details: Record<string, unknown>,
  ): Promise<void> {
    await this.debug.write({
      event: 'validation',
      trace:
        typeof raw === 'object' && raw !== null
          ? this.traces.get(raw)
          : undefined,
      ...details,
    });
  }

  // Tạo prompt hoàn chỉnh cho kế hoạch 3 ngày (kèm chỉ dẫn sửa lỗi `repair` nếu là lần gọi lại) rồi gửi sang Groq.
  async generatePlanContent(
    profile: CreatePlanDto,
    target: DailyTargetDto,
    feedbackNote: string | undefined,
    timeoutMs: number,
    repair: readonly PlanValidationIssue[] = [],
  ): Promise<unknown> {
    return this.generateJson(
      buildPlanPrompt(profile, target, feedbackNote) +
        planRepairInstructions(repair),
      timeoutMs,
    );
  }

  // Hàm lõi gọi trực tiếp HTTP POST tới Groq API và giải mã kết quả JSON trả về.
  async generateJson(
    prompt: string,
    timeoutMs: number = this.budget.perCallMs,
  ): Promise<unknown> {
    if (!this.key) throw new Error('GROQ_API_KEY chưa được cấu hình');
    const trace = randomUUID(); // Sinh mã theo dõi duy nhất cho lần gọi này.
    try {
      // Gửi yêu cầu HTTP POST tới endpoint chat/completions của Groq.
      const response = await fetch(
        'https://api.groq.com/openai/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${this.key}`, // Gửi API key bí mật qua Bearer token.
            'Content-Type': 'application/json',
          },
          signal: AbortSignal.timeout(timeoutMs), // Tự hủy request nếu Groq phản hồi quá `timeoutMs`.
          body: JSON.stringify({
            model: this.model, // Model AI (vd: openai/gpt-oss-120b).
            messages: [{ role: 'user', content: prompt }], // Nội dung prompt gửi cho AI.
            response_format: { type: 'json_object' }, // Ép Groq bắt buộc trả về đúng định dạng JSON.
            reasoning_effort: 'low', // Mức suy luận thấp để phản hồi nhanh, không bị timeout.
            max_completion_tokens: 7000, // Giới hạn tối đa token đầu ra cho 1 kế hoạch 3 ngày.
          }),
        },
      );
      // Đọc toàn bộ chuỗi phản hồi thô từ Groq.
      const responseText = await response.text();
      await this.debug.write({
        event: 'groq_response',
        trace,
        model: this.model,
        status: response.status,
        body: responseText,
      });
      // Nếu HTTP status khác 2xx (vd: 401, 429, 500) → ném GroqRequestError.
      if (!response.ok) throw new GroqRequestError(response.status);
      // Giải mã khung JSON chuẩn OpenAI-compatible: choices[0].message.content.
      const body = JSON.parse(responseText) as {
        choices?: { finish_reason?: string; message?: { content?: string } }[];
      };
      const choice = body.choices?.[0];
      // Nếu AI dừng giữa chừng (không phải 'stop') hoặc nội dung rỗng → báo lỗi INCOMPLETE_OUTPUT.
      if (choice?.finish_reason !== 'stop' || !choice.message?.content)
        throw new GroqContentError('INCOMPLETE_OUTPUT');
      try {
        // Giải mã chuỗi JSON món ăn/bài tập bên trong message.content thành object JS rồi trả về cho Service gọi nó.
        const parsed: unknown = JSON.parse(choice.message.content);
        if (typeof parsed === 'object' && parsed !== null)
          this.traces.set(parsed, trace);
        await this.debug.write({
          event: 'ai_content',
          trace,
          finish_reason: choice.finish_reason,
          content: choice.message.content,
          parsed,
        });
        return parsed;
      } catch {
        // Nếu chuỗi content không parse được JSON → báo INVALID_JSON để vòng lặp thử lại.
        throw new GroqContentError('INVALID_JSON');
      }
    } catch (error) {
      await this.debug.write({
        event: 'groq_error',
        trace,
        name: error instanceof Error ? error.name : 'Unknown',
        message: error instanceof Error ? error.message : 'Unknown error',
      });
      // Nếu lỗi do quá thời gian chờ (`TimeoutError` / `AbortError`) → chuẩn hóa thông báo tiếng Việt.
      if (
        error instanceof Error &&
        ['TimeoutError', 'AbortError'].includes(error.name)
      ) {
        const timeout = new Error(`Groq không phản hồi sau ${timeoutMs} ms`);
        timeout.name = 'TimeoutError';
        throw timeout;
      }
      throw error;
    }
  }
}

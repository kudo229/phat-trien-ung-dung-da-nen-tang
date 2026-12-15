import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  UnprocessableEntityException,
} from '@nestjs/common';
import { PLAN_AI, type PlanAi, taskSourceWarning } from '../ai-provider.js';
import type { SwapMealDto } from '../dto/adjust-plan.dto.js';
import type { MealPlanResponseDto } from '../dto/meal-plan-response.dto.js';
import { type DayContentDto, MealContentDto } from '../dto/plan-content.dto.js';
import { generateWithRetry } from '../gemini-retry.js';
import { verifyMealCertificate } from '../food-certification.js';
import { scaleMealToCalories } from '../meal-scaling.js';
import {
  type CalorieRange,
  findPlanViolations,
  mealCalorieBounds,
  parseContent,
} from '../plan-validation.js';
import { WARNINGS } from '../plan-warnings.js';
import { findAvoidedIngredient } from '../restriction-matcher.js';
import { mealCandidates } from '../swap-pools.js';
import { normalizeKey } from '../text.util.js';
import { buildMealSwapPrompt } from './adjust-prompts.js';
import {
  type ClientPlanContext,
  readClientPlan,
  rebuildPlan,
} from './client-plan.js';
import { pickOne, RandomSource } from './random-source.js';

// Calo món mới lệch tối đa ±10% so với món cũ (BRD FR-4.1).
export const SWAP_CALORIE_TOLERANCE = 0.1;

// Service xử lý API Đổi món ăn (POST /api/v1/meals/swap):
// Kết hợp Groq/Gemini AI theo tầm giá + vòng lặp kiểm định chứng chỉ thực phẩm + kho dự phòng an toàn.
@Injectable()
export class MealSwapService {
  private readonly logger = new Logger(MealSwapService.name);

  constructor(
    @Inject(PLAN_AI) private readonly ai: PlanAi, // Dịch vụ gọi AI (Groq hoặc Gemini).
    private readonly random: RandomSource, // Bộ chọn ngẫu nhiên khi lấy món từ kho dự phòng.
  ) {}

  // Hàm chính thực hiện đổi 1 món ăn (`dto.meal_id`) sang món mới phù hợp tầm giá (`dto.cost_tier`).
  async swap(dto: SwapMealDto): Promise<MealPlanResponseDto> {
    // Kiểm tra plan hiện tại hợp lệ, khớp meal_id và tính lại mục tiêu calo từ hồ sơ.
    const context = readClientPlan(dto.profile, dto.plan);
    const [dayIndex, mealIndex] = parseMealId(dto.meal_id); // Vd: "m1_2" -> ngày 0, bữa 1.
    const original = context.plan.days[dayIndex]?.meals[mealIndex];
    if (!original)
      throw new BadRequestException(
        `meal_id ${dto.meal_id} không có trong plan`,
      );

    // Tính khoảng calo cho phép của món mới (lệch tối đa ±10% so với món cũ).
    const range = swapCalorieRange(
      original.calories,
      mealCalorieBounds(context.target.target_calories)[original.meal_type],
    );
    // Gom tên 9 món hiện có trong kế hoạch để không đổi trùng món cũ.
    const usedNames = new Set(
      context.plan.days.flatMap((day) =>
        day.meals.map((meal) => normalizeKey(meal.name)),
      ),
    );
    // Hàm tạo nhanh mảng 3 ngày mới sau khi thế `meal` vào đúng vị trí đang đổi.
    const withMeal = (meal: MealContentDto): DayContentDto[] =>
      context.plan.days.map((day, d) => ({
        ...day,
        meals: day.meals.map((existing, m) =>
          d === dayIndex && m === mealIndex ? meal : existing,
        ),
      }));
    // Bộ quy tắc kiểm tra 1 món ăn ứng viên (dùng cho cả vòng lặp AI lẫn kho dự phòng):
    // 1. Đúng loại bữa (sáng/trưa/tối)
    // 2. Calo nằm trong khoảng ±10%
    // 3. Không trùng tên món đã có trong kế hoạch
    // 4. Không chứa nguyên liệu người dùng dị ứng/kiêng
    // 5. Vượt qua kiểm định Chứng chỉ thực phẩm (verifyMealCertificate)
    // 6. Không phá vỡ tổng calo và macro của cả ngày
    const violations = (meal: MealContentDto): string[] => [
      ...(meal.meal_type === original.meal_type
        ? []
        : [`meal_type phải là ${original.meal_type}`]),
      ...(meal.calories >= range.min && meal.calories <= range.max
        ? []
        : [`calories ${meal.calories} ngoài khoảng ${range.min}–${range.max}`]),
      ...(usedNames.has(normalizeKey(meal.name))
        ? [`món "${meal.name}" đã có trong kế hoạch`]
        : []),
      ...(findAvoidedIngredient(meal, context.match.avoidIngredients) === null
        ? []
        : ['có nguyên liệu người dùng cần tránh']),
      // Kiểm tra chứng chỉ thực phẩm: nếu FAIL thì vòng lặp AI sẽ chọn món khác đạt chuẩn.
      ...verifyMealCertificate(meal).reasons,
      ...findPlanViolations({ days: withMeal(meal) }, context.target),
    ];

    // Bước 1: Thử gọi AI (kèm vòng lặp retry nếu món chưa đạt chuẩn/chưa pass chứng chỉ).
    const fromAi = await this.fromAi(
      context,
      original,
      range,
      usedNames,
      violations,
      dto.cost_tier,
    );
    // Bước 2: Nếu AI lỗi hoặc hết lượt thử → chọn món đạt chuẩn từ kho swap-meals.json theo đúng tầm giá.
    const replacement =
      fromAi ?? this.fromPool(context, original, usedNames, violations, dto.cost_tier);
    if (!replacement) {
      throw new UnprocessableEntityException(
        'Không tìm được món thay thế phù hợp với bữa này và các hạn chế bạn đã nhập.',
      );
    }
    const extra = [
      ...taskSourceWarning(this.ai, 'meal-swap', !!fromAi),
      ...(!fromAi && context.match.hasUnrecognized
        ? [WARNINGS.restrictionsIncomplete]
        : []),
    ];
    // Lắp ráp lại kế hoạch mới, gắn tem chứng chỉ thực phẩm và tính lại danh sách đi chợ.
    return rebuildPlan(context, withMeal(replacement), extra);
  }

  private async fromAi(
    context: ClientPlanContext,
    original: MealContentDto,
    range: CalorieRange,
    usedNames: Set<string>,
    violations: (meal: MealContentDto) => string[],
    costTier?: string,
  ): Promise<MealContentDto | null> {
    if (!this.ai.isConfigured) {
      this.logger.warn(
        JSON.stringify({
          event: 'ai_fallback',
          provider: this.ai.providerName ?? 'gemini',
          reason: 'NOT_CONFIGURED',
        }),
      );
      return null;
    }
    const names = context.plan.days.flatMap((day) =>
      day.meals.map((meal) => meal.name),
    );
    return generateWithRetry(
      this.logger,
      'đổi món',
      this.ai.budget,
      (timeoutMs) =>
        this.ai.generateJson(
          buildMealSwapPrompt(context.profile, original, range, names, costTier),
          timeoutMs,
        ),
      (raw) => {
        const parsed = parseContent(MealContentDto, raw);
        if (!parsed.value) return parsed;
        const errors = violations(parsed.value);
        return errors.length > 0 ? { value: null, errors } : parsed;
      },
      this.ai.providerName,
    );
  }

  // Kho món: cùng bữa, không dị ứng, không trùng; nhân khẩu phần cho đúng calo món cũ (nằm sẵn trong ±10%).
  private fromPool(
    context: ClientPlanContext,
    original: MealContentDto,
    usedNames: Set<string>,
    violations: (meal: MealContentDto) => string[],
    costTier?: string,
  ): MealContentDto | null {
    const candidates = mealCandidates(original.meal_type, {
      avoidIngredients: context.match.avoidIngredients,
      excludeNames: usedNames,
    })
      .map((meal) => scaleMealToCalories(meal, original.calories))
      .filter((meal) => violations(meal).length === 0);

    if (costTier) {
      const tierFiltered = candidates.filter((meal) => estimateMealCostTier(meal) === costTier);
      if (tierFiltered.length > 0) {
        return pickOne(tierFiltered, this.random) ?? null;
      }
    }
    return pickOne(candidates, this.random) ?? null;
  }
}

// Phân loại nhanh một món ăn thuộc phân khúc Tiết kiệm ('budget'), Tiêu chuẩn ('standard'), hay Cao cấp ('premium')
// dựa trên nguyên liệu đạm chính (trứng/đậu -> budget; bò/cá hồi/tôm sú -> premium; còn lại -> standard).
export function estimateMealCostTier(meal: MealContentDto): 'budget' | 'standard' | 'premium' {
  const text = (meal.name + ' ' + meal.ingredients.map((i) => i.name).join(' ')).toLowerCase();
  if (text.includes('bò') || text.includes('hồi') || text.includes('tôm sú') || text.includes('hải sản')) {
    return 'premium';
  }
  if (text.includes('trứng') || text.includes('đậu') || text.includes('tàu hũ') || text.includes('cá nục') || text.includes('bánh mì')) {
    return 'budget';
  }
  return 'standard';
}

export function swapCalorieRange(
  calories: number,
  mealBounds: CalorieRange,
): CalorieRange {
  return {
    min: Math.max(
      Math.round(calories * (1 - SWAP_CALORIE_TOLERANCE)),
      mealBounds.min,
    ),
    max: Math.min(
      Math.round(calories * (1 + SWAP_CALORIE_TOLERANCE)),
      mealBounds.max,
    ),
  };
}

// "m2_3" → [1, 2]; định dạng đã được DTO kiểm.
function parseMealId(mealId: string): [number, number] {
  const [day, meal] = mealId.slice(1).split('_').map(Number);
  return [day - 1, meal - 1];
}

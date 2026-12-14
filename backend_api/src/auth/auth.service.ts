// Service xử lý toàn bộ nghiệp vụ: Đăng ký, Đăng nhập, Đổi mật khẩu, JWT, Đồng bộ hồ sơ và Xóa tài khoản.
import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, type Repository } from 'typeorm';
import { User } from '../database/entities/user.entity.js';
import type { AuthResponseDto } from './dto/auth-response.dto.js';
import type { ChangePasswordDto } from './dto/change-password.dto.js';
import type { LoginDto } from './dto/login.dto.js';
import type { RegisterDto } from './dto/register.dto.js';
import { IdTokenVerifier, type VerifiedIdentity } from './id-token-verifier.js';
import { hashPassword, verifyPassword } from './password.util.js';

// Payload bên trong JWT chỉ chứa `sub` (user.id) — tuyệt đối không nhét email hay dữ liệu sức khỏe vào token.
interface AccessTokenPayload {
  sub: string;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly verifier: IdTokenVerifier, // Bộ xác thực Google ID Token (nếu dùng Google Sign-In).
    private readonly jwt: JwtService, // Dịch vụ ký và giải mã JWT.
    @InjectRepository(User) private readonly users: Repository<User>, // Repository thao tác bảng `users`.
  ) {}

  // 1. Đăng ký tài khoản mới bằng Email + Mật khẩu.
  async register(dto: RegisterDto): Promise<AuthResponseDto> {
    const email = dto.email.trim().toLowerCase(); // Chuẩn hóa email về chữ thường.
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Họ tên không được để trống.');

    // Kiểm tra email đã tồn tại chưa; nếu có rồi trả lỗi 409 Conflict.
    const existing = await this.users.findOneBy({ email });
    if (existing) throw new ConflictException('Email này đã được đăng ký.');

    try {
      // Tạo user mới với mật khẩu đã băm bằng scrypt rồi lưu xuống DB.
      const user = await this.users.save(
        this.users.create({
          email,
          name,
          password_hash: hashPassword(dto.password),
        }),
      );
      return this.buildAuthResponse(user);
    } catch (error) {
      // Bắt thêm trường hợp 2 request đăng ký cùng 1 email gửi lên đồng thời (race condition).
      if (isUniqueViolation(error)) {
        throw new ConflictException('Email này đã được đăng ký.');
      }
      throw error;
    }
  }

  // 2. Đăng nhập bằng Email + Mật khẩu.
  async login(dto: LoginDto): Promise<AuthResponseDto> {
    const email = dto.email.trim().toLowerCase();
    const user = await this.users.findOneBy({ email });
    // Nếu không tìm thấy user hoặc mật khẩu không khớp → trả lỗi 401 Unauthorized.
    if (!user?.password_hash || !verifyPassword(dto.password, user.password_hash)) {
      throw new UnauthorizedException('Email hoặc mật khẩu không đúng.');
    }
    return this.buildAuthResponse(user);
  }

  // 3. Đổi mật khẩu cho user đang đăng nhập.
  async changePassword(userId: string, dto: ChangePasswordDto): Promise<{ message: string }> {
    const user = await this.users.findOneBy({ id: userId });
    if (!user) throw new UnauthorizedException('Tài khoản không tồn tại.');
    if (!user.password_hash) {
      throw new BadRequestException('Tài khoản này chưa thiết lập mật khẩu.');
    }
    // Phải xác minh mật khẩu cũ đúng mới cho đổi sang mật khẩu mới.
    if (!verifyPassword(dto.current_password, user.password_hash)) {
      throw new UnauthorizedException('Mật khẩu hiện tại không đúng.');
    }
    await this.users.update({ id: user.id }, { password_hash: hashPassword(dto.new_password) });
    return { message: 'Đổi mật khẩu thành công.' };
  }

  // 4. Đăng nhập bằng Google ID Token (hỗ trợ chế độ mock hoặc Google thật).
  async loginWithGoogle(idToken: string): Promise<AuthResponseDto> {
    const identity = await this.verifier.verify(idToken);
    const user = await this.findOrCreateUser(identity);
    return this.buildAuthResponse(user);
  }

  // 5. Lấy hồ sơ thể trạng đã lưu của user từ bảng `users` (dùng để tự khôi phục khi đăng nhập lại).
  async getProfile(userId: string): Promise<{ profile: Record<string, unknown> | null }> {
    const user = await this.users.findOne({ where: { id: userId }, select: { id: true, profile_json: true } });
    if (!user || !user.profile_json) return { profile: null };
    try {
      return { profile: JSON.parse(user.profile_json) as Record<string, unknown> };
    } catch {
      return { profile: null };
    }
  }

  // 6. Lưu / cập nhật hồ sơ thể trạng lên cả `profile_json` lẫn các cột tường minh (age, height_cm, weight_kg, bmi...).
  async updateProfile(
    userId: string,
    profile: Record<string, unknown>,
  ): Promise<{ success: boolean; profile: Record<string, unknown> }> {
    // Lọc bỏ các trường nhạy cảm (dị ứng, chấn thương, bệnh lý) trước khi lưu DB.
    const sanitized = sanitizePhysicalProfile(profile);
    const age = typeof sanitized.age === 'number' ? sanitized.age : null;
    const gender = typeof sanitized.gender === 'string' ? sanitized.gender : null;
    const height = typeof sanitized.height_cm === 'number' ? sanitized.height_cm : null;
    const weight = typeof sanitized.weight_kg === 'number' ? sanitized.weight_kg : null;
    const goal = typeof sanitized.goal === 'string' ? sanitized.goal : null;
    const activity = typeof sanitized.activity_level === 'string' ? sanitized.activity_level : null;
    // Tự động tính BMI làm tròn 1 chữ số thập phân: cân_nặng / (chiều_cao_m ^ 2).
    const bmi = (weight && height) ? Math.round((weight / ((height / 100) ** 2)) * 10) / 10 : null;

    await this.users.update(
      { id: userId },
      {
        profile_json: JSON.stringify(sanitized),
        age,
        gender,
        height_cm: height,
        weight_kg: weight,
        bmi,
        goal,
        activity_level: activity,
      },
    );
    return { success: true, profile: sanitized };
  }

  // 7. Tự động lưu ngầm chỉ số cơ thể mỗi khi user bấm Tạo kế hoạch mới (không làm lỗi quá trình tạo plan nếu lưu thất bại).
  async saveProfileFromPlan(userId: string, dto: Record<string, unknown>): Promise<void> {
    try {
      const sanitized = sanitizePhysicalProfile(dto);
      const age = typeof sanitized.age === 'number' ? sanitized.age : null;
      const gender = typeof sanitized.gender === 'string' ? sanitized.gender : null;
      const height = typeof sanitized.height_cm === 'number' ? sanitized.height_cm : null;
      const weight = typeof sanitized.weight_kg === 'number' ? sanitized.weight_kg : null;
      const goal = typeof sanitized.goal === 'string' ? sanitized.goal : null;
      const activity = typeof sanitized.activity_level === 'string' ? sanitized.activity_level : null;
      const bmi = (weight && height) ? Math.round((weight / ((height / 100) ** 2)) * 10) / 10 : null;

      await this.users.update(
        { id: userId },
        {
          profile_json: JSON.stringify(sanitized),
          age,
          gender,
          height_cm: height,
          weight_kg: weight,
          bmi,
          goal,
          activity_level: activity,
        },
      );
    } catch {
      // Bỏ qua lỗi lưu profile phụ để không làm gián đoạn việc trả kế hoạch cho người dùng.
    }
  }

  // Hàm phụ: ký JWT token từ user.id và đóng gói kết quả trả về cho Frontend.
  private async buildAuthResponse(user: User): Promise<AuthResponseDto> {
    const payload: AccessTokenPayload = { sub: user.id };
    return {
      access_token: await this.jwt.signAsync(payload),
      user: { id: user.id, email: user.email, name: user.name },
    };
  }

  // Hàm xác thực JWT được JwtAuthGuard gọi ở mỗi request bảo mật.
  // Token sai, hết hạn, hoặc người dùng không còn trong DB (đã xóa tài khoản, DB bị làm mới) → báo lỗi 401.
  async authenticate(accessToken: string): Promise<User> {
    let payload: Partial<AccessTokenPayload>;
    try {
      payload = await this.jwt.verifyAsync<Partial<AccessTokenPayload>>(accessToken);
    } catch {
      throw new UnauthorizedException('Phiên đăng nhập không hợp lệ hoặc đã hết hạn, vui lòng đăng nhập lại.');
    }
    const user = typeof payload.sub === 'string' ? await this.users.findOneBy({ id: payload.sub }) : null;
    if (!user) {
      throw new UnauthorizedException('Tài khoản không còn tồn tại, vui lòng đăng nhập lại.');
    }
    return user;
  }

  // Xóa user khỏi DB; nhờ khóa ngoại ON DELETE CASCADE nên toàn bộ lịch sử kế hoạch của user cũng tự xóa theo.
  async deleteAccount(userId: string): Promise<void> {
    await this.users.delete({ id: userId });
  }

  // Tìm user theo email hoặc tạo mới nếu lần đầu đăng nhập bằng Google.
  private async findOrCreateUser(identity: VerifiedIdentity): Promise<User> {
    const email = identity.email.toLowerCase();
    const existing = await this.users.findOneBy({ email });
    if (existing) return existing;
    try {
      return await this.users.save(
        this.users.create({
          email,
          name: identity.name,
          password_hash: null,
        }),
      );
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // Hai request đăng nhập lần đầu cùng lúc: request kia vừa tạo user này.
      return this.users.findOneByOrFail({ email });
    }
  }
}

// Kiểm tra lỗi trùng khóa UNIQUE trên cả 3 hệ quản trị DB:
// SQLite: SQLITE_CONSTRAINT_UNIQUE; MySQL/TiDB: ER_DUP_ENTRY; Postgres: 23505.
function isUniqueViolation(error: unknown): boolean {
  if (!(error instanceof QueryFailedError)) return false;
  const code = (error.driverError as { code?: string } | undefined)?.code;
  return code === 'SQLITE_CONSTRAINT_UNIQUE' || code === 'ER_DUP_ENTRY' || code === '23505';
}

// Hàm lọc bảo mật (whitelist): chỉ giữ lại các chỉ số thể chất cơ bản để lưu DB,
// loại bỏ hoàn toàn dị ứng (`allergies`), chấn thương (`injuries`) và bệnh lý (`health_conditions`).
function sanitizePhysicalProfile(raw: Record<string, unknown>): Record<string, unknown> {
  const allowed = [
    'age',
    'gender',
    'height_cm',
    'weight_kg',
    'activity_level',
    'goal',
    'pregnant_or_breastfeeding',
  ];
  const result: Record<string, unknown> = {};
  for (const key of allowed) {
    if (raw[key] !== undefined && raw[key] !== null) {
      result[key] = raw[key];
    }
  }
  return result;
}

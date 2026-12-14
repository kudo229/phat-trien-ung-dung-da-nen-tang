// Controller tiếp nhận các HTTP request liên quan đến Tài khoản & Hồ sơ dưới tiền tố /api/v1.
import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Post, Put, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { User } from '../database/entities/user.entity.js';
import { AuthService } from './auth.service.js';
import { AuthResponseDto } from './dto/auth-response.dto.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { GoogleLoginDto } from './dto/google-login.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { RegisterDto } from './dto/register.dto.js';
import { CurrentUser, JwtAuthGuard } from './jwt-auth.guard.js';

@ApiTags('auth') // Gom nhóm các API này vào mục "auth" trên Swagger UI (/docs).
@Controller('api/v1')
export class AuthController {
  constructor(private  readonly auth: AuthService) {}

  // POST /api/v1/auth/register — Đăng ký tài khoản mới (trả về JWT + thông tin user).
  @Post('auth/register')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Đăng ký tài khoản mới bằng email và mật khẩu' })
  @ApiOkResponse({ type: AuthResponseDto })
  register(@Body() dto: RegisterDto): Promise<AuthResponseDto> {
    return this.auth.register(dto);
  }

  // POST /api/v1/auth/login — Đăng nhập bằng email + mật khẩu (sai trả 401).
  @Post('auth/login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Đăng nhập bằng email và mật khẩu' })
  @ApiOkResponse({ type: AuthResponseDto })
  @ApiUnauthorizedResponse({ description: 'Email hoặc mật khẩu không đúng' })
  loginWithPassword(@Body() dto: LoginDto): Promise<AuthResponseDto> {
    return this.auth.login(dto);
  }

  // POST /api/v1/auth/change-password — Đổi mật khẩu.
  // @UseGuards(JwtAuthGuard) bắt buộc request phải gửi kèm JWT hợp lệ ở header Authorization.
  // @CurrentUser() tự động trích xuất User đang đăng nhập từ token.
  @Post('auth/change-password')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Đổi mật khẩu cho tài khoản đang đăng nhập' })
  @ApiUnauthorizedResponse({ description: 'Chưa đăng nhập hoặc mật khẩu hiện tại không đúng' })
  changePassword(
    @CurrentUser() user: User,
    @Body() dto: ChangePasswordDto,
  ): Promise<{ message: string }> {
    return this.auth.changePassword(user.id, dto);
  }

  // POST /api/v1/auth/google — Đăng nhập bằng Google ID Token (hoặc mock:<email> khi test).
  @Post('auth/google')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Đổi Google ID Token lấy JWT của SmartFit (BRD FR-6)' })
  @ApiOkResponse({ type: AuthResponseDto })
  @ApiUnauthorizedResponse({ description: 'ID Token không xác minh được' })
  login(@Body() dto: GoogleLoginDto): Promise<AuthResponseDto> {
    return this.auth.loginWithGoogle(dto.id_token);
  }

  // GET /api/v1/me/profile — Lấy lại chỉ số thể chất đã lưu trên DB để đồng bộ đa thiết bị.
  @Get('me/profile')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Lấy thông tin thể trạng đã lưu của tài khoản' })
  getProfile(@CurrentUser() user: User): Promise<{ profile: Record<string, unknown> | null }> {
    return this.auth.getProfile(user.id);
  }

  // PUT /api/v1/me/profile — Lưu hoặc cập nhật chỉ số thể chất của user lên DB.
  @Put('me/profile')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Lưu hoặc cập nhật thông tin thể trạng của tài khoản' })
  updateProfile(
    @CurrentUser() user: User,
    @Body() profile: Record<string, unknown>,
  ): Promise<{ success: boolean; profile: Record<string, unknown> }> {
    return this.auth.updateProfile(user.id, profile);
  }

  // DELETE /api/v1/me — Xóa tài khoản và toàn bộ lịch sử kế hoạch liên quan (trả HTTP 204 No Content).
  @Delete('me')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Xoá tài khoản và toàn bộ lịch sử kế hoạch (BRD FR-6.4)' })
  @ApiNoContentResponse({ description: 'Đã xoá' })
  @ApiUnauthorizedResponse({ description: 'Chưa đăng nhập hoặc token sai' })
  async deleteAccount(@CurrentUser() user: User): Promise<void> {
    await this.auth.deleteAccount(user.id);
  }
}

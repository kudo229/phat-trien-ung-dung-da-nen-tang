// DTO kiểm tra dữ liệu đầu vào khi người dùng gọi API Đổi mật khẩu.
import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength, MinLength } from 'class-validator';

export class ChangePasswordDto {
  // Mật khẩu hiện tại bắt buộc nhập để xác minh chính chủ.
  @ApiProperty({ example: 'matkhau123' })
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập mật khẩu hiện tại.' })
  @MaxLength(100)
  current_password: string;

  // Mật khẩu mới phải có ít nhất 6 ký tự.
  @ApiProperty({ example: 'matkhaumoi456' })
  @IsString()
  @MinLength(6, { message: 'Mật khẩu mới tối thiểu 6 ký tự.' })
  @MaxLength(100)
  new_password: string;
}


// DTO kiểm tra dữ liệu đầu vào khi người dùng gọi API Đăng nhập.
import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class LoginDto {
  // Kiểm tra đúng định dạng email trước khi truy vấn DB.
  @ApiProperty({ example: 'minh@vku.edu.vn' })
  @IsEmail({}, { message: 'Email không hợp lệ.' })
  @MaxLength(320)
  email: string;

  // Mật khẩu không được để trống.
  @ApiProperty({ example: 'matkhau123' })
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập mật khẩu.' })
  @MaxLength(100)
  password: string;
}


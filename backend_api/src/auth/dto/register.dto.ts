// DTO (Data Transfer Object) kiểm tra dữ liệu đầu vào khi người dùng gọi API Đăng ký.
import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';

export class RegisterDto {
  // Ví dụ hiển thị trên Swagger UI + bắt buộc đúng định dạng email, tối đa 320 ký tự.
  @ApiProperty({ example: 'minh@vku.edu.vn' })
  @IsEmail({}, { message: 'Email không hợp lệ.' })
  @MaxLength(320)
  email: string;

  // Họ tên phải là chuỗi, không được rỗng và tối đa 200 ký tự.
  @ApiProperty({ example: 'Công Minh' })
  @IsString()
  @MinLength(1, { message: 'Họ tên không được để trống.' })
  @MaxLength(200)
  name: string;

  // Mật khẩu tối thiểu 6 ký tự, tối đa 100 ký tự.
  @ApiProperty({ example: 'matkhau123' })
  @IsString()
  @MinLength(6, { message: 'Mật khẩu tối thiểu 6 ký tự.' })
  @MaxLength(100)
  password: string;
}


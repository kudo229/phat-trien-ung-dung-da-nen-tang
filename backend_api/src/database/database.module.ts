// Module NestJS chịu trách nhiệm kết nối Cơ sở dữ liệu cho toàn bộ ứng dụng.
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { resolveDataSourceOptions } from './data-source-options.js';

@Module({
  imports: [
    // Dùng forRootAsync để đợi ConfigService đọc xong file .env / biến môi trường rồi mới kết nối DB.
    TypeOrmModule.forRootAsync({
      inject: [ConfigService], // Tiêm ConfigService vào hàm useFactory bên dưới.
      useFactory: (config: ConfigService) => ({
        ...resolveDataSourceOptions(config), // Lấy cấu hình MySQL hoặc SQLite tùy theo DB_TYPE.
        // Thất bại nhanh (không thử kết nối lại nhiều lần) nếu DB chưa khởi động hoặc sai cấu hình kết nối.
        retryAttempts: 0,
      }),
    }),
  ],
})
export class DatabaseModule {}

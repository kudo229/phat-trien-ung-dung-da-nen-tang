// Import kiểu dữ liệu cấu hình từ NestJS Config và TypeORM.
import type { ConfigService } from '@nestjs/config';
import type { DataSourceOptions } from 'typeorm';
// Import 5 Entity (tương ứng 5 bảng trong cơ sở dữ liệu). Lưu ý ESM bắt buộc có đuôi .js.
import { PlanRecord } from './entities/plan-record.entity.js';
import { User } from './entities/user.entity.js';
import { FeedbackReceipt } from './entities/feedback-receipt.entity.js';
import { PlanMealItem } from './entities/plan-meal-item.entity.js';
import { PlanWorkoutItem } from './entities/plan-workout-item.entity.js';
// Import các file Migration (nâng cấp cấu trúc bảng an toàn theo từng phiên bản cho SQLite).
import { InitialSchema1790208000000 } from './migrations/1790208000000-initial-schema.js';
import { FeedbackReceipts1793498400000 } from './migrations/1793498400000-feedback-receipts.js';
import { UserPasswords1794000000000 } from './migrations/1794000000000-user-passwords.js';
import { UserProfile1794500000000 } from './migrations/1794500000000-user-profile.js';
import { ReadableSchema1795540000000 } from './migrations/1795540000000-readable-schema.js';

// Đường dẫn file SQLite mặc định nếu chạy local mà không cấu hình MySQL.
export const DEFAULT_DATABASE_PATH = 'database.sqlite';
// Danh sách tất cả Entity để TypeORM ánh xạ thành bảng.
const ENTITIES = [User, PlanRecord, FeedbackReceipt, PlanMealItem, PlanWorkoutItem];

// Cấu hình kết nối SQLite (dùng chung cho DatabaseModule khi dev local và bộ test tự động in-memory).
// Không bao giờ bật `synchronize` cho SQLite: TypeORM có thể xóa cột và mất dữ liệu khi entity đổi.
// Mọi thay đổi bảng trên SQLite đều phải đi qua Migration (`migrationsRun: true`).
export function dataSourceOptions(database: string): DataSourceOptions {
  return {
    type: 'better-sqlite3', // Driver SQLite đồng bộ hiệu năng cao cho Node.js.
    database, // Đường dẫn file .sqlite hoặc ':memory:' khi chạy test.
    entities: ENTITIES,
    migrations: [
      InitialSchema1790208000000,
      FeedbackReceipts1793498400000,
      UserPasswords1794000000000,
      UserProfile1794500000000,
      ReadableSchema1795540000000,
    ],
    migrationsRun: true, // Tự động chạy các migration chưa thực thi ngay khi app khởi động.
    synchronize: false, // Tắt tự động sửa bảng để tránh mất dữ liệu trên SQLite.
  };
}

/** Hàm chọn cấu hình MySQL (Production / TiDB Cloud) hoặc SQLite (Local / Test) dựa theo biến DB_TYPE. */
export function resolveDataSourceOptions(config: ConfigService): DataSourceOptions {
  // Đọc biến môi trường DB_TYPE (vd: 'mysql' hoặc để trống).
  const dbType = config.get<string>('DB_TYPE')?.trim().toLowerCase();
  if (dbType === 'mysql') {
    // Kiểm tra có bật kết nối bảo mật SSL/TLS không (bắt buộc với TiDB Cloud).
    const useSsl = config.get<string>('DB_SSL')?.trim().toLowerCase() === 'true';
    return {
      type: 'mysql',
      host: config.get<string>('DB_HOST')?.trim() || 'localhost', // Địa chỉ máy chủ DB.
      port: Number(config.get<string>('DB_PORT')) || 3306, // Cổng DB (TiDB Cloud là 4000, MySQL thường là 3306).
      username: config.get<string>('DB_USERNAME')?.trim() || 'root',
      password: config.get<string>('DB_PASSWORD') ?? '',
      database: config.get<string>('DB_DATABASE')?.trim() || 'smartfit_db', // Tên database (vd: smartfit_ptuddnt).
      entities: ENTITIES,
      synchronize: true, // Tự động đồng bộ bảng/cột lên MySQL/TiDB khi khởi động.
      bigNumberStrings: false, // Ép kiểu số lớn về number thay vì string để khớp DTO.
      charset: 'utf8mb4', // Hỗ trợ đầy đủ tiếng Việt có dấu và emoji.
      // Cấu hình TLS tối thiểu 1.2 cho TiDB Cloud; rejectUnauthorized: false để không lỗi chứng chỉ self-signed trên container.
      ssl: useSsl ? { minVersion: 'TLSv1.2', rejectUnauthorized: false } : undefined,
    };
  }
  // Nếu không đặt DB_TYPE=mysql → mặc định quay về dùng SQLite.
  return dataSourceOptions(
    config.get<string>('DATABASE_PATH')?.trim() || DEFAULT_DATABASE_PATH,
  );
}

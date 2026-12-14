import { TableColumn, type MigrationInterface, type QueryRunner } from 'typeorm';

// Migration chuyển đổi bảng `users` từ đăng nhập Google (google_sub) sang Email + Mật khẩu (password_hash).
export class UserPasswords1794000000000 implements MigrationInterface {
  name = 'UserPasswords1794000000000';

  // Hàm `up`: chạy khi nâng cấp database lên phiên bản mới.
  async up(queryRunner: QueryRunner): Promise<void> {
    // 1. Thêm cột `password_hash` vào bảng `users` để lưu mật khẩu đã băm.
    await queryRunner.addColumn(
      'users',
      new TableColumn({
        name: 'password_hash',
        type: 'varchar',
        length: '255',
        isNullable: true,
      }),
    );
    // 2. Xóa cột `google_sub` cũ không còn dùng làm khóa chính đăng nhập.
    await queryRunner.dropColumn('users', 'google_sub');
    // 3. Cập nhật cột `email` thành duy nhất (isUnique: true) để mỗi email chỉ đăng ký 1 tài khoản.
    await queryRunner.changeColumn(
      'users',
      'email',
      new TableColumn({
        name: 'email',
        type: 'varchar',
        length: '320',
        isUnique: true,
      }),
    );
  }

  // Hàm `down`: chạy khi cần hoàn tác (rollback) migration về trạng thái trước đó.
  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.changeColumn(
      'users',
      'email',
      new TableColumn({
        name: 'email',
        type: 'varchar',
        length: '320',
      }),
    );
    await queryRunner.addColumn(
      'users',
      new TableColumn({
        name: 'google_sub',
        type: 'varchar',
        length: '255',
        isUnique: true,
      }),
    );
    await queryRunner.dropColumn('users', 'password_hash');
  }
}


import { Column, CreateDateColumn, Entity, OneToMany, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { PlanRecord } from './plan-record.entity.js';

// Bảng `users`: Lưu thông tin định danh tài khoản, mật khẩu đã băm và các chỉ số thể chất cơ bản.
// Quy tắc bảo mật (NFR-5, NFR-7, D4, D5): KHÔNG lưu thông tin nhạy cảm (dị ứng, chấn thương, bệnh lý) vào DB.
@Entity('users')
export class User {
  // Khóa chính dạng UUID (chuỗi ngẫu nhiên duy nhất, vd: "550e8400-e29b-..."), tự sinh khi tạo user.
  @PrimaryGeneratedColumn('uuid')
  id: string;

  // Email đăng nhập: tối đa 320 ký tự, unique: true đảm bảo không thể có 2 tài khoản trùng email.
  @Column({ type: 'varchar', length: 320, unique: true })
  email: string;

  // Tên hiển thị của người dùng.
  @Column({ type: 'varchar', length: 200 })
  name: string;

  // Mật khẩu đã được băm bằng thuật toán scrypt (dạng "salt:hash"). Cho phép null nếu tạo bằng Google/Mock.
  @Column({ type: 'varchar', length: 255, nullable: true })
  password_hash: string | null;

  // Chuỗi JSON dự phòng chứa bản sao hồ sơ thể chất để phục hồi nhanh toàn bộ cấu trúc Profile.
  @Column({ type: 'text', nullable: true })
  profile_json: string | null;

  // Các cột thể chất tách riêng để hiển thị tường minh khi xem trực tiếp trong bảng DB (không cần bóc tách JSON):
  @Column({ type: 'integer', nullable: true })
  age: number | null; // Tuổi (18..100).

  @Column({ type: 'varchar', length: 20, nullable: true })
  gender: string | null; // Giới tính ('male' / 'female').

  @Column({ type: 'float', nullable: true })
  height_cm: number | null; // Chiều cao (cm).

  @Column({ type: 'float', nullable: true })
  weight_kg: number | null; // Cân nặng (kg).

  @Column({ type: 'float', nullable: true })
  bmi: number | null; // Chỉ số BMI tự tính từ chiều cao và cân nặng.

  @Column({ type: 'varchar', length: 50, nullable: true })
  goal: string | null; // Mục tiêu ('cut', 'maintain', 'bulk').

  @Column({ type: 'varchar', length: 50, nullable: true })
  activity_level: string | null; // Mức độ vận động ('sedentary', 'light', 'moderate', 'active').

  // Tự động lưu ngày giờ tạo tài khoản.
  @CreateDateColumn()
  created_at: Date;

  // Quan hệ 1-N: Một User có nhiều PlanRecord (kế hoạch 3 ngày).
  // Phải bọc Relation<>: nếu không, bản build ESM ghi metadata kiểu trỏ tới class chưa khởi tạo → lỗi ReferenceError lúc khởi động.
  @OneToMany(() => PlanRecord, (plan) => plan.user)
  plans: Relation<PlanRecord[]>;
}

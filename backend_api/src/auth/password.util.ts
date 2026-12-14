// Dùng module crypto có sẵn của Node.js:
// - randomBytes: tạo chuỗi muối (salt) ngẫu nhiên
// - scryptSync: thuật toán băm mật khẩu chậm có chủ đích (chống dò brute-force)
// - timingSafeEqual: so sánh 2 chuỗi byte với thời gian cố định (chống tấn công đo thời gian timing attack)
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

// Độ dài chuỗi hash sinh ra (64 bytes = 128 ký tự hex).
const KEY_LENGTH = 64;

// Hàm băm mật khẩu trước khi lưu vào DB (KHÔNG bao giờ lưu mật khẩu gốc).
export function hashPassword(password: string): string {
  // Tạo salt ngẫu nhiên 16 bytes cho từng user (2 user đặt cùng mật khẩu vẫn cho ra 2 hash khác nhau).
  const salt = randomBytes(16).toString('hex');
  // Băm mật khẩu kết hợp với salt.
  const hash = scryptSync(password, salt, KEY_LENGTH).toString('hex');
  // Lưu theo định dạng "thuật_toán:salt:hash" để sau này lấy lại đúng salt đó kiểm tra.
  return `scrypt:${salt}:${hash}`;
}

// Hàm kiểm tra mật khẩu người dùng nhập vào lúc đăng nhập có khớp với chuỗi đã lưu trong DB không.
export function verifyPassword(password: string, stored: string): boolean {
  // Tách chuỗi lưu trong DB thành 3 phần: [thuật_toán, salt, hashHex].
  const parts = stored.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hashHex] = parts;
  // Chuyển hash lưu trong DB từ hex sang Buffer.
  const expected = Buffer.from(hashHex, 'hex');
  // Băm lại mật khẩu người dùng vừa nhập bằng chính salt cũ.
  const actual = scryptSync(password, salt, KEY_LENGTH);
  if (expected.length !== actual.length) return false;
  // So sánh an toàn hai Buffer.
  return timingSafeEqual(expected, actual);
}


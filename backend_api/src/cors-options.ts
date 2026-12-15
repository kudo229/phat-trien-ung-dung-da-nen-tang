import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface.js';

// Khi phát triển ở máy cá nhân, Flutter web chạy ở cổng ngẫu nhiên trên localhost (`flutter run -d chrome`).
const DEV_ORIGINS = [/^http:\/\/localhost(:\d+)?$/, /^http:\/\/127\.0\.0\.1(:\d+)?$/];
// Biểu thức chính quy cho phép mọi domain deploy của Vercel (*.vercel.app).
const VERCEL_ORIGIN = /^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.vercel\.app$/;

// CORS chỉ cần cho bản Web của app — trình duyệt chặn request khác origin nếu backend không cho phép.
// App mobile (Android/iOS) không gửi header Origin nên không bị CORS ảnh hưởng.
// Không dùng cookie (đăng nhập bằng header Authorization Bearer JWT), nên credentials: false.
// Nếu biến CORS_ORIGINS cấu hình sai định dạng → ném lỗi ngay lúc khởi động.
export function resolveCorsOptions(env: (key: string) => string | undefined): CorsOptions | null {
  // Đọc danh sách domain từ biến môi trường CORS_ORIGINS (cách nhau bằng dấu phẩy).
  const listed = (env('CORS_ORIGINS') ?? '')
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  // Kiểm tra từng domain phải đúng dạng http(s)://host[:port], không chứa đường dẫn phụ.
  for (const origin of listed) {
    if (!/^https?:\/\/[^/\s]+$/.test(origin)) {
      throw new Error(`CORS_ORIGINS: "${origin}" phải có dạng http(s)://host[:port], không có đường dẫn.`);
    }
  }
  // Khi chạy Production (trên Render) mà CORS_ORIGINS để trống:
  // - Nếu bật ALLOW_MOCK_AUTH=true (bản demo web) → tự động cho phép mọi domain *.vercel.app và localhost.
  // - Ngược lại → tắt CORS (chỉ app mobile gọi được).
  if (listed.length === 0 && env('NODE_ENV')?.trim() === 'production') {
    if (env('ALLOW_MOCK_AUTH') === 'true') {
      return {
        origin: [VERCEL_ORIGIN, ...DEV_ORIGINS],
        methods: ['GET', 'POST', 'PUT', 'DELETE'],
        allowedHeaders: ['Content-Type', 'Authorization'],
        credentials: false,
        maxAge: 600,
      };
    }
    return null;
  }
  // Nếu có khai báo CORS_ORIGINS cụ thể thì dùng danh sách đó; ngược lại (dev local) thì cho mọi cổng localhost.
  return {
    origin: listed.length > 0 ? listed : DEV_ORIGINS,
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: false,
    maxAge: 600,
  };
}

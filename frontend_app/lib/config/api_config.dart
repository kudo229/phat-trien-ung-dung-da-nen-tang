// Nhập thư viện foundation của Flutter để kiểm tra môi trường đang chạy:
// - kIsWeb: app có đang chạy trên trình duyệt Web không (true/false)
// - kReleaseMode: app có đang chạy bản phát hành thật (deploy) không
// - defaultTargetPlatform: hệ điều hành hiện tại (Android, iOS, Windows, macOS...)
import 'package:flutter/foundation.dart';

// Địa chỉ backend_api. Đặt khi build/chạy: `flutter run --dart-define=API_BASE_URL=https://api.example.com`.
// Không đặt → backend chạy trên chính máy dev: máy ảo Android thấy máy dev ở 10.0.2.2, web/iOS Simulator/desktop
// thấy ở localhost. Điện thoại thật cần địa chỉ LAN của máy dev (xem CLAUDE.md, mục Commands).

// Đọc biến môi trường API_BASE_URL truyền từ dòng lệnh lúc chạy/build (nếu không truyền thì là chuỗi rỗng "").
const _configuredBaseUrl = String.fromEnvironment('API_BASE_URL');

// Địa chỉ server Backend mặc định khi deploy bản Web thật lên Production (Render).
const defaultProductionApiUrl = 'https://smartfit-api-ptuddnt.onrender.com';

// Hàm tự động chọn đúng địa chỉ Backend (API URL) theo môi trường đang chạy.
// Các tham số có giá trị mặc định từ môi trường thật, nhưng vẫn truyền tay được khi viết Unit Test.
String resolveApiBaseUrl({String configured = _configuredBaseUrl, bool isWeb = kIsWeb, TargetPlatform? platform}) {
  // Ưu tiên 1: Nếu có truyền API_BASE_URL từ dòng lệnh (khác rỗng) thì dùng luôn URL đó.
  if (configured.trim().isNotEmpty) {
    final url = configured.trim(); // Xóa khoảng trắng thừa ở đầu và cuối chuỗi.
    // Nếu cuối URL có dấu '/' (vd: https://api.com/) thì cắt bỏ để tránh lỗi ghép thành '//' khi gọi API.
    return url.endsWith('/') ? url.substring(0, url.length - 1) : url;
  }

  // Ưu tiên 2: Nếu đang chạy trên trình duyệt Web ở bản phát hành thật (deploy Vercel) → dùng URL Production.
  if (isWeb && kReleaseMode) {
    return defaultProductionApiUrl;
  }

  // Ưu tiên 3 (chế độ Dev trên máy cá nhân): Kiểm tra xem có phải app Android (không phải Web) không.
  final isAndroid = !isWeb && (platform ?? defaultTargetPlatform) == TargetPlatform.android;

  // Máy ảo Android dùng 10.0.2.2 để trỏ ra máy tính thật (localhost trên máy ảo là chính máy ảo).
  // Các nền tảng còn lại (Web Chrome, Desktop, iOS Simulator) dùng localhost:3000.
  return isAndroid ? 'http://10.0.2.2:3000' : 'http://localhost:3000';
}


// Thư viện chuẩn của Dart: async (xử lý bất đồng bộ Future/Timeout), convert (mã hóa/giải mã JSON & UTF-8).
import 'dart:async';
import 'dart:convert';

// Thư viện http để gửi các yêu cầu mạng (GET, POST, PUT, DELETE) lên server Backend.
import 'package:http/http.dart' as http;

// Các model dữ liệu và lớp lỗi tùy chỉnh của ứng dụng.
import '../models/api/account.dart';
import '../models/api/json_read.dart';
import '../models/api/meal_plan.dart';
import '../models/api/profile.dart';
import 'api_exception.dart';

// Lớp ApiClient: Trung tâm giao tiếp duy nhất giữa app Flutter và Backend API (theo BRD mục 6).
// Mọi lỗi mạng/server đều được chuyển thành ApiException tiếng Việt thân thiện.
// Quy tắc bảo mật: Không bao giờ in request/response ra log vì chứa dữ liệu sức khỏe (dị ứng, bệnh lý).
class ApiClient {
  // Hàm khởi tạo ApiClient:
  // - baseUrl: địa chỉ gốc của Backend (vd: https://smartfit-api-ptuddnt.onrender.com)
  // - httpClient: tùy chọn truyền vào client giả khi viết Unit Test (mặc định dùng http.Client() thật)
  // - planTimeout: thời gian chờ tối đa cho các API có gọi AI (105 giây)
  // - requestTimeout: thời gian chờ tối đa cho các API thông thường (60 giây)
  ApiClient({
    required this.baseUrl,
    http.Client? httpClient,
    this.planTimeout = const Duration(seconds: 105),
    this.requestTimeout = const Duration(seconds: 60),
  }) : _http = httpClient ?? http.Client();

  // Địa chỉ gốc Backend (đã được resolveApiBaseUrl() cắt dấu '/' ở cuối).
  final String baseUrl;
  // Đối tượng HTTP client nội bộ dùng để thực hiện request.
  final http.Client _http;

  // Groq AI có ngân sách chờ mặc định ~90s; đặt 105s để dư thời gian cho validation, lưu lịch sử và truyền mạng.
  final Duration planTimeout;
  final Duration requestTimeout;

  // Token đăng nhập (JWT) do AuthProvider gán vào sau khi đăng nhập. Nếu là null → gọi API ở chế độ khách.
  String? accessToken;

  // Hàm callback tự động chạy khi server báo lỗi 401 (hết hạn phiên) lúc có gửi token → AuthProvider sẽ tự đăng xuất.
  void Function()? onUnauthorized;

  // --- NHÓM API KIỂM TRA HỆ THỐNG & LẬP KẾ HOẠCH AI ---

  // Kiểm tra server Backend có đang hoạt động không (GET /health).
  Future<HealthStatus> health() => _send('GET', '/health', HealthStatus.fromJson);

  // Gửi hồ sơ người dùng lên Backend để AI tạo thực đơn & bài tập 3 ngày.
  Future<MealPlan> generatePlan(Profile profile) =>
      _send('POST', '/api/v1/generate-plan', MealPlan.fromJson, body: profile.toJson(), timeout: planTimeout);

  // Đổi 1 món ăn trong kế hoạch (có thể truyền thêm costTier để đổi món theo tầm giá).
  Future<MealPlan> swapMeal(Profile profile, MealPlan plan, String mealId, {String? costTier}) => _send(
        'POST',
        '/api/v1/meals/swap',
        _planIn, // Lấy object 'plan' từ JSON trả về rồi parse thành MealPlan.
        body: {
          'profile': profile.toJson(),
          'plan': plan.toJson(),
          'meal_id': mealId,
          // Cú pháp Dart '?costTier': chỉ thêm khóa 'cost_tier' vào JSON nếu costTier khác null.
          'cost_tier': ?costTier,
        },
        timeout: planTimeout,
      );

  // Đổi 1 bài tập trong kế hoạch sang bài tập khác phù hợp hơn.
  Future<MealPlan> swapExercise(Profile profile, MealPlan plan, String exerciseId) => _send(
        'POST',
        '/api/v1/exercises/swap',
        _planIn,
        body: {'profile': profile.toJson(), 'plan': plan.toJson(), 'exercise_id': exerciseId},
        timeout: planTimeout,
      );

  // Gửi đánh giá cuối ngày (mệt mỏi, đói, triệu chứng nguy hiểm...) để AI điều chỉnh ngày tiếp theo.
  Future<FeedbackResult> submitFeedback(Profile profile, MealPlan plan, FeedbackAnswers answers) => _send(
        'POST',
        '/api/v1/feedback',
        FeedbackResult.fromJson,
        body: {'profile': profile.toJson(), 'plan': plan.toJson(), ...answers.toJson()},
        timeout: planTimeout,
      );

  // --- NHÓM API XÁC THỰC TÀI KHOẢN (Không cần gửi token cũ → authorize: false) ---

  // Đăng nhập bằng Google (`idToken` thật hoặc `"mock:<email>"` khi backend chạy chế độ giả lập).
  Future<AuthResult> loginWithGoogle(String idToken) =>
      _send('POST', '/api/v1/auth/google', AuthResult.fromJson, body: {'id_token': idToken}, authorize: false);

  // Đăng ký tài khoản mới bằng Email, Tên và Mật khẩu.
  Future<AuthResult> register({
    required String email,
    required String name,
    required String password,
  }) => _send(
    'POST',
    '/api/v1/auth/register',
    AuthResult.fromJson,
    body: {'email': email, 'name': name, 'password': password},
    authorize: false,
  );

  // Đăng nhập bằng Email và Mật khẩu đã đăng ký.
  Future<AuthResult> login({
    required String email,
    required String password,
  }) => _send(
    'POST',
    '/api/v1/auth/login',
    AuthResult.fromJson,
    body: {'email': email, 'password': password},
    authorize: false,
  );

  // Đổi mật khẩu (cần gửi kèm JWT token hiện tại).
  Future<void> changePassword({
    required String currentPassword,
    required String newPassword,
  }) => _send(
    'POST',
    '/api/v1/auth/change-password',
    (_) {}, // Không cần dữ liệu trả về nên truyền hàm rỗng.
    body: {
      'current_password': currentPassword,
      'new_password': newPassword,
    },
  );

  // Xóa vĩnh viễn tài khoản đang đăng nhập.
  Future<void> deleteAccount() => _send('DELETE', '/api/v1/me', (_) {});

  // --- NHÓM API HỒ SƠ CƠ THỂ & LỊCH SỬ KẾ HOẠCH (Đồng bộ đa thiết bị) ---

  // Lấy lại hồ sơ chỉ số cơ thể đã lưu trên Cloud DB (trả về null nếu user mới chưa từng lưu).
  Future<Profile?> getProfile() => _send(
        'GET',
        '/api/v1/me/profile',
        (json) {
          final p = json['profile'];
          return p is Map<String, dynamic> ? Profile.fromJson(p) : null;
        },
      );

  // Lưu/cập nhật hồ sơ chỉ số cơ thể lên Cloud DB.
  Future<void> updateProfile(Profile profile) => _send(
        'PUT',
        '/api/v1/me/profile',
        (_) {},
        body: profile.toJson(),
      );

  // Lấy danh sách tóm tắt các kế hoạch đã tạo trước đây của user.
  Future<List<PlanSummary>> history() => _send('GET', '/api/v1/plans/history', planSummariesFromJson);

  // Lấy chi tiết đầy đủ 1 kế hoạch cũ theo `id` (Uri.encodeComponent giúp tránh lỗi ký tự đặc biệt trên URL).
  Future<MealPlan> historyPlan(String id) =>
      _send('GET', '/api/v1/plans/history/${Uri.encodeComponent(id)}', MealPlan.fromJson);

  // Đóng kết nối HTTP khi không dùng nữa để giải phóng tài nguyên.
  void close() => _http.close();

  // Hàm phụ trợ: tách trường 'plan' bên trong JSON phản hồi của API swap và chuyển thành đối tượng MealPlan.
  static MealPlan _planIn(Json json) => MealPlan.fromJson(readMap(json['plan'], 'plan'));

  // --- HÀM LÕI GỬI REQUEST HTTP DÙNG CHUNG CHO TOÀN BỘ API ---
  // - method: 'GET', 'POST', 'PUT', 'DELETE'
  // - path: đường dẫn API (vd: '/api/v1/auth/login')
  // - parse: hàm chuyển JSON server trả về thành Model Dart tương ứng
  // Khối try/catch bắt FormatException để nếu server trả JSON sai cấu trúc → ném ServerException, không crash UI.
  Future<T> _send<T>(
    String method,
    String path,
    T Function(Json json) parse, {
    Json? body,
    Duration? timeout,
    bool authorize = true,
  }) async {
    // Chỉ lấy token nếu API này yêu cầu xác thực (authorize == true).
    final token = authorize ? accessToken : null;
    // Tạo HTTP Request với địa chỉ đầy đủ và khai báo chỉ nhận dữ liệu JSON.
    final request = http.Request(method, Uri.parse('$baseUrl$path'))..headers['Accept'] = 'application/json';
    // Nếu có token → đính kèm vào header Authorization theo chuẩn Bearer JWT.
    if (token != null) request.headers['Authorization'] = 'Bearer $token';
    // Nếu có dữ liệu body gửi đi → khai báo Content-Type JSON UTF-8 và mã hóa thành bytes.
    if (body != null) {
      request.headers['Content-Type'] = 'application/json; charset=utf-8';
      request.bodyBytes = utf8.encode(jsonEncode(body));
    }

    // Gửi request đi và chờ phản hồi trong thời gian timeout quy định.
    final http.Response response;
    try {
      response = await _http.send(request).then(http.Response.fromStream).timeout(timeout ?? requestTimeout);
    } on TimeoutException {
      // Quá thời gian chờ → báo lỗi timeout tiếng Việt.
      throw const ApiTimeoutException();
    } on http.ClientException {
      // Mất mạng, sai URL, server chưa bật hoặc bị CORS chặn → báo lỗi mạng.
      throw const NetworkException();
    }

    // Kiểm tra mã trạng thái HTTP (200, 201, 400, 401, 500...) và giải mã JSON.
    final status = response.statusCode;
    try {
      // 204 No Content: thành công nhưng không có body trả về.
      if (status == 204) return parse(const {});
      // Giải mã bytes UTF-8 thành chuỗi JSON rồi chuyển thành Map/List Dart.
      final decoded = response.bodyBytes.isEmpty ? null : jsonDecode(utf8.decode(response.bodyBytes));
      // Mã 2xx (200..299): thành công → gọi hàm parse để tạo đối tượng kết quả.
      if (status >= 200 && status < 300) return parse(readMap(decoded, 'response'));
      // Mã lỗi (4xx, 5xx) → chuyển sang _errorFor để tạo ApiException tương ứng.
      throw _errorFor(status, decoded is Map ? decoded['message'] : null, sentToken: token != null);
    } on FormatException {
      // Server trả về HTML lỗi hoặc JSON bị hỏng không parse được → báo ServerException.
      throw ServerException(status);
    }
  }

  // Hàm ánh xạ mã lỗi HTTP từ Backend thành các lớp ApiException có thông báo tiếng Việt.
  ApiException _errorFor(int status, Object? message, {required bool sentToken}) {
    switch (status) {
      case 400:
        // Lỗi dữ liệu đầu vào không hợp lệ (từ ValidationPipe / class-validator của NestJS).
        return ValidationException(switch (message) {
          List<Object?> list => list.whereType<String>().toList(growable: false),
          String text => [text],
          _ => const [],
        });
      case 401:
        // Nếu request có gửi token mà vẫn bị 401 (hết hạn/thu hồi) → gọi callback đăng xuất tự động.
        if (sentToken) onUnauthorized?.call();
        return const UnauthorizedException();
      case 404:
        // Không tìm thấy tài nguyên (kế hoạch/endpoint).
        return const NotFoundException();
      case 409:
        // Xung đột phiên bản kế hoạch (hồ sơ đã đổi mục tiêu calo, cần tạo kế hoạch mới).
        return message is String ? PlanOutdatedException(message) : const PlanOutdatedException();
      case 422:
        // Không tìm được món ăn/bài tập thay thế phù hợp với ràng buộc (dị ứng, tầm giá, calo).
        return message is String ? NoReplacementException(message) : const NoReplacementException();
      default:
        // Các lỗi máy chủ khác (500, 502, 503...).
        return ServerException(status);
    }
  }
}


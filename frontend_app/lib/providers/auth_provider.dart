import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../models/api/account.dart';
import '../models/api/json_read.dart';
import '../models/api/meal_plan.dart';
import '../models/api/profile.dart';
import '../services/api_client.dart';
import '../services/api_exception.dart';

// Provider quản lý toàn bộ trạng thái Đăng nhập / Đăng ký / Tài khoản của ứng dụng (BRD FR-6, 6.3).
// - Không đăng nhập vẫn dùng được đầy đủ tính năng ở chế độ khách.
// - Đăng nhập để lưu lịch sử kế hoạch & đồng bộ chỉ số cơ thể lên Cloud DB.
// - JWT (hạn 7 ngày) được lưu vào shared_preferences (trên Web là localStorage, trên Android là SharedPreferences).
class AuthProvider extends ChangeNotifier {
  // Khi AuthProvider được khởi tạo:
  // 1. Gọi _restore() để tự động đăng nhập lại nếu máy vẫn còn token hợp lệ từ lần mở trước.
  // 2. Đăng ký callback onUnauthorized: nếu server trả 401 khi có token → tự đăng xuất và bật cờ sessionExpired.
  AuthProvider({required this._api, required this._prefs}) {
    _restore();
    _api.onUnauthorized = () => unawaited(signOut(expired: true));
  }

  // Khóa lưu trữ cục bộ trong shared_preferences.
  static const tokenKey = 'smartfit.access_token';
  static const userKey = 'smartfit.user.v1';

  final ApiClient _api;
  final SharedPreferences _prefs;

  AuthUser? _user; // Thông tin user đang đăng nhập (null nếu đang ở chế độ khách).
  bool _busy = false; // Cờ báo đang gọi API (để hiển thị vòng quay loading và khóa nút bấm).
  String? _error; // Chuỗi thông báo lỗi tiếng Việt hiển thị lên UI.
  bool _sessionExpired = false; // Cờ báo phiên đăng nhập vừa bị hết hạn.

  // Các getter để UI đọc trạng thái.
  AuthUser? get user => _user;
  bool get isSignedIn => _user != null;
  bool get busy => _busy;
  String? get error => _error;
  bool get sessionExpired => _sessionExpired;

  // Xóa thông báo lỗi cũ và báo UI vẽ lại.
  void clearError() {
    if (_error == null) return;
    _error = null;
    notifyListeners();
  }

  // Ẩn banner thông báo hết hạn phiên.
  void dismissSessionExpired() {
    if (!_sessionExpired) return;
    _sessionExpired = false;
    notifyListeners();
  }

  // Đăng nhập bằng Google ID Token (giữ lại để tương thích với API cũ / test cũ).
  Future<void> signIn(String idToken) async {
    await _runAuth(() => _api.loginWithGoogle(idToken));
  }

  // Đăng ký tài khoản mới: kiểm tra hợp lệ ở Frontend trước, sau đó gọi _api.register.
  Future<bool> register({
    required String email,
    required String name,
    required String password,
  }) async {
    // Cắt khoảng trắng thừa ở 2 đầu email và họ tên.
    final trimmedEmail = email.trim();
    final trimmedName = name.trim();
    // Kiểm tra họ tên không được để trống.
    if (trimmedName.isEmpty) {
      _error = 'Vui lòng nhập họ tên.';
      notifyListeners(); // Báo UI vẽ lại để hiện dòng lỗi màu đỏ.
      return false;
    }
    // Kiểm tra định dạng email cơ bản (phải có '@' và '.').
    if (trimmedEmail.isEmpty ||
        !trimmedEmail.contains('@') ||
        !trimmedEmail.contains('.')) {
      _error = 'Vui lòng nhập email hợp lệ.';
      notifyListeners();
      return false;
    }
    // Kiểm tra độ dài mật khẩu tối thiểu 6 ký tự (khớp với Backend).
    if (password.length < 6) {
      _error = 'Mật khẩu tối thiểu 6 ký tự.';
      notifyListeners();
      return false;
    }
    try {
      // Gọi hàm _runAuth để gửi API đăng ký, lưu JWT token và cập nhật trạng thái đăng nhập.
      await _runAuth(
        () => _api.register(
          email: trimmedEmail,
          name: trimmedName,
          password: password,
        ),
      );
      return true; // Đăng ký thành công.
    } catch (_) {
      return false; // Có lỗi từ server (_runAuth đã gán _error để UI hiển thị).
    }
  }

  // Đăng nhập bằng Email & Mật khẩu.
  Future<bool> loginWithPassword({
    required String email,
    required String password,
  }) async {
    final trimmedEmail = email.trim(); // Xóa khoảng trắng thừa ở email.
    // Kiểm tra email hợp lệ trước khi gửi lên server.
    if (trimmedEmail.isEmpty ||
        !trimmedEmail.contains('@') ||
        !trimmedEmail.contains('.')) {
      _error = 'Vui lòng nhập email hợp lệ.';
      notifyListeners();
      return false;
    }
    // Kiểm tra mật khẩu không được rỗng.
    if (password.isEmpty) {
      _error = 'Vui lòng nhập mật khẩu.';
      notifyListeners();
      return false;
    }
    try {
      // Gọi _runAuth để gửi API đăng nhập, lưu JWT token và thông tin user.
      await _runAuth(
        () => _api.login(email: trimmedEmail, password: password),
      );
      return true;
    } catch (_) {
      return false;
    }
  }

  // Đổi mật khẩu (chỉ gọi được khi đã đăng nhập).
  Future<bool> changePassword({
    required String currentPassword,
    required String newPassword,
  }) async {
    // Bắt buộc nhập mật khẩu hiện tại.
    if (currentPassword.isEmpty) {
      _error = 'Vui lòng nhập mật khẩu hiện tại.';
      notifyListeners();
      return false;
    }
    // Mật khẩu mới phải từ 6 ký tự trở lên.
    if (newPassword.length < 6) {
      _error = 'Mật khẩu mới tối thiểu 6 ký tự.';
      notifyListeners();
      return false;
    }
    _busy = true; // Bật trạng thái đang xử lý (khóa nút bấm).
    _error = null; // Xóa lỗi cũ.
    notifyListeners();
    try {
      // Gọi API POST /api/v1/auth/change-password (ApiClient tự gắn Bearer JWT).
      await _api.changePassword(
        currentPassword: currentPassword,
        newPassword: newPassword,
      );
      return true;
    } catch (error) {
      // Nếu là lỗi từ ApiClient (ApiException) thì lấy câu thông báo tiếng Việt của nó.
      _error = error is ApiException
          ? error.message
          : 'Không thể đổi mật khẩu. Vui lòng thử lại.';
      return false;
    } finally {
      // Dù thành công hay lỗi đều phải tắt trạng thái _busy và báo UI vẽ lại.
      _busy = false;
      notifyListeners();
    }
  }

  // Lấy danh sách tóm tắt lịch sử kế hoạch từ Cloud DB.
  Future<List<PlanSummary>> fetchHistory() => _api.history();

  // Lấy chi tiết 1 kế hoạch cũ theo id.
  Future<MealPlan> fetchHistoryPlan(String id) => _api.historyPlan(id);

  // Tải lại chỉ số thể chất đã lưu trên Cloud DB (trả về null nếu chưa đăng nhập hoặc lỗi).
  Future<Profile?> fetchProfile() async {
    if (!isSignedIn) return null; // Chế độ khách không đồng bộ server.
    try {
      return await _api.getProfile();
    } catch (_) {
      return null;
    }
  }

  // Đồng bộ chỉ số thể chất mới lên Cloud DB.
  Future<void> updateProfile(Profile profile) async {
    if (!isSignedIn) return;
    try {
      await _api.updateProfile(profile);
    } catch (_) {}
  }

  // Hàm dùng chung cho Đăng nhập / Đăng ký:
  // Bật loading → gọi API → lưu JWT vào ApiClient & shared_preferences → cập nhật _user → tắt loading.
  Future<void> _runAuth(Future<AuthResult> Function() action) async {
    _busy = true; // Bật vòng xoay loading.
    _error = null; // Xóa thông báo lỗi cũ.
    notifyListeners();
    try {
      // Thực thi hàm API truyền vào (register, login, hoặc loginWithGoogle).
      final result = await action();
      _api.accessToken = result.accessToken; // Gắn JWT vào ApiClient để các request sau tự gửi Bearer token.
      _user = result.user; // Lưu thông tin user hiện tại vào bộ nhớ RAM.
      _sessionExpired = false; // Tắt cờ hết hạn phiên (nếu trước đó từng bị).
      // Lưu bền vững token và thông tin user vào bộ nhớ máy để lần sau mở lại app vẫn giữ đăng nhập.
      await _prefs.setString(tokenKey, result.accessToken);
      await _prefs.setString(userKey, jsonEncode(result.user.toJson()));
    } catch (error) {
      // Bắt lỗi để hiển thị thông báo tiếng Việt thân thiện lên UI, rồi ném tiếp (rethrow) cho hàm gọi biết là thất bại.
      _error = error is ApiException
          ? error.message
          : 'Không thể kết nối máy chủ. Hãy kiểm tra backend localhost đang chạy.';
      rethrow;
    } finally {
      _busy = false; // Tắt vòng xoay loading.
      notifyListeners(); // Cập nhật lại giao diện.
    }
  }

  // Đăng xuất: xóa token khỏi ApiClient và shared_preferences, đưa app về chế độ khách.
  Future<void> signOut({bool expired = false}) async {
    _api.accessToken = null; // Gỡ JWT khỏi ApiClient.
    _user = null; // Xóa thông tin user khỏi RAM.
    _error = null;
    _sessionExpired = expired; // Nếu expired=true (do lỗi 401), UI sẽ hiện banner nhắc đăng nhập lại.
    notifyListeners();
    // Xóa token và user khỏi bộ nhớ máy.
    await _prefs.remove(tokenKey);
    await _prefs.remove(userKey);
  }

  // Xóa vĩnh viễn tài khoản và lịch sử trên server (FR-6). Plan đang mở trên máy giữ nguyên để dùng như khách.
  Future<void> deleteAccount() async {
    _busy = true;
    _error = null;
    notifyListeners();
    try {
      await _api.deleteAccount(); // Gọi API DELETE /api/v1/me xóa user trên DB.
      _busy = false;
      await signOut(); // Đăng xuất sạch sẽ ở Frontend sau khi xóa xong.
    } catch (error) {
      _error = error is ApiException
          ? error.message
          : 'Không thể xoá tài khoản lúc này. Vui lòng thử lại.';
      _busy = false;
      notifyListeners();
      rethrow;
    }
  }

  // Tự động khôi phục phiên đăng nhập từ shared_preferences khi vừa mở lại app.
  void _restore() {
    try {
      // Đọc lại JWT token và JSON user đã lưu từ lần trước.
      final token = _prefs.getString(tokenKey);
      final userText = _prefs.getString(userKey);
      if (token != null && userText != null) {
        try {
          // Chuyển chuỗi JSON thành đối tượng AuthUser và gắn lại token vào ApiClient.
          _user = AuthUser.fromJson(readMap(jsonDecode(userText), userKey));
          _api.accessToken = token;
          return; // Khôi phục thành công, thoát hàm luôn.
        } on FormatException {
          // Dữ liệu lưu cục bộ bị hỏng → xóa bỏ ở bên dưới.
        }
      }
      // Nếu thiếu token/user hoặc dữ liệu bị lỗi → dọn sạch bộ nhớ cục bộ.
      unawaited(_prefs.remove(tokenKey));
      unawaited(_prefs.remove(userKey));
    } on TypeError {
      // Bỏ qua dữ liệu cũ không tương thích để không chặn chế độ offline.
    }
  }
}

// Thư viện giao diện Material của Flutter và Provider để đọc trạng thái toàn cục.
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

// Các Provider quản lý trạng thái: Tài khoản, Nhập liệu ban đầu (Onboarding), Kế hoạch.
import '../../providers/auth_provider.dart';
import '../../providers/onboarding_provider.dart';
import '../../providers/plan_provider.dart';

// Hằng số đường dẫn màn hình (routes), bảng màu, font chữ và các Widget dùng chung.
import '../../core/constants/routes.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../widgets/auth_sheet.dart';
import '../../widgets/ui_kit.dart';

// Màn hình Chào mừng (WelcomeScreen): điểm bắt đầu của ứng dụng.
// Cho phép người dùng chọn "Bắt đầu ngay" (chế độ khách) hoặc "Đăng nhập" để đồng bộ hồ sơ & lịch sử từ Cloud DB.
class WelcomeScreen extends StatelessWidget {
  const WelcomeScreen({super.key});

  // Luồng xử lý sau khi người dùng bấm "Đăng nhập" thành công:
  // 1. Mở bottom sheet đăng nhập (startAuthSignIn).
  // 2. Tải lại chỉ số thể chất (fetchProfile) từ Cloud DB để nạp vào PlanProvider & OnboardingProvider.
  // 3. Nếu trên máy chưa có kế hoạch, tự động tải kế hoạch gần nhất từ lịch sử (fetchHistory + fetchHistoryPlan).
  // 4. Điều hướng thẳng vào Home (nếu đã có kế hoạch) hoặc Onboarding (nếu là tài khoản mới).
  Future<void> _handleSignIn(BuildContext context) async {
    final ok = await startAuthSignIn(context);
    if (!ok || !context.mounted) return;

    final auth = context.read<AuthProvider?>();
    final plans = context.read<PlanProvider?>();
    final onboarding = context.read<OnboardingProvider?>();

    if (auth != null && auth.isSignedIn) {
      try {
        // Khôi phục hồ sơ thể chất từ Cloud DB.
        final cloudProfile = await auth.fetchProfile();
        if (cloudProfile != null && context.mounted) {
          if (plans != null) await plans.applyProfile(cloudProfile);
          onboarding?.loadProfile(cloudProfile);
        }
        // Khôi phục kế hoạch gần nhất nếu trên máy chưa có.
        if (plans != null && !plans.hasPlan && context.mounted) {
          final history = await auth.fetchHistory();
          if (history.isNotEmpty && context.mounted) {
            final latest = await auth.fetchHistoryPlan(history.first.id);
            await plans.restoreFromHistoryPlan(latest, cloudProfile);
          }
        }
      } catch (_) {}
    }

    if (!context.mounted) return;
    final hasPlan = context.read<PlanProvider?>()?.hasPlan ?? false;
    Navigator.pushNamed(
      context,
      hasPlan ? AppRoutes.home : AppRoutes.onboardingBasicInfo,
    );
  }

  // Hàm `build`: vẽ toàn bộ cây giao diện (Widget Tree) của màn hình Chào mừng.
  @override
  Widget build(BuildContext context) {
    // `context.watch`: lắng nghe AuthProvider & PlanProvider; mỗi khi dữ liệu đổi, màn hình tự vẽ lại.
    final auth = context.watch<AuthProvider?>();
    final plans = context.watch<PlanProvider?>();
    final isBusy = auth?.busy ?? false; // Đang xử lý đăng nhập hay không.
    final user = auth?.user; // Thông tin user nếu đã đăng nhập (null nếu là khách).

    return Scaffold(
      body: Container(
        // Nền chuyển sắc (gradient) từ xanh nhạt xuống màu nền chính.
        decoration: const BoxDecoration(
          gradient: LinearGradient(
            begin: Alignment.topCenter,
            end: Alignment.bottomCenter,
            colors: [Color(0xFFEFFBF3), AppColors.background],
          ),
        ),
        child: SafeArea(
          // SafeArea tránh bị tai thỏ/thanh trạng thái che nội dung; ListView cho` phép cuộn dọc trên màn hình nhỏ.
          child: ListView(
            padding: const EdgeInsets.fromLTRB(24, 24, 24, 28),
            children: [
              // Hiện cảnh báo nếu khôi phục kế hoạch cũ gặp vấn đề.
              if (plans?.restoreWarning case final String warning)
                Padding(
                  padding: const EdgeInsets.only(bottom: 12),
                  child: NoticePanel(message: warning),
                ),
              // Hiện banner nhắc nhở nếu phiên đăng nhập vừa hết hạn.
              const SessionExpiredBanner(),
              // Hiện khung báo lỗi màu đỏ nếu quá trình đăng nhập gặp lỗi.
              if (auth?.error case final String authError)
                Padding(
                  padding: const EdgeInsets.only(bottom: 12),
                  child: NoticePanel(message: authError, error: true),
                ),
              // Logo thương hiệu SmartFit AI ở đầu trang.
              const BrandLogo(),
              const SizedBox(height: 16),
              // Khung hình minh họa trung tâm (tỷ lệ 1.08) gồm nhân vật vẽ bằng Canvas + 2 thẻ nổi ("Bền bỉ", "Cân bằng").
              AspectRatio(
                aspectRatio: 1.08,
                child: Stack(
                  alignment: Alignment.center,
                  children: [
                    Positioned.fill(
                      child: CustomPaint(painter: _WelcomeIllustration()),
                    ),
                    Positioned(
                      left: 0,
                      top: 70,
                      child: _floating(
                        Icons.favorite_border,
                        'Bền bỉ',
                        'Mỗi ngày',
                      ),
                    ),
                    Positioned(
                      right: 0,
                      bottom: 34,
                      child: _floating(
                        Icons.local_fire_department_outlined,
                        'Cân bằng',
                        'Dinh dưỡng',
                      ),
                    ),
                  ],
                ),
              ),
              // Tiêu đề chính với 2 màu chữ (đen + xanh thương hiệu).
              Text.rich(
                TextSpan(
                  text: 'Khoẻ hơn mỗi ngày,\n',
                  style: AppTextStyles.h1.copyWith(fontSize: 34),
                  children: [
                    const TextSpan(
                      text: 'theo cách của bạn.',
                      style: TextStyle(color: AppColors.primary),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 14),
              Text(
                'Kế hoạch ăn uống và tập luyện thích ứng, vừa túi tiền và dành riêng cho bạn.',
                style: AppTextStyles.bodyLarge.copyWith(color: AppColors.muted),
              ),
              const SizedBox(height: 20),
              // Chia 2 giao diện theo trạng thái đăng nhập:
              // - Nếu ĐÃ đăng nhập (`user != null`): hiện thẻ tên/email, nút Đăng xuất và nút Mở Dashboard.
              // - Nếu CHƯA đăng nhập (`else`): hiện nút Bắt đầu ngay, nút Đăng nhập và nút Dùng chế độ khách.
              if (user != null) ...[
                SurfacePanel(
                  child: Row(
                    children: [
                      const ToneIcon(icon: Icons.verified_user_outlined),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(user.name, style: AppTextStyles.h4),
                            Text(user.email, style: AppTextStyles.bodySmall),
                          ],
                        ),
                      ),
                      TextButton(
                        onPressed: isBusy ? null : () => auth?.signOut(),
                        child: const Text('Đăng xuất'),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 14),
                GradientButton(
                  label: (plans?.hasPlan ?? false)
                      ? 'Mở Dashboard'
                      : 'Tiếp tục thiết lập hồ sơ',
                  icon: Icons.arrow_forward,
                  onPressed: () => Navigator.pushNamed(
                    context,
                    (plans?.hasPlan ?? false)
                        ? AppRoutes.home
                        : AppRoutes.onboardingBasicInfo,
                  ),
                ),
              ] else ...[
                // Nút chính: đi tới màn hình nhập thông tin cơ thể (Onboarding).
                GradientButton(
                  key: const Key('welcome-start-button'),
                  label: 'Bắt đầu ngay',
                  icon: Icons.arrow_forward,
                  onPressed: isBusy
                      ? null
                      : () => Navigator.pushNamed(
                          context,
                          AppRoutes.onboardingBasicInfo,
                        ),
                ),
                const SizedBox(height: 12),
                // Nút Đăng nhập: mở AuthSheet và đồng bộ dữ liệu từ server khi xong.
                OutlinedButton(
                  key: const Key('welcome-signin-button'),
                  onPressed: isBusy ? null : () => _handleSignIn(context),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      if (isBusy) ...[
                        const SizedBox(
                          width: 18,
                          height: 18,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        ),
                        const SizedBox(width: 10),
                      ] else ...[
                        const Icon(Icons.login),
                        const SizedBox(width: 8),
                      ],
                      Flexible(
                        child: Text(
                          isBusy ? 'Đang đăng nhập…' : 'Đăng nhập',
                          textAlign: TextAlign.center,
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 8),
                // Nút bỏ qua đăng nhập để trải nghiệm ngay ở chế độ khách.
                TextButton(
                  key: const Key('welcome-skip-button'),
                  onPressed: isBusy
                      ? null
                      : () => Navigator.pushNamed(
                          context,
                          AppRoutes.onboardingBasicInfo,
                        ),
                  child: const Text('Bỏ qua đăng nhập, dùng chế độ khách'),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }

  // Hàm dựng thẻ nhỏ nổi (badge) có đổ bóng ở 2 bên hình minh họa.
  Widget _floating(IconData icon, String title, String subtitle) => Container(
    padding: const EdgeInsets.all(12),
    decoration: BoxDecoration(
      color: Colors.white,
      borderRadius: BorderRadius.circular(18),
      boxShadow: [
        BoxShadow(
          color: AppColors.primary.withValues(alpha: .07),
          blurRadius: 24,
          offset: const Offset(0, 8),
        ),
      ],
    ),
    child: Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Icon(icon, color: AppColors.primary, size: 20),
        const SizedBox(width: 10),
        Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(title, style: AppTextStyles.label.copyWith(fontSize: 12)),
            Text(
              subtitle,
              style: AppTextStyles.bodySmall.copyWith(fontSize: 10),
            ),
          ],
        ),
      ],
    ),
  );
}

/// Lớp vẽ hình minh họa nhân vật tập luyện bằng Canvas thuần của Flutter (không cần file ảnh PNG/SVG ngoài).
class _WelcomeIllustration extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    canvas.save();
    canvas.scale(size.width / 340, size.height / 320);
    final fill = Paint();
    canvas.drawCircle(
      const Offset(170, 160),
      143,
      fill..color = AppColors.primary.withValues(alpha: .05),
    );
    canvas.drawCircle(
      const Offset(170, 160),
      120,
      fill..color = AppColors.greenTint,
    );
    canvas.drawCircle(
      const Offset(170, 160),
      143,
      Paint()
        ..color = AppColors.greenLight.withValues(alpha: .3)
        ..style = PaintingStyle.stroke,
    );
    canvas.drawCircle(
      const Offset(170, 160),
      98,
      Paint()
        ..color = AppColors.greenLight.withValues(alpha: .2)
        ..style = PaintingStyle.stroke,
    );
    canvas.drawOval(
      const Rect.fromLTWH(83, 283, 174, 13),
      fill..color = AppColors.primary.withValues(alpha: .13),
    );
    canvas.drawRRect(
      RRect.fromRectAndRadius(
        const Rect.fromLTWH(146, 60, 45, 53),
        const Radius.circular(24),
      ),
      fill..color = const Color(0xFF2B2B34),
    );
    canvas.drawOval(
      const Rect.fromLTWH(152, 66, 42, 49),
      fill..color = const Color(0xFFF2B68D),
    );
    canvas.drawRRect(
      RRect.fromRectAndRadius(
        const Rect.fromLTWH(132, 108, 77, 108),
        const Radius.circular(30),
      ),
      fill..color = AppColors.primary,
    );
    final stroke = Paint()
      ..color = const Color(0xFFF2B68D)
      ..strokeWidth = 21
      ..strokeCap = StrokeCap.round;
    canvas.drawLine(const Offset(131, 128), const Offset(77, 193), stroke);
    canvas.drawLine(const Offset(211, 128), const Offset(272, 184), stroke);
    stroke
      ..color = const Color(0xFF28344A)
      ..strokeWidth = 27;
    canvas.drawLine(const Offset(154, 214), const Offset(136, 295), stroke);
    canvas.drawLine(const Offset(186, 214), const Offset(204, 295), stroke);
    canvas.drawLine(
      const Offset(149, 139),
      const Offset(190, 133),
      Paint()
        ..color = const Color(0xFFBBF7D0)
        ..strokeWidth = 7
        ..strokeCap = StrokeCap.round,
    );
    canvas.restore();
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}

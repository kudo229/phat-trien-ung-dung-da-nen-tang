// Thư viện giao diện Material của Flutter và Provider để đọc/lắng nghe PlanProvider.
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

// Hằng số đường dẫn màn hình, bộ ước tính giá tiền món ăn, Provider kế hoạch, lớp lỗi API và bộ màu/kiểu chữ.
import '../core/constants/routes.dart';
import '../models/cost_estimator.dart';
import '../providers/plan_provider.dart';
import '../services/api_exception.dart';
import '../core/theme/app_colors.dart';
import '../core/theme/app_text_styles.dart';
import 'ui_kit.dart';

/// BottomSheet Đổi món ăn / Đổi bài tập.
/// Máy chủ là nơi quyết định món/bài thay thế (và chạy chứng chỉ thực phẩm); app không tự bịa danh sách hay ID.
class SwapAction extends StatefulWidget {
  const SwapAction({super.key, required this.id, required this.meal});
  final String id; // Mã món (vd: 'm1_2') hoặc mã bài tập (vd: 'e1_1') cần đổi.
  final bool meal; // true = đang đổi món ăn; false = đang đổi bài tập.
  @override
  State<SwapAction> createState() => _SwapActionState();
}

class _SwapActionState extends State<SwapAction> {
  String? _error; // Lưu thông báo lỗi tiếng Việt nếu đổi thất bại.
  bool _outdated = false; // true nếu server trả 409 (hồ sơ đã đổi calo, phải tạo plan mới).
  bool _pending = false; // true khi đang chờ API xử lý đổi (khóa các nút bấm).
  MealCostTier _selectedTier = MealCostTier.standard; // Tầm giá đang chọn để đổi món (mặc định: Tiêu chuẩn).
  bool _tierInitialized = false; // Đánh dấu đã tự động chọn sẵn tầm giá theo món hiện tại chưa.

  // Hàm chạy khi người dùng bấm nút "Xác nhận đổi" (hoặc "Thử lại").
  Future<void> _swap() async {
    final plans = context.read<PlanProvider>(); // Đọc PlanProvider (không lắng nghe vẽ lại).
    if (_pending || plans.busy) return; // Tránh bấm đúp gửi 2 request cùng lúc.
    setState(() {
      _pending = true; // Bật vòng xoay loading và khóa nút.
      _error = null; // Xóa thông báo lỗi cũ.
      _outdated = false;
    });
    try {
      if (widget.meal) {
        // Nếu là đổi món ăn: gọi PlanProvider.swapMeal kèm mã tầm giá ('budget' | 'standard' | 'premium').
        await plans.swapMeal(widget.id, costTier: _selectedTier.code);
      } else {
        // Nếu là đổi bài tập: gọi PlanProvider.swapExercise.
        await plans.swapExercise(widget.id);
      }
      if (!mounted) return; // Kiểm tra widget còn trên màn hình không trước khi dùng context.
      // Hiện thanh thông báo thành công (SnackBar) ở đáy màn hình.
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            widget.meal
                ? 'Đã đổi món (${_selectedTier.label}) và cập nhật danh sách đi chợ.'
                : 'Đã cập nhật bài tập.',
          ),
        ),
      );
      Navigator.pop(context); // Đóng BottomSheet sau khi đổi thành công.
    } on ApiException catch (error) {
      // Lỗi từ server/mạng: hiển thị câu tiếng Việt của ApiException; nếu là 409 thì bật nút Tạo kế hoạch mới.
      if (mounted) {
        setState(() {
          _error = error.message;
          _outdated = error is PlanOutdatedException;
        });
      }
    } catch (_) {
      // Lỗi không mong đợi khác: báo câu thông báo an toàn chung.
      if (mounted) {
        setState(() => _error = 'Không thể lưu thay đổi. Vui lòng thử lại.');
      }
    } finally {
      // Luôn tắt trạng thái chờ _pending dù thành công hay thất bại.
      if (mounted) setState(() => _pending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final plans = context.watch<PlanProvider>(); // Lắng nghe thay đổi từ PlanProvider.
    final busy = plans.busy || _pending; // Trạng thái bận chung.
    // Tìm món ăn hiện tại theo widget.id trong toàn bộ 3 ngày của kế hoạch.
    final meals = plans.plan?.days
        .expand((d) => d.meals)
        .where((m) => m.mealId == widget.id);
    // Tìm bài tập hiện tại theo widget.id trong toàn bộ 3 ngày.
    final exercises = plans.plan?.days
        .expand((d) => d.workout.exercises)
        .where((e) => e.exerciseId == widget.id);
    final currentMeal = meals == null || meals.isEmpty ? null : meals.first;
    // Tính giá tiền ước tính của món hiện tại để hiển thị và gợi ý tầm giá mặc định.
    final currentCost = currentMeal != null ? estimateMealCost(currentMeal) : null;
    if (widget.meal && !_tierInitialized && currentCost != null) {
      _selectedTier = currentCost.tier; // Lần đầu mở sheet: tự chọn sẵn chip tầm giá khớp với món hiện tại.
      _tierInitialized = true;
    }
    final currentExercise = exercises == null || exercises.isEmpty
        ? null
        : exercises.first;
    final title = widget.meal ? currentMeal?.name : currentExercise?.name;
    return ConstrainedBox(
      constraints: BoxConstraints(
        maxHeight: MediaQuery.sizeOf(context).height * .88, // Giới hạn chiều cao sheet tối đa 88% màn hình.
      ),
      child: SingleChildScrollView(
        padding: EdgeInsets.fromLTRB(
          20,
          10,
          20,
          16 + MediaQuery.viewInsetsOf(context).bottom,
        ),
        child: SafeArea(
          top: false,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // Thanh kéo nhỏ ở đầu BottomSheet.
              Center(
                child: Container(
                  width: 40,
                  height: 4,
                  decoration: BoxDecoration(
                    color: AppColors.border,
                    borderRadius: BorderRadius.circular(4),
                  ),
                ),
              ),
              const SizedBox(height: 14),
              // Tiêu đề: "Đổi món ăn" hoặc "Đổi bài tập".
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const ToneIcon(icon: Icons.auto_awesome),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          widget.meal ? 'Đổi món ăn' : 'Đổi bài tập',
                          style: AppTextStyles.h2,
                        ),
                        const SizedBox(height: 4),
                        Text(
                          widget.meal
                              ? 'Món ăn phù hợp với hồ sơ và mục tiêu của bạn.'
                              : 'Động tác thay thế theo hồ sơ của kế hoạch.',
                          style: AppTextStyles.bodyMedium.copyWith(
                            color: AppColors.muted,
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 14),
              // Thẻ hiển thị món ăn / bài tập HIỆN TẠI (tên, calo, khẩu phần, giá ước tính).
              SurfacePanel(
                color: AppColors.panel,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'HIỆN TẠI',
                      style: AppTextStyles.bodySmall.copyWith(
                        fontSize: 10,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      title ?? 'Không tìm thấy nội dung trong kế hoạch.',
                      style: AppTextStyles.label,
                    ),
                    if (currentMeal != null)
                      Wrap(
                        spacing: 8,
                        runSpacing: 2,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: [
                          Text(
                            '${currentMeal.calories} kcal · ${currentMeal.portion}',
                            style: AppTextStyles.bodySmall,
                          ),
                          if (currentCost != null)
                            Text(
                              '· 💰 ~${currentCost.formattedApprox}',
                              style: AppTextStyles.bodySmall.copyWith(
                                color: currentCost.tier.color,
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                        ],
                      ),
                    if (currentExercise != null)
                      Text(
                        '${currentExercise.sets} hiệp · ${currentExercise.repsOrDuration}',
                        style: AppTextStyles.bodySmall,
                      ),
                  ],
                ),
              ),
              // Nếu đang đổi món ăn: hiện 3 nút chọn Tầm giá (Tiết kiệm / Tiêu chuẩn / Cao cấp).
              if (widget.meal) ...[
                const SizedBox(height: 12),
                Text(
                  'CHỌN TẦM GIÁ THAY THẾ',
                  style: AppTextStyles.bodySmall.copyWith(
                    fontSize: 10,
                    fontWeight: FontWeight.w800,
                    color: AppColors.muted,
                    letterSpacing: .5,
                  ),
                ),
                const SizedBox(height: 6),
                Wrap(
                  spacing: 6,
                  runSpacing: 6,
                  children: [
                    // Duyệt qua 3 mức giá của enum MealCostTier để vẽ 3 thẻ chip lựa chọn.
                    for (final tier in MealCostTier.values)
                      InkWell(
                        borderRadius: BorderRadius.circular(8),
                        onTap: busy
                            ? null
                            : () => setState(() => _selectedTier = tier), // Cập nhật tầm giá đang chọn.
                        child: Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 9,
                            vertical: 5,
                          ),
                          decoration: BoxDecoration(
                            color: _selectedTier == tier
                                ? tier.color.withValues(alpha: .12)
                                : AppColors.panel,
                            borderRadius: BorderRadius.circular(8),
                            border: Border.all(
                              color: _selectedTier == tier
                                  ? tier.color
                                  : AppColors.border,
                            ),
                          ),
                          child: Text(
                            '${tier.label} (${tier.rangeLabel})',
                            style: AppTextStyles.bodySmall.copyWith(
                              fontSize: 11,
                              fontWeight: _selectedTier == tier
                                  ? FontWeight.w700
                                  : FontWeight.w500,
                              color: _selectedTier == tier
                                  ? tier.color
                                  : AppColors.ink,
                            ),
                          ),
                        ),
                      ),
                  ],
                ),
              ],
              const SizedBox(height: 12),
              // Hiện thông báo lỗi màu đỏ (nếu có) hoặc hướng dẫn xanh.
              if (_error != null)
                NoticePanel(message: _error!, error: !_outdated)
              else
                const NoticePanel(
                  message: 'Máy chủ chọn phương án phù hợp với hồ sơ của kế hoạch. Kết quả sẽ được cập nhật sau khi bạn xác nhận.',
                  success: true,
                  icon: Icons.swap_horiz,
                ),
              // Vòng quay loading khi đang chờ server trả món mới.
              if (busy)
                const Padding(
                  padding: EdgeInsets.all(16),
                  child: Center(child: CircularProgressIndicator()),
                ),
              // Nếu plan cũ không khớp hồ sơ (lỗi 409): hiện nút chuyển qua tạo kế hoạch mới.
              if (_outdated)
                Padding(
                  padding: const EdgeInsets.only(top: 12),
                  child: GradientButton(
                    onPressed: busy
                        ? null
                        : () {
                            final navigator = Navigator.of(context);
                            navigator.pop();
                            navigator.pushNamed(AppRoutes.onboardingBasicInfo);
                          },
                    label: 'Tạo kế hoạch mới',
                  ),
                ),
              const SizedBox(height: 18),
              // Nút bấm chính gọi hàm _swap() ở trên.
              GradientButton(
                onPressed: busy || _outdated || title == null ? null : _swap,
                label: _error == null ? 'Xác nhận đổi' : 'Thử lại',
                icon: Icons.swap_horiz,
              ),
              const SizedBox(height: 10),
              // Nút Đóng sheet.
              SizedBox(
                width: double.infinity,
                child: OutlinedButton(
                  onPressed: busy ? null : () => Navigator.pop(context),
                  child: const Text('Đóng'),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

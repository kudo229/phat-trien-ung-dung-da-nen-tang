import 'package:flutter_test/flutter_test.dart';
import 'package:my_ai_app/models/api/account.dart';
import 'package:my_ai_app/models/api/codes.dart';
import 'package:my_ai_app/models/api/json_read.dart';
import 'package:my_ai_app/models/api/meal_plan.dart';
import 'package:my_ai_app/models/api/profile.dart';

import '../fixture_loader.dart';

// Vòng tròn fromJson → toJson phải ra đúng JSON server đã gửi: đổi món và feedback gửi nguyên plan lên,
// server kiểm từng ID và con số (BRD 6.4, #24). Fixture lệch với backend → test backend
// contract-fixtures.e2e-spec.ts đỏ trước.
void main() {
  test('Groq source survives parsing and persistence', () {
    final json = loadFixture('generate_plan')..['source'] = 'groq';
    final plan = MealPlan.fromJson(json);
    expect(plan.source, PlanSource.groq);
    expect(plan.toJson(), equals(json));
  });
  group('vòng tròn JSON với fixture của backend', () {
    for (final name in ['generate_plan', 'meals_swap', 'exercises_swap']) {
      test('$name giữ nguyên từng trường và từng con số', () {
        final json = loadFixture(name);
        final plan = name == 'generate_plan' ? json : json['plan'] as Json;
        expect(MealPlan.fromJson(plan).toJson(), equals(plan));
      });
    }

    for (final name in ['feedback', 'feedback_danger']) {
      test('$name giữ nguyên plan và safety_warning', () {
        final json = loadFixture(name);
        expect(FeedbackResult.fromJson(json).toJson(), equals(json));
      });
    }

    test('profile gửi đi đúng request của backend', () {
      final json = loadFixture('profile');
      expect(Profile.fromJson(json).toJson(), equals(json));
    });

    test('hồ sơ lưu trước v2.6.0 (không có pregnant_or_breastfeeding) vẫn đọc được', () {
      final json = loadFixture('profile')..remove('pregnant_or_breastfeeding');
      expect(Profile.fromJson(json).pregnantOrBreastfeeding, isFalse);
      expect(() => Profile.fromJson({...loadFixture('profile'), 'pregnant_or_breastfeeding': 'có'}), throwsFormatException);
    });

    test('auth_login, history, health', () {
      final auth = loadFixture('auth_login');
      expect(AuthResult.fromJson(auth).toJson(), equals(auth));
      final history = loadFixture('history');
      expect({'plans': planSummariesFromJson(history).map((plan) => plan.toJson()).toList()}, equals(history));
      final health = loadFixture('health');
      expect(HealthStatus.fromJson(health).toJson(), equals(health));
    });
  });

  test('giữ đúng kiểu số: macro thập phân vẫn thập phân, calo nguyên vẫn nguyên', () {
    // Món nào có đạm lẻ tuỳ thực đơn mẫu, nên tìm trong cả plan thay vì cố định món đầu tiên.
    final meals = MealPlan.fromJson(loadFixture('generate_plan')).days.expand((day) => day.meals).toList();
    expect(meals.map((meal) => meal.calories), everyElement(isA<int>()));
    final decimal = meals.firstWhere((meal) => meal.proteinG is double);
    expect(decimal.toJson()['protein_g'], same(decimal.proteinG));
  });

  group('JSON sai hợp đồng → FormatException nêu rõ trường', () {
    test('mã lạ', () {
      final json = loadFixture('generate_plan');
      final day = (json['days'] as List).first as Json;
      day['meals'] = [
        {...(day['meals'] as List).first as Json, 'meal_type': 'Bữa sáng'},
        ...(day['meals'] as List).skip(1),
      ];
      expect(() => MealPlan.fromJson(json), throwsA(isA<FormatException>().having((e) => e.message, 'message', contains('meal_type'))));
    });

    test('thiếu trường', () {
      final json = loadFixture('generate_plan')..remove('daily_target');
      expect(() => MealPlan.fromJson(json), throwsA(isA<FormatException>().having((e) => e.message, 'message', contains('daily_target'))));
    });

    test('sai kiểu', () {
      final json = loadFixture('generate_plan')..['plan_id'] = 123;
      expect(() => MealPlan.fromJson(json), throwsFormatException);
    });
  });

  test('FeedbackAnswers gửi đúng mã của BRD 6.4', () {
    const answers = FeedbackAnswers(
      dayNumber: 1,
      intensity: Intensity.hard,
      bodyStates: {BodyState.sore, BodyState.jointPain},
      eating: Eating.onPlan,
    );
    expect(answers.toJson(), {
      'day_number': 1,
      'intensity': 'hard',
      'body_states': ['sore', 'joint_pain'],
      'eating': 'on_plan',
    });
  });

  test('FoodCertificate trong Meal giữ nguyên vòng tròn fromJson -> toJson', () {
    final json = loadFixture('generate_plan');
    final days = json['days'] as List;
    final firstMeal = (days.first as Json)['meals'] as List;
    (firstMeal.first as Json)['food_certificate'] = {
      'code': 'VSATTP-VN-001',
      'issuer': 'Viện Dinh dưỡng Quốc gia & Cục An toàn thực phẩm (VSATTP)',
      'standard': 'QCVN Dinh dưỡng & An toàn thực phẩm Việt Nam (VietGAP)',
      'status': 'verified',
      'verified_ingredients': ['Gạo tẻ', 'Ức gà'],
      'note': 'Đạt chuẩn thực phẩm sạch.',
    };
    final plan = MealPlan.fromJson(json);
    expect(plan.days.first.meals.first.foodCertificate?.code, 'VSATTP-VN-001');
    expect(plan.toJson(), equals(json));
  });
}

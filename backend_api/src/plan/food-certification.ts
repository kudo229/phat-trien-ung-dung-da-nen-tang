import { ApiProperty } from '@nestjs/swagger';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ArrayMinSize,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsString,
  MaxLength,
} from 'class-validator';
import type { DayContentDto, MealContentDto } from './dto/plan-content.dto.js';
import type { PlanValidationIssue } from './plan-diagnostics.js';
import { MACRO_CALORIE_TOLERANCE } from './plan-validation.js';
import { normalizeKey } from './text.util.js';

interface CertifiedFoodEntry {
  name: string;
  code: string;
  category: string;
}

interface FoodCertificateRegistry {
  issuer: string;
  standard: string;
  certified_foods: CertifiedFoodEntry[];
  certified_ingredients: string[];
  banned_or_unsafe_terms: string[];
}

// Đường dẫn tới file JSON chứa bộ danh mục món ăn, nguyên liệu sạch và chất cấm của Việt Nam.
const REGISTRY_PATH = fileURLToPath(
  new URL('./data/food-certificates.json', import.meta.url),
);
// Đọc và nạp danh mục chứng chỉ 1 lần duy nhất lúc server khởi động để kiểm tra cực nhanh.
const REGISTRY: FoodCertificateRegistry = JSON.parse(
  readFileSync(REGISTRY_PATH, 'utf-8'),
) as FoodCertificateRegistry;

// Tạo Map tra cứu nhanh món ăn chuẩn theo tên đã bỏ dấu tiếng Việt.
const CERTIFIED_FOOD_BY_KEY = new Map(
  REGISTRY.certified_foods.map((entry) => [normalizeKey(entry.name), entry]),
);

// Chuẩn hóa toàn bộ danh sách nguyên liệu sạch và từ khóa cấm về chữ thường không dấu.
const CERTIFIED_INGREDIENT_KEYS = REGISTRY.certified_ingredients.map((name) =>
  normalizeKey(name),
);

const BANNED_TERM_KEYS = REGISTRY.banned_or_unsafe_terms.map((term) =>
  normalizeKey(term),
);

// DTO chứng chỉ thực phẩm gắn kèm mỗi món ăn đã vượt qua bước kiểm định.
export class FoodCertificateDto {
  @ApiProperty({ example: 'VSATTP-VN-001' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  code: string;

  @ApiProperty({
    example: 'Viện Dinh dưỡng Quốc gia & Cục An toàn thực phẩm (VSATTP)',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  issuer: string;

  @ApiProperty({
    example: 'QCVN Dinh dưỡng & An toàn thực phẩm Việt Nam (VietGAP)',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  standard: string;

  @ApiProperty({ enum: ['verified'], example: 'verified' })
  @IsIn(['verified'])
  status: 'verified';

  @ApiProperty({ type: [String], example: ['Gạo tẻ', 'Ức gà', 'Rau cải ngọt'] })
  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  verified_ingredients: string[];

  @ApiProperty({
    example: 'Đạt chứng chỉ thành phần thực phẩm sạch và cân đối dinh dưỡng.',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(240)
  note: string;
}

export interface FoodCertificateVerificationResult {
  passed: boolean;
  certificate?: FoodCertificateDto;
  reasons: string[];
  failedIngredients: string[];
}

// Kiểm tra xem cụm từ `phraseKey` có xuất hiện nguyên vẹn (theo ranh giới từ) trong `haystackKey` không.
function containsWholePhrase(haystackKey: string, phraseKey: string): boolean {
  if (!haystackKey || !phraseKey) return false;
  return ` ${haystackKey} `.includes(` ${phraseKey} `);
}

// Tìm xem tên món hoặc tên nguyên liệu có dính từ khóa chất cấm / thực phẩm không an toàn không.
function findBannedTerm(text: string): string | null {
  const key = normalizeKey(text);
  for (const term of BANNED_TERM_KEYS) {
    if (containsWholePhrase(key, term)) return term;
  }
  return null;
}

// Kiểm tra 1 nguyên liệu có đạt chuẩn thực phẩm sạch không:
// không rỗng, không dính chất cấm, và khớp danh mục nguyên liệu Việt Nam đã kiểm định.
function isCertifiedIngredient(ingredientName: string): boolean {
  const key = normalizeKey(ingredientName);
  if (!key) return false;
  if (findBannedTerm(ingredientName) !== null) return false;
  return CERTIFIED_INGREDIENT_KEYS.some(
    (certKey) => key === certKey || containsWholePhrase(key, certKey),
  );
}

// Sinh mã chứng chỉ thực phẩm:
// - Nếu món có sẵn trong certified_foods -> dùng mã VSATTP-VN-xxx.
// - Nếu là món mới do AI ghép từ nguyên liệu sạch -> sinh mã VDD-VN-xxxxxx (hash 6 ký tự).
function buildCertificateCode(
  mealName: string,
  verifiedIngredients: string[],
): string {
  const known = CERTIFIED_FOOD_BY_KEY.get(normalizeKey(mealName));
  if (known) return known.code;
  const digest = createHash('sha256')
    .update(
      `${normalizeKey(mealName)}|${verifiedIngredients.map(normalizeKey).sort().join(',')}`,
    )
    .digest('hex')
    .slice(0, 6)
    .toUpperCase();
  return `VDD-VN-${digest}`;
}

/**
 * Kiểm tra một món ăn (từ Groq/Gemini hoặc kho mẫu) qua bộ Chứng chỉ thực phẩm Việt Nam:
 * 1. Không chứa chất cấm / thành phần mất an toàn thực phẩm.
 * 2. Toàn bộ thành phần nguyên liệu phải thuộc danh mục thực phẩm sạch đã kiểm định.
 * 3. Cân đối dinh dưỡng hợp lệ (calo và 4P + 4C + 9F trong ngưỡng chuẩn).
 * Chỉ khi PASS toàn bộ mới cấp FoodCertificateDto và cho phép trả món về.
 */
export function verifyMealCertificate(
  meal: MealContentDto,
): FoodCertificateVerificationResult {
  const reasons: string[] = [];
  const failedIngredients: string[] = [];

  if (!meal.name?.trim()) {
    reasons.push('Thiếu tên món ăn để kiểm định chứng chỉ.');
  }
  const bannedInName = findBannedTerm(meal.name ?? '');
  if (bannedInName) {
    reasons.push(`Tên món chứa thành phần không đạt chuẩn an toàn (${bannedInName}).`);
  }

  if (!Array.isArray(meal.ingredients) || meal.ingredients.length === 0) {
    reasons.push('Món ăn không có danh sách thành phần nguyên liệu để cấp chứng chỉ.');
  }

  const verifiedIngredients: string[] = [];
  for (const ing of meal.ingredients ?? []) {
    const ingName = ing.name?.trim() ?? '';
    if (!ingName || typeof ing.amount !== 'number' || ing.amount <= 0) {
      failedIngredients.push(ingName || '(trống)');
      continue;
    }
    if (!isCertifiedIngredient(ingName)) {
      failedIngredients.push(ingName);
      continue;
    }
    verifiedIngredients.push(ingName);
  }

  if (failedIngredients.length > 0) {
    reasons.push(
      `Thành phần chưa đạt chứng chỉ thực phẩm: ${failedIngredients.join(', ')}.`,
    );
  }

  const macroCalories =
    4 * meal.protein_g + 4 * meal.carbs_g + 9 * meal.fat_g;
  if (
    !Number.isFinite(meal.calories) ||
    meal.calories < 100 ||
    meal.calories > 2000
  ) {
    reasons.push('Mức năng lượng (calo) của món không đạt ngưỡng kiểm định dinh dưỡng.');
  } else if (
    Math.abs(meal.calories - macroCalories) >
    MACRO_CALORIE_TOLERANCE * meal.calories
  ) {
    reasons.push('Tỷ lệ Protein/Carbs/Fat không khớp với tổng calo công bố.');
  }

  if (reasons.length > 0) {
    return {
      passed: false,
      reasons,
      failedIngredients,
    };
  }

  const known = CERTIFIED_FOOD_BY_KEY.get(normalizeKey(meal.name));
  const code = buildCertificateCode(meal.name, verifiedIngredients);
  const note = known
    ? `Đạt chuẩn "${known.category}" — toàn bộ ${verifiedIngredients.length} thành phần đã được kiểm định.`
    : `Đã kiểm định thành phần thực phẩm sạch (${verifiedIngredients.length}/${verifiedIngredients.length} nguyên liệu đạt chuẩn).`;

  const certificate: FoodCertificateDto = {
    code,
    issuer: REGISTRY.issuer,
    standard: REGISTRY.standard,
    status: 'verified',
    verified_ingredients: verifiedIngredients,
    note,
  };

  return {
    passed: true,
    certificate,
    reasons: [],
    failedIngredients: [],
  };
}

/** Kiểm tra chứng chỉ thực phẩm cho toàn bộ các bữa ăn trong danh sách ngày (dùng cho vòng lặp AI). */
export function findFoodCertificateIssues(
  days: readonly DayContentDto[],
): PlanValidationIssue[] {
  const issues: PlanValidationIssue[] = [];
  days.forEach((day, dayIndex) => {
    day.meals.forEach((meal, mealIndex) => {
      const result = verifyMealCertificate(meal);
      if (!result.passed) {
        issues.push({
          validator: 'plan-rules',
          kind: 'safety',
          code: 'FOOD_CERTIFICATE_FAILED',
          path: `days[${dayIndex}].meals[${mealIndex}]`,
        });
      }
    });
  });
  return issues;
}

/** Gắn chứng chỉ thực phẩm lên món ăn sau khi đã vượt qua vòng kiểm định. */
export function attachFoodCertificate<T extends MealContentDto>(
  meal: T,
): T & { food_certificate: FoodCertificateDto } {
  const result = verifyMealCertificate(meal);
  if (!result.passed || !result.certificate) {
    throw new Error(
      `Món "${meal.name}" chưa đạt chứng chỉ thực phẩm: ${result.reasons.join('; ')}`,
    );
  }
  return {
    ...meal,
    food_certificate: result.certificate,
  };
}

/**
 * Gắn chứng chỉ an toàn cho assemblePlan:
 * - Nếu món đạt kiểm định thì gắn food_certificate.
 * - Nếu món thuộc kế hoạch cũ của người dùng tạo trước khi bật tính năng chứng chỉ (lúc rebuildPlan),
 *   không ném lỗi 500 làm sập API đổi món/feedback.
 */
export function tryAttachFoodCertificate<T extends MealContentDto>(meal: T): T {
  const result = verifyMealCertificate(meal);
  if (!result.passed || !result.certificate) {
    return meal;
  }
  return {
    ...meal,
    food_certificate: result.certificate,
  };
}

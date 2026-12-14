import { ConfigService } from '@nestjs/config';
import {
  firstPick,
  geminiAnswering,
  geminiOff,
  makeProfile,
  samplePlan,
} from '../../test/plan-fixtures.js';
import { MealSwapService } from './adjust/meal-swap.service.js';
import { MealType } from './enums/meal-type.enum.js';
import { IngredientCategory, IngredientUnit } from './enums/ingredient.enum.js';
import {
  findFoodCertificateIssues,
  verifyMealCertificate,
} from './food-certification.js';
import { GroqPlanService } from './groq-plan.service.js';
import { PlanService } from './plan.service.js';

function makeValidMeal(overrides: Record<string, unknown> = {}) {
  return {
    meal_type: MealType.LUNCH,
    name: 'Cơm trắng, ức gà xào nấm, canh cải ngọt',
    portion: '1 phần',
    calories: 560,
    protein_g: 42,
    carbs_g: 68,
    fat_g: 13,
    ingredients: [
      { name: 'Gạo tẻ', amount: 100, unit: IngredientUnit.G, category: IngredientCategory.PANTRY },
      { name: 'Ức gà', amount: 150, unit: IngredientUnit.G, category: IngredientCategory.PROTEIN },
      { name: 'Rau cải ngọt', amount: 120, unit: IngredientUnit.G, category: IngredientCategory.PRODUCE },
    ],
    ...overrides,
  };
}

function groqService() {
  return new GroqPlanService({
    get: (key: string) =>
      ({
        PLAN_AI_PROVIDER: 'groq',
        GROQ_API_KEY: 'test-key',
        GROQ_TIMEOUT_MS: '5000',
        GROQ_TOTAL_TIMEOUT_MS: '15000',
      })[key],
  } as unknown as ConfigService);
}

describe('Food Certificate verification & AI loop', () => {
  afterEach(() => vi.restoreAllMocks());

  it('cấp chứng chỉ VSATTP-VN cho món chuẩn trong danh mục Việt Nam', () => {
    const res = verifyMealCertificate(makeValidMeal());
    expect(res.passed).toBe(true);
    expect(res.certificate).toMatchObject({
      code: 'VSATTP-VN-002',
      status: 'verified',
      verified_ingredients: ['Gạo tẻ', 'Ức gà', 'Rau cải ngọt'],
    });
  });

  it('cấp chứng chỉ VDD-VN theo thành phần cho món AI sáng tạo đạt chuẩn', () => {
    const res = verifyMealCertificate(
      makeValidMeal({ name: 'Cơm gà xào rau cải kiểu mới' }),
    );
    expect(res.passed).toBe(true);
    expect(res.certificate?.code).toMatch(/^VDD-VN-[A-F0-9]{6}$/);
    expect(res.certificate?.status).toBe('verified');
  });

  it('từ chối món chứa thành phần cấm hoặc mất an toàn thực phẩm', () => {
    const res = verifyMealCertificate(
      makeValidMeal({
        name: 'Bún chả có hàn the',
        ingredients: [
          { name: 'Bún tươi', amount: 150, unit: IngredientUnit.G, category: IngredientCategory.PANTRY },
          { name: 'Hàn the', amount: 5, unit: IngredientUnit.G, category: IngredientCategory.PANTRY },
        ],
      }),
    );
    expect(res.passed).toBe(false);
    expect(res.reasons.join(' ')).toMatch(/không đạt chuẩn an toàn|chưa đạt chứng chỉ/i);
  });

  it('từ chối món có thành phần lạ chưa được kiểm định trong danh mục', () => {
    const res = verifyMealCertificate(
      makeValidMeal({
        name: 'Món thử nghiệm lạ',
        ingredients: [
          { name: 'Gạo tẻ', amount: 100, unit: IngredientUnit.G, category: IngredientCategory.PANTRY },
          { name: 'Bột phụ gia lạ XYZ', amount: 20, unit: IngredientUnit.G, category: IngredientCategory.PANTRY },
        ],
      }),
    );
    expect(res.passed).toBe(false);
    expect(res.failedIngredients).toContain('Bột phụ gia lạ XYZ');
    expect(findFoodCertificateIssues([{ meals: [makeValidMeal({
      name: 'Món thử nghiệm lạ',
      ingredients: [
        { name: 'Gạo tẻ', amount: 100, unit: IngredientUnit.G, category: IngredientCategory.PANTRY },
        { name: 'Bột phụ gia lạ XYZ', amount: 20, unit: IngredientUnit.G, category: IngredientCategory.PANTRY },
      ],
    })], workout: { title: 'Tập', duration_minutes: 20, exercises: [] } }])).toHaveLength(1);
  });

  it('lặp lại Groq API khi món lần 1 không pass chứng chỉ, lần 2 pass thì trả về kèm food_certificate', async () => {
    const good = { days: (await samplePlan()).days };
    const uncertified = structuredClone(good);
    uncertified.days[0].meals[1].ingredients.push({
      name: 'Chất tạo ngọt công nghiệp XYZ',
      amount: 10,
      unit: IngredientUnit.G,
      category: IngredientCategory.PANTRY,
    });

    const wire = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(uncertified) } }],
          }),
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(good) } }],
          }),
        ),
      );
    vi.stubGlobal('fetch', wire);

    const plan = await new PlanService(geminiOff, groqService()).generatePlan(makeProfile());
    expect(wire).toHaveBeenCalledTimes(2);
    expect(plan.source).toBe('groq');
    for (const day of plan.days) {
      for (const meal of day.meals) {
        expect(meal.food_certificate?.status).toBe('verified');
        expect(meal.food_certificate?.code).toBeTruthy();
      }
    }
    const secondPrompt = JSON.parse(wire.mock.calls[1][1].body).messages[0].content as string;
    expect(secondPrompt).toContain('FOOD_CERTIFICATE_FAILED');
  });

  it('vòng lặp đổi món (MealSwapService) từ chối món chưa đạt chứng chỉ và gọi AI chọn món khác đạt chuẩn', async () => {
    const plan = await samplePlan();
    const targetCalories = plan.days[0].meals[1].calories;
    const badSwap = makeValidMeal({
      name: 'Món phụ gia lạ',
      calories: targetCalories,
      protein_g: Math.round((targetCalories * 0.25) / 4),
      carbs_g: Math.round((targetCalories * 0.45) / 4),
      fat_g: Math.round((targetCalories * 0.3) / 9),
      ingredients: [
        { name: 'Phụ gia chưa kiểm định ABC', amount: 50, unit: IngredientUnit.G, category: IngredientCategory.PANTRY },
      ],
    });
    const goodSwap = makeValidMeal({
      name: 'Cơm cá hồi áp chảo, canh bí',
      calories: targetCalories,
      protein_g: Math.round((targetCalories * 0.25) / 4),
      carbs_g: Math.round((targetCalories * 0.45) / 4),
      fat_g: Math.round((targetCalories * 0.3) / 9),
      ingredients: [
        { name: 'Gạo tẻ', amount: 100, unit: IngredientUnit.G, category: IngredientCategory.PANTRY },
        { name: 'Cá hồi', amount: 120, unit: IngredientUnit.G, category: IngredientCategory.PROTEIN },
        { name: 'Bí xanh', amount: 150, unit: IngredientUnit.G, category: IngredientCategory.PRODUCE },
      ],
    });

    const { gemini, generateJson } = geminiAnswering(badSwap, goodSwap);
    const swapped = await new MealSwapService(gemini, firstPick).swap({
      profile: makeProfile(),
      plan,
      meal_id: 'm1_2',
    });

    expect(generateJson).toHaveBeenCalledTimes(2);
    expect(swapped.days[0].meals[1].name).toBe('Cơm cá hồi áp chảo, canh bí');
    expect(swapped.days[0].meals[1].food_certificate).toMatchObject({
      code: 'VSATTP-VN-031',
      status: 'verified',
    });
  });

  it('không ném lỗi 500 khi đổi món trên kế hoạch cũ có bữa khác chưa gắn chứng chỉ trước đó', async () => {
    const legacyPlan = await samplePlan();
    legacyPlan.days[2].meals[2].ingredients = [
      {
        name: 'Nguyên liệu món cũ trước cập nhật',
        amount: 100,
        unit: IngredientUnit.G,
        category: IngredientCategory.PANTRY,
      },
    ];
    delete legacyPlan.days[2].meals[2].food_certificate;

    const swapped = await new MealSwapService(geminiOff, firstPick).swap({
      profile: makeProfile(),
      plan: legacyPlan,
      meal_id: 'm1_2',
    });

    expect(swapped.days[0].meals[1].food_certificate?.status).toBe('verified');
  });
});

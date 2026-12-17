import { GoogleGenAI } from '@google/genai';
import type { DbChatMessage, DbTask, DbUser, ReportSummary, TxType } from './types.ts';

export const AI_MODEL = 'gemini-3.5-flash-lite';
const BACKUP_AI_MODEL = 'gemini-4-hydrogen';

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY sozlanmagan. AI funksiyasi uchun Secrets bo‘limida API kalitini kiriting.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

export function isAiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

function isTransientAiError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /\b(429|500|502|503|504)\b|high demand|rate limit|temporarily|overloaded|fetch failed|ECONNRESET|ETIMEDOUT/i.test(
    msg,
  );
}

async function createJsonInteraction<T>(params: {
  input: string;
  system_instruction: string;
  schema: Record<string, unknown>;
}): Promise<T> {
  const ai = getAiClient();
  const attempts: Array<{ model: string; delayMs: number }> = [
    { model: AI_MODEL, delayMs: 0 },
    { model: AI_MODEL, delayMs: 700 },
    { model: BACKUP_AI_MODEL, delayMs: 400 },
  ];

  let lastErr: unknown;
  for (const attempt of attempts) {
    if (attempt.delayMs > 0) {
      await new Promise((r) => setTimeout(r, attempt.delayMs));
    }
    try {
      const interaction = await ai.interactions.create({
        model: attempt.model,
        input: params.input,
        system_instruction: params.system_instruction,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: params.schema,
        },
      });
      const raw = interaction.output_text?.trim();
      if (!raw) {
        throw new Error('AI bo‘sh javob qaytardi.');
      }
      return JSON.parse(raw) as T;
    } catch (err) {
      lastErr = err;
      console.warn(
        `[FinTask] AI attempt (${attempt.model}) failed:`,
        err instanceof Error ? err.message : String(err),
      );
      if (!isTransientAiError(err)) {
        throw err;
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('AI xizmati vaqtincha band.');
}

export interface AiConversationDecision {
  intent: 'record_transaction' | 'create_task' | 'show_report' | 'chat_reply';
  tx_type?: TxType;
  amount?: number;
  category?: string;
  note?: string;
  task_title?: string;
  task_when_uz?: string;
  report_period?: 'today' | '7d' | 'this_month' | 'last_month';
  reply_text: string;
  suggestion_text: string;
  suggested_actions: Array<{ label: string; command: string }>;
}

export interface AiProactiveSuggestion {
  suggestion_text: string;
  suggested_actions: Array<{ label: string; command: string }>;
}

const EXPENSE_CATS = [
  'Oziq-ovqat',
  'Transport',
  'Kommunal',
  'Uy-joy / Ijara',
  'Sog‘liq',
  'Ta’lim',
  'Aloqa / Internet',
  'Kiyim-kechak',
  'Boshqa',
];

const INCOME_CATS = ['Maosh', 'Frilans', 'Biznes / Savdo', 'Bonus / Sovg‘a', 'Boshqa'];

export async function manageBotConversationWithAI(params: {
  user: DbUser;
  userMessage: string;
  recentMessages: DbChatMessage[];
  monthReport: ReportSummary;
  todayReport: ReportSummary;
  activeTasks: DbTask[];
}): Promise<AiConversationDecision> {
  const ai = getAiClient();
  const { user, userMessage, recentMessages, monthReport, todayReport, activeTasks } = params;

  const historyLines = recentMessages
    .slice(-8)
    .map((m) => `${m.sender === 'user' ? 'Foydalanuvchi' : 'Bot'}: ${m.text.slice(0, 260)}`)
    .join('\n');

  const taskSummary =
    activeTasks.length > 0
      ? activeTasks
          .slice(0, 5)
          .map((t) => `- ${t.title} (${t.remind_at})`)
          .join('\n')
      : 'Faol vazifalar yo‘q';

  const topCatsText =
    monthReport.top_categories.length > 0
      ? monthReport.top_categories.map((c) => `${c.category}: ${c.amount} (${c.percentage}%)`).join(', ')
      : 'Hali xarajatlar yo‘q';

  const systemInstruction = `Sen "FinTask UzBot" nomli shaxsiy moliya, vazifalar va eslatmalar Telegram botining aqlli AI boshqaruvchisisisan.
Asosiy til: O‘zbek tili (lotin yozuvida). Ohanging: samimiy, aniq, foydali va qisqa.

Qat’iy qoidalar:
1. Agar foydalanuvchi xabarida daromad yoki xarajat haqida gap ketgan bo‘lsa (masalan: "bugun taksiga 35 ming sarfladim", "tushlikka 42000 ketdi", "mijozdan 500000 keldi", "kecha 1.2 mln maosh oldim"), intent = "record_transaction" qil, amount ni to‘g‘ri musbat raqamga aylantir ("35 ming" = 35000, "1.2 mln" = 1200000), tx_type ("income" yoki "expense"), mos category va qisqa note ber.
   - Chiqim kategoriyalari: ${EXPENSE_CATS.join(', ')}
   - Kirim kategoriyalari: ${INCOME_CATS.join(', ')}
2. Agar foydalanuvchi vazifa yoki eslatma qo‘shmoqchi bo‘lsa (masalan: "ertaga soat 10 da elektr to‘lashni eslat", "30 daqiqadan keyin qo‘ng‘iroq qilish kerak"), intent = "create_task" qil, task_title va task_when_uz ni standart formatda ber:
   - "Ertaga HH:MM" / "Bugun HH:MM" / "Indinga HH:MM" / "30 daqiqa" / "2 soat" / "YYYY-MM-DD HH:MM". Agar aniq vaqt aytilmagan bo‘lsa, mantiqiy yaqin vaqtni ("Ertaga 09:00" yoki "1 soat") taklif sifatida tanla.
3. Agar foydalanuvchi hisobot, balans, xarajat tahlili so‘rasa ("qancha pulim qoldi", "bugungi hisobot", "bu oy nimalarga sarfladim"), intent = "show_report" qil va report_period ("today", "7d", "this_month", "last_month") tanla.
4. Aks holda (maslahat, rejalashtirish, moliya savoli, salomlashuv, suhbat) intent = "chat_reply" qil va foydalanuvchining real raqamlariga tayanib javob ber.
5. Har bir javobda albatta 1 ta qisqa, amaliy va foydalanuvchiga mos "suggestion_text" (masalan, byudjetni tejash, zaxira jamg‘arish, yoki vazifa qo‘yish bo‘yicha aqlli taklif) va 1-2 ta "suggested_actions" (bosiladigan tezkor buyruq tugmalari) yarat.`;

  const prompt = `Foydalanuvchi profili:
- Ism: ${user.full_name || user.username || 'Foydalanuvchi'}
- Valyuta: ${user.currency}, Vaqt zonasi: ${user.timezone}
- Bugungi kirim/chiqim: +${todayReport.total_income} / -${todayReport.total_expense}
- Joriy oy kirimi: ${monthReport.total_income}, chiqimi: ${monthReport.total_expense}, sof qoldiq: ${monthReport.net_balance}
- TOP-3 xarajat kategoriyasi: ${topCatsText}
- Faol vazifalar:
${taskSummary}

So‘nggi suhbat:
${historyLines || 'Suhbat endi boshlandi'}

Foydalanuvchining yangi xabari:
"${userMessage}"`;

  const parsed = await createJsonInteraction<AiConversationDecision>({
    input: prompt,
    system_instruction: systemInstruction,
    schema: {
      type: 'object',
      properties: {
        intent: {
          type: 'string',
          enum: ['record_transaction', 'create_task', 'show_report', 'chat_reply'],
        },
        tx_type: { type: 'string', enum: ['income', 'expense'] },
        amount: { type: 'number' },
        category: { type: 'string' },
        note: { type: 'string' },
        task_title: { type: 'string' },
        task_when_uz: { type: 'string' },
        report_period: {
          type: 'string',
          enum: ['today', '7d', 'this_month', 'last_month'],
        },
        reply_text: { type: 'string' },
        suggestion_text: { type: 'string' },
        suggested_actions: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              label: { type: 'string' },
              command: { type: 'string' },
            },
            required: ['label', 'command'],
          },
        },
      },
      required: ['intent', 'reply_text', 'suggestion_text', 'suggested_actions'],
    },
  });

  return {
    ...parsed,
    suggested_actions: Array.isArray(parsed.suggested_actions)
      ? parsed.suggested_actions.slice(0, 3).filter((a) => a?.label && a?.command)
      : [],
  };
}

export async function generateProactiveSuggestion(params: {
  user: DbUser;
  monthReport: ReportSummary;
  todayReport: ReportSummary;
  activeTasks: DbTask[];
  recentEvent?: string;
}): Promise<AiProactiveSuggestion> {
  const ai = getAiClient();
  const { user, monthReport, todayReport, activeTasks, recentEvent } = params;

  const topCats =
    monthReport.top_categories.length > 0
      ? monthReport.top_categories.map((c) => `${c.category}: ${c.amount} ${user.currency} (${c.percentage}%)`).join(', ')
      : 'Hali xarajatlar yo‘q';

  const prompt = `Foydalanuvchi: ${user.full_name || user.username || 'Foydalanuvchi'} (${user.currency})
Bugungi holat: kirim +${todayReport.total_income}, chiqim -${todayReport.total_expense}
Oylik holat: kirim +${monthReport.total_income}, chiqim -${monthReport.total_expense}, sof qoldiq ${monthReport.net_balance}
TOP kategoriyalar: ${topCats}
Kutilayotgan vazifalar soni: ${activeTasks.length}
${recentEvent ? `Oxirgi hodisa: ${recentEvent}` : ''}

O‘zbek tilida (lotin) foydalanuvchining real moliyaviy va vazifalar holatiga asoslangan 1 ta aniq, foydali taklif (1-2 gap) hamda botda bosish uchun 2 ta qisqa buyruq tugmasi yarat.`;

  const parsed = await createJsonInteraction<AiProactiveSuggestion>({
    input: prompt,
    system_instruction:
      'Sen FinTask UzBot AI moliyaviy yordamchisisan. Har doim foydalanuvchining real raqamlariga tayanib qisqa, amaliy taklif ber.',
    schema: {
      type: 'object',
      properties: {
        suggestion_text: { type: 'string' },
        suggested_actions: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              label: { type: 'string' },
              command: { type: 'string' },
            },
            required: ['label', 'command'],
          },
        },
      },
      required: ['suggestion_text', 'suggested_actions'],
    },
  });

  return {
    suggestion_text: parsed.suggestion_text,
    suggested_actions: Array.isArray(parsed.suggested_actions)
      ? parsed.suggested_actions.slice(0, 3).filter((a) => a?.label && a?.command)
      : [],
  };
}

export interface AiBusinessReply {
  reply_text: string;
  owner_suggestion: string;
}

export async function generateBusinessAutoReply(params: {
  ownerName: string;
  senderName: string;
  senderUsername: string | null;
  incomingMessage: string;
  recentMessages: DbChatMessage[];
  customPrompt?: string | null;
}): Promise<AiBusinessReply> {
  const ai = getAiClient();
  const { ownerName, senderName, senderUsername, incomingMessage, recentMessages, customPrompt } = params;

  const historyLines = recentMessages
    .slice(-10)
    .map((m) => `${m.sender === 'user' ? senderName : 'AI Menejer'}: ${m.text.slice(0, 300)}`)
    .join('\n');

  const customRuleBlock = customPrompt?.trim()
    ? `\nHisob egasining maxsus ko‘rsatmalari (albatta amal qil):\n${customPrompt.trim()}\n`
    : '';

  const systemInstruction = `Sen "${ownerName}" ning Telegram Business akkauntidagi aqlli AI menejer va yordamchisisisan.
Hisob egasiga tashqi odamlar / mijozlar yozganda ularning xabarlariga hisob egasi nomidan tez, xushmuomala, tabiiy va foydali avtomatik javob berasan.

Qoidalar:
1. Til: Asosan O‘zbek tili (lotin yozuvida). Agar suhbatdosh rus yoki ingliz tilida yozsa, o‘sha tilda javob ber.
2. Ohang: Samimiy, professional, qisqa va aniq (1-3 gap). Ortiqcha rasmiyatchilik va robotga o‘xshash jumlalardan qoch.
3. Hech qachon /automate yoki /start buyrug‘ini bosishni so‘rama — bu oddiy Telegram chatidagi mijoz/suhbatdosh, bot buyruqlari emas.
4. Agar suhbatdosh aniq savol bersa yoki yordam so‘rasa, mavjud ma’lumotlar doirasida javob ber; agar hisob egasining shaxsan o‘zi hal qilishi kerak bo‘lgan masala bo‘lsa, murojaati qabul qilinganini va tez orada javob berilishini aytib, kerakli tafsilotni (masalan, qulay vaqt yoki savol mazmunini) aniqlashtirib ol.
5. "owner_suggestion" maydoniga faqat hisob egasi uchun web panelda ko‘rinadigan 1 gaplik qisqa xulosa/tavsiya yoz (masalan: "Mijoz narxlar bo‘yicha so‘radi — batafsil taklif yuborish tavsiya etiladi.").${customRuleBlock}`;

  const prompt = `Suhbatdosh: ${senderName}${senderUsername ? ` (@${senderUsername})` : ''}

Oldingi suhbat tarixi:
${historyLines || 'Yangi suhbat'}

Suhbatdoshning yangi xabari:
"${incomingMessage}"`;

  const parsed = await createJsonInteraction<AiBusinessReply>({
    input: prompt,
    system_instruction: systemInstruction,
    schema: {
      type: 'object',
      properties: {
        reply_text: { type: 'string' },
        owner_suggestion: { type: 'string' },
      },
      required: ['reply_text', 'owner_suggestion'],
    },
  });

  return {
    reply_text: parsed.reply_text?.trim() || 'Assalomu alaykum! Xabaringiz qabul qilindi, tez orada javob beramiz.',
    owner_suggestion: parsed.owner_suggestion?.trim() || '',
  };
}

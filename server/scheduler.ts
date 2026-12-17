import { formatReportText, MAIN_REPLY_KEYBOARD } from './botEngine.ts';
import {
  appendChatMessage,
  findDueTasks,
  insertAutomationLog,
  listUsers,
  markDailyReportSent,
  markTaskReminded,
} from './db.ts';
import { sendBotReplyToTelegram } from './telegramBridge.ts';
import { formatUtcInTimezone, getZonedParts } from './timeUtils.ts';
import type { InlineButton } from './types.ts';

let timer: ReturnType<typeof setInterval> | null = null;

export async function runSchedulerTick(forceUserId?: number): Promise<{
  reminders_sent: number;
  daily_reports_sent: number;
}> {
  let remindersSent = 0;
  let dailyReportsSent = 0;

  try {
    const now = new Date();
    const nowIso = now.toISOString().replace(/\.\d{3}Z$/, 'Z');
    const dueTasks = findDueTasks(nowIso);

    for (const task of dueTasks) {
      if (forceUserId && task.user_id !== forceUserId) continue;

      if (task.automation_enabled !== 1) {
        insertAutomationLog(
          task.user_id,
          'task_reminder_skipped',
          'skipped',
          `Vazifa #${task.id} eslatmasi o‘tkazib yuborildi (avtomatlashtirish o‘chirilgan).`,
        );
        markTaskReminded(task.id);
        continue;
      }

      const localWhen = formatUtcInTimezone(task.remind_at, task.timezone);
      const text = `⏰ Vazifa eslatmasi!\n\n📌 ${task.title}\n🕒 Vaqt: ${localWhen}`;
      const inlineButtons: InlineButton[][] = [
        [
          { text: '✅ Bajarildi', callback_data: `task_done:${task.id}` },
          { text: '⏰ 1 soatga surish', callback_data: `task_snooze:${task.id}` },
          { text: '🗑 O‘chirish', callback_data: `task_cancel:${task.id}` },
        ],
      ];

      markTaskReminded(task.id);
      appendChatMessage({
        user_id: task.user_id,
        sender: 'bot',
        text,
        inline_buttons: inlineButtons,
        reply_keyboard: MAIN_REPLY_KEYBOARD,
      });

      if (task.telegram_id !== 100001 && task.telegram_id !== 100002) {
        await sendBotReplyToTelegram(task.telegram_id, {
          text,
          inline_buttons: inlineButtons,
          reply_keyboard: MAIN_REPLY_KEYBOARD,
        });
      }

      insertAutomationLog(
        task.user_id,
        'task_reminder_sent',
        'success',
        `Eslatma yuborildi: "${task.title}"`,
      );
      remindersSent += 1;
    }

    // Daily summary check
    const users = listUsers();
    for (const user of users) {
      if (forceUserId && user.id !== forceUserId) continue;
      if (user.automation_enabled !== 1 || user.daily_report_enabled !== 1) continue;

      const local = getZonedParts(now, user.timezone);
      if (local.timeStr === user.daily_report_time && user.last_daily_report_date !== local.dateStr) {
        const reportText = `🌙 Kunlik avtomatik xulosa (${local.dateStr})\n\n${formatReportText(user, 'today')}`;
        markDailyReportSent(user.id, local.dateStr);
        appendChatMessage({
          user_id: user.id,
          sender: 'bot',
          text: reportText,
          reply_keyboard: MAIN_REPLY_KEYBOARD,
        });

        if (user.telegram_id !== 100001) {
          await sendBotReplyToTelegram(user.telegram_id, {
            text: reportText,
            reply_keyboard: MAIN_REPLY_KEYBOARD,
          });
        }

        insertAutomationLog(
          user.id,
          'daily_report_sent',
          'success',
          `Kunlik avtomatik hisobot yuborildi (${user.daily_report_time}, ${user.timezone}).`,
        );
        dailyReportsSent += 1;
      }
    }
  } catch (err) {
    console.error('[FinTask] Scheduler error:', err);
  }

  return { reminders_sent: remindersSent, daily_reports_sent: dailyReportsSent };
}

export function startScheduler(): void {
  if (timer) return;
  timer = setInterval(() => {
    void runSchedulerTick();
  }, 15_000);
}

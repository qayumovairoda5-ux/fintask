export const SUPPORTED_TIMEZONES = [
  'Asia/Tashkent',
  'Asia/Samarkand',
  'Asia/Almaty',
  'Europe/Moscow',
  'Asia/Dubai',
  'UTC',
] as const;

export const SUPPORTED_CURRENCIES = ['UZS', 'USD', 'RUB', 'EUR'] as const;

export function isValidTimezone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function isValidTimeHHMM(val: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(val.trim());
}

/**
 * Computes timezone offset in minutes relative to UTC at a given UTC Date.
 */
export function getTimezoneOffsetMinutes(timeZone: string, date: Date): number {
  const safeTz = isValidTimezone(timeZone) ? timeZone : 'Asia/Tashkent';
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: safeTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const map: Record<string, number> = {};
  for (const p of parts) {
    if (p.type !== 'literal') {
      map[p.type] = Number(p.value);
    }
  }
  const hour = map.hour === 24 ? 0 : map.hour;
  const asUtc = Date.UTC(map.year, map.month - 1, map.day, hour, map.minute, map.second);
  return Math.round((asUtc - date.getTime()) / 60000);
}

/**
 * Converts a local wall-clock date/time in `timeZone` to a UTC Date.
 */
export function zonedWallClockToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const naiveUtc = new Date(Date.UTC(year, month - 1, day, hour, minute, 0));
  const offsetMin = getTimezoneOffsetMinutes(timeZone, naiveUtc);
  return new Date(naiveUtc.getTime() - offsetMin * 60000);
}

export function getZonedParts(date: Date, timeZone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  dateStr: string;
  timeStr: string;
} {
  const safeTz = isValidTimezone(timeZone) ? timeZone : 'Asia/Tashkent';
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: safeTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const map: Record<string, number> = {};
  for (const p of parts) {
    if (p.type !== 'literal') {
      map[p.type] = Number(p.value);
    }
  }
  const hour = map.hour === 24 ? 0 : map.hour;
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour,
    minute: map.minute,
    dateStr: `${map.year}-${pad(map.month)}-${pad(map.day)}`,
    timeStr: `${pad(hour)}:${pad(map.minute)}`,
  };
}

export function formatUtcInTimezone(isoUtc: string, timeZone: string): string {
  const date = new Date(isoUtc);
  if (Number.isNaN(date.getTime())) return isoUtc;
  const safeTz = isValidTimezone(timeZone) ? timeZone : 'Asia/Tashkent';
  const p = getZonedParts(date, safeTz);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(p.day)}.${pad(p.month)}.${p.year} ${p.timeStr}`;
}

/**
 * Parses Uzbek natural language or explicit task & reminder text.
 * Examples:
 *  - "Ertaga 10:00 da elektr to‘lovi"
 *  - "Bugun 18:30 hisobot yuborish"
 *  - "15:45 mijoz bilan uchrashuv"
 *  - "30 daqiqadan keyin suv ichish"
 *  - "2026-12-20 09:00 ijara to‘lash"
 */
export function parseUzbekTaskInput(
  rawInput: string,
  timeZone: string,
  now = new Date(),
): { title: string; remindAtUtc: Date } | null {
  const text = rawInput.trim();
  if (!text || text.length > 255) return null;

  const localNow = getZonedParts(now, timeZone);

  // 1. Relative minutes/hours: "30 daqiqadan keyin ...", "2 soatdan keyin ..."
  const relMatch = text.match(/^(\d{1,3})\s+(daqiqa|minut|soat)(?:dan)?\s*(?:keyin|so['‘’`]?ng)?\s*(.+)$/i);
  if (relMatch) {
    const qty = Number(relMatch[1]);
    const unit = relMatch[2].toLowerCase();
    const title = relMatch[3].replace(/^da\s+/i, '').trim();
    if (qty > 0 && qty <= 720 && title) {
      const ms = unit.startsWith('soat') ? qty * 3600_000 : qty * 60_000;
      return { title: title.slice(0, 255), remindAtUtc: new Date(now.getTime() + ms) };
    }
  }

  // 2. Explicit YYYY-MM-DD HH:MM or DD.MM.YYYY HH:MM
  const isoMatch = text.match(/^(\d{4})-(\d{2})-(\d{2})\s+([01]?\d|2[0-3]):([0-5]\d)\s*(?:da\s+)?(.+)$/i);
  if (isoMatch) {
    const [, y, m, d, hh, mm, rest] = isoMatch;
    const title = rest.trim();
    if (title) {
      return {
        title: title.slice(0, 255),
        remindAtUtc: zonedWallClockToUtc(Number(y), Number(m), Number(d), Number(hh), Number(mm), timeZone),
      };
    }
  }

  const dotMatch = text.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})\s+([01]?\d|2[0-3]):([0-5]\d)\s*(?:da\s+)?(.+)$/i);
  if (dotMatch) {
    const [, d, m, y, hh, mm, rest] = dotMatch;
    const title = rest.trim();
    if (title) {
      return {
        title: title.slice(0, 255),
        remindAtUtc: zonedWallClockToUtc(Number(y), Number(m), Number(d), Number(hh), Number(mm), timeZone),
      };
    }
  }

  // 3. Keywords: "Ertaga HH:MM da ...", "Bugun HH:MM ...", "Indinga HH:MM ..."
  const kwMatch = text.match(/^(bugun|ertaga|indinga)\s+(?:soat\s+)?([01]?\d|2[0-3]):([0-5]\d)\s*(?:da\s+)?(.+)$/i);
  if (kwMatch) {
    const dayWord = kwMatch[1].toLowerCase();
    const hh = Number(kwMatch[2]);
    const mm = Number(kwMatch[3]);
    const title = kwMatch[4].trim();
    if (title) {
      const addDays = dayWord === 'ertaga' ? 1 : dayWord === 'indinga' ? 2 : 0;
      const base = new Date(Date.UTC(localNow.year, localNow.month - 1, localNow.day + addDays));
      const remindAtUtc = zonedWallClockToUtc(
        base.getUTCFullYear(),
        base.getUTCMonth() + 1,
        base.getUTCDate(),
        hh,
        mm,
        timeZone,
      );
      return { title: title.slice(0, 255), remindAtUtc };
    }
  }

  // 4. Time only at start: "10:00 da elektr to‘lovi"
  const timeStartMatch = text.match(/^(?:soat\s+)?([01]?\d|2[0-3]):([0-5]\d)\s*(?:da\s+)?(.+)$/i);
  if (timeStartMatch) {
    const hh = Number(timeStartMatch[1]);
    const mm = Number(timeStartMatch[2]);
    const title = timeStartMatch[3].trim();
    if (title) {
      let remindAtUtc = zonedWallClockToUtc(localNow.year, localNow.month, localNow.day, hh, mm, timeZone);
      if (remindAtUtc.getTime() <= now.getTime()) {
        const nextDay = new Date(Date.UTC(localNow.year, localNow.month - 1, localNow.day + 1));
        remindAtUtc = zonedWallClockToUtc(
          nextDay.getUTCFullYear(),
          nextDay.getUTCMonth() + 1,
          nextDay.getUTCDate(),
          hh,
          mm,
          timeZone,
        );
      }
      return { title: title.slice(0, 255), remindAtUtc };
    }
  }

  return null;
}

export function getPeriodBoundsUtc(
  period: 'today' | '7d' | 'this_month' | 'last_month',
  timeZone: string,
  now = new Date(),
): { startUtc: string; endUtc: string; label: string } {
  const local = getZonedParts(now, timeZone);

  if (period === 'today') {
    const start = zonedWallClockToUtc(local.year, local.month, local.day, 0, 0, timeZone);
    const nextDay = new Date(Date.UTC(local.year, local.month - 1, local.day + 1));
    const end = zonedWallClockToUtc(
      nextDay.getUTCFullYear(),
      nextDay.getUTCMonth() + 1,
      nextDay.getUTCDate(),
      0,
      0,
      timeZone,
    );
    return { startUtc: start.toISOString(), endUtc: end.toISOString(), label: 'Bugun' };
  }

  if (period === '7d') {
    const sevenDaysAgo = new Date(Date.UTC(local.year, local.month - 1, local.day - 6));
    const start = zonedWallClockToUtc(
      sevenDaysAgo.getUTCFullYear(),
      sevenDaysAgo.getUTCMonth() + 1,
      sevenDaysAgo.getUTCDate(),
      0,
      0,
      timeZone,
    );
    const nextDay = new Date(Date.UTC(local.year, local.month - 1, local.day + 1));
    const end = zonedWallClockToUtc(
      nextDay.getUTCFullYear(),
      nextDay.getUTCMonth() + 1,
      nextDay.getUTCDate(),
      0,
      0,
      timeZone,
    );
    return { startUtc: start.toISOString(), endUtc: end.toISOString(), label: 'Oxirgi 7 kun' };
  }

  if (period === 'this_month') {
    const start = zonedWallClockToUtc(local.year, local.month, 1, 0, 0, timeZone);
    const nextMonth = new Date(Date.UTC(local.year, local.month, 1));
    const end = zonedWallClockToUtc(
      nextMonth.getUTCFullYear(),
      nextMonth.getUTCMonth() + 1,
      1,
      0,
      0,
      timeZone,
    );
    return { startUtc: start.toISOString(), endUtc: end.toISOString(), label: 'Joriy oy' };
  }

  // last_month
  const prevMonthStartDate = new Date(Date.UTC(local.year, local.month - 2, 1));
  const start = zonedWallClockToUtc(
    prevMonthStartDate.getUTCFullYear(),
    prevMonthStartDate.getUTCMonth() + 1,
    1,
    0,
    0,
    timeZone,
  );
  const end = zonedWallClockToUtc(local.year, local.month, 1, 0, 0, timeZone);
  return { startUtc: start.toISOString(), endUtc: end.toISOString(), label: 'O‘tgan oy' };
}

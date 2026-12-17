export function formatMoney(amount: number, currency: string): string {
  const formatted = new Intl.NumberFormat('uz-UZ', {
    maximumFractionDigits: 2,
  }).format(amount);
  return `${formatted} ${currency}`;
}

export function formatDateTimeInTz(isoUtc: string, timeZone: string): string {
  const dt = new Date(isoUtc);
  if (Number.isNaN(dt.getTime())) return isoUtc;
  try {
    return new Intl.DateTimeFormat('uz-UZ', {
      timeZone,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(dt);
  } catch {
    return dt.toISOString().slice(0, 16).replace('T', ' ');
  }
}

export function formatTimeInTz(isoUtc: string, timeZone: string): string {
  const dt = new Date(isoUtc);
  if (Number.isNaN(dt.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('uz-UZ', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(dt);
  } catch {
    return dt.toISOString().slice(11, 16);
  }
}

export function taskStatusLabel(status: string): string {
  if (status === 'done') return 'Bajarilgan';
  if (status === 'snoozed') return 'Surilgan (+1 soat)';
  if (status === 'cancelled') return 'O‘chirilgan';
  return 'Kutilmoqda';
}

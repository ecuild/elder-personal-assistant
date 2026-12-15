// 每日预算 / 提醒封顶的「自然日」口径：按本地时区换日，不按 UTC。
// 旧写法 toISOString().slice(0, 10) 在东八区要到早上 8 点才清零，
// 夜间 23:30 的计数会被算进第二天，等于「全天预算」口径失效。
export function resolveTzOffsetMinutes(override?: number): number {
  if (override !== undefined && Number.isFinite(override)) return override;
  const raw = process.env.ELDER_TZ_OFFSET_MIN;
  if (raw !== undefined && raw.trim() !== '') {
    const env = Number(raw);
    if (Number.isFinite(env)) return env;
  }
  return -new Date().getTimezoneOffset();
}

/** 本地自然日键（YYYY-MM-DD）；tzOffsetMinutes 为相对 UTC 的分钟偏移，东八区 = 480 */
export function localDayKey(now: number, tzOffsetMinutes?: number): string {
  const offset = resolveTzOffsetMinutes(tzOffsetMinutes);
  return new Date(now + offset * 60_000).toISOString().slice(0, 10);
}

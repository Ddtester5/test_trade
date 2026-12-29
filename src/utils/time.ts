import { DateTime } from "luxon";

const NY_ZONE = "America/New_York";

export function nowNY(): DateTime {
  return DateTime.now().setZone(NY_ZONE);
}

export function toNY(timestampMs: number): DateTime {
  return DateTime.fromMillis(timestampMs, { zone: NY_ZONE });
}

export function getNYDateStr(dt: DateTime = nowNY()): string {
  return dt.toFormat("yyyy-MM-dd");
}

/**
 * Регулярная сессия США: 09:30 - 15:55 NY (будние дни)
 */
export function isRegularSessionNY(dt: DateTime): boolean {
  if (dt.weekday > 5) return false; // 6 = суббота, 7 = воскресенье
  const mins = dt.hour * 60 + dt.minute;
  return mins >= 9 * 60 + 30 && mins <= 15 * 60 + 55;
}

/**
 * Окно открытия новых сделок: с 09:40 до 15:00 NY
 * Свеча, закрывающаяся в 15:00 (открытие 14:55), входит в окно.
 */
export function isEntryWindowNY(dt: DateTime): boolean {
  if (dt.weekday > 5) return false;
  const mins = dt.hour * 60 + dt.minute;
  return mins >= 9 * 60 + 40 && mins <= 15 * 60;
}

/**
 * Идентификатор 5-минутного слота внутри дня (например, "09:45")
 */
export function getSlotKeyNY(dt: DateTime): string {
  return dt.toFormat("HH:mm");
}

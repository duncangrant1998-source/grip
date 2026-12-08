/**
 * How long a booking holds its bay. Advisors give it as hours of work or as a
 * number of days; the calendar stores one unbroken span, because a car that
 * stays overnight is still on the hoist.
 *
 * - Hours that run past closing carry on from opening the next day.
 * - Days run from the start time to closing on the last day.
 *
 * All times are the shop's wall clock. Pure functions: used by the server when
 * saving and by the browser to preview.
 */
import { addDays, daysBetween, formatLong, formatMinutes, formatShort } from "./dates";

export type LengthUnit = "hours" | "days";
export type ShopHours = { open_hour: number; close_hour: number };
export type BookingEnd = { date: string; min: number };

export const MAX_DAYS = 30;
export const MAX_HOURS = 240;

export function bookingEnd(
  date: string, startMin: number, length: number, unit: LengthUnit, hours: ShopHours,
): BookingEnd | null {
  if (!(length > 0)) return null;
  const open = hours.open_hour * 60;
  const close = hours.close_hour * 60;

  if (unit === "days") {
    if (!Number.isInteger(length) || length > MAX_DAYS) return null;
    if (length === 1 && startMin >= close) return null; // nothing left of the day
    return { date: addDays(date, length - 1), min: close };
  }

  if (length > MAX_HOURS) return null;
  const work = Math.round(length * 60);
  const today = close - startMin;
  // Fits before closing — or starts after hours, which is taken literally.
  if (work <= today || (today <= 0 && startMin + work <= 1440)) return { date, min: startMin + work };

  const left = work - Math.max(today, 0);
  const days = Math.ceil(left / (close - open));
  return { date: addDays(date, days), min: open + left - (days - 1) * (close - open) };
}

/** The length to show on the form for a booking already on the calendar. */
export function bookingLength(
  date: string, startMin: number, end: BookingEnd, hours: ShopHours,
): { length: number; unit: LengthUnit } {
  const open = hours.open_hour * 60;
  const close = hours.close_hour * 60;
  const span = daysBetween(date, end.date);
  const round = (min: number) => Math.round((min / 60) * 100) / 100;
  if (span <= 0) return { length: round(end.min - startMin), unit: "hours" };
  if (end.min === close) return { length: span + 1, unit: "days" };
  return { length: round(Math.max(close - startMin, 0) + (span - 1) * (close - open) + end.min - open), unit: "hours" };
}

/** "Tuesday, January 12, 2027, 9:00 AM – 11:00 AM", or both ends for a longer job. */
export function bookingWhen(date: string, startMin: number, end: BookingEnd): string {
  if (end.date === date) return `${formatLong(date)}, ${formatMinutes(startMin)} – ${formatMinutes(end.min)}`;
  return `${formatShort(date)} ${formatMinutes(startMin)} to ${formatShort(end.date)} ${formatMinutes(end.min)}`;
}

type Spanning = { local_date: string; start_min: number; end_date: string; end_min: number };

/**
 * One entry per day a booking touches within [from, to), trimmed to shop hours
 * on the days it merely carries on through.
 */
export function bookingDays<T extends Spanning>(
  items: T[], from: string, to: string, hours: ShopHours,
): (T & { minutes: number })[] {
  const out: (T & { minutes: number })[] = [];
  for (const i of items) {
    let d = i.local_date < from ? from : i.local_date;
    for (; d <= i.end_date && d < to; d = addDays(d, 1)) {
      const start = d === i.local_date ? i.start_min : hours.open_hour * 60;
      const end = d === i.end_date ? i.end_min : Math.max(hours.close_hour * 60, start + 30);
      if (end > start) out.push({ ...i, local_date: d, start_min: start, minutes: end - start });
    }
  }
  return out;
}

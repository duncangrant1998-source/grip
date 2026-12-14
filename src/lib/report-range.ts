import { addDays, addMonths, isDateString, startOfMonth } from "./dates";

/** The date range picked on a report. `to` is shown inclusive and queried exclusive. */
export function reportRange(today: string, sp: { from?: string; to?: string }) {
  const from = isDateString(sp.from) ? sp.from : startOfMonth(today);
  const toIncl = isDateString(sp.to) ? sp.to : today;
  const monthStart = startOfMonth(today);
  const presets: [string, string, string][] = [
    ["This Month", monthStart, today],
    ["Last Month", addMonths(monthStart, -1), addDays(monthStart, -1)],
    ["Last 30 Days", addDays(today, -29), today],
    ["Last 90 Days", addDays(today, -89), today],
    ["Year To Date", `${today.slice(0, 4)}-01-01`, today],
  ];
  return { from, toIncl, toExcl: addDays(toIncl, 1), presets };
}

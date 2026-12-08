import {
  addDays, addMonths, daysBetween, formatDayName, formatMonthDay, startOfMonth, startOfWeek,
  toTimeInput, weekDays,
} from "@/lib/dates";
import type { Bay, CalendarItem, ScheduleContext } from "@/lib/schedule-queries";
import { MonthGrid } from "./MonthGrid";
import { TimeGrid, type GridColumn, type GridItem } from "./TimeGrid";

export type CalendarViewName = "day" | "week" | "month";

export const calendarViewName = (v: string | undefined): CalendarViewName =>
  v === "week" ? "week" : v === "month" ? "month" : "day";

/**
 * The dates a view covers, as [from, to). A month view shows whole weeks, so it
 * also covers the tail of the previous month and the start of the next.
 */
export function calendarRange(view: CalendarViewName, date: string) {
  if (view === "month") {
    return {
      from: startOfWeek(startOfMonth(date)),
      to: addDays(startOfWeek(addDays(addMonths(date, 1), -1)), 7),
    };
  }
  const from = view === "week" ? startOfWeek(date) : date;
  return { from, to: addDays(from, view === "week" ? 7 : 1) };
}

/** The hours the day and week grids need to show. */
export function calendarHours(ctx: ScheduleContext, items: CalendarItem[]) {
  // Keep the grid tall enough that nothing booked outside normal hours disappears.
  const earliest = items.length ? Math.min(...items.map((i) => i.start_min)) : ctx.open_hour * 60;
  const latest = items.length ? Math.max(...items.map((i) => i.start_min + i.minutes)) : ctx.close_hour * 60;
  return {
    openHour: Math.min(ctx.open_hour, Math.floor(earliest / 60)),
    closeHour: Math.min(24, Math.max(ctx.close_hour, Math.ceil(latest / 60))),
  };
}

export function CalendarBoard({
  view, date, ctx, items, bays, canEdit, slotHref, dayHref, embedded = false, highlightId,
}: {
  view: CalendarViewName;
  date: string;
  ctx: ScheduleContext;
  items: CalendarItem[];
  bays: Bay[];
  canEdit: boolean;
  /** Where an empty slot leads. `bay` is only given by the day view; "none" means No bay. */
  slotHref?: (date: string, time: string, bay?: string) => string;
  dayHref?: (date: string) => string;
  /** Sitting beside a form: stay on the page, and open bookings in a new tab. */
  embedded?: boolean;
  highlightId?: string;
}) {
  const { from, to } = calendarRange(view, date);
  const { openHour, closeHour } = calendarHours(ctx, items);

  let columns: GridColumn[] = [];
  let gridItems: GridItem[] = [];
  let gridSlot: ((col: string, minute: number) => string) | undefined;
  let nowCols: string[] = [];

  if (view === "month") {
    // handled by MonthGrid below
  } else if (view === "day") {
    columns = bays.map((b) => ({
      key: b.id, label: b.name,
      sub: `${items.filter((i) => i.bay_id === b.id).length} booked`,
    }));
    // A bay retired since the appointment was made still needs a home on the grid.
    const known = new Set(bays.map((b) => b.id));
    for (const i of items) {
      if (i.bay_id && !known.has(i.bay_id)) {
        known.add(i.bay_id);
        columns.push({ key: i.bay_id, label: i.bay_name ?? "Bay", sub: "retired" });
      }
    }
    columns.push({ key: "none", label: "No bay", sub: "unassigned" });

    gridItems = items.map((i) => ({
      id: i.id,
      col: i.bay_id ?? "none",
      startMin: i.start_min,
      endMin: i.start_min + i.minutes,
      title: i.id === highlightId ? `This Job · ${i.customer_name}` : i.customer_name,
      subtitle: i.vehicle,
      detail: [i.tech_name, i.concern].filter(Boolean).join(" · "),
      status: i.status,
      current: i.id === highlightId,
      href: `/app/schedule/${i.id}`,
    }));
    gridSlot = slotHref && ((col, minute) => slotHref(date, toTimeInput(minute), col));
    nowCols = date === ctx.today ? columns.map((c) => c.key) : [];
  } else {
    const days = weekDays(date);
    columns = days.map((d) => ({
      key: d, label: `${formatDayName(d)} ${formatMonthDay(d)}`,
      sub: `${items.filter((i) => i.local_date === d).length} booked`,
      highlight: d === ctx.today,
    }));
    gridItems = items.map((i) => ({
      id: i.id,
      col: i.local_date,
      startMin: i.start_min,
      endMin: i.start_min + i.minutes,
      title: i.id === highlightId ? `This Job · ${i.customer_name}` : i.customer_name,
      subtitle: [i.vehicle, i.bay_name].filter(Boolean).join(" · "),
      detail: i.tech_name ?? undefined,
      status: i.status,
      current: i.id === highlightId,
      href: `/app/schedule/${i.id}`,
    }));
    gridSlot = slotHref && ((col, minute) => slotHref(col, toTimeInput(minute)));
    nowCols = [ctx.today];
  }

  if (view === "month") {
    return (
      <MonthGrid
        gridStart={from}
        weeks={daysBetween(from, to) / 7}
        month={startOfMonth(date).slice(0, 7)}
        today={ctx.today}
        items={items}
        canEdit={canEdit && !embedded}
        dayHref={dayHref}
        embedded={embedded}
      />
    );
  }
  return (
    <TimeGrid
      columns={columns}
      items={gridItems}
      openHour={openHour}
      closeHour={closeHour}
      slotHref={gridSlot}
      nowMin={ctx.now_min}
      nowCols={nowCols}
      embedded={embedded}
    />
  );
}

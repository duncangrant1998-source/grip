import Link from "next/link";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { getScheduleContext, listBays, listCalendar } from "@/lib/schedule-queries";
import {
  addDays, addMonths, formatLong, formatMonthDay, formatMonthYear, formatMinutes, isDateString,
  startOfMonth,
} from "@/lib/dates";
import { LiveRefresh } from "@/components/LiveRefresh";
import { SectionShell } from "@/components/SectionShell";
import { ServiceNav } from "@/components/ServiceNav";
import { btn, btnGhost } from "@/components/ui";
import { BayFilter } from "./BayFilter";
import { CalendarBoard, calendarHours, calendarRange, calendarViewName } from "./CalendarBoard";
import { RememberView } from "./RememberView";
import { restoreCalendarView } from "./restore-view";

export const dynamic = "force-dynamic";

export default async function SchedulePage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; date?: string; bay?: string }>;
}) {
  const session = await requireSession();
  if (!can(session.role, "appointments.view", session.extraRoles)) redirect("/app?denied=the schedule");

  const sp = await searchParams;
  await restoreCalendarView(session.userId, "/app/schedule", sp);
  const ctx = await getScheduleContext(session);
  const view = calendarViewName(sp.view);
  const date = isDateString(sp.date) ? sp.date : ctx.today;

  const monthStart = startOfMonth(date);
  const { from, to } = calendarRange(view, date);

  const [items, bays] = await Promise.all([
    listCalendar(session, from, to),
    listBays(session),
  ]);

  const canEdit = can(session.role, "appointments.edit", session.extraRoles);
  const isTech = session.role === "technician";

  const { openHour, closeHour } = calendarHours(ctx, items);
  const move = (n: number) =>
    view === "month" ? addMonths(date, n) : addDays(date, n * (view === "week" ? 7 : 1));
  const bayId = bays.find((b) => b.id === sp.bay)?.id;
  const nav = (d: string, v = view, bay = bayId) =>
    `/app/schedule?view=${v}&date=${d}${bay ? `&bay=${bay}` : ""}`;
  const heading = view === "month"
    ? formatMonthYear(monthStart)
    : view === "week"
      ? `${formatMonthDay(from)} – ${formatMonthDay(addDays(from, 6))}`
      : formatLong(date);

  return (
    <SectionShell nav={<ServiceNav role={session.role} extraRoles={session.extraRoles} active="schedule" />}>
    <div className="space-y-5">
      <LiveRefresh everyMs={20000} />
      <RememberView userId={session.userId} view={view} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Schedule</h1>
          <p className="text-sm text-steel">
            {heading}{date === ctx.today && view === "day" ? " · today" : ""}
            {isTech && " · your appointments"}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex gap-1 rounded-lg bg-slate-100 p-1 text-sm">
            {(["day", "week", "month"] as const).map((v) => (
              <Link key={v} href={nav(date, v)}
                className={`rounded-md px-3 py-1.5 font-medium capitalize ${view === v ? "bg-white shadow-sm" : "text-steel hover:text-ink"}`}>
                {v}
              </Link>
            ))}
          </div>
          <Link href={nav(move(-1))} className={btnGhost} aria-label="Previous">←</Link>
          <Link href={nav(ctx.today)} className={btnGhost}>Today</Link>
          <Link href={nav(move(1))} className={btnGhost} aria-label="Next">→</Link>
          {canEdit && <Link href={`/app/schedule/new?date=${date}`} className={btn}>New appointment</Link>}
        </div>
      </div>

      <BayFilter bays={bays} selected={bayId} href={(b) => nav(date, view, b ?? "")} />

      <CalendarBoard
        bayId={bayId} dayHref={(d) => nav(d, "day")}
        view={view} date={date} ctx={ctx} items={items} bays={bays} canEdit={canEdit}
        slotHref={canEdit
          ? (d, time, bay) =>
              `/app/schedule/new?date=${d}&time=${time}${bay && bay !== "none" ? `&bay=${bay}` : ""}`
          : undefined}
      />

      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-steel">
        <div className="flex flex-wrap gap-3">
          {[
            ["Scheduled", "bg-slate-200"], ["Confirmed", "bg-blue-200"], ["Arrived", "bg-amber-200"],
            ["In progress", "bg-violet-200"], ["Completed", "bg-emerald-200"],
          ].map(([label, cls]) => (
            <span key={label} className="flex items-center gap-1.5">
              <span className={`inline-block h-2.5 w-2.5 rounded-sm ${cls}`} /> {label}
            </span>
          ))}
          <span>
            Times shown in {ctx.timezone.replace("_", " ")}
            {view !== "month" && ` · ${formatMinutes(openHour * 60)}–${formatMinutes(closeHour * 60)}`}
          </span>
        </div>
        {can(session.role, "settings.manage", session.extraRoles) && (
          <Link href="/app/shop/bays" className="font-medium underline hover:text-ink">Manage bays</Link>
        )}
      </div>
    </div>
    </SectionShell>
  );
}

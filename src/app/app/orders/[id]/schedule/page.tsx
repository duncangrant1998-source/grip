import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireSession } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { getOrder, listTechnicians } from "@/lib/queries";
import { getAppointment, getScheduleContext, listBays, listCalendar } from "@/lib/schedule-queries";
import { addDays, addMonths, formatLong, formatMinutes, formatMonthDay, formatMonthYear, isDateString, startOfMonth } from "@/lib/dates";
import { ActionForm } from "@/components/ActionForm";
import { LiveRefresh } from "@/components/LiveRefresh";
import { btn, btnGhost, card } from "@/components/ui";
import { scheduleWorkOrder } from "../../../schedule/actions";
import { AppointmentFields } from "../../../schedule/AppointmentFields";
import { CalendarBoard, calendarRange, calendarViewName } from "../../../schedule/CalendarBoard";
import { CalendarPicker } from "./CalendarPicker";

export const dynamic = "force-dynamic";

/**
 * Choose the service slot agreed with the customer for an approved quote, with
 * the shop's calendar alongside so a hoist or a time isn't booked twice.
 */
export default async function ScheduleWorkOrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ view?: string; date?: string; time?: string; bay?: string; saved?: string }>;
}) {
  const session = await requireSession();
  if (!can(session.role, "appointments.edit", session.extraRoles)) redirect("/app?denied=booking appointments");

  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const data = await getOrder(session, id);
  if (!data) notFound();
  const { order, labour } = data;
  if (order.status !== "approved") redirect(`/app/orders/${order.id}`);

  const sp = await searchParams;
  const [ctx, bays, techs, existing] = await Promise.all([
    getScheduleContext(session),
    listBays(session),
    listTechnicians(session),
    order.appointment_id ? getAppointment(session, order.appointment_id) : Promise.resolve(null),
  ]);
  const held = existing?.appt;
  const booked = held && ["scheduled", "confirmed", "arrived"].includes(held.status) ? held : null;

  // The date on the form is the date the calendar shows.
  const view = calendarViewName(sp.view);
  const date = isDateString(sp.date) ? sp.date : booked?.local_date ?? ctx.today;
  const { from, to } = calendarRange(view, date);
  const items = await listCalendar(session, from, to);

  // A new booking starts from the quote: its billed hours (to the next quarter
  // hour), the technician on its labour and the customer's concern.
  const quotedMinutes = Math.ceil(labour.reduce((sum, l) => sum + Number(l.billed_hours), 0) * 4) * 15;
  const start = booked
    ? {
        time: booked.start_time, minutes: booked.minutes,
        bay_id: booked.bay_id, tech_id: booked.tech_id, concern: booked.concern,
      }
    : {
        time: undefined,
        minutes: quotedMinutes ? Math.min(quotedMinutes, 1440) : 60,
        bay_id: undefined,
        tech_id: labour.find((l) => techs.some((t) => t.id === l.tech_id))?.tech_id,
        concern: order.concern,
      };
  const defaults = { ...start, date };

  const here = `/app/orders/${order.id}/schedule`;
  const nav = (d: string, v = view) => `${here}?view=${v}&date=${d}`;
  const move = (n: number) =>
    view === "month" ? addMonths(date, n) : addDays(date, n * (view === "week" ? 7 : 1));
  const heading = view === "month"
    ? formatMonthYear(startOfMonth(date))
    : view === "week"
      ? `${formatMonthDay(from)} – ${formatMonthDay(addDays(from, 6))}`
      : formatLong(date);

  return (
    <div className="space-y-6">
      <LiveRefresh everyMs={20000} />

      <div>
        <Link href={`/app/orders/${order.id}`} className="text-sm text-steel hover:text-ink">← Work order #{order.number}</Link>
        <h1 className="mt-1 text-2xl font-bold">Schedule appointment</h1>
        <p className="text-steel">
          <span className="font-medium text-ink">{order.customer_name}</span> · {order.vehicle}
        </p>
      </div>

      {booked && (
        <p role="status" className={`rounded-md px-4 py-3 text-sm ${
          sp.saved ? "bg-emerald-50 text-emerald-800" : "bg-blue-50 text-blue-800"
        }`}>
          {sp.saved ? "Saved. This job is now" : "This job is"} booked for{" "}
          <span className="font-semibold">
            {formatLong(booked.local_date)}, {formatMinutes(booked.start_min)} – {formatMinutes(booked.end_min)}
          </span>
          {booked.bay_name ? ` in ${booked.bay_name}` : " with no bay"}.
        </p>
      )}

      <CalendarPicker view={view} className="grid gap-6 lg:grid-cols-[19rem_minmax(0,1fr)] lg:items-start">
        <ActionForm action={scheduleWorkOrder} className={`${card} space-y-4 p-4 lg:sticky lg:top-4`} keepAfterSuccess>
          <AppointmentFields defaults={defaults} bays={bays} techs={techs} stacked />
          <input type="hidden" name="work_order_id" value={order.id} />
          <input type="hidden" name="stay" defaultValue="" />
          <button className={`${btn} w-full`}>Save Appointment</button>
        </ActionForm>

        <section className="min-w-0 space-y-3" aria-label="Calendar">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold">{heading}</h2>
              <p className="text-xs text-steel">
                {view === "month"
                  ? "Click a day to see its bays."
                  : "Click an open slot to put this job there. It saves right away."}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex gap-1 rounded-lg bg-slate-100 p-1 text-sm">
                {(["day", "week", "month"] as const).map((v) => (
                  <Link key={v} href={nav(date, v)} replace scroll={false}
                    className={`rounded-md px-3 py-1.5 font-medium capitalize ${view === v ? "bg-white shadow-sm" : "text-steel hover:text-ink"}`}>
                    {v}
                  </Link>
                ))}
              </div>
              <Link href={nav(move(-1))} replace scroll={false} className={btnGhost} aria-label="Previous">←</Link>
              <Link href={nav(ctx.today)} replace scroll={false} className={btnGhost}>Today</Link>
              <Link href={nav(move(1))} replace scroll={false} className={btnGhost} aria-label="Next">→</Link>
            </div>
          </div>

          <CalendarBoard
            view={view} date={date} ctx={ctx} items={items} bays={bays} canEdit embedded
            highlightId={booked?.id}
            slotHref={(d, time, bay) => `${nav(d)}&time=${time}${bay ? `&bay=${bay}` : ""}`}
            dayHref={(d) => nav(d, "day")}
          />
        </section>
      </CalendarPicker>
    </div>
  );
}

"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import {
  addDays, addMonths, formatLong, formatMonthDay, formatMonthYear, parseTimeToMinutes, startOfMonth,
} from "@/lib/dates";
import { bookingEnd, bookingWhen, type BookingEnd } from "@/lib/booking";
import type { Bay, CalendarItem, ScheduleContext } from "@/lib/schedule-queries";
import { ActionForm } from "@/components/ActionForm";
import { btn, btnGhost, card, navActive } from "@/components/ui";
import { scheduleWorkOrder } from "../../../schedule/actions";
import { AppointmentFields, type SlotValue } from "../../../schedule/AppointmentFields";
import { BayFilter } from "../../../schedule/BayFilter";
import { CalendarBoard, calendarRange, type CalendarViewName } from "../../../schedule/CalendarBoard";

const PREVIEW = "this-job";

/**
 * The booking form and the shop calendar. Clicking a slot (or editing the form)
 * moves this job on screen only; nothing is written until Save Appointment.
 */
export function ScheduleBoard({
  order, ctx, bays, techs, items, view, date, booked, initial, techId, concern, dueOn,
}: {
  order: { id: string; number: number; customer: string; vehicle: string };
  ctx: ScheduleContext;
  bays: Bay[];
  techs: { id: string; full_name: string }[];
  items: CalendarItem[];
  view: CalendarViewName;
  /** The date the calendar is showing, which browsing changes. */
  date: string;
  booked: { id: string; local_date: string; start_min: number; end_date: string; end_min: number } | null;
  initial: SlotValue;
  techId?: string | null;
  concern?: string | null;
  /** A due date already promised that is later than the booking. */
  dueOn?: string | null;
}) {
  const router = useRouter();
  const path = usePathname();
  const [slot, setSlot] = useState(initial);
  // A job not yet booked appears on the calendar once a slot has been chosen.
  const [picked, setPicked] = useState(false);
  const [bayFilter, setBayFilter] = useState<string>();

  const startMin = parseTimeToMinutes(slot.time);
  const end: BookingEnd | null = startMin == null || !slot.date
    ? null
    : bookingEnd(slot.date, startMin, Number(slot.length), slot.unit, ctx);
  const changed = (Object.keys(slot) as (keyof SlotValue)[]).some((k) => slot[k] !== initial[k]);
  const showing = (booked || picked) && end && startMin != null;

  const nav = (d: string, v = view) => `${path}?view=${v}&date=${d}`;

  const change = (next: SlotValue) => {
    setSlot(next);
    setPicked(true);
    // Typing a date takes the calendar there. A half-typed year is ignored.
    if (next.date !== slot.date && next.date >= "2000") router.replace(nav(next.date), { scroll: false });
  };

  // This job is drawn where the form says, in place of where it was saved.
  const others = items.filter((i) => i.id !== booked?.id);
  const preview: CalendarItem[] = showing
    ? [{
        id: PREVIEW, local_date: slot.date, start_min: startMin, minutes: 0,
        end_date: end.date, end_min: end.min,
        status: "scheduled", bay_id: slot.bay_id || null,
        bay_name: bays.find((b) => b.id === slot.bay_id)?.name ?? null,
        tech_id: null, tech_name: null, customer_name: order.customer, vehicle: order.vehicle,
        concern: null, work_order_id: order.id, work_order_number: order.number,
      }]
    : [];

  const { from } = calendarRange(view, date);
  const move = (n: number) =>
    view === "month" ? addMonths(date, n) : addDays(date, n * (view === "week" ? 7 : 1));
  const heading = view === "month"
    ? formatMonthYear(startOfMonth(date))
    : view === "week"
      ? `${formatMonthDay(from)} – ${formatMonthDay(addDays(from, 6))}`
      : formatLong(date);

  return (
    <div className="space-y-5">
      <div className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 py-3">
        <div>
          <Link href={`/app/orders/${order.id}`} className="text-sm text-steel hover:text-ink">← Work order #{order.number}</Link>
          <h1 className="mt-1 text-2xl font-bold">{booked ? "Edit appointment" : "Schedule appointment"}</h1>
          <p className="text-steel">
            <span className="font-medium text-ink">{order.customer}</span> · {order.vehicle}
          </p>
        </div>
        <button type="submit" form="schedule-form" className={btn}>Save Appointment</button>
      </div>

      <p role="status" className={`rounded-md px-4 py-3 text-sm ${
        changed || !booked ? "bg-amber-50 text-amber-800" : "bg-blue-50 text-blue-800"
      }`}>
        {!showing
          ? "Click a slot on the calendar to place this job, then press Save Appointment."
          : <>
              {changed || !booked ? "Not saved yet: " : "Booked for "}
              <span className="font-semibold">{bookingWhen(slot.date, startMin, end)}</span>
              {slot.bay_id ? ` in ${bays.find((b) => b.id === slot.bay_id)?.name}` : " with no bay"}.
              {(changed || !booked) && " Press Save Appointment to keep it."}
            </>}
      </p>

      <div className="grid gap-6 lg:grid-cols-[19rem_minmax(0,1fr)] lg:items-start">
        <ActionForm id="schedule-form" action={scheduleWorkOrder} className={`${card} p-4`} keepAfterSuccess>
          <AppointmentFields
            value={slot} onChange={change} defaults={{ tech_id: techId, concern }}
            bays={bays} techs={techs} stacked
            due={{ hours: ctx, current: dueOn }}
          />
          <input type="hidden" name="work_order_id" value={order.id} />
        </ActionForm>

        <section className="min-w-0 space-y-3" aria-label="Calendar">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold">{heading}</h2>
              <p className="text-xs text-steel">
                {view === "month" ? "Click a day to see its bays." : "Click an open slot to move this job there."}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex gap-1 rounded-lg bg-slate-100 p-1 text-sm">
                {(["day", "week", "month"] as const).map((v) => (
                  <Link key={v} href={nav(date, v)} replace scroll={false}
                    className={`rounded-md px-3 py-1.5 font-medium capitalize ${view === v ? navActive : "text-steel hover:text-ink"}`}>
                    {v}
                  </Link>
                ))}
              </div>
              <Link href={nav(move(-1))} replace scroll={false} className={btnGhost} aria-label="Previous">←</Link>
              <Link href={nav(ctx.today)} replace scroll={false} className={btnGhost}>Today</Link>
              <Link href={nav(move(1))} replace scroll={false} className={btnGhost} aria-label="Next">→</Link>
            </div>
          </div>

          <BayFilter bays={bays} selected={bayFilter} onSelect={setBayFilter} />

          <CalendarBoard
            view={view} date={date} ctx={ctx} items={[...others, ...preview]} bays={bays} canEdit embedded
            highlightId={PREVIEW} bayId={bayFilter}
            onSlot={(d, time, bay) => {
              setSlot({ ...slot, date: d, time, bay_id: bay === undefined ? slot.bay_id : bay === "none" ? "" : bay });
              setPicked(true);
            }}
            dayHref={(d) => nav(d, "day")}
          />
        </section>
      </div>
    </div>
  );
}

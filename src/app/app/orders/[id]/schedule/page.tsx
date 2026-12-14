import { notFound, redirect } from "next/navigation";
import { requireSession } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { getOrder, listTechnicians } from "@/lib/queries";
import { getAppointment, getScheduleContext, listBays, listCalendar } from "@/lib/schedule-queries";
import { isDateString, toTimeInput } from "@/lib/dates";
import { bookingLength } from "@/lib/booking";
import { LiveRefresh } from "@/components/LiveRefresh";
import { calendarRange, calendarViewName } from "../../../schedule/CalendarBoard";
import { RememberView } from "../../../schedule/RememberView";
import { restoreCalendarView } from "../../../schedule/restore-view";
import { ScheduleBoard } from "./ScheduleBoard";

export const dynamic = "force-dynamic";

/**
 * Choose the service slot agreed with the customer for an approved quote, or move
 * one already booked, with the shop's calendar alongside so a hoist or a time
 * isn't booked twice.
 */
export default async function ScheduleWorkOrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ view?: string; date?: string }>;
}) {
  const session = await requireSession();
  if (!can(session.role, "appointments.edit", session.extraRoles)) redirect("/app?denied=booking appointments");

  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const data = await getOrder(session, id);
  if (!data) notFound();
  const { order, labour } = data;

  const sp = await searchParams;
  await restoreCalendarView(session.userId, `/app/orders/${id}/schedule`, sp);
  const [ctx, bays, techs, existing] = await Promise.all([
    getScheduleContext(session),
    listBays(session),
    listTechnicians(session),
    order.appointment_id ? getAppointment(session, order.appointment_id) : Promise.resolve(null),
  ]);
  const held = existing?.appt;
  const booked = held && ["scheduled", "confirmed", "arrived"].includes(held.status) ? held : null;
  if (!booked && !["approved", "scheduled"].includes(order.status)) redirect(`/app/orders/${order.id}`);

  // The date on the form is the date the calendar shows.
  const view = calendarViewName(sp.view);
  const date = isDateString(sp.date) ? sp.date : booked?.local_date ?? ctx.today;
  const { from, to } = calendarRange(view, date);
  const items = await listCalendar(session, from, to);

  // A new booking starts from the quote: its billed hours (to the next quarter
  // hour), the technician on its labour and the customer's concern.
  const quotedHours = Math.ceil(labour.reduce((sum, l) => sum + Number(l.billed_hours), 0) * 4) / 4;
  const length = booked
    ? bookingLength(booked.local_date, booked.start_min, { date: booked.end_date, min: booked.end_min }, ctx)
    : null;

  return (
    <>
      <LiveRefresh everyMs={20000} />
      <RememberView userId={session.userId} view={view} />
      <ScheduleBoard
        order={{ id: order.id, number: order.number, customer: order.customer_name, vehicle: order.vehicle }}
        ctx={ctx} bays={bays} techs={techs} items={items} view={view} date={date}
        booked={booked && {
          id: booked.id, local_date: booked.local_date, start_min: booked.start_min,
          end_date: booked.end_date, end_min: booked.end_min,
        }}
        initial={{
          date: booked?.local_date ?? date,
          time: booked ? toTimeInput(booked.start_min) : toTimeInput(ctx.open_hour * 60 + 60),
          length: String(length?.length ?? (Math.min(quotedHours, 240) || 1)),
          unit: length?.unit ?? "hours",
          bay_id: booked?.bay_id ?? "",
        }}
        techId={booked ? booked.tech_id : labour.find((l) => techs.some((t) => t.id === l.tech_id))?.tech_id}
        concern={booked ? booked.concern : order.concern}
        dueOn={order.due_on !== booked?.end_date ? order.due_on : null}
      />
    </>
  );
}

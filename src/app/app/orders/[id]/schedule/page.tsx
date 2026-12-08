import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireSession } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { getOrder, listTechnicians } from "@/lib/queries";
import { getAppointment, getScheduleContext, listBays } from "@/lib/schedule-queries";
import { ActionForm } from "@/components/ActionForm";
import { btn, btnGhost, card } from "@/components/ui";
import { scheduleWorkOrder } from "../../../schedule/actions";
import { AppointmentFields } from "../../../schedule/AppointmentFields";

export const dynamic = "force-dynamic";

/** Choose the service slot agreed with the customer for an approved quote. */
export default async function ScheduleWorkOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  if (!can(session.role, "appointments.edit", session.extraRoles)) redirect("/app?denied=booking appointments");

  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const data = await getOrder(session, id);
  if (!data) notFound();
  const { order, labour } = data;
  if (order.status !== "approved") redirect(`/app/orders/${order.id}`);

  const [ctx, bays, techs, existing] = await Promise.all([
    getScheduleContext(session),
    listBays(session),
    listTechnicians(session),
    order.appointment_id ? getAppointment(session, order.appointment_id) : Promise.resolve(null),
  ]);
  const held = existing?.appt;
  const booked = held && ["scheduled", "confirmed", "arrived"].includes(held.status) ? held : null;

  // A new booking starts from the quote: its billed hours (to the next quarter
  // hour), the technician on its labour and the customer's concern.
  const quotedMinutes = Math.ceil(labour.reduce((sum, l) => sum + Number(l.billed_hours), 0) * 4) * 15;
  const defaults = booked
    ? {
        date: booked.local_date, time: booked.start_time, minutes: booked.minutes,
        bay_id: booked.bay_id, tech_id: booked.tech_id, concern: booked.concern,
      }
    : {
        date: ctx.today,
        minutes: quotedMinutes ? Math.min(quotedMinutes, 1440) : 60,
        tech_id: labour.find((l) => techs.some((t) => t.id === l.tech_id))?.tech_id,
        concern: order.concern,
      };

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <Link href={`/app/orders/${order.id}`} className="text-sm text-steel hover:text-ink">← Work order #{order.number}</Link>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">Schedule appointment</h1>
            <p className="text-steel">
              <span className="font-medium text-ink">{order.customer_name}</span> · {order.vehicle}
            </p>
          </div>
          <Link href="/app/schedule" target="_blank" className={btnGhost}>View Calendar</Link>
        </div>
      </div>

      {booked && (
        <p className="rounded-md bg-blue-50 px-4 py-3 text-sm text-blue-800">
          This job is already on the calendar. Confirm the slot below, or change it and save to move it.
        </p>
      )}

      <ActionForm action={scheduleWorkOrder} className={`${card} space-y-5 p-5`} keepAfterSuccess>
        <input type="hidden" name="work_order_id" value={order.id} />
        <AppointmentFields defaults={defaults} bays={bays} techs={techs} />
        <button className={btn}>Save Appointment</button>
      </ActionForm>
    </div>
  );
}

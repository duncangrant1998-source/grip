"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { inShop } from "@/lib/auth";
import { runAction, redirect, type ActionState } from "@/lib/action";
import { isDateString, parseTimeToMinutes, toTimeInput } from "@/lib/dates";
import { bookingEnd, MAX_DAYS, MAX_HOURS, type ShopHours } from "@/lib/booking";
import { getScheduleContext } from "@/lib/schedule-queries";
import type { TransactionSql } from "postgres";

const uuid = z.string().uuid();
const optUuid = z.preprocess((v) => (v === "" || v == null ? undefined : v), uuid.optional());

function bad(p: { success: false; error: z.ZodError }): ActionState {
  return { error: p.error.issues[0]?.message ?? "Check the form and try again." };
}

function refresh(id?: string) {
  revalidatePath("/app/schedule");
  if (id) revalidatePath(`/app/schedule/${id}`);
  revalidatePath("/app");
}

const slot = {
  date: z.string().refine(isDateString, "Choose a valid date."),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Choose a valid time."),
  length: z.coerce.number({ invalid_type_error: "Choose how long it will take." })
    .positive("Choose how long it will take.").max(MAX_HOURS, "That's too long."),
  unit: z.enum(["hours", "days"]),
  bay_id: optUuid,
  tech_id: optUuid,
  due_on: z.preprocess((v) => (v === "" || v == null ? undefined : v),
    z.string().refine(isDateString, "Choose a valid due date.").optional()),
  concern: z.string().trim().max(2000).optional(),
};

type Slot = {
  date: string; time: string; length: number; unit: "hours" | "days";
  bay_id?: string; tech_id?: string; due_on?: string;
};

/** The booking's start and its length in real minutes, from what the form says. */
async function measure(tx: TransactionSql, a: Slot, hours: ShopHours) {
  const end = bookingEnd(a.date, parseTimeToMinutes(a.time)!, a.length, a.unit, hours);
  if (!end) {
    throw Object.assign(new Error(a.unit === "days"
      ? `Book 1 to ${MAX_DAYS} whole days, starting before closing time.`
      : "Check how long the job will take."), { code: "P0001" });
  }
  const start = `${a.date} ${a.time}`;
  const until = end.min >= 1440 ? `${end.date} 24:00` : `${end.date} ${toTimeInput(end.min)}`;
  // Measured in the database so a clock change in between is counted properly.
  const [{ minutes }] = await tx<{ minutes: number }[]>`
    SELECT round(extract(epoch FROM
             (${until}::text::timestamp AT TIME ZONE grip.shop_timezone())
           - (${start}::text::timestamp AT TIME ZONE grip.shop_timezone())) / 60)::int AS minutes`;
  // A job can't be due before the booking is over. Left blank, it is due then.
  const lastDay = end.date;
  if (a.due_on && a.due_on < lastDay) {
    throw Object.assign(new Error("The due date is before the booking ends."), { code: "P0001" });
  }
  return { start, minutes, dueOn: a.due_on ?? lastDay };
}

/**
 * The booking functions stop at 24 hours, so a longer job is booked for its
 * first day and then stretched. The slot is checked over the whole span first,
 * and the table's own no-overlap rules still apply.
 */
const FIRST_DAY = 1440;
async function stretch(tx: TransactionSql, id: string, a: Slot, minutes: number) {
  if (minutes <= FIRST_DAY) return;
  await tx`
    SELECT grip.assert_slot_free(${a.bay_id ?? null}, ${a.tech_id ?? null}, p.starts_at,
             p.starts_at + ${minutes}::int * interval '1 minute', p.id)
    FROM grip.appointments p WHERE p.id = ${id}`;
  await tx`UPDATE grip.appointments SET estimated_minutes = ${minutes} WHERE id = ${id}`;
}

/**
 * The shop's wall-clock time goes to the database as TEXT and is cast there.
 * Passing it as a typed timestamp makes the driver reinterpret it through the
 * server's own timezone, which would move every booking by the server's offset.
 */
export async function createAppointment(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({ customer_id: uuid, vehicle_id: uuid, ...slot })
    .safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const a = parsed.data;

  // Booking starts the work order too, so the person lands on it: the concern,
  // the quote and the parts desk's view all begin here rather than at a later step.
  return runAction("appointments.edit", async (session) => {
    const hours = await getScheduleContext(session);
    const row = await inShop(session, async (tx) => {
      const { start, minutes, dueOn } = await measure(tx, a, hours);
      const [made] = await tx<{ id: string }[]>`
        SELECT grip.create_appointment_with_order(
          ${a.customer_id}, ${a.vehicle_id}, ${start}::text::timestamp,
          ${Math.min(minutes, FIRST_DAY)}, ${a.bay_id ?? null}, ${a.tech_id ?? null}, ${a.concern ?? null}) AS id`;
      const [{ appointment_id }] = await tx<{ appointment_id: string }[]>`
        SELECT appointment_id FROM grip.work_orders WHERE id = ${made.id}`;
      await stretch(tx, appointment_id, a, minutes);
      await tx`UPDATE grip.work_orders SET due_on = ${dueOn}::text::date WHERE id = ${made.id}`;
      return made;
    });
    refresh();
    revalidatePath("/app/orders");
    redirect(`/app/orders/${row.id}`);
  });
}

/**
 * Puts an approved work order on the calendar for the slot agreed with the
 * customer. An order booked from the calendar already holds a slot, so that one
 * is confirmed or moved; an order never holds two live bookings.
 */
export async function scheduleWorkOrder(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({ work_order_id: uuid, ...slot }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const a = parsed.data;

  return runAction("appointments.edit", async (session) => {
    const hours = await getScheduleContext(session);
    await inShop(session, async (tx) => {
      // Locked, so two people pressing Save at once cannot book it twice.
      const [wo] = await tx<
        { customer_id: string; vehicle_id: string; status: string; appointment_id: string | null; appt_status: string | null }[]
      >`SELECT w.customer_id, w.vehicle_id, w.status, w.appointment_id,
               (SELECT p.status FROM grip.appointments p WHERE p.id = w.appointment_id) AS appt_status
        FROM grip.work_orders w WHERE w.id = ${a.work_order_id} FOR UPDATE OF w`;
      if (!wo) throw Object.assign(new Error("Work order not found."), { code: "P0001" });
      const live = !!wo.appointment_id && ["scheduled", "confirmed", "arrived"].includes(wo.appt_status ?? "");
      if (!live && !["approved", "scheduled"].includes(wo.status)) {
        throw Object.assign(new Error("Only an approved quote can be scheduled."), { code: "P0001" });
      }

      const { start, minutes, dueOn } = await measure(tx, a, hours);
      if (live && wo.appointment_id) {
        await tx`
          SELECT grip.update_appointment(
            ${wo.appointment_id}, ${start}::text::timestamp, ${Math.min(minutes, FIRST_DAY)},
            ${a.bay_id ?? null}, ${a.tech_id ?? null}, ${a.concern ?? null})`;
        await stretch(tx, wo.appointment_id, a, minutes);
      } else {
        const [made] = await tx<{ id: string }[]>`
          SELECT grip.create_appointment(
            ${wo.customer_id}, ${wo.vehicle_id}, ${start}::text::timestamp,
            ${Math.min(minutes, FIRST_DAY)}, ${a.bay_id ?? null}, ${a.tech_id ?? null}, ${a.concern ?? null}) AS id`;
        await tx`UPDATE grip.work_orders SET appointment_id = ${made.id} WHERE id = ${a.work_order_id}`;
        await stretch(tx, made.id, a, minutes);
      }
      await tx`UPDATE grip.work_orders SET due_on = ${dueOn}::text::date WHERE id = ${a.work_order_id}`;
      await tx`
        SELECT grip.log_audit('work_order.scheduled', 'work_order', ${a.work_order_id},
          jsonb_build_object('starts_local', ${start}::text, 'due_on', ${dueOn}::text))`;
    });
    refresh();
    revalidatePath(`/app/orders/${a.work_order_id}`);
    redirect(`/app/orders/${a.work_order_id}`);
  });
}

export async function updateAppointment(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({ id: uuid, ...slot }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const a = parsed.data;

  return runAction("appointments.edit", async (session) => {
    const hours = await getScheduleContext(session);
    await inShop(session, async (tx) => {
      const { start, minutes } = await measure(tx, a, hours);
      await tx`
        SELECT grip.update_appointment(
          ${a.id}, ${start}::text::timestamp, ${Math.min(minutes, FIRST_DAY)},
          ${a.bay_id ?? null}, ${a.tech_id ?? null}, ${a.concern ?? null})`;
      await stretch(tx, a.id, a, minutes);
    });
    refresh(a.id);
  });
}

export async function setAppointmentStatus(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({
    id: uuid,
    to: z.enum(["confirmed", "arrived", "in_progress", "completed", "cancelled", "no_show"]),
  }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);

  return runAction("appointments.edit", async (session) => {
    await inShop(session, (tx) => tx`
      SELECT grip.set_appointment_status(${parsed.data.id}, ${parsed.data.to}::grip.appointment_status)`);
    refresh(parsed.data.id);
  });
}

export async function convertToWorkOrder(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({ id: uuid }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);

  return runAction("workorders.create", async (session) => {
    const [row] = await inShop(session, (tx) => tx<{ wo: string }[]>`
      SELECT grip.convert_appointment_to_work_order(${parsed.data.id}) AS wo`);
    refresh(parsed.data.id);
    revalidatePath("/app/orders");
    redirect(`/app/orders/${row.wo}`);
  });
}

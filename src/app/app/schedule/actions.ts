"use server";

import { revalidatePath } from "next/cache";
import { RedirectType } from "next/navigation";
import { z } from "zod";
import { inShop } from "@/lib/auth";
import { runAction, redirect, type ActionState } from "@/lib/action";
import { isDateString } from "@/lib/dates";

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
  minutes: z.coerce.number({ invalid_type_error: "Choose how long it will take." })
    .int().min(5, "That's too short.").max(1440, "That's too long."),
  bay_id: optUuid,
  tech_id: optUuid,
  concern: z.string().trim().max(2000).optional(),
};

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
    const [row] = await inShop(session, (tx) => tx<{ id: string }[]>`
      SELECT grip.create_appointment_with_order(
        ${a.customer_id}, ${a.vehicle_id}, ${`${a.date} ${a.time}`}::text::timestamp,
        ${a.minutes}, ${a.bay_id ?? null}, ${a.tech_id ?? null}, ${a.concern ?? null}) AS id`);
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
  // `stay` carries the calendar view when the move was a click on the calendar.
  const parsed = z.object({
    work_order_id: uuid, ...slot, stay: z.enum(["", "day", "week", "month"]).optional(),
  }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const a = parsed.data;
  const startsLocal = `${a.date} ${a.time}`;

  return runAction("appointments.edit", async (session) => {
    await inShop(session, async (tx) => {
      // Locked, so two people pressing Save at once cannot book it twice.
      const [wo] = await tx<
        { customer_id: string; vehicle_id: string; status: string; appointment_id: string | null; appt_status: string | null }[]
      >`SELECT w.customer_id, w.vehicle_id, w.status, w.appointment_id,
               (SELECT p.status FROM grip.appointments p WHERE p.id = w.appointment_id) AS appt_status
        FROM grip.work_orders w WHERE w.id = ${a.work_order_id} FOR UPDATE OF w`;
      if (!wo) throw Object.assign(new Error("Work order not found."), { code: "P0001" });
      if (wo.status !== "approved") {
        throw Object.assign(new Error("Only an approved quote can be scheduled."), { code: "P0001" });
      }

      if (wo.appointment_id && ["scheduled", "confirmed", "arrived"].includes(wo.appt_status ?? "")) {
        await tx`
          SELECT grip.update_appointment(
            ${wo.appointment_id}, ${startsLocal}::text::timestamp, ${a.minutes},
            ${a.bay_id ?? null}, ${a.tech_id ?? null}, ${a.concern ?? null})`;
      } else {
        const [made] = await tx<{ id: string }[]>`
          SELECT grip.create_appointment(
            ${wo.customer_id}, ${wo.vehicle_id}, ${startsLocal}::text::timestamp,
            ${a.minutes}, ${a.bay_id ?? null}, ${a.tech_id ?? null}, ${a.concern ?? null}) AS id`;
        await tx`UPDATE grip.work_orders SET appointment_id = ${made.id} WHERE id = ${a.work_order_id}`;
      }
      await tx`
        SELECT grip.log_audit('work_order.scheduled', 'work_order', ${a.work_order_id},
          jsonb_build_object('starts_local', ${startsLocal}::text))`;
    });
    refresh();
    revalidatePath(`/app/orders/${a.work_order_id}`);
    if (a.stay) {
      redirect(`/app/orders/${a.work_order_id}/schedule?view=${a.stay}&date=${a.date}&saved=1`, RedirectType.replace);
    }
    redirect(`/app/orders/${a.work_order_id}`);
  });
}

export async function updateAppointment(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({ id: uuid, ...slot }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const a = parsed.data;

  return runAction("appointments.edit", async (session) => {
    await inShop(session, (tx) => tx`
      SELECT grip.update_appointment(
        ${a.id}, ${`${a.date} ${a.time}`}::text::timestamp, ${a.minutes},
        ${a.bay_id ?? null}, ${a.tech_id ?? null}, ${a.concern ?? null})`);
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

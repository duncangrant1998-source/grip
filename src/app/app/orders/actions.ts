"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { setWorkOrderPartQty } from "@/lib/line-qty";
import { inShop } from "@/lib/auth";
import { runAction, redirect, type ActionState } from "@/lib/action";
import { can, canTransition, statusChoices, type WorkOrderStatus } from "@/lib/permissions";
import { canSeeOrder, ownEmployeeId } from "@/lib/queries";
import { sendClientMessage as sendViaProvider } from "@/lib/client-notify";
import { isDateString } from "@/lib/dates";

/** "13" or "12.5" as basis points; empty means "use the shop's rate". */
const percent = z.preprocess((v) => (v === "" || v == null ? null : Math.round(Number(v) * 100)),
  z.number().int().nullable());
const uuid = z.string().uuid();
const num = (max: number) =>
  z.coerce.number({ invalid_type_error: "Enter a number." }).finite().min(0, "Can't be negative.").max(max);
const optNum = (max: number) =>
  z.preprocess((v) => (v === "" || v == null ? undefined : v), num(max).optional());
const optUuid = z.preprocess((v) => (v === "" || v == null ? undefined : v), uuid.optional());
const checked = z.preprocess((v) => v === "on" || v === "true", z.boolean());

function bad(parsed: { success: false; error: z.ZodError }): ActionState {
  return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
}

function refresh(orderId: string) {
  revalidatePath(`/app/orders/${orderId}`);
  revalidatePath("/app/orders");
}

export async function createOrder(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({
    customer_id: uuid,
    vehicle_id: uuid,
    concern: z.string().trim().max(2000).optional(),
    mileage_in: z.preprocess((v) => (v === "" || v == null ? undefined : String(v).replace(/[,\s]|km$/gi, "")),
      z.coerce.number({ invalid_type_error: "Mileage is a number, like 128400." })
        .int("Mileage is a whole number.").min(0).max(3_000_000).optional()),
  }).safeParse(Object.fromEntries(form));
  if (!parsed.success) {
    const bad = parsed.error.issues[0];
    // Only a missing customer or vehicle is that; anything else names its own field.
    return { error: ["customer_id", "vehicle_id"].includes(String(bad?.path[0]))
      ? "Choose a customer and a vehicle."
      : bad?.message ?? "Check the form and try again." };
  }
  const o = parsed.data;

  return runAction("workorders.create", async (session) => {
    const [row] = await inShop(session, (tx) => tx<{ create_work_order: string }[]>`
      SELECT grip.create_work_order(${o.customer_id}, ${o.vehicle_id},
                                    ${o.concern ?? null}, ${o.mileage_in ?? null})`);
    revalidatePath("/app/orders");
    redirect(`/app/orders/${row.create_work_order}`);
  });
}

// --- lines: either desk may add to the same order ------------------------------

export async function addLabour(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({
    work_order_id: uuid,
    description: z.string().trim().min(1, "Describe the work.").max(300),
    hours: num(999),
    actual_hours: optNum(999),
    rate: optNum(10_000),
    mode: z.enum(["flat_rate", "straight_time"]).optional(),
    tech_id: optUuid,
    taxable: checked,
    pricing_tier_id: optUuid,
  }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const l = parsed.data;

  let jobId: string | undefined;
  const result = await runAction("workorders.addLabour", async (session) => {
    if (!(await canSeeOrder(session, l.work_order_id))) {
      throw Object.assign(new Error("Work order not found."), { code: "P0001" });
    }

    // A technician writes labour against themselves, at the shop's rate. They
    // cannot assign it to a colleague or reprice it.
    let techId = l.tech_id ?? null;
    let rate = l.rate ?? null;
    if (session.role === "technician") {
      techId = await ownEmployeeId(session);
      rate = null;
    }

    const [row] = await inShop(session, (tx) => tx<{ id: string }[]>`
      SELECT grip.add_labour_line(${l.work_order_id}, ${l.description}, ${l.hours},
        ${l.actual_hours ?? null}, ${rate}, ${l.mode ?? null}, ${techId}, ${l.taxable},
        ${l.pricing_tier_id ?? null}) AS id`);
    jobId = row.id;
    refresh(l.work_order_id);
  });
  return { ...result, jobId };
}

export async function updateLabour(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({
    work_order_id: uuid,
    line_id: uuid,
    description: z.string().trim().min(1, "Describe the work.").max(300),
    hours: num(999),
    actual_hours: optNum(999),
    rate: num(10_000),
    mode: z.enum(["flat_rate", "straight_time"]),
    tech_id: optUuid,
    taxable: checked,
  }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const l = parsed.data;

  return runAction("workorders.addLabour", async (session) => {
    if (!(await canSeeOrder(session, l.work_order_id))) {
      throw Object.assign(new Error("Work order not found."), { code: "P0001" });
    }
    await inShop(session, async (tx) => {
      let techId = l.tech_id ?? null;
      let rate = l.rate;
      let mode = l.mode;
      let taxable = l.taxable;
      if (session.role === "technician") {
        // Hours and description only. Who it is assigned to, how it is billed,
        // whether it is taxed and the price are not a technician's to change.
        const [cur] = await tx<
          { tech_id: string | null; rate: string; billing_mode: "flat_rate" | "straight_time"; is_taxable: boolean }[]
        >`SELECT tech_id, rate, billing_mode, is_taxable
          FROM grip.work_order_labour_lines WHERE id = ${l.line_id}`;
        techId = cur?.tech_id ?? null;
        rate = Number(cur?.rate ?? 0);
        mode = cur?.billing_mode ?? mode;
        taxable = cur?.is_taxable ?? taxable;
      }
      await tx`SELECT grip.update_labour_line(${l.line_id}, ${l.description}, ${l.hours},
        ${l.actual_hours ?? null}, ${rate}, ${mode}::grip.labour_billing_mode, ${techId}, ${taxable})`;
    });
    refresh(l.work_order_id);
  });
}

export async function removeLabour(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({ work_order_id: uuid, line_id: uuid }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const l = parsed.data;

  return runAction("workorders.addLabour", async (session) => {
    if (!(await canSeeOrder(session, l.work_order_id))) {
      throw Object.assign(new Error("Work order not found."), { code: "P0001" });
    }
    await inShop(session, (tx) => tx`SELECT grip.remove_labour_line(${l.line_id})`);
    refresh(l.work_order_id);
  });
}

export async function addPart(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({
    work_order_id: uuid,
    part_id: uuid,
    qty: z.coerce.number().int("Whole numbers only.").min(1, "Quantity must be at least 1.").max(9999),
    allow_backorder: checked,
    pricing_tier_id: optUuid,
    labour_line_id: optUuid,
  }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const p = parsed.data;

  return runAction("workorders.addPart", async (session) => {
    if (!(await canSeeOrder(session, p.work_order_id))) {
      throw Object.assign(new Error("Work order not found."), { code: "P0001" });
    }
    await inShop(session, async (tx) => {
      // Read by the trigger that puts the new line on its job (migration 0036).
      await tx`SELECT set_config('grip.job_id', ${p.labour_line_id ?? ""}, true)`;
      await tx`
        SELECT grip.add_part_to_work_order(${p.work_order_id}, ${p.part_id}, ${p.qty},
                                           ${session.userId}, ${p.allow_backorder}, ${null},
                                           ${p.pricing_tier_id ?? null})`;
    });
    refresh(p.work_order_id);
  });
}

/** A part line's quantity, typed straight onto the line. */
export async function setPartLineQty(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({
    work_order_id: uuid,
    line_id: uuid,
    qty: z.coerce.number().int("Whole numbers only.").min(1, "Quantity must be at least 1.").max(9999),
  }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const p = parsed.data;

  return runAction("workorders.addPart", async (session) => {
    if (!(await canSeeOrder(session, p.work_order_id))) {
      throw Object.assign(new Error("Work order not found."), { code: "P0001" });
    }
    await inShop(session, (tx) =>
      setWorkOrderPartQty(tx, session.userId, p.work_order_id, p.line_id, p.qty));
    refresh(p.work_order_id);
  });
}

/** Moves a part line to another job on the same order, or off every job. */
export async function setPartLineJob(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({ work_order_id: uuid, line_id: uuid, labour_line_id: optUuid })
    .safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const p = parsed.data;

  return runAction("workorders.addPart", async (session) => {
    if (!(await canSeeOrder(session, p.work_order_id))) {
      throw Object.assign(new Error("Work order not found."), { code: "P0001" });
    }
    await inShop(session, (tx) => tx`
      SELECT grip.set_part_line_job(${p.line_id}, ${p.labour_line_id ?? null})`);
    refresh(p.work_order_id);
  });
}

/** Changes which CP tier prices a part line already on the order — recomputes the price right away. */
export async function setPartLinePricingTier(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({ work_order_id: uuid, line_id: uuid, pricing_tier_id: optUuid })
    .safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const p = parsed.data;

  return runAction("workorders.addPart", async (session) => {
    if (!(await canSeeOrder(session, p.work_order_id))) {
      throw Object.assign(new Error("Work order not found."), { code: "P0001" });
    }
    await inShop(session, (tx) => tx`
      SELECT grip.set_part_line_pricing_tier(${p.line_id}, ${p.pricing_tier_id ?? null})`);
    refresh(p.work_order_id);
  });
}

/**
 * A part line's price, typed straight onto the line — the parts equivalent of
 * editing a labour charge. The price box and the amount box both land here:
 * an edited amount arrives already divided by the qty.
 */
export async function setPartLinePrice(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({ work_order_id: uuid, line_id: uuid, unit_price: num(1_000_000) })
    .safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const p = parsed.data;

  return runAction("workorders.addPart", async (session) => {
    if (!(await canSeeOrder(session, p.work_order_id))) {
      throw Object.assign(new Error("Work order not found."), { code: "P0001" });
    }
    try {
      await inShop(session, (tx) => tx`SELECT grip.set_part_line_price(${p.line_id}, ${p.unit_price})`);
    } catch (err) {
      // 42883 = function doesn't exist: this database hasn't had migration
      // 0031 applied yet. Say so plainly instead of a generic failure.
      if ((err as { code?: string }).code === "42883") {
        throw Object.assign(
          new Error("Price editing needs a one-time database update (migration 0031) before it can save."),
          { code: "P0001" },
        );
      }
      throw err;
    }
    refresh(p.work_order_id);
  });
}

/** Whether the part's manufacturer/supplier warranty text prints on this line's invoice. */
export async function setPartLineManufacturerWarranty(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({ work_order_id: uuid, line_id: uuid, show: checked })
    .safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const p = parsed.data;

  return runAction("workorders.addPart", async (session) => {
    if (!(await canSeeOrder(session, p.work_order_id))) {
      throw Object.assign(new Error("Work order not found."), { code: "P0001" });
    }
    await inShop(session, (tx) => tx`SELECT grip.set_part_line_manufacturer_warranty(${p.line_id}, ${p.show})`);
    refresh(p.work_order_id);
  });
}

/**
 * Marks a part line as warranty work: the customer is charged nothing for it.
 * Needs a technician attributed to the original job — part lines carry no
 * tech of their own — and the claim is logged so admin can see which parts
 * and which techs keep generating warranty work.
 */
export async function setPartLineWarranty(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({
    work_order_id: uuid, line_id: uuid, warranty: checked,
    tech_id: optUuid, note: z.string().trim().max(500).optional(),
  }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const p = parsed.data;

  return runAction("workorders.addPart", async (session) => {
    if (!(await canSeeOrder(session, p.work_order_id))) {
      throw Object.assign(new Error("Work order not found."), { code: "P0001" });
    }
    if (p.warranty && !p.tech_id) {
      throw Object.assign(new Error("Pick which technician worked on the vehicle."), { code: "P0001" });
    }
    await inShop(session, (tx) => tx`
      SELECT grip.set_part_line_warranty(${p.line_id}, ${p.warranty}, ${p.tech_id ?? null}, ${p.note ?? null})`);
    refresh(p.work_order_id);
  });
}

/** Marks a labour line as warranty work — the tech is already on the line, so nothing more is needed. */
export async function setLabourLineWarranty(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({
    work_order_id: uuid, line_id: uuid, warranty: checked, note: z.string().trim().max(500).optional(),
  }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const l = parsed.data;

  return runAction("workorders.addLabour", async (session) => {
    if (!(await canSeeOrder(session, l.work_order_id))) {
      throw Object.assign(new Error("Work order not found."), { code: "P0001" });
    }
    await inShop(session, (tx) => tx`
      SELECT grip.set_labour_line_warranty(${l.line_id}, ${l.warranty}, ${l.note ?? null})`);
    refresh(l.work_order_id);
  });
}

// --- vehicle check-in photos -----------------------------------------------------

const CHECKIN_PHOTO_MIME = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]);
const MAX_CHECKIN_PHOTO_BYTES = 8_000_000;

export async function uploadCheckinPhoto(_prev: ActionState, form: FormData): Promise<ActionState> {
  const work_order_id = String(form.get("work_order_id") ?? "");
  const position = String(form.get("position") ?? "other");
  const note = String(form.get("note") ?? "").trim().slice(0, 300) || null;
  if (!uuid.safeParse(work_order_id).success) return { error: "Work order not found." };
  if (!["front", "rear", "left", "right", "other"].includes(position)) return { error: "Choose a side." };

  const file = form.get("photo");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a photo to upload." };
  if (!CHECKIN_PHOTO_MIME.has(file.type)) return { error: "Upload a JPEG, PNG, WebP or HEIC photo." };
  if (file.size > MAX_CHECKIN_PHOTO_BYTES) return { error: "That photo is too large — keep it under 8 MB." };

  const buf = Buffer.from(await file.arrayBuffer());

  return runAction("workorders.checkin", async (session) => {
    if (!(await canSeeOrder(session, work_order_id))) {
      throw Object.assign(new Error("Work order not found."), { code: "P0001" });
    }
    await inShop(session, (tx) => tx`
      SELECT grip.add_checkin_photo(${work_order_id}, ${position}::grip.checkin_photo_position,
        ${note}, ${file.type}, ${file.size}, ${buf})`);
    refresh(work_order_id);
  });
}

export async function removeCheckinPhoto(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({ work_order_id: uuid, photo_id: uuid }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const p = parsed.data;

  return runAction("workorders.checkin", async (session) => {
    if (!(await canSeeOrder(session, p.work_order_id))) {
      throw Object.assign(new Error("Work order not found."), { code: "P0001" });
    }
    await inShop(session, (tx) => tx`SELECT grip.remove_checkin_photo(${p.photo_id})`);
    refresh(p.work_order_id);
  });
}

export async function removePart(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({ work_order_id: uuid, line_id: uuid }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const p = parsed.data;

  return runAction("workorders.addPart", async (session) => {
    if (!(await canSeeOrder(session, p.work_order_id))) {
      throw Object.assign(new Error("Work order not found."), { code: "P0001" });
    }
    await inShop(session, (tx) => tx`
      SELECT grip.remove_part_from_work_order(${p.line_id}, ${session.userId})`);
    refresh(p.work_order_id);
  });
}

/**
 * Types a shortcut code on a work order: its labour and parts are added in one
 * step. Each half is only added if the person's role may add it — a parts
 * advisor gets the parts of "LOF", a technician gets the labour.
 */
export async function applyShortcut(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({
    work_order_id: uuid,
    code: z.string().trim().min(1, "Type a shortcut code.").max(12),
    tech_id: optUuid,
  }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const s = parsed.data;

  return runAction(null, async (session) => {
    const labour = can(session.role, "workorders.addLabour", session.extraRoles);
    const parts = can(session.role, "workorders.addPart", session.extraRoles);
    if (!labour && !parts) {
      throw Object.assign(new Error("You can't add lines to a work order."), { code: "P0001" });
    }
    if (!(await canSeeOrder(session, s.work_order_id))) {
      throw Object.assign(new Error("Work order not found."), { code: "P0001" });
    }
    const techId = session.role === "technician" ? await ownEmployeeId(session) : s.tech_id ?? null;

    await inShop(session, (tx) => tx`
      SELECT grip.apply_service_shortcut(${s.work_order_id}, ${s.code}, ${techId}, ${labour}, ${parts})`);
    refresh(s.work_order_id);
  });
}

/**
 * The parts half of a shortcut, added when someone fills a labour line from its
 * ABV code. Quietly does nothing for a role that can't add parts, so a
 * technician typing LOF still gets the labour without an error.
 */
export async function addShortcutParts(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({
    work_order_id: uuid,
    code: z.string().trim().min(1).max(12),
    labour_line_id: optUuid,
  }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const s = parsed.data;

  return runAction(null, async (session) => {
    if (!can(session.role, "workorders.addPart", session.extraRoles)) return;
    if (!(await canSeeOrder(session, s.work_order_id))) {
      throw Object.assign(new Error("Work order not found."), { code: "P0001" });
    }
    await inShop(session, async (tx) => {
      await tx`SELECT set_config('grip.job_id', ${s.labour_line_id ?? ""}, true)`;
      await tx`SELECT grip.apply_service_shortcut(${s.work_order_id}, ${s.code}, ${null}, ${false}, ${true})`;
    });
    refresh(s.work_order_id);
  });
}

// --- document options ----------------------------------------------------------

export async function setTax(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({ work_order_id: uuid, tax_rate_id: optUuid }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const o = parsed.data;

  return runAction("workorders.invoice", async (session) => {
    await inShop(session, (tx) => tx`
      SELECT grip.set_work_order_tax(${o.work_order_id}, ${o.tax_rate_id ?? null})`);
    refresh(o.work_order_id);
  });
}

/** A tax rate typed by hand on this order. Blank goes back to the shop's rate. */
export async function setTaxRate(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({ work_order_id: uuid, rate_percent: percent }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const o = parsed.data;

  return runAction("documents.setTaxRate", async (session) => {
    await inShop(session, (tx) => tx`
      SELECT grip.set_work_order_tax_rate(${o.work_order_id}, ${o.rate_percent})`);
    refresh(o.work_order_id);
  });
}

export async function setLabourMode(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({
    work_order_id: uuid,
    mode: z.enum(["flat_rate", "straight_time"]),
  }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const o = parsed.data;

  return runAction("workorders.invoice", async (session) => {
    await inShop(session, (tx) => tx`
      SELECT grip.set_work_order_labour_mode(${o.work_order_id}, ${o.mode})`);
    refresh(o.work_order_id);
  });
}

/** The date the job has to be done by, changed on the order itself. */
export async function setDueDate(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({
    work_order_id: uuid,
    due_on: z.string().refine(isDateString, "Choose a valid due date."),
  }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const d = parsed.data;

  return runAction("workorders.changeStatus", async (session) => {
    if (!(await canSeeOrder(session, d.work_order_id))) {
      throw Object.assign(new Error("Work order not found."), { code: "P0001" });
    }
    await inShop(session, async (tx) => {
      const [wo] = await tx<{ due_on: string | null; booked_until: string | null }[]>`
        SELECT to_char(w.due_on, 'YYYY-MM-DD') AS due_on,
               (SELECT to_char((a.ends_at - interval '1 second') AT TIME ZONE grip.shop_timezone(), 'YYYY-MM-DD')
                FROM grip.appointments a
                WHERE a.id = w.appointment_id AND a.status NOT IN ('cancelled', 'no_show')) AS booked_until
        FROM grip.work_orders w
        WHERE w.id = ${d.work_order_id} AND w.status IN ('quote', 'approved', 'scheduled', 'in_progress')
        FOR UPDATE OF w`;
      if (!wo) throw Object.assign(new Error("This job is finished, so its due date is fixed."), { code: "P0001" });
      if (wo.booked_until && d.due_on < wo.booked_until) {
        throw Object.assign(new Error("The due date is before the booking ends."), { code: "P0001" });
      }
      if (wo.due_on === d.due_on) return;
      await tx`UPDATE grip.work_orders SET due_on = ${d.due_on}::text::date WHERE id = ${d.work_order_id}`;
      await tx`SELECT grip.log_audit('work_order.due_date_set', 'work_order', ${d.work_order_id},
        jsonb_build_object('from', ${wo.due_on}::text, 'to', ${d.due_on}::text))`;
    });
    refresh(d.work_order_id);
    revalidatePath("/app");
  });
}

// --- lifecycle -----------------------------------------------------------------

export async function transition(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({
    work_order_id: uuid,
    to: z.enum(["approved", "scheduled", "in_progress", "completed", "paid", "closed", "cancelled"]),
  }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const t = parsed.data;

  return runAction("workorders.changeStatus", async (session) => {
    if (!canTransition(session.role, t.to as WorkOrderStatus, session.extraRoles)) {
      throw Object.assign(new Error("Your role can't move a work order to that status."), { code: "P0001" });
    }
    if (!(await canSeeOrder(session, t.work_order_id))) {
      throw Object.assign(new Error("Work order not found."), { code: "P0001" });
    }
    await inShop(session, (tx) => tx`
      SELECT grip.transition_work_order(${t.work_order_id}, ${t.to}::grip.work_order_status)`);
    refresh(t.work_order_id);
  });
}

/**
 * Move several work orders to the same next stage at once (the checkboxes on the
 * order lists). Each order is moved on its own, through the same database function
 * and the same permission checks as the single-order button, so one order that
 * can't move doesn't hold back the rest.
 */
export async function bulkTransition(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({
    ids: z.array(uuid).min(1, "Select at least one order.").max(200, "Select 200 orders or fewer at a time."),
    to: z.enum(["approved", "scheduled", "in_progress", "completed", "paid", "closed", "cancelled"]),
  }).safeParse({ ids: Array.from(new Set(form.getAll("work_order_id"))), to: form.get("to") });
  if (!parsed.success) return bad(parsed);
  const t = parsed.data;

  return runAction("workorders.changeStatus", async (session) => {
    if (!canTransition(session.role, t.to as WorkOrderStatus, session.extraRoles)) {
      throw Object.assign(new Error("Your role can't move a work order to that status."), { code: "P0001" });
    }
    const failed: { id: string; reason: string }[] = [];
    let moved = 0;
    for (const id of t.ids) {
      try {
        if (!(await canSeeOrder(session, id))) throw new Error("Work order not found.");
        await inShop(session, (tx) => tx`
          SELECT grip.transition_work_order(${id}, ${t.to}::grip.work_order_status)`);
        moved++;
      } catch (err) {
        const e = err as { code?: string; message?: string };
        failed.push({ id, reason: e.code === "P0001" || e.code === "23514" || !e.code ? (e.message ?? "Not allowed.") : "Something went wrong." });
        if (e.code && e.code !== "P0001" && e.code !== "23514") console.error("bulk transition failed:", err);
      }
    }
    revalidatePath("/app/orders");
    for (const id of t.ids) revalidatePath(`/app/orders/${id}`);

    if (failed.length) {
      const nums = await inShop(session, (tx) => tx<{ id: string; number: number }[]>`
        SELECT id, number FROM grip.work_orders WHERE id = ANY(${failed.map((f) => f.id)}::uuid[])`);
      const byId = new Map(nums.map((n) => [n.id, n.number]));
      const detail = failed.slice(0, 5)
        .map((f) => `#${byId.get(f.id) ?? "?"}: ${f.reason}`).join(" ");
      throw Object.assign(
        new Error(`${moved} moved, ${failed.length} couldn't be moved. ${detail}`),
        { code: "P0001" },
      );
    }
  });
}

/** The status dropdown: any status the role is offered, forwards or back. */
export async function changeStatus(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({
    work_order_id: uuid,
    to: z.enum(["quote", "approved", "scheduled", "in_progress", "completed", "paid", "closed", "cancelled"],
      { errorMap: () => ({ message: "Choose a status first." }) }),
  }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const t = parsed.data;

  return runAction("workorders.changeStatus", async (session) => {
    if (!(await canSeeOrder(session, t.work_order_id))) {
      throw Object.assign(new Error("Work order not found."), { code: "P0001" });
    }
    await inShop(session, async (tx) => {
      // Checked against the status as it is now, not as the page last saw it.
      const [cur] = await tx<{ status: WorkOrderStatus }[]>`
        SELECT status FROM grip.work_orders WHERE id = ${t.work_order_id} FOR UPDATE`;
      if (!cur || !statusChoices(session.role, cur.status, session.extraRoles).includes(t.to)) {
        throw Object.assign(new Error("Your role can't move this work order to that status."), { code: "P0001" });
      }
      await tx`SELECT grip.set_work_order_status(${t.work_order_id}, ${t.to}::grip.work_order_status)`;
    });
    refresh(t.work_order_id);
  });
}

/**
 * Why this order carries no HST. Required before an exempt order can be
 * completed (completing issues the invoice) — the database enforces that, this
 * is the form behind it.
 */
export async function setExemption(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({
    work_order_id: uuid,
    reason: z.preprocess((v) => (v === "" || v == null ? undefined : v),
      z.enum(["status_card", "government", "resale", "export", "internal", "other"]).optional()),
    reference: z.string().trim().max(60).optional(),
  }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const e = parsed.data;

  return runAction("workorders.invoice", async (session) => {
    if (!(await canSeeOrder(session, e.work_order_id))) {
      throw Object.assign(new Error("Work order not found."), { code: "P0001" });
    }
    await inShop(session, (tx) => tx`
      SELECT grip.set_work_order_exemption(${e.work_order_id},
        ${e.reason ?? null}::grip.exempt_reason, ${e.reference ?? null})`);
    refresh(e.work_order_id);
  });
}

// --- notes, details and who the order is for -----------------------------------------

/** What the advisor writes for the customer. Editable in any status. */
export async function saveOrderNotes(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({ work_order_id: uuid, notes: z.string().max(5000, "Notes are limited to 5,000 characters.") })
    .safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const n = parsed.data;

  return runAction("workorders.addLabour", async (session) => {
    if (!(await canSeeOrder(session, n.work_order_id))) {
      throw Object.assign(new Error("Work order not found."), { code: "P0001" });
    }
    await inShop(session, (tx) => tx`SELECT grip.set_work_order_notes(${n.work_order_id}, ${n.notes})`);
    refresh(n.work_order_id);
  });
}

/** The customer's concern and the mileage in, corrected on the order itself. */
export async function saveOrderDetails(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({
    work_order_id: uuid,
    concern: z.string().max(2000, "The concern is limited to 2,000 characters."),
    // Commas are fine: people type 128,400.
    mileage_in: z.preprocess(
      (v) => (v == null ? "" : String(v).replace(/[,\s]|km$/gi, "")),
      z.union([z.literal(""), z.coerce.number().int("Mileage is a whole number.").min(0).max(3_000_000)]),
    ),
  }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const d = parsed.data;

  return runAction("workorders.addLabour", async (session) => {
    if (!(await canSeeOrder(session, d.work_order_id))) {
      throw Object.assign(new Error("Work order not found."), { code: "P0001" });
    }
    await inShop(session, (tx) => tx`
      SELECT grip.set_work_order_details(${d.work_order_id}, ${d.concern},
        ${d.mileage_in === "" ? null : d.mileage_in})`);
    refresh(d.work_order_id);
  });
}

/** Moves the order to another customer and vehicle, or just another vehicle. */
export async function changeOrderCustomer(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({ work_order_id: uuid, customer_id: uuid, vehicle_id: uuid })
    .safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: "Choose a customer and one of their vehicles." };
  const c = parsed.data;

  return runAction("workorders.create", async (session) => {
    if (!(await canSeeOrder(session, c.work_order_id))) {
      throw Object.assign(new Error("Work order not found."), { code: "P0001" });
    }
    await inShop(session, (tx) => tx`
      SELECT grip.set_work_order_customer(${c.work_order_id}, ${c.customer_id}, ${c.vehicle_id})`);
    refresh(c.work_order_id);
    redirect(`/app/orders/${c.work_order_id}`);
  });
}

/** Tax on or off for one part line. Parts close at completion, like the lines themselves. */
export async function setPartLineTaxable(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({ work_order_id: uuid, line_id: uuid, taxable: checked })
    .safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const p = parsed.data;

  return runAction("workorders.addPart", async (session) => {
    if (!(await canSeeOrder(session, p.work_order_id))) {
      throw Object.assign(new Error("Work order not found."), { code: "P0001" });
    }
    await inShop(session, (tx) => tx`SELECT grip.set_part_line_taxable(${p.line_id}, ${p.taxable})`);
    refresh(p.work_order_id);
  });
}

/**
 * Emails or texts the customer on this work order, through the client-
 * messaging add-on. grip.send_client_message is where the hard rules live
 * (add-on must be active for this shop, order must be open, the customer
 * needs that contact method on file) — this just inserts the 'queued' row
 * via that function, then makes one best-effort attempt through whichever
 * provider is configured (src/lib/client-notify.ts) and records the
 * outcome. A provider that isn't set up yet is not an error: the row just
 * ends up 'failed' with a plain reason, visible in the message history.
 */
export async function sendClientMessage(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({
    work_order_id: uuid,
    channel: z.enum(["email", "sms"]),
    body: z.string().trim().min(1, "Write something before sending.").max(1600),
  }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const p = parsed.data;

  return runAction("clientMessaging.send", async (session) => {
    if (!(await canSeeOrder(session, p.work_order_id))) {
      throw Object.assign(new Error("Work order not found."), { code: "P0001" });
    }

    const [{ send_client_message: messageId }] = await inShop(session, (tx) => tx<{ send_client_message: string }[]>`
      SELECT grip.send_client_message(${p.work_order_id}, ${p.channel}::grip.message_channel, ${p.body})`);
    const [row] = await inShop(session, (tx) => tx<{ to_address: string }[]>`
      SELECT to_address FROM grip.client_messages WHERE id = ${messageId}`);

    const result = await sendViaProvider({ channel: p.channel, to: row.to_address, body: p.body });
    await inShop(session, (tx) => tx`
      SELECT grip.set_client_message_outcome(${messageId},
        ${result.sent ? "sent" : "failed"}::grip.client_message_status, ${result.reason ?? null})`);

    refresh(p.work_order_id);
  });
}

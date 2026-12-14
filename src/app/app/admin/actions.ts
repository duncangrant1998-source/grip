"use server";

import { revalidatePath } from "next/cache";
import { hash } from "@node-rs/argon2";
import { z } from "zod";
import { inShop } from "@/lib/auth";
import { runAction, redirect, type ActionState } from "@/lib/action";
import { addDays, isDateString } from "@/lib/dates";
import { emailPlatformAdmin } from "@/lib/notify";
import { splitRoles } from "@/lib/permissions";

const uuid = z.string().uuid();
const optUuid = z.preprocess((v) => (v === "" || v == null ? undefined : v), uuid.optional());
const checked = z.preprocess((v) => v === "on" || v === "true", z.boolean());
const optText = (max: number) => z.string().trim().max(max).optional().transform((v) => v || null);
const money = (label: string) =>
  z.coerce.number({ invalid_type_error: `Enter ${label}.` }).min(0, "Can't be negative.").max(10_000);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Choose a valid time.");

function bad(p: { success: false; error: z.ZodError }): ActionState {
  return { error: p.error.issues[0]?.message ?? "Check the form and try again." };
}

const password = z.string().min(8, "A password needs at least 8 characters.").max(200);
const loginRole = z.enum(["service_advisor", "technician", "parts_advisor", "shop_admin"]);
/** Reads the set of checked `roles` checkboxes (the Staff tab's role picker) as a deduplicated array. */
const rolesList = (form: FormData) => {
  const parsed = z.array(loginRole).safeParse(form.getAll("roles"));
  return parsed.success ? Array.from(new Set(parsed.data)) : [];
};

// --- staff --------------------------------------------------------------------------

export async function createStaff(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({
    full_name: z.string().trim().min(1, "Enter a name.").max(120),
    job_title: optText(80),
    hourly_rate: money("an hourly rate"),
    employment_type: z.enum(["full_time", "part_time", "contractor"]),
    is_technician: checked,
    email: z.string().trim().max(254).optional(),
    role: loginRole.optional(),
    password: z.string().optional(),
  }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const s = parsed.data;

  const wantsLogin = !!s.email;
  if (wantsLogin) {
    if (!s.email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s.email)) return { error: "Enter a valid email for the login." };
    if (!s.role) return { error: "Choose a role for the login." };
    if (!password.safeParse(s.password).success) return { error: "A password needs at least 8 characters." };
  }

  const result = await runAction("staff.manage", async (session) => {
    const id = await inShop(session, async (tx) => {
      let userId: string | null = null;
      if (wantsLogin) {
        const passwordHash = await hash(s.password!);
        const [u] = await tx<{ id: string }[]>`
          SELECT grip.create_user(${s.email!}, ${s.full_name}, ${s.role!}::grip.user_role, ${passwordHash}) AS id`;
        userId = u.id;
      }
      const [e] = await tx<{ id: string }[]>`
        INSERT INTO grip.employees
          (tenant_id, user_id, full_name, job_title, hourly_rate, employment_type, is_technician)
        VALUES
          (${session.tenantId}, ${userId}, ${s.full_name}, ${s.job_title}, ${s.hourly_rate},
           ${s.employment_type}, ${s.is_technician || s.role === "technician"})
        RETURNING id`;
      await tx`SELECT grip.log_audit('staff.created', 'employee', ${e.id}, ${tx.json({ name: s.full_name })})`;
      return e.id;
    });
    revalidatePath("/app/admin/staff");
    redirect(`/app/admin/staff/${id}`);
  });
  return result.error === "That already exists." ? { error: "Someone at this shop already uses that email." } : result;
}

export async function updateStaff(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({
    id: uuid,
    full_name: z.string().trim().min(1, "Enter a name.").max(120),
    job_title: optText(80),
    phone: optText(40),
    personal_email: optText(254).refine((v) => v == null || /^[^@s]+@[^@s]+.[^@s]+$/.test(v), "Enter a valid email address."),
    address: optText(300),
    hourly_rate: money("an hourly rate"),
    employment_type: z.enum(["full_time", "part_time", "contractor"]),
    is_technician: checked,
    is_active: checked,
  }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const s = parsed.data;

  return runAction("staff.manage", async (session) => {
    await inShop(session, async (tx) => {
      if (!s.is_active) {
        const [open] = await tx`SELECT 1 FROM grip.time_entries WHERE employee_id = ${s.id} AND clock_out IS NULL`;
        if (open) {
          throw Object.assign(new Error("They are on the clock right now. Clock them out first."), { code: "P0001" });
        }
      }
      await tx`
        UPDATE grip.employees SET full_name = ${s.full_name}, job_title = ${s.job_title},
          phone = ${s.phone}, personal_email = ${s.personal_email}, address = ${s.address},
          hourly_rate = ${s.hourly_rate}, employment_type = ${s.employment_type},
          is_technician = ${s.is_technician}, is_active = ${s.is_active}
        WHERE id = ${s.id}`;
      await tx`SELECT grip.log_audit('staff.updated', 'employee', ${s.id}, ${tx.json({ name: s.full_name })})`;
    });
    revalidatePath("/app/admin/staff");
    revalidatePath(`/app/admin/staff/${s.id}`);
  });
}

/** Give an existing staff record a login, either a new one or one already in the shop. */
export async function addLogin(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({
    employee_id: uuid,
    mode: z.enum(["new", "link"]),
    email: z.string().trim().max(254).optional(),
    role: loginRole.optional(),
    password: z.string().optional(),
    existing_user_id: optUuid,
  }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const a = parsed.data;

  if (a.mode === "new") {
    if (!a.email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a.email)) return { error: "Enter a valid email." };
    if (!a.role) return { error: "Choose a role." };
    if (!password.safeParse(a.password).success) return { error: "A password needs at least 8 characters." };
  } else if (!a.existing_user_id) {
    return { error: "Choose which login to link." };
  }

  const result = await runAction("staff.manage", async (session) => {
    await inShop(session, async (tx) => {
      const [emp] = await tx<{ full_name: string }[]>`SELECT full_name FROM grip.employees WHERE id = ${a.employee_id}`;
      if (!emp) throw Object.assign(new Error("Staff member not found."), { code: "P0001" });

      let userId = a.existing_user_id ?? null;
      if (a.mode === "new") {
        const passwordHash = await hash(a.password!);
        const [u] = await tx<{ id: string }[]>`
          SELECT grip.create_user(${a.email!}, ${emp.full_name}, ${a.role!}::grip.user_role, ${passwordHash}) AS id`;
        userId = u.id;
      }
      await tx`UPDATE grip.employees SET user_id = ${userId} WHERE id = ${a.employee_id}`;
      await tx`
        UPDATE grip.employees SET is_technician = true
        WHERE id = ${a.employee_id}
          AND EXISTS (SELECT 1 FROM grip.users WHERE id = ${userId} AND role = 'technician')`;
    });
    revalidatePath(`/app/admin/staff/${a.employee_id}`);
    revalidatePath("/app/admin/staff");
  });
  return result.error === "That already exists." ? { error: "That login is already linked, or the email is taken." } : result;
}

/**
 * Sets which roles a login has (one or more, from the Staff tab's role
 * picker) and whether it can sign in at all. Used both by the compact
 * dropdown on the staff list and the fuller form on a staff member's own
 * page — each carries the field it isn't changing as a hidden input, so
 * ticking roles in the list dropdown can't accidentally flip "can sign in".
 */
export async function updateAccess(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({ employee_id: uuid, user_id: uuid, is_active: checked })
    .safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const a = parsed.data;
  const roles = rolesList(form);
  if (roles.length === 0) return { error: "Choose at least one role." };
  const { role, extraRoles } = splitRoles(roles);

  return runAction("staff.manage", async (session) => {
    const [notification] = await inShop(session, (tx) => tx<{ notify_title: string | null; notify_body: string | null }[]>`
      SELECT * FROM grip.update_user_access(
        ${a.user_id}, ${role}::grip.user_role, ${a.is_active}, ${extraRoles}::grip.user_role[])`);
    revalidatePath(`/app/admin/staff/${a.employee_id}`);
    revalidatePath("/app/admin/staff");
    if (notification?.notify_title && notification.notify_body) {
      await emailPlatformAdmin({ title: notification.notify_title, body: notification.notify_body });
    }
  });
}

export async function resetPassword(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({ employee_id: uuid, user_id: uuid, password })
    .safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const r = parsed.data;

  return runAction("staff.manage", async (session) => {
    const passwordHash = await hash(r.password);
    await inShop(session, (tx) => tx`SELECT grip.set_user_password(${r.user_id}, ${passwordHash})`);
    revalidatePath(`/app/admin/staff/${r.employee_id}`);
  });
}

// --- shifts -------------------------------------------------------------------------

/** One form schedules several days: tick the weekdays, set the hours. */
export async function addShifts(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({
    employee_id: uuid,
    week_start: z.string().refine(isDateString, "Unknown week."),
    start: time,
    end: time,
    note: optText(120),
  }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const s = parsed.data;

  const days = [0, 1, 2, 3, 4, 5, 6].filter((i) => form.get(`day_${i}`) === "on");
  if (days.length === 0) return { error: "Tick at least one day." };
  if (s.end <= s.start) return { error: "A shift must end after it starts." };

  return runAction("staff.manage", async (session) => {
    await inShop(session, async (tx) => {
      // All or nothing: one clash cancels the whole batch rather than half-scheduling a week.
      for (const i of days) {
        const d = addDays(s.week_start, i);
        await tx`
          SELECT grip.add_shift(${s.employee_id}, ${`${d} ${s.start}`}::text::timestamp,
            ${`${d} ${s.end}`}::text::timestamp, ${s.note})`;
      }
    });
    revalidatePath("/app/admin/shifts");
  });
}

export async function deleteShift(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({ id: uuid }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);

  return runAction("staff.manage", async (session) => {
    await inShop(session, (tx) => tx`SELECT grip.delete_shift(${parsed.data.id})`);
    revalidatePath("/app/admin/shifts");
  });
}

/**
 * Removes someone from staff: the login is closed for good and its email freed,
 * the person stays on file with their history. The confirmation lives in the UI
 * (ConfirmButton); the rules — not yourself, not the last administrator — live
 * in the database where they cannot be skipped.
 */
export async function removeStaff(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({ id: uuid, note: optText(500) }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const r = parsed.data;

  return runAction("staff.manage", async (session) => {
    const result = await inShop(session, async (tx) => {
      const [emp] = await tx<{ full_name: string }[]>`SELECT full_name FROM grip.employees WHERE id = ${r.id}`;
      const [out] = await tx<{ r: { shifts_removed: number; appointments_unassigned: number } }[]>`
        SELECT grip.remove_employee(${r.id}, ${r.note}) AS r`;
      return { name: emp?.full_name ?? "Staff member", ...out.r };
    });
    revalidatePath("/app/admin/staff");
    revalidatePath("/app/admin/shifts");
    redirect(`/app/admin/staff?removed=${encodeURIComponent(result.name)}&shifts=${result.shifts_removed}&bookings=${result.appointments_unassigned}`);
  });
}

// --- timesheets ---------------------------------------------------------------------

export async function saveTimeEntry(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({
    id: optUuid,
    employee_id: uuid,
    date: z.string().refine(isDateString, "Choose a valid date."),
    in_time: time,
    out_time: z.preprocess((v) => (v === "" || v == null ? undefined : v), time.optional()),
    next_day: checked,
    note: optText(200),
  }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const t = parsed.data;

  return runAction("staff.manage", async (session) => {
    const outDate = t.next_day ? addDays(t.date, 1) : t.date;
    await inShop(session, (tx) => tx`
      SELECT grip.save_time_entry(
        ${t.id ?? null}, ${t.employee_id}, ${`${t.date} ${t.in_time}`}::text::timestamp,
        ${t.out_time ? `${outDate} ${t.out_time}` : null}::text::timestamp, ${t.note})`);
    revalidatePath("/app/admin/timesheets");
    revalidatePath("/app/time");
  });
}

export async function deleteTimeEntry(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({ id: uuid }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);

  return runAction("staff.manage", async (session) => {
    await inShop(session, (tx) => tx`SELECT grip.delete_time_entry(${parsed.data.id})`);
    revalidatePath("/app/admin/timesheets");
  });
}

/**
 * One click on a day in an employee's row: a shift for that person that day, at
 * the default hours shown above the grid. The same clash rules as any other
 * shift apply, so a day they already work refuses with the reason.
 */
export async function addShiftOnDay(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({
    employee_id: uuid,
    date: z.string().refine(isDateString, "Unknown day."),
    start: time,
    end: time,
  }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const s = parsed.data;
  if (s.end <= s.start) return { error: "A shift must end after it starts." };

  return runAction("staff.manage", async (session) => {
    await inShop(session, (tx) => tx`
      SELECT grip.add_shift(${s.employee_id}, ${`${s.date} ${s.start}`}::text::timestamp,
        ${`${s.date} ${s.end}`}::text::timestamp, NULL)`);
    revalidatePath("/app/admin/shifts");
    revalidatePath("/app/time");
  });
}

// --- business overhead -----------------------------------------------------------

const expenseAmount = z.coerce.number({ invalid_type_error: "Enter an amount." })
  .min(0, "Can't be negative.").max(10_000_000);

export async function createBusinessExpense(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({
    name: z.string().trim().min(1, "Give this cost a name.").max(120),
    category: optText(60),
    amount: expenseAmount,
    frequency: z.enum(["monthly", "annual", "one_time"]),
    note: optText(500),
  }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const e = parsed.data;

  return runAction("settings.manage", async (session) => {
    await inShop(session, (tx) => tx`
      SELECT grip.create_business_expense(${e.name}, ${e.category}, ${e.amount},
        ${e.frequency}::grip.expense_frequency, ${e.note})`);
    revalidatePath("/app/admin/overhead");
  });
}

export async function updateBusinessExpense(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({
    id: uuid,
    name: z.string().trim().min(1, "Give this cost a name.").max(120),
    category: optText(60),
    amount: expenseAmount,
    frequency: z.enum(["monthly", "annual", "one_time"]),
    note: optText(500),
    is_active: checked,
  }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const e = parsed.data;

  return runAction("settings.manage", async (session) => {
    await inShop(session, (tx) => tx`
      SELECT grip.update_business_expense(${e.id}, ${e.name}, ${e.category}, ${e.amount},
        ${e.frequency}::grip.expense_frequency, ${e.note}, ${e.is_active})`);
    revalidatePath("/app/admin/overhead");
  });
}

// --- pay ------------------------------------------------------------------------------

export async function setPay(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({
    id: uuid,
    pay_type: z.enum(["hourly", "straight_time", "salary"]),
    hourly_rate: money("an hourly rate"),
    annual_salary: z.coerce.number({ invalid_type_error: "Enter a yearly salary." })
      .min(0, "Can't be negative.").max(10_000_000),
    effective_from: z.string().refine(isDateString, "Choose the date this starts."),
  }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const p = parsed.data;

  return runAction("staff.manage", async (session) => {
    await inShop(session, async (tx) => {
      // Read by the pay-history trigger.
      await tx`SELECT set_config('grip.pay_from', ${p.effective_from}, true)`;
      await tx`
        UPDATE grip.employees SET pay_type = ${p.pay_type}, hourly_rate = ${p.hourly_rate},
          annual_salary = ${p.annual_salary}
        WHERE id = ${p.id}`;
      await tx`SELECT grip.log_audit('staff.pay_changed', 'employee', ${p.id},
        ${tx.json({ pay_type: p.pay_type, from: p.effective_from })})`;
    });
    revalidatePath("/app/admin/pay");
    revalidatePath("/app/admin/overhead");
    revalidatePath("/app/admin/payroll");
    revalidatePath(`/app/admin/staff/${p.id}`);
  });
}

// --- payroll costs --------------------------------------------------------------------

const yearField = z.coerce.number().int().min(2000).max(2100);
const amount = (label: string) =>
  z.coerce.number({ invalid_type_error: `Enter ${label}.` }).min(0, "Can't be negative.").max(100_000_000);

export async function saveCharge(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({
    id: optUuid,
    year: yearField,
    name: z.string().trim().min(1, "Enter a name.").max(60),
    rate_pct: z.coerce.number({ invalid_type_error: "Enter a percentage." })
      .min(0, "Can't be negative.").max(100, "A percentage can't be over 100."),
    exempt_amount: amount("an exempt amount"),
    over_amount: amount("a starting amount"),
    up_to_amount: z.preprocess((v) => (v === "" ? null : v), amount("a limit").positive().nullable()),
    adds_to_wages: checked,
    on_salary: checked,
  }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const c = parsed.data;
  if (c.up_to_amount !== null && c.up_to_amount <= c.over_amount + c.exempt_amount) {
    return { error: "The limit has to be higher than the exempt and starting amounts." };
  }

  return runAction("staff.manage", async (session) => {
    await inShop(session, async (tx) => {
      if (c.id) {
        await tx`
          UPDATE grip.payroll_charges SET name = ${c.name}, rate_pct = ${c.rate_pct},
            exempt_amount = ${c.exempt_amount}, over_amount = ${c.over_amount},
            up_to_amount = ${c.up_to_amount}, adds_to_wages = ${c.adds_to_wages}, on_salary = ${c.on_salary}
          WHERE id = ${c.id}`;
      } else {
        await tx`
          INSERT INTO grip.payroll_charges
            (tenant_id, year, name, rate_pct, exempt_amount, over_amount, up_to_amount, adds_to_wages, on_salary)
          VALUES (${session.tenantId}, ${c.year}, ${c.name}, ${c.rate_pct}, ${c.exempt_amount},
                  ${c.over_amount}, ${c.up_to_amount}, ${c.adds_to_wages}, ${c.on_salary})`;
      }
      await tx`SELECT grip.log_audit('payroll.rate_saved', 'tenant', ${session.tenantId},
        ${tx.json({ name: c.name, year: c.year, rate: c.rate_pct })})`;
    });
    revalidatePath("/app/admin/payroll");
    revalidatePath("/app/admin/overhead");
  });
}

export async function removeCharge(_prev: ActionState, form: FormData): Promise<ActionState> {
  const id = uuid.safeParse(form.get("id"));
  if (!id.success) return { error: "Check the form and try again." };
  return runAction("staff.manage", async (session) => {
    await inShop(session, async (tx) => {
      await tx`DELETE FROM grip.payroll_charges WHERE id = ${id.data}`;
      await tx`SELECT grip.log_audit('payroll.rate_removed', 'tenant', ${session.tenantId}, ${tx.json({ id: id.data })})`;
    });
    revalidatePath("/app/admin/payroll");
    revalidatePath("/app/admin/overhead");
  });
}

/** Give a year its own rows: a copy of an earlier year, or the Ontario figures. */
export async function fillChargeYear(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({ source: z.union([z.literal("ontario"), yearField]), year: yearField })
    .safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const { source, year } = parsed.data;
  return runAction("staff.manage", async (session) => {
    await inShop(session, async (tx) => {
      if (source === "ontario") {
        await tx`SELECT grip.load_ontario_payroll_charges(${session.tenantId})`;
      } else {
        await tx`
          INSERT INTO grip.payroll_charges
            (tenant_id, year, name, rate_pct, exempt_amount, over_amount, up_to_amount, adds_to_wages, on_salary)
          SELECT tenant_id, ${year}, name, rate_pct, exempt_amount, over_amount, up_to_amount, adds_to_wages, on_salary
          FROM grip.payroll_charges WHERE year = ${source}
          ON CONFLICT DO NOTHING`;
        // Each person's own rates come across with their cost.
        await tx`
          INSERT INTO grip.employee_payroll_rates
            (tenant_id, employee_id, charge_id, applies, rate_pct, exempt_amount, over_amount, up_to_amount)
          SELECT r.tenant_id, r.employee_id, n.id, r.applies, r.rate_pct, r.exempt_amount, r.over_amount, r.up_to_amount
          FROM grip.employee_payroll_rates r
          JOIN grip.payroll_charges o ON o.id = r.charge_id AND o.year = ${source}
          JOIN grip.payroll_charges n ON n.year = ${year} AND lower(n.name) = lower(o.name)
          ON CONFLICT DO NOTHING`;
      }
    });
    revalidatePath("/app/admin/payroll");
    revalidatePath("/app/admin/overhead");
  });
}

/** One person's own percentages and limits. Rows that match the shop's aren't kept. */
export async function savePersonRates(_prev: ActionState, form: FormData): Promise<ActionState> {
  const who = uuid.safeParse(form.get("employee_id"));
  const ids = z.array(uuid).min(1).safeParse(form.getAll("charge_id"));
  if (!who.success || !ids.success) return { error: "Check the form and try again." };
  const reset = form.get("reset") === "1";

  const line = z.object({
    applies: checked,
    rate_pct: z.coerce.number({ invalid_type_error: "Enter a percentage." })
      .min(0, "Can't be negative.").max(100, "A percentage can't be over 100."),
    exempt_amount: amount("an exempt amount"),
    over_amount: amount("a starting amount"),
    up_to_amount: z.preprocess((v) => (v === "" ? null : v), amount("a limit").positive().nullable()),
  });
  const lines: (z.infer<typeof line> & { id: string })[] = [];
  if (!reset) {
    for (const id of ids.data) {
      const p = line.safeParse(Object.fromEntries(Object.keys(line.shape).map((k) => [k, form.get(`${k}:${id}`)])));
      if (!p.success) return bad(p);
      const l = p.data;
      if (l.up_to_amount !== null && l.up_to_amount <= l.over_amount + l.exempt_amount) {
        return { error: "A limit has to be higher than the exempt and starting amounts." };
      }
      lines.push({ id, ...l });
    }
  }

  return runAction("staff.manage", async (session) => {
    await inShop(session, async (tx) => {
      await tx`DELETE FROM grip.employee_payroll_rates
               WHERE employee_id = ${who.data} AND charge_id IN ${tx(ids.data)}`;
      for (const l of lines) {
        await tx`
          INSERT INTO grip.employee_payroll_rates
            (tenant_id, employee_id, charge_id, applies, rate_pct, exempt_amount, over_amount, up_to_amount)
          SELECT ${session.tenantId}, ${who.data}, c.id, ${l.applies}, ${l.rate_pct}::numeric,
                 ${l.exempt_amount}::numeric, ${l.over_amount}::numeric, ${l.up_to_amount}::numeric
          FROM grip.payroll_charges c
          WHERE c.id = ${l.id}
            AND (NOT ${l.applies}::boolean
              OR (c.rate_pct, c.exempt_amount, c.over_amount, c.up_to_amount)
                 IS DISTINCT FROM (${l.rate_pct}::numeric, ${l.exempt_amount}::numeric,
                                   ${l.over_amount}::numeric, ${l.up_to_amount}::numeric))`;
      }
      await tx`SELECT grip.log_audit('payroll.person_rates_saved', 'employee', ${who.data},
        ${tx.json({ reset })})`;
    });
    revalidatePath("/app/admin/payroll");
    revalidatePath("/app/admin/overhead");
  });
}

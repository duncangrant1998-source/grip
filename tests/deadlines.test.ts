import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { deadlineRows, dueLabel, dueState } from "@/lib/deadlines";
import type { Role } from "@/lib/permissions";
import {
  app, asTenant, assertAppRoleIsRestricted, closeAll, createShop, createWorkOrder, dropShops, owner, type Shop,
} from "./helpers";

/** Migration 0044: due dates on jobs, and who sees which ones on the dashboard. */

const slug = "deadlines-" + Date.now();
let shop: Shop;
let techEmployee: string;

beforeAll(async () => {
  await assertAppRoleIsRestricted();
  shop = await createShop(slug);
  const [e] = await owner()<{ id: string }[]>`
    INSERT INTO grip.employees (tenant_id, user_id, full_name)
    VALUES (${shop.tenantId}, ${shop.users.technician}, 'Tess Tech') RETURNING id`;
  techEmployee = e.id;
});
afterAll(async () => { await dropShops(slug, slug + "-booking"); await closeAll(); });

const run = <T>(fn: Parameters<typeof asTenant<T>>[2]) =>
  asTenant(app(), { tenantId: shop.tenantId, userId: shop.users.service_advisor }, fn);

/** A job due `days` from the shop's today (null for no date). */
async function job(days: number | null, status = "in_progress") {
  const id = await createWorkOrder(shop, status);
  if (days !== null) {
    await run((tx) => tx`
      UPDATE grip.work_orders SET due_on = (now() AT TIME ZONE grip.shop_timezone())::date + ${days}::int
      WHERE id = ${id}`);
  }
  return id;
}

const seenBy = async (role: Role, userId = shop.users[role], extraRoles: Role[] = []) =>
  (await run((tx) => deadlineRows(tx, { userId, role, extraRoles }))).map((r) => r.id);

describe("due dates", () => {
  it("labels a job by how close it is", () => {
    expect([dueState("2026-12-13", "2026-12-14"), dueLabel("2026-12-13", "2026-12-14")])
      .toEqual(["overdue", "Overdue By 1 Day"]);
    expect([dueState("2026-12-14", "2026-12-14"), dueLabel("2026-12-14", "2026-12-14")])
      .toEqual(["soon", "Due Today"]);
    expect(dueState("2026-12-17", "2026-12-14")).toBe("soon");
    expect(dueState("2026-12-18", "2026-12-14")).toBe("later");
    expect(dueLabel(null, "2026-12-14")).toBe("No Due Date");
  });

  it("lists overdue, due soon and undated booked jobs, and nothing finished or far off", async () => {
    const late = await job(-5);
    const soon = await job(3);
    const undated = await job(null);
    const far = await job(30);
    const done = await job(-5, "completed");
    const unbookedQuote = await job(-5, "quote");
    const ids = await seenBy("shop_admin");
    expect(ids.slice(0, 2)).toEqual([late, soon]);
    expect(ids).toContain(undated);
    for (const id of [far, done, unbookedQuote]) expect(ids).not.toContain(id);
  });

  it("shows a technician only the jobs assigned to them", async () => {
    const mine = await job(1);
    const other = await job(1);
    await owner()`
      INSERT INTO grip.work_order_labour_lines (tenant_id, work_order_id, tech_id, description, billed_hours, rate)
      VALUES (${shop.tenantId}, ${mine}, ${techEmployee}, 'Brakes', 1, 100)`;
    const ids = await seenBy("technician");
    expect(ids).toContain(mine);
    expect(ids).not.toContain(other);
  });

  it("shows an advisor their own and unassigned jobs, not a colleague's", async () => {
    const mine = await job(1);
    const unassigned = await job(1);
    const colleagues = await job(1);
    await owner()`UPDATE grip.work_orders SET service_advisor_id = NULL WHERE id = ${unassigned}`;
    await owner()`
      UPDATE grip.work_orders SET service_advisor_id = ${shop.users.shop_admin}, opened_by = ${shop.users.shop_admin}
      WHERE id = ${colleagues}`;
    const ids = await seenBy("service_advisor");
    expect(ids).toEqual(expect.arrayContaining([mine, unassigned]));
    expect(ids).not.toContain(colleagues);
  });

  it("shows the parts desk jobs that have parts, and adds up extra roles", async () => {
    const withParts = await job(1);
    const without = await job(1);
    await run((tx) => tx`
      SELECT grip.add_part_to_work_order(${withParts}, ${shop.parts["BP-1234"]}, 1, ${shop.users.service_advisor})`);
    const ids = await seenBy("parts_advisor");
    expect(ids).toContain(withParts);
    expect(ids).not.toContain(without);
    expect(await seenBy("technician", shop.users.technician, ["shop_admin"])).toContain(without);
  });

  it("gives a booked job the last day of its booking", async () => {
    // Its own shop: the fixtures number orders by hand, which would collide.
    const other = await createShop(slug + "-booking");
    const [made] = await asTenant(app(), { tenantId: other.tenantId, userId: other.users.service_advisor },
      (tx) => tx<{ id: string }[]>`
        SELECT grip.create_appointment_with_order(
          ${other.customerId}, ${other.vehicleId}, '2030-03-04 09:00'::timestamp, 120) AS id`);
    const [row] = await owner()<{ due: string }[]>`
      SELECT to_char(due_on, 'YYYY-MM-DD') AS due FROM grip.work_orders WHERE id = ${made.id}`;
    expect(row.due).toBe("2030-03-04");
  });
});

/**
 * The status dropdown: moving a work order back, cancelling late, reopening —
 * and the stock that has to follow it each way.
 */
import { beforeAll, afterAll, describe, expect, test } from "vitest";
import {
  app, owner, asTenant, assertAppRoleIsRestricted,
  createShop, stockOf, closeAll, dropShops, type Shop,
} from "./helpers";
import { statusChoices } from "../src/lib/permissions";

type Row = Record<string, any>;
let shop: Shop;

const as = <T>(fn: Parameters<typeof asTenant<T>>[2]) =>
  asTenant(app(), { tenantId: shop.tenantId, userId: shop.users.service_advisor }, fn);

const set = (id: string, to: string) =>
  as((tx) => tx`SELECT grip.set_work_order_status(${id}, ${to}::grip.work_order_status)`);

const get = async (id: string) =>
  (await owner()<Row[]>`SELECT * FROM grip.work_orders WHERE id = ${id}`)[0];

const line = async (id: string) =>
  (await owner()<Row[]>`SELECT * FROM grip.work_order_part_lines WHERE work_order_id = ${id}`)[0];

const orderWithParts = async (qty: number) => {
  const [r] = await as((tx) => tx<Row[]>`
    SELECT grip.create_work_order(${shop.customerId}, ${shop.vehicleId}, 'Brake noise', NULL) AS id`);
  await as((tx) => tx`
    SELECT grip.add_part_to_work_order(${r.id}, ${shop.parts["BP-1234"]}, ${qty},
                                       ${shop.users.service_advisor}, true)`);
  return r.id as string;
};

const stock = async () => {
  const s = await stockOf(shop.parts["BP-1234"]);
  return [s.onHand, s.reserved];
};

beforeAll(async () => {
  await assertAppRoleIsRestricted();
  await dropShops("status-shop");
  shop = await createShop("status-shop", { "BP-1234": 10 });
  await owner()`
    INSERT INTO grip.tenant_settings (tenant_id, default_tax_rate_id)
    VALUES (${shop.tenantId}, ${shop.taxRateId})`;
});

afterAll(async () => {
  await dropShops("status-shop");
  await closeAll();
});

describe("set_work_order_status", () => {
  test("paid all the way back to quote, then forward again", async () => {
    const id = await orderWithParts(2);
    await set(id, "paid");
    expect((await get(id)).status).toBe("paid");
    expect(await stock()).toEqual([8, 0]);

    await set(id, "completed");
    expect((await get(id)).paid_at).toBeNull();
    expect((await get(id)).invoiced_at).not.toBeNull();
    expect(await stock()).toEqual([8, 0]);

    await set(id, "quote");
    const wo = await get(id);
    expect([wo.status, wo.approved_at, wo.completed_at, wo.invoiced_at]).toEqual(["quote", null, null, null]);
    expect(await stock()).toEqual([10, 2]);
    expect((await line(id)).qty_consumed).toBe(0);

    await set(id, "completed");
    expect(await stock()).toEqual([8, 0]);

    await set(id, "cancelled");
    expect((await get(id)).status).toBe("cancelled");
    expect(await stock()).toEqual([10, 0]);

    await set(id, "in_progress");
    expect((await get(id)).status).toBe("in_progress");
    expect(await stock()).toEqual([10, 2]);

    await set(id, "cancelled");
    expect(await stock()).toEqual([10, 0]);
  });

  test("reopening when the stock has gone elsewhere backorders the shortfall", async () => {
    const first = await orderWithParts(4);
    await set(first, "cancelled");
    const second = await orderWithParts(8);
    await set(first, "quote");
    const l = await line(first);
    expect([l.qty_reserved, l.qty_backordered]).toEqual([2, 2]);
    expect(await stock()).toEqual([10, 10]);
    await set(first, "cancelled");
    await set(second, "cancelled");
    expect(await stock()).toEqual([10, 0]);
  });

  test("forward to closed stamps each stage; moving back withdraws the later ones", async () => {
    const id = await orderWithParts(1);
    await set(id, "closed");
    let wo = await get(id);
    expect(wo.status).toBe("closed");
    for (const k of ["approved_at", "completed_at", "invoiced_at", "paid_at", "closed_at"]) {
      expect(wo[k]).not.toBeNull();
    }

    await set(id, "paid");
    wo = await get(id);
    expect([wo.status, wo.closed_at === null, wo.paid_at === null]).toEqual(["paid", true, false]);

    await set(id, "in_progress");
    wo = await get(id);
    // Pulling the order out of completed withdraws the invoice too.
    expect([wo.completed_at, wo.invoiced_at, wo.paid_at, wo.closed_at]).toEqual([null, null, null, null]);
    expect(wo.approved_at).not.toBeNull();
    await set(id, "cancelled");
  });

  test("scheduled is optional on the way past, and can be chosen by hand", async () => {
    const id = await orderWithParts(1);
    await set(id, "in_progress");                  // no booking: straight through
    expect((await get(id)).status).toBe("in_progress");

    await set(id, "scheduled");                    // back to it, by hand
    expect((await get(id)).status).toBe("scheduled");
    expect((await get(id)).approved_at).not.toBeNull();

    await set(id, "quote");
    await set(id, "scheduled");                    // forward to it from a quote
    expect((await get(id)).status).toBe("scheduled");
    await set(id, "cancelled");
  });

  test("completing from scheduled still consumes the stock once", async () => {
    const id = await orderWithParts(2);
    await set(id, "scheduled");
    expect(await stock()).toEqual([10, 2]);
    await set(id, "completed");
    expect(await stock()).toEqual([8, 0]);
    await set(id, "cancelled");
    expect(await stock()).toEqual([10, 0]);
  });

  test("who is offered what", () => {
    // Technicians never move an order, whatever stage it is in.
    for (const from of ["quote", "approved", "scheduled", "in_progress", "completed", "paid", "closed"] as const) {
      expect(statusChoices("technician", from)).toEqual([]);
    }
    expect(statusChoices("technician", "in_progress", ["service_advisor"])).toContain("completed");
    expect(statusChoices("technician", "paid")).toEqual([]);
    expect(statusChoices("service_advisor", "paid")).toContain("quote");
    expect(statusChoices("service_advisor", "closed")).toContain("scheduled");
    expect(statusChoices("parts_advisor", "quote")).toEqual([]);
  });
});

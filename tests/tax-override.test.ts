/** A tax rate typed by hand on one work order or counter sale. */
import { beforeAll, afterAll, describe, expect, test } from "vitest";
import { app, owner, asTenant, assertAppRoleIsRestricted, createShop, closeAll, dropShops, type Shop } from "./helpers";

let shop: Shop;
type Row = Record<string, any>;

const as = <T>(role: string, fn: Parameters<typeof asTenant<T>>[2]) =>
  asTenant(app(), { tenantId: shop.tenantId, userId: shop.users[role] }, fn);

/** A $200 labour order. */
const newOrder = async () => {
  const [r] = await as("service_advisor", (tx) => tx<Row[]>`
    SELECT grip.create_work_order(${shop.customerId}, ${shop.vehicleId}, 'Brakes', NULL) AS id`);
  await as("service_advisor", (tx) => tx`SELECT grip.add_labour_line(${r.id}, 'Brake job', 2, NULL, 100)`);
  return r.id as string;
};
const tax = async (id: string) => {
  const [r] = await owner()<Row[]>`SELECT tax_total FROM grip.work_orders WHERE id = ${id}`;
  return Number(r.tax_total);
};
const setRate = (id: string, bps: number | null) =>
  as("service_advisor", (tx) => tx`SELECT grip.set_work_order_tax_rate(${id}, ${bps})`);
const move = (id: string, to: string) =>
  as("service_advisor", (tx) => tx`SELECT grip.set_work_order_status(${id}, ${to}::grip.work_order_status)`);

beforeAll(async () => {
  await assertAppRoleIsRestricted();
  await dropShops("tax-ovr");
  shop = await createShop("tax-ovr", { "BP-1234": 20 });
  await owner()`
    INSERT INTO grip.tenant_settings (tenant_id, default_labour_rate, labour_billing_mode, default_tax_rate_id, timezone)
    VALUES (${shop.tenantId}, 100.00, 'flat_rate', ${shop.taxRateId}, 'America/Toronto')`;
});
afterAll(async () => {
  await dropShops("tax-ovr");
  await closeAll();
});

describe("work order tax override", () => {
  test("starts on the shop rate, takes a typed rate, and goes back", async () => {
    const id = await newOrder();
    expect(await tax(id)).toBe(26);
    await setRate(id, 500);
    expect(await tax(id)).toBe(10);
    await setRate(id, null);
    expect(await tax(id)).toBe(26);
  });

  test("survives a shop rate change", async () => {
    const id = await newOrder();
    await setRate(id, 500);
    await as("shop_admin", (tx) => tx`SELECT grip.set_hst_rate(1500)`);
    expect(await tax(id)).toBe(10);
    await setRate(id, null);
    expect(await tax(id)).toBe(30);
    await as("shop_admin", (tx) => tx`SELECT grip.set_hst_rate(1300)`);
  });

  test("can be changed on an invoice, but not once paid", async () => {
    const id = await newOrder();
    await move(id, "completed");
    await setRate(id, 500);
    expect(await tax(id)).toBe(10);
    await move(id, "paid");
    await expect(setRate(id, 1300)).rejects.toThrow(/cannot be changed/);
  });

  test("rejects zero and silly rates", async () => {
    const id = await newOrder();
    await expect(setRate(id, 0)).rejects.toThrow(/Exempt/);
    await expect(setRate(id, 9000)).rejects.toThrow(/30%/);
  });
});

describe("counter sale tax override", () => {
  test("takes a typed rate", async () => {
    const [s] = await as("parts_advisor", (tx) => tx<Row[]>`
      SELECT grip.create_counter_sale(${shop.customerId}, NULL) AS id`);
    await as("parts_advisor", (tx) => tx`
      SELECT grip.add_part_to_counter_sale(${s.id}, ${shop.parts["BP-1234"]}, 1, ${shop.users.parts_advisor})`);
    await as("parts_advisor", (tx) => tx`SELECT grip.set_counter_sale_tax_rate(${s.id}, 500)`);
    const [r] = await owner()<Row[]>`SELECT subtotal, tax_total FROM grip.counter_sales WHERE id = ${s.id}`;
    expect(Number(r.tax_total)).toBe(Math.round(Number(r.subtotal) * 5) / 100);
  });
});

/** Hourly, straight time and salary, each with a figure that can be checked by hand. */
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { app, owner, asTenant, createShop, closeAll, dropShops, type Shop } from "./helpers";

let shop: Shop;
const id: Record<string, string> = {};
type Row = Record<string, any>;

const as = <T>(fn: Parameters<typeof asTenant<T>>[2]) =>
  asTenant(app(), { tenantId: shop.tenantId, userId: shop.users.shop_admin }, fn);
const pay = async (who: string, from: string, to: string) => {
  const [r] = await as((tx) => tx<Row[]>`
    SELECT coalesce(round(sum(pay), 2), 0) AS pay FROM grip.report_pay(${from}::text::date, ${to}::text::date)
    WHERE employee_id = ${id[who]}`);
  return Number(r.pay);
};
const change = (who: string, type: string, rate: number, salary: number, from: string) =>
  as(async (tx) => {
    await tx`SELECT set_config('grip.pay_from', ${from}, true)`;
    await tx`UPDATE grip.employees SET pay_type = ${type}, hourly_rate = ${rate}, annual_salary = ${salary}
             WHERE id = ${id[who]}`;
  });

beforeAll(async () => {
  shop = await createShop("pay");
  for (const who of ["hourly", "straight", "salaried"]) {
    const [e] = await owner()<Row[]>`
      INSERT INTO grip.employees (tenant_id, full_name, hourly_rate, is_technician)
      VALUES (${shop.tenantId}, ${who}, 50, true) RETURNING id`;
    id[who] = e.id;
  }
  await change("straight", "straight_time", 50, 0, "2025-01-01");
  await change("salaried", "salary", 50, 60000, "2025-03-01");

  // An 8 hour shift for each, and four 2 hour services for the two technicians.
  for (const who of ["hourly", "straight", "salaried"]) {
    await owner()`
      INSERT INTO grip.time_entries (tenant_id, employee_id, clock_in, clock_out)
      VALUES (${shop.tenantId}, ${id[who]}, '2025-03-10 17:00Z', '2025-03-11 01:00Z')`;
  }
  let number = 9000;
  for (const who of ["hourly", "straight"]) {
    const [w] = await owner()<Row[]>`
      INSERT INTO grip.work_orders (tenant_id, number, customer_id, vehicle_id, status, completed_at)
      VALUES (${shop.tenantId}, ${++number}, ${shop.customerId}, ${shop.vehicleId}, 'completed', '2025-03-10 20:00Z')
      RETURNING id`;
    for (let i = 0; i < 4; i++) {
      await owner()`
        INSERT INTO grip.work_order_labour_lines
          (tenant_id, work_order_id, description, billed_hours, actual_hours, rate, tech_id)
        VALUES (${shop.tenantId}, ${w.id}, 'service', 2, 1, 120, ${id[who]})`;
    }
  }
});

afterAll(async () => {
  await dropShops("pay");
  await closeAll();
});

describe("pay types", () => {
  test("hourly pays the clocked hours, not the services", async () => {
    expect(await pay("hourly", "2025-03-01", "2025-04-01")).toBe(400);
  });

  test("straight time pays the service hours, not the clock", async () => {
    expect(await pay("straight", "2025-03-01", "2025-04-01")).toBe(400);
  });

  test("salary is one twelfth a month from its start date", async () => {
    expect(await pay("salaried", "2025-03-01", "2025-04-01")).toBe(5000);
    expect(await pay("salaried", "2025-02-01", "2025-03-01")).toBe(0); // hourly then, with no shift
  });

  test("a later raise leaves earlier months alone, a backdated one does not", async () => {
    await change("hourly", "hourly", 60, 0, "2025-04-01");
    expect(await pay("hourly", "2025-03-01", "2025-04-01")).toBe(400);
    await change("hourly", "hourly", 60, 0, "2025-03-01");
    expect(await pay("hourly", "2025-03-01", "2025-04-01")).toBe(480);
  });
});

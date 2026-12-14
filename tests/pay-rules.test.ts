/** Ontario's pay rules, each with a figure that can be checked by hand. */
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { app, owner, asTenant, createShop, closeAll, dropShops, type Shop } from "./helpers";

let shop: Shop;
const id: Record<string, string> = {};
type Row = Record<string, any>;

const as = <T>(fn: Parameters<typeof asTenant<T>>[2]) =>
  asTenant(app(), { tenantId: shop.tenantId, userId: shop.users.shop_admin }, fn);

const extra = async (who: string, kind: string, from: string, to: string) => {
  const [r] = await as((tx) => tx<Row[]>`
    SELECT coalesce(round(sum(pay), 2), 0) AS pay FROM grip.report_pay_extras(${from}::text::date, ${to}::text::date)
    WHERE employee_id = ${id[who]} AND kind = ${kind}`);
  return Number(r.pay);
};

async function person(who: string, type: string, rate: number, salary = 0) {
  const [e] = await owner()<Row[]>`
    INSERT INTO grip.employees (tenant_id, full_name, hourly_rate, is_technician)
    VALUES (${shop.tenantId}, ${who}, ${rate}, true) RETURNING id`;
  id[who] = e.id;
  await as(async (tx) => {
    await tx`SELECT set_config('grip.pay_from', '2025-01-01', true)`;
    await tx`UPDATE grip.employees SET pay_type = ${type}, annual_salary = ${salary} WHERE id = ${e.id}`;
  });
}

/** Shifts of the given length on consecutive days, starting on a Monday. */
async function week(who: string, monday: string, hours: number[]) {
  for (const [i, h] of hours.entries()) {
    await owner()`
      INSERT INTO grip.time_entries (tenant_id, employee_id, clock_in, clock_out)
      VALUES (${shop.tenantId}, ${id[who]},
              (${monday}::text::date + ${i}::int)::timestamp + interval '18 hours',
              (${monday}::text::date + ${i}::int)::timestamp + interval '18 hours' + make_interval(mins => ${h * 60}::int))`;
  }
}

let number = 7000;
async function flagged(who: string, day: string, hours: number) {
  const [w] = await owner()<Row[]>`
    INSERT INTO grip.work_orders (tenant_id, number, customer_id, vehicle_id, status, completed_at)
    VALUES (${shop.tenantId}, ${++number}, ${shop.customerId}, ${shop.vehicleId}, 'completed', ${day + " 20:00Z"})
    RETURNING id`;
  await owner()`
    INSERT INTO grip.work_order_labour_lines
      (tenant_id, work_order_id, description, billed_hours, actual_hours, rate, tech_id)
    VALUES (${shop.tenantId}, ${w.id}, 'service', ${hours}, 1, 120, ${id[who]})`;
}

beforeAll(async () => {
  shop = await createShop("payrules");
  await owner()`INSERT INTO grip.tenant_settings (tenant_id, region, country, timezone)
                VALUES (${shop.tenantId}, 'ON', 'CA', 'America/Toronto')`;
  await person("hourly", "hourly", 30);
  await person("flat", "straight_time", 20);
  await person("slow", "straight_time", 30);
  await person("salaried", "salary", 0, 52000);
  await person("veteran", "hourly", 30);
  await owner()`UPDATE grip.employees SET hire_date = '2015-01-01' WHERE id = ${id.veteran}`;

  // Week of 2 March 2026: no holiday in it.
  await week("hourly", "2026-03-02", [10, 10, 10, 10, 8]); // 48 h
  // The Ministry's brake example at today's wages: 48 paid hours at $20, 46 clocked.
  await week("flat", "2026-03-02", [10, 10, 10, 10, 6]);
  await flagged("flat", "2026-03-04", 48);
  await week("slow", "2026-03-02", [8, 8, 8, 8, 8]); // 40 h clocked, 5 paid
  await flagged("slow", "2026-03-04", 5);
  await week("salaried", "2026-03-02", [10, 10, 10, 10, 10]); // 50 h

  // Four weeks of 40 h before the week of Victoria Day (18 May 2026).
  for (const monday of ["2026-04-20", "2026-04-27", "2026-05-04", "2026-05-11"]) {
    await week("veteran", monday, [8, 8, 8, 8, 8]);
  }
  await week("veteran", "2026-05-18", [8]);
});

afterAll(async () => {
  await dropShops("payrules");
  await closeAll();
});

describe("Ontario pay rules", () => {
  test("an Ontario shop starts with them", async () => {
    const [r] = await as((tx) => tx<Row[]>`SELECT overtime_after::float8 AS h FROM grip.pay_rules`);
    expect(r.h).toBe(44);
    const charges = await as((tx) => tx`SELECT 1 FROM grip.payroll_charges WHERE year = 2026`);
    expect(charges).toHaveLength(5);
  });

  test("hourly: hours past 44 get the extra half", async () => {
    expect(await extra("hourly", "overtime", "2026-03-01", "2026-04-01")).toBe(60); // 4 h x $15
  });

  test("flat rate: overtime on the regular rate, as the Ministry works it", async () => {
    // $960 / 44 = $21.8182; x 1.5 x 2 h
    expect(await extra("flat", "overtime", "2026-03-01", "2026-04-01")).toBe(65.45);
  });

  test("flat rate: a slow week is brought up to minimum wage", async () => {
    // 40 h x $17.60 less 5 h x $30
    expect(await extra("slow", "minimum_wage", "2026-03-01", "2026-04-01")).toBe(554);
  });

  test("salary: overtime from the weekly figure, unless a manager", async () => {
    // $1000 / 44 x 1.5 x 6 h
    expect(await extra("salaried", "overtime", "2026-03-01", "2026-04-01")).toBe(204.55);
    await owner()`UPDATE grip.employees SET overtime_exempt = true WHERE id = ${id.salaried}`;
    expect(await extra("salaried", "overtime", "2026-03-01", "2026-04-01")).toBe(0);
  });

  test("public holiday: four weeks' wages and vacation pay over 20, plus the premium if worked", async () => {
    // $4800 x 1.06 (over five years' service) / 20
    expect(await extra("veteran", "holiday", "2026-05-01", "2026-06-01")).toBe(254.4);
    expect(await extra("veteran", "holiday_premium", "2026-05-01", "2026-06-01")).toBe(120); // 8 h x $15
  });

  test("a shop with no rules gets straight wages only", async () => {
    await owner()`DELETE FROM grip.pay_rules WHERE tenant_id = ${shop.tenantId}`;
    expect(await extra("hourly", "overtime", "2026-03-01", "2026-04-01")).toBe(0);
  });
});

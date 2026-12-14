/** Payroll costs, checked by arithmetic, and the Ontario figures loading once per shop. */
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { chargesBetween, chargesToDate, type Charge } from "../src/lib/payroll";
import { app, asTenant, createShop, closeAll, dropShops, type Shop } from "./helpers";

const c = (name: string, rate_pct: number, o: Partial<Charge> = {}): Charge => ({
  name, rate_pct, exempt_amount: 0, over_amount: 0, up_to_amount: null,
  adds_to_wages: false, on_salary: true, ...o,
});
const vacation = c("Vacation pay", 4, { adds_to_wages: true, on_salary: false });
const cpp = c("CPP", 5.95, { exempt_amount: 3500, up_to_amount: 74600 });
const cpp2 = c("CPP2", 4, { over_amount: 74600, up_to_amount: 85000 });
const ei = c("EI", 2.28, { up_to_amount: 68900 });

describe("payroll arithmetic", () => {
  test("vacation pay comes first and is charged like wages, but not on salary", () => {
    const [v, e] = chargesToDate([vacation, ei], { wages: 10000, salary: 0 }, 0);
    expect(v).toBeCloseTo(400);
    expect(e).toBeCloseTo(10400 * 0.0228);
    const [v2, e2] = chargesToDate([vacation, ei], { wages: 0, salary: 10000 }, 0);
    expect(v2).toBe(0);
    expect(e2).toBeCloseTo(228);
  });

  test("a full year stops at each yearly maximum", () => {
    const [a, b] = chargesToDate([cpp, cpp2], { wages: 200000, salary: 0 }, 1);
    expect(a).toBeCloseTo(4230.45); // the published 2026 maximum
    expect(b).toBeCloseTo(416);
  });

  test("a month with no earnings costs nothing, never less", () => {
    const paid = { wages: 3000, salary: 0 };
    expect(chargesBetween([cpp, cpp2, ei], paid, 0.9, paid, 0.95)).toEqual([0, 0, 0]);
  });

  test("once the limit is reached, later months cost nothing", () => {
    const [e] = chargesBetween([ei], { wages: 68900, salary: 0 }, 0.8, { wages: 75000, salary: 0 }, 0.9);
    expect(e).toBe(0);
  });
});

describe("shop payroll rates", () => {
  let shop: Shop;
  let other: Shop;
  const as = <T>(s: Shop, fn: Parameters<typeof asTenant<T>>[2]) =>
    asTenant(app(), { tenantId: s.tenantId, userId: s.users.shop_admin }, fn);

  beforeAll(async () => {
    shop = await createShop("payroll");
    other = await createShop("payroll-other");
  });
  afterAll(async () => {
    await dropShops("payroll", "payroll-other");
    await closeAll();
  });

  test("Ontario figures load once, keep the shop's edits, and stay in the shop", async () => {
    const load = () => as(shop, (tx) => tx`SELECT grip.load_ontario_payroll_charges(${shop.tenantId})`);
    await load();
    await as(shop, (tx) => tx`UPDATE grip.payroll_charges SET rate_pct = 6 WHERE name = 'Vacation pay' AND year = 2026`);
    await load();
    const mine = await as(shop, (tx) => tx`SELECT name, rate_pct::float8 AS r FROM grip.payroll_charges WHERE year = 2026`);
    expect(mine).toHaveLength(5);
    expect(mine.find((r) => r.name === "Vacation pay")?.r).toBe(6);
    expect(await as(other, (tx) => tx`SELECT 1 FROM grip.payroll_charges`)).toHaveLength(0);
  });
});

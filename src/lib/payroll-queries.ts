import "server-only";
import { inShop } from "./auth";
import { addDays, addMonths, daysBetween, startOfMonth } from "./dates";
import { chargesBetween, type Charge, type Earned } from "./payroll";
import type { Session } from "./session";

export type ChargeRow = Charge & { id: string; year: number };
export type OwnRate = {
  employee_id: string; charge_id: string; applies: boolean;
  rate_pct: number; exempt_amount: number; over_amount: number; up_to_amount: number | null;
};

/** Every year the shop has rates for, and the rows that apply to `year` (its own, else the latest before it). */
export function payrollCharges(session: Session, year: number) {
  return inShop(session, async (tx) => {
    const years = (await tx<{ year: number }[]>`
      SELECT DISTINCT year FROM grip.payroll_charges ORDER BY year`).map((r) => r.year);
    const source = years.filter((y) => y <= year).pop() ?? null;
    const rows = source === null ? [] : await tx<ChargeRow[]>`
      SELECT id, year, name, rate_pct::float8 AS rate_pct, exempt_amount::float8 AS exempt_amount,
             over_amount::float8 AS over_amount, up_to_amount::float8 AS up_to_amount,
             adds_to_wages, on_salary
      FROM grip.payroll_charges WHERE year = ${source}
      ORDER BY adds_to_wages DESC, lower(name)`;
    const own = rows.length === 0 ? [] : await tx<OwnRate[]>`
      SELECT employee_id, charge_id, applies, rate_pct::float8 AS rate_pct,
             exempt_amount::float8 AS exempt_amount, over_amount::float8 AS over_amount,
             up_to_amount::float8 AS up_to_amount
      FROM grip.employee_payroll_rates WHERE charge_id IN ${tx(rows.map((r) => r.id))}`;
    return { years, source, rows, own };
  });
}

export type PersonCost = {
  employee_id: string; full_name: string;
  wages: number; charges: number[]; total: number;
  projected: number;
};

/**
 * What staff have cost this month, person by person, and where the month should
 * land: hourly and straight time carry on at their last 28 days' average, salary
 * runs at today's figure.
 */
export async function monthPayroll(session: Session, today: string) {
  const year = Number(today.slice(0, 4));
  const jan1 = `${year}-01-01`;
  const month = startOfMonth(today);
  const nextMonth = addMonths(month, 1);
  const tomorrow = addDays(today, 1);
  const yearDays = daysBetween(jan1, `${year + 1}-01-01`);
  const share = (date: string) => daysBetween(jan1, date) / yearDays;
  const daysLeft = daysBetween(tomorrow, nextMonth);

  const { rows: charges, source, own } = await payrollCharges(session, year);
  /** The shop's costs as they apply to one person. */
  const chargesFor = (employeeId: string): Charge[] =>
    charges.map((c) => {
      const mine = own.find((o) => o.employee_id === employeeId && o.charge_id === c.id);
      if (!mine) return c;
      const { applies, rate_pct, exempt_amount, over_amount, up_to_amount } = mine;
      return { ...c, rate_pct: applies ? rate_pct : 0, exempt_amount, over_amount, up_to_amount };
    });

  const { before, during, recent, people } = await inShop(session, async (tx) => {
    type Sum = { employee_id: string; wages: number; salary: number };
    const sums = (from: string, to: string) => tx<Sum[]>`
      SELECT employee_id,
             coalesce(sum(pay) FILTER (WHERE pay_type <> 'salary'), 0)::float8 AS wages,
             coalesce(sum(pay) FILTER (WHERE pay_type = 'salary'), 0)::float8 AS salary
      FROM grip.report_pay(${from}::text::date, ${to}::text::date)
      GROUP BY employee_id`;
    return {
      before: await sums(jan1, month),
      during: await sums(month, tomorrow),
      recent: await sums(addDays(today, -27), tomorrow),
      people: await tx<{ id: string; full_name: string; pay_type: string; annual_salary: number; is_active: boolean }[]>`
        SELECT id, full_name, pay_type, annual_salary::float8 AS annual_salary, is_active
        FROM grip.employees ORDER BY full_name`,
    };
  });

  const find = (list: { employee_id: string; wages: number; salary: number }[], id: string): Earned =>
    list.find((r) => r.employee_id === id) ?? { wages: 0, salary: 0 };
  const add = (a: Earned, b: Earned): Earned => ({ wages: a.wages + b.wages, salary: a.salary + b.salary });
  const sum = (n: number[]) => n.reduce((a, b) => a + b, 0);
  const monthDays = daysBetween(month, nextMonth);

  const rows: PersonCost[] = [];
  for (const p of people) {
    const start = find(before, p.id);
    const now = add(start, find(during, p.id));
    const salaried = p.is_active && p.pay_type === "salary";
    const ahead: Earned = {
      wages: p.is_active && !salaried ? (find(recent, p.id).wages / 28) * daysLeft : 0,
      salary: salaried ? (p.annual_salary / 12 / monthDays) * daysLeft : 0,
    };
    const end = add(now, ahead);

    const wages = now.wages + now.salary - start.wages - start.salary;
    const mine = chargesFor(p.id);
    const costs = chargesBetween(mine, start, share(month), now, share(tomorrow));
    const projected =
      end.wages + end.salary - start.wages - start.salary +
      sum(chargesBetween(mine, start, share(month), end, share(nextMonth)));
    // Removed people stay only while they still cost something this month.
    if (!p.is_active && wages === 0 && projected === 0) continue;
    rows.push({
      employee_id: p.id, full_name: p.full_name, wages, charges: costs,
      total: wages + sum(costs), projected,
    });
  }

  return {
    charges, source, rows,
    wages: sum(rows.map((r) => r.wages)),
    chargeTotals: charges.map((_, i) => sum(rows.map((r) => r.charges[i]))),
    total: sum(rows.map((r) => r.total)),
    projected: sum(rows.map((r) => r.projected)),
  };
}

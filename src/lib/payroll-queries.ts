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

export type PayRules = {
  overtime_after: number | null; overtime_multiplier: number;
  holiday_pay: boolean; holiday_multiplier: number;
  long_service_years: number | null; long_service_pct: number;
};

/** The shop's employment standards: what it is, its minimum wages and its holidays in `year`. */
export function payRules(session: Session, year: number) {
  return inShop(session, async (tx) => {
    const [rules] = await tx<PayRules[]>`
      SELECT overtime_after::float8 AS overtime_after, overtime_multiplier::float8 AS overtime_multiplier,
             holiday_pay, holiday_multiplier::float8 AS holiday_multiplier,
             long_service_years, long_service_pct::float8 AS long_service_pct
      FROM grip.pay_rules WHERE tenant_id = ${session.tenantId}`;
    const wages = await tx<{ effective_from: string; hourly: number }[]>`
      SELECT effective_from::text AS effective_from, hourly::float8 AS hourly
      FROM grip.minimum_wages WHERE tenant_id = ${session.tenantId} ORDER BY effective_from`;
    const holidays = await tx<{ holiday_date: string; name: string }[]>`
      SELECT holiday_date::text AS holiday_date, name FROM grip.public_holidays
      WHERE tenant_id = ${session.tenantId} AND extract(year FROM holiday_date) = ${year}
      ORDER BY holiday_date`;
    return { rules: rules ?? null, wages, holidays };
  });
}

export type PersonCost = {
  employee_id: string; full_name: string;
  wages: number; charges: number[]; total: number;
  projected: number;
  /** Set when length of service raised their vacation pay above the shop's rate. */
  longService?: number;
};

export type Extra = "overtime" | "minimum_wage" | "holiday" | "holiday_premium";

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
  const { rules } = await payRules(session, year);
  /** The shop's costs as they apply to one person. */
  const chargesFor = (employeeId: string, hired: string | null): Charge[] =>
    charges.map((c) => {
      const mine = own.find((o) => o.employee_id === employeeId && o.charge_id === c.id);
      if (!mine) {
        // Vacation pay goes up after long enough in the job.
        const long = rules?.long_service_years != null && hired !== null &&
          hired <= `${year - rules.long_service_years}${today.slice(4)}`;
        return long && c.adds_to_wages && /vacation/i.test(c.name) && c.rate_pct > 0
          ? { ...c, rate_pct: Math.max(c.rate_pct, rules.long_service_pct) }
          : c;
      }
      const { applies, rate_pct, exempt_amount, over_amount, up_to_amount } = mine;
      return { ...c, rate_pct: applies ? rate_pct : 0, exempt_amount, over_amount, up_to_amount };
    });

  const { before, during, recent, extras, people } = await inShop(session, async (tx) => {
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
      extras: await tx<{ kind: Extra; pay: number }[]>`
        SELECT kind, sum(pay)::float8 AS pay
        FROM grip.report_pay_extras(${month}::text::date, ${tomorrow}::text::date)
        GROUP BY kind`,
      people: await tx<{ id: string; full_name: string; pay_type: string; annual_salary: number; is_active: boolean; hire_date: string | null }[]>`
        SELECT id, full_name, pay_type, annual_salary::float8 AS annual_salary, is_active,
               hire_date::text AS hire_date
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
    const mine = chargesFor(p.id, p.hire_date);
    const costs = chargesBetween(mine, start, share(month), now, share(tomorrow));
    const projected =
      end.wages + end.salary - start.wages - start.salary +
      sum(chargesBetween(mine, start, share(month), end, share(nextMonth)));
    // Removed people stay only while they still cost something this month.
    if (!p.is_active && wages === 0 && projected === 0) continue;
    const raised = mine.find((c, i) => /vacation/i.test(c.name) && c.rate_pct > charges[i].rate_pct &&
      !own.some((o) => o.employee_id === p.id && o.charge_id === charges[i].id));
    rows.push({
      longService: raised?.rate_pct,
      employee_id: p.id, full_name: p.full_name, wages, charges: costs,
      total: wages + sum(costs), projected,
    });
  }

  return {
    charges, source, rows,
    extras: Object.fromEntries(extras.map((e) => [e.kind, e.pay])) as Partial<Record<Extra, number>>,
    wages: sum(rows.map((r) => r.wages)),
    chargeTotals: charges.map((_, i) => sum(rows.map((r) => r.charges[i]))),
    total: sum(rows.map((r) => r.total)),
    projected: sum(rows.map((r) => r.projected)),
  };
}

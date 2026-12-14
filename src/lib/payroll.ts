// Payroll costs on top of wages. Pure arithmetic, so it can be tested by hand.

export type Charge = {
  name: string;
  rate_pct: number;
  exempt_amount: number;
  over_amount: number;
  up_to_amount: number | null;
  adds_to_wages: boolean;
  on_salary: boolean;
};

/** One person's earnings since January 1, split because some charges skip salary. */
export type Earned = { wages: number; salary: number };

/**
 * Each charge on a person's year-to-date earnings. `yearSoFar` is the share of the
 * year gone by (0 to 1), which is how much of a yearly exemption has been used.
 * The cost of a period is this at its end less this at its start, so yearly
 * limits are honoured in whichever month they are reached.
 */
export function chargesToDate(charges: Charge[], earned: Earned, yearSoFar: number): number[] {
  const amount = (c: Charge, base: number) => {
    const exempt = c.exempt_amount * yearSoFar;
    const room = c.up_to_amount === null ? Infinity : c.up_to_amount - c.over_amount - c.exempt_amount;
    const taxed = Math.max(0, Math.min(base - c.over_amount - exempt, room));
    return (taxed * c.rate_pct) / 100;
  };
  const baseFor = (c: Charge) => earned.wages + (c.on_salary ? earned.salary : 0);

  // Vacation pay and the like first: it is earnings the other charges apply to.
  let extraOnWages = 0;
  let extraOnSalary = 0;
  for (const c of charges.filter((c) => c.adds_to_wages)) {
    const total = amount(c, baseFor(c));
    const share = baseFor(c) > 0 ? earned.wages / baseFor(c) : 0;
    extraOnWages += total * share;
    extraOnSalary += total * (1 - share);
  }

  return charges.map((c) =>
    c.adds_to_wages
      ? amount(c, baseFor(c))
      : amount(c, baseFor(c) + extraOnWages + (c.on_salary ? extraOnSalary : 0)),
  );
}

/** Cost of each charge between two points in the same year. */
export function chargesBetween(
  charges: Charge[], start: Earned, startShare: number, end: Earned, endShare: number,
): number[] {
  const before = chargesToDate(charges, start, startShare);
  return chargesToDate(charges, end, endShare).map((v, i) => v - before[i]);
}

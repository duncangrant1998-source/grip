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

/** One charge for the stretch between two points in a year. Never negative. */
function period(c: Charge, from: number, to: number, share: number, fromShare: number): number {
  const room = c.up_to_amount === null ? Infinity : c.up_to_amount - c.over_amount - c.exempt_amount;
  // What had already counted toward the yearly limit, then what this stretch adds.
  const prior = Math.max(0, from - c.over_amount - c.exempt_amount * fromShare);
  const added = Math.max(0, to - Math.max(from, c.over_amount) - c.exempt_amount * (share - fromShare));
  return ((Math.min(prior + added, room) - Math.min(prior, room)) * c.rate_pct) / 100;
}

/** What each charge applies to, for earnings since January 1. */
function bases(charges: Charge[], earned: Earned): number[] {
  const own = (c: Charge) => earned.wages + (c.on_salary ? earned.salary : 0);
  // Vacation pay and the like first: it is earnings the other charges apply to.
  let onWages = 0;
  let onSalary = 0;
  for (const c of charges.filter((c) => c.adds_to_wages)) {
    const total = period(c, 0, own(c), 0, 0);
    const share = own(c) > 0 ? earned.wages / own(c) : 0;
    onWages += total * share;
    onSalary += total * (1 - share);
  }
  return charges.map((c) => (c.adds_to_wages ? own(c) : own(c) + onWages + (c.on_salary ? onSalary : 0)));
}

/**
 * Cost of each charge between two points in the same year. The shares are how much
 * of the year has gone by (0 to 1) at each point; a yearly exemption is used up
 * evenly, and yearly limits are honoured in whichever month they are reached.
 */
export function chargesBetween(
  charges: Charge[], start: Earned, startShare: number, end: Earned, endShare: number,
): number[] {
  const from = bases(charges, start);
  const to = bases(charges, end);
  return charges.map((c, i) => period(c, from[i], to[i], endShare, startShare));
}

/** Each charge from January 1 up to a point in the year. */
export function chargesToDate(charges: Charge[], earned: Earned, yearSoFar: number): number[] {
  return chargesBetween(charges, { wages: 0, salary: 0 }, 0, earned, yearSoFar);
}

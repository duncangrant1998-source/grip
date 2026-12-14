import { requireDepartment } from "@/lib/auth";
import { getReport, listBusinessExpenses } from "@/lib/admin-queries";
import { monthPayroll } from "@/lib/payroll-queries";
import { getScheduleContext } from "@/lib/schedule-queries";
import { addDays, startOfMonth } from "@/lib/dates";
import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { btn, btnGhost, card, input, label } from "@/components/ui";
import { money } from "@/lib/format";
import { createBusinessExpense, updateBusinessExpense } from "../actions";

export const dynamic = "force-dynamic";

const FREQUENCY_LABELS: Record<string, string> = {
  monthly: "/ month", annual: "/ year", one_time: "one time",
};

/** A cost expressed in dollars per month, whatever frequency it was entered at. */
function monthly(amount: string, frequency: string): number {
  const n = Number(amount);
  if (frequency === "annual") return n / 12;
  if (frequency === "one_time") return 0; // doesn't recur, so it doesn't belong in a monthly run-rate
  return n;
}

export default async function OverheadPage() {
  const session = await requireDepartment("admin");
  const ctx = await getScheduleContext(session);
  const monthStart = startOfMonth(ctx.today);
  const [expenses, report, pay] = await Promise.all([
    listBusinessExpenses(session),
    getReport(session, monthStart, addDays(ctx.today, 1), "month"),
    monthPayroll(session, ctx.today),
  ]);

  const monthlyOverhead = expenses
    .filter((e) => e.is_active)
    .reduce((sum, e) => sum + monthly(e.amount, e.frequency), 0);
  const projectedRevenue = Number(report.projection?.projected_month ?? 0);
  const projectedPay = pay.projected;
  const margin = projectedRevenue - monthlyOverhead - projectedPay;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Business overhead</h1>
        <p className="text-sm text-steel">
          What it costs to run the shop each month — rent, utilities, insurance, disposal fees,
          anything else, plus staff pay — set against what&apos;s projected to come in, to help with pricing and tax
          decisions.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className={`${card} p-5`}>
          <div className="text-xs font-medium uppercase tracking-wide text-steel">Monthly overhead</div>
          <div className="mt-1 text-2xl font-bold tabular-nums">{money(monthlyOverhead)}</div>
        </div>
        <div className={`${card} p-5`}>
          <div className="text-xs font-medium uppercase tracking-wide text-steel">Staff cost this month, projected</div>
          <div className="mt-1 text-2xl font-bold tabular-nums">{money(projectedPay)}</div>
          <p className="mt-1 text-xs text-steel">
            {money(pay.total)} so far
          </p>
        </div>
        {session.canViewReports && (
          <>
            <div className={`${card} p-5`}>
              <div className="text-xs font-medium uppercase tracking-wide text-steel">Revenue this month, projected</div>
              <div className="mt-1 text-2xl font-bold tabular-nums">{money(projectedRevenue)}</div>
            </div>
            <div className={`${card} p-5`}>
              <div className="text-xs font-medium uppercase tracking-wide text-steel">Projected margin</div>
              <div className={`mt-1 text-2xl font-bold tabular-nums ${margin < 0 ? "text-red-700" : "text-emerald-700"}`}>
                {money(margin)}
              </div>
            </div>
          </>
        )}
      </div>

      <section className={`${card} p-5`}>
        <h2 className="mb-3 font-semibold">Staff costs this month so far</h2>
        <dl className="space-y-1 text-sm">
          {[["Wages", pay.wages] as const, ...pay.charges.map((c, i) => [c.name, pay.chargeTotals[i]] as const)].map(
            ([name, value]) => (
              <div key={name} className="flex justify-between">
                <dt className="text-steel">{name}</dt><dd className="tabular-nums">{money(value)}</dd>
              </div>
            ),
          )}
          <div className="flex justify-between border-t border-slate-200 pt-2 font-semibold">
            <dt>Total</dt><dd className="tabular-nums">{money(pay.total)}</dd>
          </div>
        </dl>
        {pay.charges.length === 0 && (
          <p className="mt-2 text-sm text-amber-800">No payroll costs are set up, so this is wages only.</p>
        )}
        <p className="mt-3 text-sm">
          <Link href="/app/admin/payroll" className="underline">See by person and change rates</Link>
        </p>
      </section>

      <section className={`${card} p-5`}>
        <h2 className="mb-1 font-semibold">Costs</h2>
        <p className="mb-4 text-xs text-steel">
          Common ones to start with: rent, electricity, water, oil / tire / environmental disposal fees,
          insurance. Staff wages and payroll costs are counted automatically, so don&apos;t add them here.
        </p>

        <div className="space-y-3">
          {expenses.map((e) => (
            <ActionForm
              key={e.id} action={updateBusinessExpense} keepAfterSuccess
              className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-12 sm:items-end"
            >
              <input type="hidden" name="id" value={e.id} />
              <div className="col-span-2 sm:col-span-3">
                <label className={label}>Name</label>
                <input name="name" defaultValue={e.name} required className={`${input} w-full`} />
              </div>
              <div className="sm:col-span-2">
                <label className={label}>Category</label>
                <input name="category" defaultValue={e.category ?? ""} placeholder="e.g. Utilities" className={`${input} w-full`} />
              </div>
              <div className="sm:col-span-2">
                <label className={label}>Amount</label>
                <input name="amount" inputMode="decimal" required defaultValue={e.amount} className={`${input} w-full text-right`} />
              </div>
              <div className="sm:col-span-2">
                <label className={label}>Frequency</label>
                <select name="frequency" defaultValue={e.frequency} className={`${input} w-full`}>
                  <option value="monthly">Monthly</option>
                  <option value="annual">Annual</option>
                  <option value="one_time">One time</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className={label}>Note</label>
                <input name="note" defaultValue={e.note ?? ""} maxLength={500} className={`${input} w-full`} />
              </div>
              <label className="flex items-center gap-1.5 text-xs text-steel sm:col-span-1">
                <input type="checkbox" name="is_active" value="on" defaultChecked={e.is_active} />
                Active
              </label>
              <button className={`${btnGhost} sm:col-span-12`}>Save</button>
            </ActionForm>
          ))}
          {expenses.length === 0 && (
            <p className="text-sm text-steel">No costs recorded yet — add the first one below.</p>
          )}
        </div>

        <ActionForm action={createBusinessExpense} className="mt-4 grid grid-cols-2 gap-3 rounded-lg border border-dashed border-slate-300 p-3 sm:grid-cols-12 sm:items-end">
          <div className="col-span-2 sm:col-span-3">
            <label className={label}>New cost</label>
            <input name="name" placeholder="e.g. Rent" required className={`${input} w-full`} />
          </div>
          <div className="sm:col-span-2">
            <label className={label}>Category</label>
            <input name="category" placeholder="e.g. Facilities" className={`${input} w-full`} />
          </div>
          <div className="sm:col-span-2">
            <label className={label}>Amount</label>
            <input name="amount" inputMode="decimal" required defaultValue="0" className={`${input} w-full text-right`} />
          </div>
          <div className="sm:col-span-2">
            <label className={label}>Frequency</label>
            <select name="frequency" defaultValue="monthly" className={`${input} w-full`}>
              <option value="monthly">Monthly</option>
              <option value="annual">Annual</option>
              <option value="one_time">One time</option>
            </select>
          </div>
          <div className="sm:col-span-3">
            <label className={label}>Note</label>
            <input name="note" maxLength={500} className={`${input} w-full`} />
          </div>
          <button className={`${btn} sm:col-span-12`}>Add cost</button>
        </ActionForm>
      </section>
    </div>
  );
}

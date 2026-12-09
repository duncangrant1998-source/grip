import { requireDepartment } from "@/lib/auth";
import { getReport, listBusinessExpenses } from "@/lib/admin-queries";
import { getScheduleContext } from "@/lib/schedule-queries";
import { addDays, startOfMonth } from "@/lib/dates";
import { ActionForm } from "@/components/ActionForm";
import { btn, btnGhost, card, input, label } from "@/components/ui";
import { money } from "@/lib/format";
import { createBusinessExpense, updateBusinessExpense } from "../actions";

import { SortableList } from "@/components/SortableList";
import { num } from "@/lib/sort";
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
  const [expenses, report] = await Promise.all([
    listBusinessExpenses(session),
    getReport(session, monthStart, addDays(ctx.today, 1), "month"),
  ]);

  const monthlyOverhead = expenses
    .filter((e) => e.is_active)
    .reduce((sum, e) => sum + monthly(e.amount, e.frequency), 0);
  const projectedRevenue = Number(report.projection?.projected_month ?? 0);
  const margin = projectedRevenue - monthlyOverhead;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Business overhead</h1>
        <p className="text-sm text-steel">
          What it costs to run the shop each month — rent, utilities, insurance, disposal fees, pay,
          anything else — set against what&apos;s projected to come in, to help with pricing and tax
          decisions.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className={`${card} p-5`}>
          <div className="text-xs font-medium uppercase tracking-wide text-steel">Monthly overhead</div>
          <div className="mt-1 text-2xl font-bold tabular-nums">{money(monthlyOverhead)}</div>
        </div>
        <div className={`${card} p-5`}>
          <div className="text-xs font-medium uppercase tracking-wide text-steel">This month, projected</div>
          <div className="mt-1 text-2xl font-bold tabular-nums">{money(projectedRevenue)}</div>
        </div>
        <div className={`${card} p-5`}>
          <div className="text-xs font-medium uppercase tracking-wide text-steel">Projected margin</div>
          <div className={`mt-1 text-2xl font-bold tabular-nums ${margin < 0 ? "text-red-700" : "text-emerald-700"}`}>
            {money(margin)}
          </div>
        </div>
      </div>

      <section className={`${card} p-5`}>
        <h2 className="mb-1 font-semibold">Costs</h2>
        <p className="mb-4 text-xs text-steel">
          Common ones to start with: rent, electricity, water, oil / tire / environmental disposal fees,
          insurance, employee pay. Add anything else that applies to your shop.
        </p>

        <SortableList
          as="div"
          className="space-y-3"
          fields={[{key:"name",label:"Name"},{key:"category",label:"Category"},{key:"amount",label:"Amount"},{key:"frequency",label:"Frequency"},{key:"active",label:"Active"}]}
          sortValues={expenses.map((e) => ({ name: e.name, category: e.category, amount: num(e.amount), frequency: e.frequency, active: e.is_active ? 0 : 1 }))}
          empty={<p className="text-sm text-steel">No costs recorded yet — add the first one below.</p>}
          items={expenses.map((e) => (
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
        />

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

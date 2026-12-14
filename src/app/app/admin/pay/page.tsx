import Link from "next/link";
import { requireDepartment } from "@/lib/auth";
import { listStaff, payTotals } from "@/lib/admin-queries";
import { getScheduleContext } from "@/lib/schedule-queries";
import { addDays, startOfMonth } from "@/lib/dates";
import { groupStaff } from "@/lib/staff-groups";
import { ActionForm } from "@/components/ActionForm";
import { btnGhost, card, input, label } from "@/components/ui";
import { money } from "@/lib/format";
import { setPay } from "../actions";
import { PayFields } from "./PayFields";

export const dynamic = "force-dynamic";

const SORTS = [
  ["name", "Name"], ["type", "Pay type"], ["rate", "Rate"], ["hours", "Hours"], ["pay", "Pay this month"],
] as const;
const TYPE_NAMES = { hourly: "Hourly", straight_time: "Straight Time", salary: "Salary" };

export default async function PayPage({
  searchParams,
}: {
  searchParams: Promise<{ sort?: string; dir?: string }>;
}) {
  const session = await requireDepartment("admin");
  const sp = await searchParams;
  const { today } = await getScheduleContext(session);
  const [staff, totals] = await Promise.all([
    listStaff(session),
    payTotals(session, startOfMonth(today), addDays(today, 1)),
  ]);

  const earned = new Map(totals.map((t) => [t.employee_id, t]));
  const sort = SORTS.find(([k]) => k === sp.sort)?.[0];
  const desc = sp.dir === "desc";

  const value = (s: (typeof staff)[number]): string | number => {
    switch (sort) {
      case "type": return TYPE_NAMES[s.pay_type];
      case "rate": return Number(s.pay_type === "salary" ? s.annual_salary : s.hourly_rate);
      case "hours": return Number(earned.get(s.id)?.hours ?? 0);
      case "pay": return Number(earned.get(s.id)?.pay ?? 0);
      default: return s.full_name;
    }
  };
  // Sort first; grouping keeps this order inside each category.
  const ordered = sort
    ? [...staff].sort((a, b) => {
        const x = value(a), y = value(b);
        const c = typeof x === "number" ? x - (y as number) : x.localeCompare(y as string);
        return (desc ? -c : c) || a.full_name.localeCompare(b.full_name);
      })
    : staff;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Pay</h1>
        <p className="text-sm text-steel">
          <strong>Hourly</strong> pays clocked shift hours. <strong>Straight Time</strong> pays the hours on each
          completed service assigned to the person. <strong>Salary</strong> is a yearly figure, one twelfth per
          month. Overtime, holiday pay and minimum wage follow the pay rules in{" "}
          <Link href="/app/admin/payroll" className="underline">Payroll costs</Link>, along with what the shop pays on top.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span className="text-steel">Sort by</span>
        {SORTS.map(([key, text]) => (
          <Link
            key={key} href={`/app/admin/pay?sort=${key}&dir=${sort === key && !desc ? "desc" : "asc"}`}
            className={sort === key ? "font-semibold" : "text-steel hover:text-ink"}
          >
            {text}{sort === key && <span aria-hidden="true"> {desc ? "↓" : "↑"}</span>}
          </Link>
        ))}
      </div>

      {groupStaff(ordered).map(({ group, members }) => (
        <section key={group} className={card}>
          <h2 className="rounded-t-xl border-b border-slate-200 bg-slate-100 px-5 py-2 text-sm font-semibold">{group}</h2>
          <div className="divide-y divide-slate-100">
            {members.map((s) => (
              <ActionForm
                key={`${s.id}-${s.pay_type}-${s.hourly_rate}-${s.annual_salary}`}
                action={setPay} keepAfterSuccess
                className="grid grid-cols-2 gap-3 px-5 py-3 sm:grid-cols-12 sm:items-end"
              >
                <input type="hidden" name="id" value={s.id} />
                <div className="col-span-2 sm:col-span-3">
                  <div className="font-medium">{s.full_name}</div>
                  <div className="text-xs text-steel">
                    {money(earned.get(s.id)?.pay)} this month
                    {s.pay_type !== "salary" && ` · ${Number(earned.get(s.id)?.hours ?? 0).toFixed(2)} h`}
                  </div>
                </div>
                <PayFields type={s.pay_type} rate={s.hourly_rate} salary={s.annual_salary} />
                <div className="sm:col-span-3">
                  <label className={label}>Starting from</label>
                  <input type="date" name="effective_from" required defaultValue={today} className={`${input} w-full`} />
                </div>
                <button className={`${btnGhost} col-span-2 sm:col-span-2`}>Save</button>
              </ActionForm>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

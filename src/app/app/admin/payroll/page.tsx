import Link from "next/link";
import { requireDepartment } from "@/lib/auth";
import { monthPayroll, payrollCharges } from "@/lib/payroll-queries";
import { getScheduleContext } from "@/lib/schedule-queries";
import { ActionForm } from "@/components/ActionForm";
import { PagedTable } from "@/components/PagedTable";
import { btn, btnDanger, btnGhost, card, input, label } from "@/components/ui";
import { money } from "@/lib/format";
import { fillChargeYear, removeCharge, saveCharge } from "../actions";

export const dynamic = "force-dynamic";

export default async function PayrollPage({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  const session = await requireDepartment("admin");
  const sp = await searchParams;
  const { today } = await getScheduleContext(session);
  const thisYear = Number(today.slice(0, 4));
  const asked = Number(sp.year);
  const year = Number.isInteger(asked) && asked >= 2000 && asked <= 2100 ? asked : thisYear;

  const [{ years, source, rows }, cost] = await Promise.all([
    payrollCharges(session, year),
    monthPayroll(session, today),
  ]);
  const own = source === year;
  const shownYears = [...new Set([...years, thisYear, thisYear + 1])].sort();
  const cell = `${input} w-24 text-right`;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Payroll costs</h1>
        <p className="text-sm text-steel">
          What the shop pays on top of wages. Change the names, percentages and limits to match your
          province or state. These are estimates for planning, not a payroll run.
        </p>
      </div>

      <section className="space-y-2">
        <h2 className="font-semibold">This month so far, by person</h2>
        <PagedTable
          paged={false}
          colSpan={cost.charges.length + 3}
          empty="Nobody has earned anything yet this month."
          columns={[
            { key: "name", label: "Person" },
            { key: "wages", label: "Wages", align: "right" },
            ...cost.charges.map((c, i) => ({ key: `c${i}`, label: c.name, align: "right" })),
            { key: "total", label: "Total cost", align: "right" },
          ]}
          sortValues={cost.rows.map((r) => ({
            name: r.full_name, wages: r.wages, total: r.total,
            ...Object.fromEntries(r.charges.map((v, i) => [`c${i}`, v])),
          }))}
          rows={cost.rows.map((r) => (
            <tr key={r.employee_id}>
              <td className="px-4 py-3 font-medium">{r.full_name}</td>
              <td className="px-4 py-3 text-right tabular-nums">{money(r.wages)}</td>
              {r.charges.map((v, i) => <td key={i} className="px-4 py-3 text-right tabular-nums">{money(v)}</td>)}
              <td className="px-4 py-3 text-right font-semibold tabular-nums">{money(r.total)}</td>
            </tr>
          ))}
          footer={
            <tfoot className="border-t border-slate-200 font-semibold">
              <tr>
                <td className="px-4 py-3">All staff</td>
                <td className="px-4 py-3 text-right tabular-nums">{money(cost.wages)}</td>
                {cost.chargeTotals.map((v, i) => <td key={i} className="px-4 py-3 text-right tabular-nums">{money(v)}</td>)}
                <td className="px-4 py-3 text-right tabular-nums">{money(cost.total)}</td>
              </tr>
            </tfoot>
          }
        />
      </section>

      <section className={`${card} space-y-4 p-5`}>
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="font-semibold">Rates for {year}</h2>
          <div className="flex gap-1 text-sm">
            {shownYears.map((y) => (
              <Link
                key={y} href={`/app/admin/payroll?year=${y}`}
                className={`rounded-md px-2.5 py-1 ${y === year ? "bg-shop-tint font-semibold text-shop" : "text-steel hover:text-ink"}`}
              >
                {y}
              </Link>
            ))}
          </div>
        </div>
        <p className="text-xs text-steel">
          <strong>Exempt</strong> is a yearly amount that is not charged. <strong>Over</strong> and{" "}
          <strong>up to</strong> limit the charge to that band of each person&apos;s yearly earnings. A change
          applies to the whole year.
        </p>

        {!own && (
          <div className="flex flex-wrap items-center gap-3 rounded-md bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <span>
              {source === null ? `No rates for ${year} yet.` : `${year} is using the ${source} rates.`}
            </span>
            {source !== null && (
              <ActionForm action={fillChargeYear}>
                <input type="hidden" name="source" value={source} />
                <input type="hidden" name="year" value={year} />
                <button className={btnGhost}>Copy {source} Rates To Edit</button>
              </ActionForm>
            )}
          </div>
        )}
        {(year === 2026 || year === 2027) && !own && (
          <ActionForm action={fillChargeYear}>
            <input type="hidden" name="source" value="ontario" />
            <input type="hidden" name="year" value={year} />
            <button className={btnGhost}>Load Ontario Rates</button>
          </ActionForm>
        )}

        {own && (
          <PagedTable
            paged={false} bare
            colSpan={8}
            empty="No payroll costs."
            columns={[
              { key: "name", label: "Name", className: "px-2 py-2" },
              { key: "rate", label: "Percent", align: "right", className: "px-2 py-2" },
              { key: "exempt", label: "Exempt", align: "right", className: "px-2 py-2" },
              { key: "over", label: "Over", align: "right", className: "px-2 py-2" },
              { key: "upto", label: "Up to", align: "right", className: "px-2 py-2" },
              { key: "wages", label: "Paid to staff", className: "px-2 py-2" },
              { key: "salary", label: "On salary", className: "px-2 py-2" },
              { key: "actions" },
            ]}
            sortValues={rows.map((c) => ({
              name: c.name, rate: c.rate_pct, exempt: c.exempt_amount, over: c.over_amount,
              upto: c.up_to_amount, wages: c.adds_to_wages ? 1 : 0, salary: c.on_salary ? 1 : 0,
            }))}
            rows={rows.map((c) => {
              const form = `charge-${c.id}`;
              const k = `${c.name}-${c.rate_pct}-${c.exempt_amount}-${c.over_amount}-${c.up_to_amount}`;
              return (
                <tr key={c.id}>
                  <td className="px-2 py-2"><input key={k} form={form} name="name" aria-label="Name" defaultValue={c.name} required className={`${input} w-28`} /></td>
                  <td className="px-2 py-2 text-right"><input key={k} form={form} name="rate_pct" aria-label="Percent" inputMode="decimal" defaultValue={c.rate_pct} required className={`${input} w-20 text-right`} /></td>
                  <td className="px-2 py-2 text-right"><input key={k} form={form} name="exempt_amount" aria-label="Exempt" inputMode="decimal" defaultValue={c.exempt_amount} required className={cell} /></td>
                  <td className="px-2 py-2 text-right"><input key={k} form={form} name="over_amount" aria-label="Over" inputMode="decimal" defaultValue={c.over_amount} required className={cell} /></td>
                  <td className="px-2 py-2 text-right"><input key={k} form={form} name="up_to_amount" aria-label="Up to" inputMode="decimal" defaultValue={c.up_to_amount ?? ""} placeholder="No limit" className={cell} /></td>
                  <td className="px-2 py-2"><input form={form} type="checkbox" name="adds_to_wages" value="on" aria-label="Paid to staff" defaultChecked={c.adds_to_wages} /></td>
                  <td className="px-2 py-2"><input form={form} type="checkbox" name="on_salary" value="on" aria-label="On salary" defaultChecked={c.on_salary} /></td>
                  <td className="px-2 py-2">
                    <div className="flex flex-col gap-1">
                      <ActionForm id={form} action={saveCharge} keepAfterSuccess>
                        <input type="hidden" name="id" value={c.id} />
                        <input type="hidden" name="year" value={year} />
                        <button className={`${btnGhost} w-full`}>Save</button>
                      </ActionForm>
                      <ActionForm action={removeCharge}>
                        <input type="hidden" name="id" value={c.id} />
                        <button className={`${btnDanger} w-full`}>Remove</button>
                      </ActionForm>
                    </div>
                  </td>
                </tr>
              );
            })}
          />
        )}

        {(own || source === null) && (
          <ActionForm action={saveCharge} className="grid grid-cols-2 gap-3 rounded-lg border border-dashed border-slate-300 p-3 sm:grid-cols-12 sm:items-end">
            <input type="hidden" name="year" value={year} />
            <div className="sm:col-span-3">
              <label className={label}>New cost</label>
              <input name="name" required placeholder="e.g. Health tax" className={`${input} w-full`} />
            </div>
            {([["rate_pct", "Percent", "0"], ["exempt_amount", "Exempt", "0"], ["over_amount", "Over", "0"], ["up_to_amount", "Up to", ""]] as const).map(
              ([name, text, value]) => (
                <div key={name} className="sm:col-span-2">
                  <label className={label}>{text}</label>
                  <input name={name} inputMode="decimal" defaultValue={value} required={name !== "up_to_amount"} className={`${input} w-full text-right`} />
                </div>
              ),
            )}
            <label className="flex items-center gap-1.5 text-xs text-steel sm:col-span-3">
              <input type="checkbox" name="adds_to_wages" value="on" /> Paid to staff
            </label>
            <label className="flex items-center gap-1.5 text-xs text-steel sm:col-span-3">
              <input type="checkbox" name="on_salary" value="on" defaultChecked /> On salary
            </label>
            <button className={`${btn} sm:col-span-12`}>Add Cost</button>
          </ActionForm>
        )}
      </section>
    </div>
  );
}

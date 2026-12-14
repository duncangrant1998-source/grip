import Link from "next/link";
import { requireDepartment } from "@/lib/auth";
import { monthPayroll, payrollCharges, payRules } from "@/lib/payroll-queries";
import { listStaff } from "@/lib/admin-queries";
import { groupStaff } from "@/lib/staff-groups";
import { getScheduleContext } from "@/lib/schedule-queries";
import { ActionForm } from "@/components/ActionForm";
import { PagedTable } from "@/components/PagedTable";
import { btn, btnDanger, btnGhost, card, input, label } from "@/components/ui";
import { money } from "@/lib/format";
import { fillChargeYear, removeCharge, saveCharge, saveEmployment, savePersonRates, setPay } from "../actions";
import { PayFields } from "../pay/PayFields";
import { PayRules } from "./PayRules";

export const dynamic = "force-dynamic";

export default async function PayrollPage({ searchParams }: { searchParams: Promise<{ year?: string; dir?: string }> }) {
  const session = await requireDepartment("admin");
  const sp = await searchParams;
  const { today } = await getScheduleContext(session);
  const thisYear = Number(today.slice(0, 4));
  const asked = Number(sp.year);
  const year = Number.isInteger(asked) && asked >= 2000 && asked <= 2100 ? asked : thisYear;

  const [{ years, source, rows, own: ownRates }, cost, staff, standards] = await Promise.all([
    payrollCharges(session, year),
    monthPayroll(session, today),
    listStaff(session),
    payRules(session, year),
  ]);
  const minimum = standards.wages.filter((w) => w.effective_from <= today).at(-1)?.hourly ?? 0;
  const own = source === year;
  const desc = sp.dir === "desc";
  const costOf = new Map(cost.rows.map((r) => [r.employee_id, r]));
  // This month's figures belong to this year's rates, so they show only there.
  const current = year === thisYear;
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

      <section className={`${card} p-5`}>
        <h2 className="mb-3 font-semibold">Summary: this month so far</h2>
        <dl className="space-y-1 text-sm">
          {[["Wages", cost.wages] as const, ...cost.charges.map((c, i) => [c.name, cost.chargeTotals[i]] as const)].map(
            ([name, value]) => (
              <div key={name} className="flex justify-between">
                <dt className="text-steel">{name}</dt><dd className="tabular-nums">{money(value)}</dd>
              </div>
            ),
          )}
          {([["overtime", "overtime"], ["holiday", "public holiday pay"], ["holiday_premium", "holiday premium"], ["minimum_wage", "minimum wage top-up"]] as const)
            .filter(([kind]) => cost.extras[kind])
            .map(([kind, text]) => (
              <div key={kind} className="flex justify-between text-xs">
                <dt className="pl-3 text-steel">Wages include {text}</dt>
                <dd className="tabular-nums">{money(cost.extras[kind])}</dd>
              </div>
            ))}
          <div className="flex justify-between border-t border-slate-200 pt-2 font-semibold">
            <dt>Total staff cost</dt><dd className="tabular-nums">{money(cost.total)}</dd>
          </div>
          <div className="flex justify-between text-steel">
            <dt>Expected by month end</dt><dd className="tabular-nums">{money(cost.projected)}</dd>
          </div>
        </dl>
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="font-semibold">Employees</h2>
          <Link href={`/app/admin/payroll?year=${year}&dir=${desc ? "asc" : "desc"}`} className="text-sm text-steel hover:text-ink">
            Sort by name <span aria-hidden="true">{desc ? "↓" : "↑"}</span>
          </Link>
        </div>
        {groupStaff(staff, "name", desc).map(({ group, members }) => (
          <div key={group} className={card}>
            <h3 className="rounded-t-xl border-b border-slate-200 bg-slate-100 px-5 py-2 text-sm font-semibold">{group}</h3>
            <div className="divide-y divide-slate-100">
              {members.map((s) => {
                const mine = costOf.get(s.id);
                const form = `person-${s.id}`;
                const lines = rows.map((c, i) => {
                  const o = ownRates.find((r) => r.employee_id === s.id && r.charge_id === c.id);
                  return { ...c, ...(o ?? { applies: true }), id: c.id, custom: !!o, month: mine?.charges[i] ?? 0 };
                });
                const key = lines.map((l) => `${l.applies}${l.rate_pct}${l.exempt_amount}${l.over_amount}${l.up_to_amount}`).join();
                return (
                  <details key={s.id} className="group">
                    <summary className="flex cursor-pointer list-none items-center gap-2 px-5 py-3 font-medium hover:bg-slate-50">
                      <span aria-hidden="true" className="text-xs text-steel group-open:rotate-90">▶</span>
                      {s.full_name}
                    </summary>
                    <div className="space-y-4 border-t border-slate-100 px-5 py-4">
                      <ActionForm
                        key={`${s.pay_type}-${s.hourly_rate}-${s.annual_salary}`}
                        action={setPay} keepAfterSuccess
                        className="grid grid-cols-2 gap-3 sm:grid-cols-12 sm:items-end"
                      >
                        <input type="hidden" name="id" value={s.id} />
                        <PayFields type={s.pay_type} rate={s.hourly_rate} salary={s.annual_salary} />
                        <div className="sm:col-span-3">
                          <label className={label}>Starting from</label>
                          <input type="date" name="effective_from" required defaultValue={today} className={`${input} w-full`} />
                        </div>
                        <button className={`${btnGhost} col-span-2 sm:col-span-2`}>Save Pay</button>
                      </ActionForm>
                      {s.pay_type === "hourly" && Number(s.hourly_rate) < minimum && (
                        <p className="text-sm text-amber-900">This rate is below the minimum wage of {money(minimum)}.</p>
                      )}

                      <ActionForm
                        key={`${s.hire_date}-${s.overtime_exempt}`}
                        action={saveEmployment} keepAfterSuccess
                        className="grid grid-cols-2 gap-3 sm:grid-cols-12 sm:items-end"
                      >
                        <input type="hidden" name="id" value={s.id} />
                        <div className="sm:col-span-3">
                          <label className={label}>Hired on</label>
                          <input type="date" name="hire_date" defaultValue={s.hire_date ?? ""} className={`${input} w-full`} />
                        </div>
                        <label className="flex items-center gap-2 pb-2 text-sm sm:col-span-4">
                          <input type="checkbox" name="overtime_exempt" value="on" defaultChecked={s.overtime_exempt} />
                          No overtime (manager or supervisor)
                        </label>
                        <button className={`${btnGhost} col-span-2 sm:col-span-2`}>Save Details</button>
                      </ActionForm>

                      {mine?.longService !== undefined && (
                        <p className="text-sm text-steel">
                          Vacation pay is charged at {mine.longService}% for length of service.
                        </p>
                      )}

                      {current && (
                        <p className="text-sm">
                          This month so far: <strong>{money(mine?.wages ?? 0)}</strong> wages,{" "}
                          <strong>{money(mine?.total ?? 0)}</strong> total cost.
                        </p>
                      )}

                      {own ? (
                        <>
                          <PagedTable
                            paged={false} bare
                            colSpan={7}
                            empty="No payroll costs."
                            columns={[
                              { key: "applies", label: "Applies", className: "px-2 py-2" },
                              { key: "name", label: "Cost", className: "px-2 py-2" },
                              { key: "rate", label: "Percent", align: "right", className: "px-2 py-2" },
                              { key: "exempt", label: "Exempt", align: "right", className: "px-2 py-2" },
                              { key: "over", label: "Over", align: "right", className: "px-2 py-2" },
                              { key: "upto", label: "Up to", align: "right", className: "px-2 py-2" },
                              ...(current ? [{ key: "month", label: "This month", align: "right", className: "px-2 py-2" }] : []),
                            ]}
                            sortValues={lines.map((l) => ({
                              applies: l.applies ? 1 : 0, name: l.name, rate: l.rate_pct, exempt: l.exempt_amount,
                              over: l.over_amount, upto: l.up_to_amount, month: l.month,
                            }))}
                            rows={lines.map((l) => (
                              <tr key={`${l.id}-${key}`}>
                                <td className="px-2 py-2">
                                  <input form={form} type="checkbox" name={`applies:${l.id}`} value="on" aria-label={`${l.name} applies`} defaultChecked={l.applies} />
                                </td>
                                <td className="px-2 py-2">
                                  {l.name}
                                  {l.custom && <span className="ml-1 text-xs text-shop">own rate</span>}
                                </td>
                                <td className="px-2 py-2 text-right"><input form={form} name={`rate_pct:${l.id}`} aria-label={`${l.name} percent`} inputMode="decimal" required defaultValue={l.rate_pct} className={`${input} w-20 text-right`} /></td>
                                <td className="px-2 py-2 text-right"><input form={form} name={`exempt_amount:${l.id}`} aria-label={`${l.name} exempt`} inputMode="decimal" required defaultValue={l.exempt_amount} className={cell} /></td>
                                <td className="px-2 py-2 text-right"><input form={form} name={`over_amount:${l.id}`} aria-label={`${l.name} over`} inputMode="decimal" required defaultValue={l.over_amount} className={cell} /></td>
                                <td className="px-2 py-2 text-right"><input form={form} name={`up_to_amount:${l.id}`} aria-label={`${l.name} up to`} inputMode="decimal" placeholder="No limit" defaultValue={l.up_to_amount ?? ""} className={cell} /></td>
                                {current && <td className="px-2 py-2 text-right tabular-nums">{money(l.month)}</td>}
                              </tr>
                            ))}
                          />
                          <ActionForm id={form} action={savePersonRates} keepAfterSuccess className="flex flex-wrap gap-2">
                            <input type="hidden" name="employee_id" value={s.id} />
                            {rows.map((c) => <input key={c.id} type="hidden" name="charge_id" value={c.id} />)}
                            <button className={btn}>Save Rates</button>
                            <button className={btnGhost} name="reset" value="1">Use Shop Rates</button>
                          </ActionForm>
                        </>
                      ) : (
                        <p className="text-sm text-steel">
                          {source === null ? "No rates are set up yet." : `Copy the ${source} rates below to change them for ${year}.`}
                        </p>
                      )}
                    </div>
                  </details>
                );
              })}
            </div>
          </div>
        ))}
      </section>

      <section className={`${card} space-y-4 p-5`}>
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="font-semibold">Shop rates for {year}</h2>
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
          Everyone uses these unless their own account says otherwise. <strong>Exempt</strong> is a yearly amount that is not charged. <strong>Over</strong> and{" "}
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

      <PayRules year={year} data={standards} />
    </div>
  );
}

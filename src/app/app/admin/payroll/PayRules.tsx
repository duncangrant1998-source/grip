import { ActionForm } from "@/components/ActionForm";
import { PagedTable } from "@/components/PagedTable";
import { btn, btnDanger, card, input, label } from "@/components/ui";
import { money } from "@/lib/format";
import type { payRules } from "@/lib/payroll-queries";
import {
  removeHoliday, removeMinimumWage, saveHoliday, saveMinimumWage, savePayRules,
} from "../actions";

/** Overtime, holidays, minimum wage and long-service vacation pay, all editable. */
export function PayRules({
  year, data: { rules, wages, holidays },
}: {
  year: number;
  data: Awaited<ReturnType<typeof payRules>>;
}) {
  const field = `${input} w-full text-right`;
  return (
    <section className={`${card} space-y-6 p-5`}>
      <div>
        <h2 className="font-semibold">Pay rules</h2>
        <p className="text-xs text-steel">
          Ontario&apos;s standards are the default for Ontario shops. Change them to match where your shop is.
          Leave a box empty to turn that rule off. Weeks run Monday to Sunday.
        </p>
      </div>

      <ActionForm
        key={JSON.stringify(rules)} action={savePayRules} keepAfterSuccess
        className="grid grid-cols-2 gap-3 sm:grid-cols-12 sm:items-end"
      >
        <div className="sm:col-span-4">
          <label className={label}>Overtime after (hours a week)</label>
          <input name="overtime_after" inputMode="decimal" defaultValue={rules?.overtime_after ?? ""} placeholder="Off" className={field} />
        </div>
        <div className="sm:col-span-4">
          <label className={label}>Overtime rate (times pay)</label>
          <input name="overtime_multiplier" inputMode="decimal" required defaultValue={rules?.overtime_multiplier ?? 1.5} className={field} />
        </div>
        <div className="sm:col-span-4">
          <label className={label}>Holiday worked rate (times pay)</label>
          <input name="holiday_multiplier" inputMode="decimal" required defaultValue={rules?.holiday_multiplier ?? 1.5} className={field} />
        </div>
        <div className="sm:col-span-4">
          <label className={label}>Higher vacation pay after (years)</label>
          <input name="long_service_years" inputMode="numeric" defaultValue={rules?.long_service_years ?? ""} placeholder="Off" className={field} />
        </div>
        <div className="sm:col-span-4">
          <label className={label}>Higher vacation pay (percent)</label>
          <input name="long_service_pct" inputMode="decimal" required defaultValue={rules?.long_service_pct ?? 6} className={field} />
        </div>
        <label className="flex items-center gap-2 pb-2 text-sm sm:col-span-4">
          <input type="checkbox" name="holiday_pay" value="on" defaultChecked={rules?.holiday_pay ?? false} />
          Pay public holidays
        </label>
        <button className={`${btn} col-span-2 sm:col-span-3`}>Save Rules</button>
      </ActionForm>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold">Minimum wage</h3>
        <PagedTable
          paged={false} bare colSpan={3} empty="No minimum wage set."
          columns={[
            { key: "from", label: "Starting", className: "px-2 py-2" },
            { key: "hourly", label: "Per hour", align: "right", className: "px-2 py-2" },
            { key: "actions" },
          ]}
          sortValues={wages.map((w) => ({ from: w.effective_from, hourly: w.hourly }))}
          rows={wages.map((w) => (
            <tr key={w.effective_from}>
              <td className="px-2 py-2">{w.effective_from}</td>
              <td className="px-2 py-2 text-right tabular-nums">{money(w.hourly)}</td>
              <td className="px-2 py-2 text-right">
                <ActionForm action={removeMinimumWage}>
                  <input type="hidden" name="effective_from" value={w.effective_from} />
                  <button className={btnDanger}>Remove</button>
                </ActionForm>
              </td>
            </tr>
          ))}
        />
        <ActionForm action={saveMinimumWage} className="grid grid-cols-2 gap-3 sm:grid-cols-12 sm:items-end">
          <div className="sm:col-span-4">
            <label className={label}>Starting</label>
            <input type="date" name="effective_from" required className={`${input} w-full`} />
          </div>
          <div className="sm:col-span-4">
            <label className={label}>Per hour</label>
            <input name="hourly" inputMode="decimal" required className={field} />
          </div>
          <button className={`${btn} col-span-2 sm:col-span-3`}>Add Wage</button>
        </ActionForm>
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold">Public holidays in {year}</h3>
        <PagedTable
          paged={false} bare colSpan={3} empty={`No holidays listed for ${year}.`}
          columns={[
            { key: "date", label: "Date", className: "px-2 py-2" },
            { key: "name", label: "Holiday", className: "px-2 py-2" },
            { key: "actions" },
          ]}
          sortValues={holidays.map((h) => ({ date: h.holiday_date, name: h.name }))}
          rows={holidays.map((h) => (
            <tr key={h.holiday_date}>
              <td className="px-2 py-2">{h.holiday_date}</td>
              <td className="px-2 py-2">{h.name}</td>
              <td className="px-2 py-2 text-right">
                <ActionForm action={removeHoliday}>
                  <input type="hidden" name="holiday_date" value={h.holiday_date} />
                  <button className={btnDanger}>Remove</button>
                </ActionForm>
              </td>
            </tr>
          ))}
        />
        <ActionForm action={saveHoliday} className="grid grid-cols-2 gap-3 sm:grid-cols-12 sm:items-end">
          <div className="sm:col-span-4">
            <label className={label}>Date</label>
            <input type="date" name="holiday_date" required className={`${input} w-full`} />
          </div>
          <div className="sm:col-span-4">
            <label className={label}>Holiday</label>
            <input name="name" required className={`${input} w-full`} />
          </div>
          <button className={`${btn} col-span-2 sm:col-span-3`}>Add Holiday</button>
        </ActionForm>
      </div>
    </section>
  );
}

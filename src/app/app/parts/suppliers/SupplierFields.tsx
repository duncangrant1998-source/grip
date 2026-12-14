import { input, label } from "@/components/ui";
import type { SupplierRow } from "@/lib/parts-queries";

/** The fields a supplier has, shared by "add" and "edit". */
export function SupplierFields({ s, prefix }: { s?: SupplierRow; prefix: string }) {
  const id = (n: string) => `${prefix}-${n}`;
  return (
    <div className="grid gap-3 sm:grid-cols-12">
      <div className="sm:col-span-5">
        <label className={label} htmlFor={id("name")}>Name</label>
        <input id={id("name")} name="name" required defaultValue={s?.name} className={`${input} w-full`} />
      </div>
      <div className="sm:col-span-3">
        <label className={label} htmlFor={id("acct")}>Account no.</label>
        <input id={id("acct")} name="account_no" defaultValue={s?.account_no ?? ""} className={`${input} w-full`} />
      </div>
      <div className="sm:col-span-2">
        <label className={label} htmlFor={id("phone")}>Phone</label>
        <input id={id("phone")} name="phone" defaultValue={s?.phone ?? ""} className={`${input} w-full`} />
      </div>
      <div className="sm:col-span-2">
        <label className={label} htmlFor={id("email")}>Email</label>
        <input id={id("email")} name="email" type="email" defaultValue={s?.email ?? ""} className={`${input} w-full`} />
      </div>

      <div className="sm:col-span-5">
        <label className={label} htmlFor={id("addr")}>Address</label>
        <input id={id("addr")} name="address_line1" defaultValue={s?.address_line1 ?? ""} className={`${input} w-full`} />
      </div>
      <div className="sm:col-span-3">
        <label className={label} htmlFor={id("city")}>City</label>
        <input id={id("city")} name="city" defaultValue={s?.city ?? ""} className={`${input} w-full`} />
      </div>
      <div className="sm:col-span-2">
        <label className={label} htmlFor={id("region")}>Province</label>
        <input id={id("region")} name="region" defaultValue={s?.region ?? "ON"} className={`${input} w-full`} />
      </div>
      <div className="sm:col-span-2">
        <label className={label} htmlFor={id("postal")}>Postal code</label>
        <input id={id("postal")} name="postal_code" defaultValue={s?.postal_code ?? ""} className={`${input} w-full`} />
      </div>

      <div className="sm:col-span-6">
        <label className={label} htmlFor={id("hours")}>Hours of operation</label>
        <input
          id={id("hours")} name="hours" defaultValue={s?.hours ?? ""} maxLength={300}
          placeholder="e.g. Mon–Fri 7:30–5:00, Sat 8:00–12:00, closed Sunday" className={`${input} w-full`}
        />
      </div>
      <div className="sm:col-span-2">
        <label className={label} htmlFor={id("lead")}>Lead time (days)</label>
        <input id={id("lead")} name="lead_time_days" inputMode="numeric" defaultValue={s?.lead_time_days ?? 2} className={`${input} w-full`} />
      </div>
      <div className="sm:col-span-12">
        <label className={label} htmlFor={id("delivery")}>Delivery</label>
        <textarea
          id={id("delivery")} name="delivery_notes" rows={2} defaultValue={s?.delivery_notes ?? ""} maxLength={1000}
          placeholder="e.g. Same-day if ordered before 10 a.m. Two truck runs a day, 11:00 and 3:30. Free delivery over $150."
          className={`${input} w-full`}
        />
      </div>
    </div>
  );
}

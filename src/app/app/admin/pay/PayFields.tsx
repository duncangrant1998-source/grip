"use client";

import { useState } from "react";
import { input, label } from "@/components/ui";
import type { PayType } from "@/lib/admin-queries";

/** Pay type, plus the one figure that type uses. The other is kept as it was. */
export function PayFields({ type, rate, salary }: { type: PayType; rate: string; salary: string }) {
  const [chosen, setChosen] = useState<PayType>(type);
  const salaried = chosen === "salary";
  return (
    <>
      <div className="sm:col-span-2">
        <label className={label}>Pay type</label>
        <select
          name="pay_type" value={chosen} onChange={(e) => setChosen(e.target.value as PayType)}
          className={`${input} w-full`}
        >
          <option value="hourly">Hourly</option>
          <option value="straight_time">Straight Time</option>
          <option value="salary">Salary</option>
        </select>
      </div>
      <div className="sm:col-span-2">
        <label className={label}>{salaried ? "Salary per year" : "Rate per hour"}</label>
        <input
          key={salaried ? "salary" : "rate"}
          name={salaried ? "annual_salary" : "hourly_rate"} inputMode="decimal" required
          defaultValue={salaried ? salary : rate} className={`${input} w-full text-right`}
        />
        <input type="hidden" name={salaried ? "hourly_rate" : "annual_salary"} value={salaried ? rate : salary} />
      </div>
    </>
  );
}

"use client";

import { useState } from "react";
import { bookingEnd, MAX_DAYS, MAX_HOURS, type LengthUnit, type ShopHours } from "@/lib/booking";
import { parseTimeToMinutes } from "@/lib/dates";
import { input, label } from "@/components/ui";

/** The parts of a booking that decide where it sits on the calendar. */
export type SlotValue = {
  date: string;
  time: string;
  length: string;
  unit: LengthUnit;
  bay_id: string;
};

type Defaults = {
  date?: string;
  time?: string;
  length?: number;
  unit?: LengthUnit;
  bay_id?: string | null;
  tech_id?: string | null;
  concern?: string | null;
};

export function AppointmentFields({
  defaults = {},
  bays,
  techs,
  stacked = false,
  value,
  onChange,
  due,
}: {
  defaults?: Defaults;
  bays: { id: string; name: string }[];
  techs: { id: string; full_name: string }[];
  /** One field per row, for a narrow column. */
  stacked?: boolean;
  /** Give both to hold the slot outside, e.g. so a calendar can move it. */
  value?: SlotValue;
  onChange?: (next: SlotValue) => void;
  /**
   * Give this to ask for the job's due date. `current` is a date already
   * promised; without one the field follows the last day of the booking.
   */
  due?: { hours: ShopHours; current?: string | null };
}) {
  const [own, setOwn] = useState<SlotValue>({
    date: defaults.date ?? "",
    time: defaults.time ?? "09:00",
    length: String(defaults.length ?? 1),
    unit: defaults.unit ?? "hours",
    bay_id: defaults.bay_id ?? "",
  });
  const slot = value ?? own;
  const set = (change: Partial<SlotValue>) => (onChange ?? setOwn)({ ...slot, ...change });
  const days = slot.unit === "days";
  const span = (cols: string) => (stacked ? "" : cols);

  // The due date follows the booking until someone picks one.
  const [promised, setPromised] = useState(due?.current ?? "");
  const startMin = parseTimeToMinutes(slot.time);
  const lastDay = due && slot.date && startMin != null
    ? bookingEnd(slot.date, startMin, Number(slot.length), slot.unit, due.hours)?.date ?? slot.date
    : slot.date;

  return (
    <div className={`grid gap-3 ${stacked ? "" : "sm:grid-cols-6"}`}>
      <div className={span("sm:col-span-2")}>
        <label className={label} htmlFor="date">Date</label>
        <input id="date" type="date" name="date" required value={slot.date}
          onChange={(e) => set({ date: e.target.value })} className={`${input} w-full`} />
      </div>
      <div className={span("sm:col-span-2")}>
        <label className={label} htmlFor="time">Start time</label>
        <input id="time" type="time" name="time" required step={300} value={slot.time}
          onChange={(e) => set({ time: e.target.value })} className={`${input} w-full`} />
      </div>
      <div className={span("sm:col-span-2")}>
        <label className={label} htmlFor="length">Time in the bay</label>
        <div className="flex gap-2">
          <input id="length" type="number" name="length" required value={slot.length}
            min={days ? 1 : 0.25} max={days ? MAX_DAYS : MAX_HOURS} step={days ? 1 : "any"}
            onChange={(e) => set({ length: e.target.value })} className={`${input} w-full min-w-0`} />
          <select name="unit" aria-label="Hours or days" value={slot.unit} className={input}
            onChange={(e) => set({ unit: e.target.value as LengthUnit, length: "1" })}>
            <option value="hours">Hours</option>
            <option value="days">Days</option>
          </select>
        </div>
      </div>
      <div className={span("sm:col-span-3")}>
        <label className={label} htmlFor="bay_id">Bay</label>
        <select id="bay_id" name="bay_id" value={slot.bay_id}
          onChange={(e) => set({ bay_id: e.target.value })} className={`${input} w-full`}>
          <option value="">No bay yet</option>
          {bays.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
      </div>
      <div className={span("sm:col-span-3")}>
        <label className={label} htmlFor="tech_id">Technician</label>
        <select id="tech_id" name="tech_id" defaultValue={defaults.tech_id ?? ""} className={`${input} w-full`}>
          <option value="">Unassigned</option>
          {techs.map((t) => <option key={t.id} value={t.id}>{t.full_name}</option>)}
        </select>
      </div>
      {due && (
        <div className={span("sm:col-span-3")}>
          <label className={label} htmlFor="due_on">Due Date</label>
          <input id="due_on" type="date" name="due_on" required min={lastDay || undefined}
            value={promised || lastDay} onChange={(e) => setPromised(e.target.value)}
            className={`${input} w-full`} />
          <p className="mt-1 text-xs text-steel">When the job has to be done. Set it later for long-term work.</p>
        </div>
      )}
      <div className={span("sm:col-span-6")}>
        <label className={label} htmlFor="concern">What is it coming in for?</label>
        <textarea id="concern" name="concern" rows={2} defaultValue={defaults.concern ?? ""} className={`${input} w-full`}
          placeholder="e.g. Brake noise, oil service, pre-purchase inspection" />
      </div>
    </div>
  );
}

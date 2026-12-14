"use client";

import { startTransition, useState } from "react";
import type { ActionState } from "@/lib/action";
import { input } from "@/components/ui";

/**
 * A select that saves itself the moment it changes — the per-line CP pricing
 * tier and job dropdowns. Same instant-apply pattern as TaxToggle / LineToggle, for a
 * dropdown instead of a checkbox.
 */
export function LineSelect({
  action, fields, fieldName, value, options, disabled, label, emptyLabel = "Catalog price",
}: {
  action: (prev: ActionState, form: FormData) => Promise<ActionState>;
  fields: Record<string, string>;
  fieldName: string;
  value: string;
  options: { value: string; label: string; disabled?: boolean }[];
  disabled?: boolean;
  label: string;
  /** What the no-value choice is called. */
  emptyLabel?: string;
}) {
  const [v, setV] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const [seen, setSeen] = useState(value);
  if (seen !== value) { setSeen(value); setV(value); }

  function change(next: string) {
    setV(next);
    setError(null);
    setPending(true);
    const fd = new FormData();
    for (const [k, fv] of Object.entries(fields)) fd.set(k, fv);
    if (next) fd.set(fieldName, next);
    startTransition(async () => {
      const r = await action({}, fd);
      setPending(false);
      if (r.error) { setV(value); setError(r.error); }
    });
  }

  return (
    <span className="inline-flex items-center gap-1 text-xs">
      <select
        value={v} onChange={(e) => change(e.target.value)} disabled={disabled || pending}
        aria-label={label} className={`${input} px-1.5 py-0.5 text-xs`}
      >
        <option value="">{emptyLabel}</option>
        {options.map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}
      </select>
      {error && <span role="alert" className="text-red-700">{error}</span>}
    </span>
  );
}

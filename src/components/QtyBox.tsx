"use client";

import { startTransition, useEffect, useRef, useState } from "react";
import { input } from "@/components/ui";
import type { ActionState } from "@/lib/action";

/**
 * A line's quantity as a live box. Saves on Enter or when focus leaves it,
 * the same way the price boxes do.
 */
export function QtyBox({
  action, fields, qty,
}: {
  action: (prev: ActionState, form: FormData) => Promise<ActionState>;
  fields: Record<string, string>;
  qty: number;
}) {
  const [value, setValue] = useState(String(qty));
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);
  const dirty = useRef(false);

  // Pick up changes made elsewhere unless the person is mid-edit.
  useEffect(() => {
    if (!dirty.current) setValue(String(qty));
  }, [qty]);

  function save() {
    if (!dirty.current) return;
    const n = Number(value.trim());
    if (!Number.isInteger(n) || n < 1) return setError("Whole number, 1 or more.");

    const fd = new FormData();
    Object.entries(fields).forEach(([k, v]) => fd.set(k, v));
    fd.set("qty", String(n));

    dirty.current = false;
    setError(null);
    setStatus("saving");
    startTransition(async () => {
      const r = await action({}, fd);
      if (r.error) {
        setStatus("idle");
        setError(r.error);
        setValue(String(qty));
      } else {
        setStatus("saved");
      }
    });
  }

  return (
    <div className="flex flex-col items-end">
      <input
        value={value} inputMode="numeric" aria-label="Quantity"
        onChange={(e) => { dirty.current = true; setValue(e.target.value); }}
        onBlur={save}
        onKeyDown={(e) => { if (e.key === "Enter") save(); }}
        className={`${input} w-20 px-2 py-1.5 text-right tabular-nums`}
      />
      <div aria-live="polite" className="mt-0.5 min-h-4 text-[11px]">
        {status === "saving" && <span className="text-steel">Saving…</span>}
        {status === "saved" && !error && <span className="text-emerald-700">Saved</span>}
      </div>
      {error && <p role="alert" className="max-w-40 text-[11px] text-red-700">{error}</p>}
    </div>
  );
}

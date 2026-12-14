"use client";

import { useEffect, useRef, useState } from "react";
import { ActionForm } from "@/components/ActionForm";
import { ConfirmButton } from "@/components/ConfirmButton";
import { btn, btnDanger, btnGhost, card, input } from "@/components/ui";
import { updateSelectedParts } from "./category-actions";

/**
 * Wraps the inventory table: ticking parts brings up a bar that moves them all
 * to another category or deletes them. A checkbox marked data-select-all ticks every part shown.
 */
export function MoveParts({
  targets, children,
}: {
  targets: { id: string; label: string }[];
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [count, setCount] = useState(0);

  const boxes = () => [...(ref.current?.querySelectorAll<HTMLInputElement>('input[name="part_id"]') ?? [])];
  const recount = () => {
    const all = boxes();
    const n = all.filter((b) => b.checked).length;
    const selectAll = ref.current?.querySelector<HTMLInputElement>("input[data-select-all]");
    if (selectAll) selectAll.checked = n > 0 && n === all.length;
    setCount(n);
  };

  // The form clears itself after a successful move.
  useEffect(() => {
    const form = ref.current?.closest("form");
    const onReset = () => setTimeout(() => setCount(0));
    form?.addEventListener("reset", onReset);
    return () => form?.removeEventListener("reset", onReset);
  }, []);

  return (
    <ActionForm action={updateSelectedParts} id="selected-parts">
      <div
        ref={ref}
        onChange={(e) => {
          const t = e.target as HTMLInputElement;
          if (t.dataset.selectAll !== undefined) for (const b of boxes()) b.checked = t.checked;
          recount();
        }}
      >
        {children}
        {count > 0 && (
          <div className={`${card} sticky bottom-3 mt-3 flex flex-wrap items-center gap-2 p-3`}>
            <span className="text-sm font-semibold">{count} selected</span>
            <select name="target" defaultValue="" aria-label="Move to category"
              className={`${input} min-w-0 flex-1 sm:max-w-xs`}>
              <option value="" disabled>Choose a category…</option>
              {targets.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
              <option value="none">Uncategorised</option>
            </select>
            <button className={btn}>Move To Category</button>
            <button type="button" className={btnGhost}
              onClick={() => { for (const b of boxes()) b.checked = false; recount(); }}>
              Clear
            </button>
            <ConfirmButton
              label="Delete" confirmLabel="Delete" className={`${btnDanger} ml-auto`}
              submit={{ name: "intent", value: "delete" }}
              message={count === 1
                ? "You are about to remove this part from the inventory system entirely!"
                : `You are about to remove these ${count} parts from the inventory system entirely!`}
            />
          </div>
        )}
      </div>
    </ActionForm>
  );
}

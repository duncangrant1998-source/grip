"use client";

import { useState } from "react";
import { ActionForm } from "@/components/ActionForm";
import { btnGhost, btnDanger, input } from "@/components/ui";
import { setPartLineWarranty } from "../actions";

/**
 * Marking a part line warranty needs to say which technician was on the
 * vehicle when the job that led to the claim was done — that's what lets
 * admin later tell a tech-caused failure from a genuine part failure. So
 * this isn't a plain checkbox like the other line toggles: turning it on
 * opens a small form for that (and an optional note); turning it back off
 * is a single click.
 */
export function PartWarrantyForm({
  orderId, lineId, isWarranty, techs,
}: {
  orderId: string;
  lineId: string;
  isWarranty: boolean;
  techs: { id: string; full_name: string }[];
}) {
  const [open, setOpen] = useState(false);

  if (isWarranty) {
    return (
      <ActionForm action={setPartLineWarranty} className="mt-1 inline-block">
        <input type="hidden" name="work_order_id" value={orderId} />
        <input type="hidden" name="line_id" value={lineId} />
        {/* warranty omitted => false */}
        <button className={`${btnDanger} px-2 py-0.5 text-[11px]`}>Remove warranty</button>
      </ActionForm>
    );
  }

  if (!open) {
    return (
      <button type="button" className={`${btnGhost} mt-1 px-2 py-0.5 text-[11px]`} onClick={() => setOpen(true)}>
        Mark as warranty
      </button>
    );
  }

  return (
    <ActionForm action={setPartLineWarranty} className="mt-1 flex flex-wrap items-center gap-1.5">
      <input type="hidden" name="work_order_id" value={orderId} />
      <input type="hidden" name="line_id" value={lineId} />
      <input type="hidden" name="warranty" value="on" />
      <select name="tech_id" required aria-label="Technician who worked on the vehicle" className={`${input} px-1.5 py-0.5 text-xs`}>
        <option value="">Which tech?</option>
        {techs.map((t) => <option key={t.id} value={t.id}>{t.full_name}</option>)}
      </select>
      <input name="note" placeholder="Note (optional)" maxLength={500} className={`${input} w-32 px-1.5 py-0.5 text-xs`} />
      <button className="rounded-md bg-emerald-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-emerald-700">
        Confirm
      </button>
      <button type="button" className={`${btnGhost} px-2 py-0.5 text-[11px]`} onClick={() => setOpen(false)}>
        Cancel
      </button>
    </ActionForm>
  );
}

"use client";

import { useState } from "react";
import type { CheckinPhoto } from "@/lib/queries";
import { shrinkPhotoField } from "@/lib/photo";
import { ActionForm } from "@/components/ActionForm";
import { card, btn, btnDanger, btnGhost, input, label } from "@/components/ui";
import { removeCheckinPhoto, uploadCheckinPhoto } from "../actions";

const POSITIONS: { value: string; label: string }[] = [
  { value: "front", label: "Front" },
  { value: "rear", label: "Rear" },
  { value: "left", label: "Driver side" },
  { value: "right", label: "Passenger side" },
  { value: "other", label: "Other / detail" },
];

/**
 * The walk-around at check-in: one photo per side of the vehicle plus notes
 * on anything already damaged, so the shop has its own record if a customer
 * later says the damage happened here. Photos are proof, so there's no edit —
 * only add and (for a mistake) remove.
 */
export function CheckinPhotos({
  orderId, photos, editable,
}: {
  orderId: string;
  photos: CheckinPhoto[];
  editable: boolean;
}) {
  const [open, setOpen] = useState(photos.length === 0 && editable);

  return (
    <section className={`${card} p-5`}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-semibold">Check-in photos</h2>
        {editable && (
          <button type="button" className={btnGhost} onClick={() => setOpen((o) => !o)}>
            {open ? "Close" : photos.length > 0 ? "Add another" : "Add photos"}
          </button>
        )}
      </div>
      <p className="mt-1 text-xs text-steel">
        All four sides at drop-off, with notes on existing damage.
      </p>

      {photos.length > 0 && (
        <div className="mt-3 grid grid-cols-3 gap-2">
          {photos.map((p) => (
            <div key={p.id} className="group relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={`/app/orders/${orderId}/photos/${p.id}`}
                alt={p.position}
                className="aspect-square w-full rounded-md border border-slate-200 object-cover"
              />
              <div className="mt-1 break-words text-xs">
                <div className="font-medium capitalize">{p.position}</div>
                {p.note && <div className="text-steel">{p.note}</div>}
                <div className="text-steel">{p.created_by ?? "Unknown"}</div>
              </div>
              {editable && (
                <ActionForm action={removeCheckinPhoto} className="absolute right-1 top-1">
                  <input type="hidden" name="work_order_id" value={orderId} />
                  <input type="hidden" name="photo_id" value={p.id} />
                  <button
                    className="rounded-full bg-white/90 px-2 py-0.5 text-[11px] font-medium text-red-700 shadow opacity-0 group-hover:opacity-100"
                    title="Delete this photo"
                  >
                    Delete
                  </button>
                </ActionForm>
              )}
            </div>
          ))}
        </div>
      )}

      {open && editable && (
        <ActionForm
          action={uploadCheckinPhoto}
          prepare={(data) => shrinkPhotoField(data, "photo")}
          className="mt-3 space-y-3 border-t border-slate-100 pt-3"
        >
          <input type="hidden" name="work_order_id" value={orderId} />
          <div>
            <label className={label} htmlFor="ci-position">Side</label>
            <select id="ci-position" name="position" defaultValue="front" className={`${input} h-10 w-full`}>
              {POSITIONS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
            </select>
          </div>
          <div>
            <label className={label} htmlFor="ci-note">Damage notes</label>
            <input id="ci-note" name="note" maxLength={300} placeholder="e.g. scuff on rear bumper"
              className={`${input} h-10 w-full`} />
          </div>
          <div>
            <label className={label} htmlFor="ci-photo">Photo</label>
            <input id="ci-photo" name="photo" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
              required
              className={`${input} h-10 w-full file:mr-3 file:cursor-pointer file:rounded file:border-0 file:bg-slate-100 file:px-3 file:py-1 file:text-xs file:font-medium file:text-ink hover:file:bg-slate-200`} />
          </div>
          <button className={`${btn} w-full`}>Add Photo</button>
        </ActionForm>
      )}
    </section>
  );
}

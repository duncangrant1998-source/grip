"use client";

import { startTransition, useEffect, useRef, useState } from "react";
import { input } from "@/components/ui";
import { money } from "@/lib/format";
import { setPartLinePrice } from "../actions";

/**
 * The Price / Cost / Amount cells of one part line, with Price and Amount as
 * live boxes — the same way a labour charge is edited. Type a price and the
 * amount follows (qty x price); type an amount and the price is worked out
 * from the qty, which never changes here. Saves when focus leaves the boxes.
 */

const num = (s: string) => Number(s.replace(/[$,]/g, "").trim());
const money2 = (n: number) => (Number.isFinite(n) ? n.toFixed(2) : "");
/** Up to 4 decimals, never fewer than 2: "73.20", "33.3333", "12.345". */
const price4 = (n: number) =>
  Number.isFinite(n) ? n.toFixed(4).replace(/(\.\d{2}\d*?)0+$/, "$1") : "";

const cell = `${input} w-full px-2 py-1.5 text-right tabular-nums`;

export function PartPriceCells({
  orderId, lineId, qty, unitPrice, unitCost, showCost, isWarranty, editable,
}: {
  orderId: string;
  lineId: string;
  qty: number;
  unitPrice: string;
  unitCost?: string;
  showCost: boolean;
  isWarranty: boolean;
  editable: boolean;
}) {
  const fromServer = () => {
    const p = Number(unitPrice);
    return { price: price4(p), amount: money2(qty * p) };
  };
  const [f, setF] = useState(fromServer);
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);
  const dirty = useRef(false);
  const priceRef = useRef<HTMLInputElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);

  // Pick up changes made elsewhere (a tier switch, another desk) unless the
  // person is mid-edit.
  const sig = `${unitPrice}|${qty}`;
  const lastSig = useRef(sig);
  useEffect(() => {
    if (sig === lastSig.current) return;
    lastSig.current = sig;
    if (!dirty.current) setF(fromServer());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);

  const onPrice = (v: string) => {
    dirty.current = true;
    setF({ price: v, amount: money2(qty * num(v)) });
  };
  const onAmount = (v: string) => {
    dirty.current = true;
    setF({ amount: v, price: qty > 0 ? price4(num(v) / qty) : f.price });
  };

  function save() {
    if (!dirty.current) return;
    const price = num(f.price);
    if (!Number.isFinite(price) || price < 0) return setError("Price must be a number, 0 or more.");

    const fd = new FormData();
    fd.set("work_order_id", orderId);
    fd.set("line_id", lineId);
    fd.set("unit_price", String(price));

    setError(null);
    setStatus("saving");
    startTransition(async () => {
      const r = await setPartLinePrice({}, fd);
      if (r.error) {
        setStatus("idle");
        setError(r.error);
      } else {
        dirty.current = false;
        setStatus("saved");
      }
    });
  }

  // Save once focus leaves both boxes, not when hopping from one to the other.
  const onBlur = (e: React.FocusEvent) => {
    const next = e.relatedTarget as Node | null;
    if (next && (next === priceRef.current || next === amountRef.current)) return;
    save();
  };

  const canEdit = editable && !isWarranty;

  return (
    <>
      <td className="w-32 px-3 py-3 text-right tabular-nums">
        {canEdit ? (
          <input
            ref={priceRef} value={f.price} onChange={(e) => onPrice(e.target.value)} onBlur={onBlur}
            inputMode="decimal" aria-label="Price each" title="Price each — edit this and the amount follows"
            className={cell}
          />
        ) : (
          <span className="text-steel">{money(unitPrice)}</span>
        )}
      </td>
      {showCost && (
        <td className="px-3 py-3 text-right tabular-nums text-steel">{money(unitCost)}</td>
      )}
      <td className="w-32 px-3 py-3 text-right tabular-nums">
        {canEdit ? (
          <>
            <input
              ref={amountRef} value={f.amount} onChange={(e) => onAmount(e.target.value)} onBlur={onBlur}
              inputMode="decimal" aria-label="Amount"
              title="Edit this and the price each is worked out from the qty"
              className={`${cell} font-medium`}
            />
            <div aria-live="polite" className="mt-0.5 min-h-4 text-[11px]">
              {status === "saving" && <span className="text-steel">Saving…</span>}
              {status === "saved" && !error && <span className="text-emerald-700">Saved</span>}
            </div>
            {error && <p role="alert" className="text-[11px] text-red-700">{error}</p>}
          </>
        ) : (
          <span className="font-medium">{isWarranty ? money(0) : money(qty * Number(unitPrice))}</span>
        )}
      </td>
    </>
  );
}

import { ActionForm } from "@/components/ActionForm";
import { bpsToPercent } from "@/lib/format";
import { btnGhost, card, input, label } from "@/components/ui";
import type { ActionState } from "@/lib/action";

/** Type a different tax rate for this one document. The shop's rate is the default. */
export function TaxRateOverride({
  action, idName, id, overrideBps, shopBps,
}: {
  action: (prev: ActionState, form: FormData) => Promise<ActionState>;
  idName: "work_order_id" | "sale_id";
  id: string;
  overrideBps: number | null;
  shopBps: number;
}) {
  const current = overrideBps ?? shopBps;
  return (
    <div className={`${card} p-4`}>
      {/* Keyed on the rate so the box shows the new value after a change. */}
      <ActionForm key={current} action={action} className="flex items-end gap-2" keepAfterSuccess>
        <input type="hidden" name={idName} value={id} />
        <div className="flex-1">
          <label className={label} htmlFor="rate_percent">Tax Rate (%)</label>
          <input id="rate_percent" name="rate_percent" type="number" step="0.01" min="0.01" max="30"
            required defaultValue={current / 100} className={`${input} w-full`} />
        </div>
        <button className={btnGhost}>Change Rate</button>
      </ActionForm>
      {overrideBps != null && (
        <ActionForm action={action} className="mt-2 flex items-center justify-between gap-2 text-xs text-steel">
          <input type="hidden" name={idName} value={id} />
          <span>Changed from the shop rate of {bpsToPercent(shopBps)}.</span>
          <button className="underline">Use Shop Rate</button>
        </ActionForm>
      )}
    </div>
  );
}

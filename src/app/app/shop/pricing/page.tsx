import { requireSession } from "@/lib/auth";
import { getSettings, getTaxSetup } from "@/lib/admin-queries";
import { listPricingTiers } from "@/lib/queries";
import { ActionForm } from "@/components/ActionForm";
import { btn, btnGhost, card, input, label } from "@/components/ui";
import { createPricingTier, deletePricingTier, saveLabour, saveTax, updatePricingTier } from "../actions";

export const dynamic = "force-dynamic";

export default async function PricingPage() {
  const session = await requireSession();
  const [s, tax, tiers] = await Promise.all([getSettings(session), getTaxSetup(session), listPricingTiers(session)]);

  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <div>
        <h1 className="text-2xl font-bold">Labour and tax</h1>
        <p className="text-sm text-steel">What a new job is priced and taxed at before anyone edits it.</p>
      </div>

      {/* Labour ---------------------------------------------------------------------- */}
      <section className={`${card} p-5`}>
        <h2 className="mb-1 font-semibold">Labour</h2>
        <p className="mb-4 text-xs text-steel">
          Defaults for new work orders. You can still change either on any single work order or line.
        </p>
        <ActionForm action={saveLabour} className="space-y-4" keepAfterSuccess>
          <div className="w-48">
            <label className={label} htmlFor="lr">Labour rate per hour</label>
            <input id="lr" name="default_labour_rate" inputMode="decimal" defaultValue={s.default_labour_rate} className={`${input} w-full`} />
          </div>
          <fieldset>
            <legend className={label}>Customers are charged by</legend>
            <div className="space-y-2">
              {([
                ["flat_rate", "Flat rate (book time)", "Charge the hours you quote, whatever the job really takes."],
                ["straight_time", "Straight time", "Charge the hours actually worked."],
              ] as const).map(([v, title, blurb]) => (
                <label key={v} className="flex cursor-pointer items-start gap-3 rounded-md border border-slate-200 px-3 py-2.5 text-sm has-[:checked]:border-shop has-[:checked]:bg-orange-50">
                  <input type="radio" name="labour_billing_mode" value={v} defaultChecked={s.labour_billing_mode === v} className="mt-1" />
                  <span><span className="font-medium">{title}</span><br /><span className="text-xs text-steel">{blurb}</span></span>
                </label>
              ))}
            </div>
          </fieldset>
          <button className={btn}>Save labour settings</button>
        </ActionForm>
      </section>

      {/* CP pricing tiers -------------------------------------------------------------- */}
      <section className={`${card} p-5`}>
        <h2 className="mb-1 font-semibold">Customer-pay (CP) pricing tiers</h2>
        <p className="mb-4 text-xs text-steel">
          The default tier is what a regular walk-in customer pays — e.g. parts marked up 20% over
          supplier cost. Add more tiers for accounts that pay a different rate (a fleet or dealership
          account, a friends-and-family rate). Service and parts advisors can switch a single invoice
          line to any active tier from a dropdown; nothing here changes a line that already has its
          own price set.
        </p>

        <div className="space-y-3">
          {tiers.map((t) => (
          <div key={t.id} className="rounded-lg border border-slate-200 p-3">
            <ActionForm
              action={updatePricingTier} keepAfterSuccess
              className="grid grid-cols-2 gap-3 sm:grid-cols-12 sm:items-end"
            >
              <input type="hidden" name="id" value={t.id} />
              <div className="col-span-2 sm:col-span-4">
                <label className={label}>Name</label>
                <input name="name" defaultValue={t.name} required className={`${input} w-full`} />
              </div>
              <div className="sm:col-span-3">
                <label className={label}>Parts markup over cost</label>
                <div className="relative">
                  <input
                    name="parts_markup_pct" inputMode="decimal" required
                    defaultValue={(t.parts_markup_bps / 100).toString()}
                    className={`${input} w-full pr-7 text-right`}
                  />
                  <span className="pointer-events-none absolute right-2.5 top-2 text-sm text-steel">%</span>
                </div>
              </div>
              <div className="sm:col-span-3">
                <label className={label}>Labour rate adjustment</label>
                <div className="relative">
                  <input
                    name="labour_rate_adjustment_pct" inputMode="decimal" required
                    defaultValue={(t.labour_rate_adjustment_bps / 100).toString()}
                    className={`${input} w-full pr-7 text-right`}
                  />
                  <span className="pointer-events-none absolute right-2.5 top-2 text-sm text-steel">%</span>
                </div>
              </div>
              <label className="flex items-center gap-1.5 text-xs text-steel sm:col-span-1">
                <input type="checkbox" name="is_default" value="on" defaultChecked={t.is_default} />
                Default
              </label>
              <label className="flex items-center gap-1.5 text-xs text-steel sm:col-span-1">
                <input type="checkbox" name="is_active" value="on" defaultChecked={t.is_active} />
                Active
              </label>
              <div className="flex items-center justify-between gap-2 sm:col-span-12">
                <button className={btnGhost}>Save</button>
              </div>
            </ActionForm>
            <ActionForm action={deletePricingTier} className="mt-2 flex justify-end">
              <input type="hidden" name="id" value={t.id} />
              <button
                className="text-xs font-medium text-red-700 hover:underline"
                onClick={(e) => { if (!confirm(`Delete the "${t.name}" pricing tier? Any line using it keeps its price but loses the tier.`)) e.preventDefault(); }}
              >
                Delete tier
              </button>
            </ActionForm>
          </div>
          ))}
        </div>

        <ActionForm action={createPricingTier} className="mt-4 grid grid-cols-2 gap-3 rounded-lg border border-dashed border-slate-300 p-3 sm:grid-cols-12 sm:items-end">
          <div className="col-span-2 sm:col-span-4">
            <label className={label}>New tier name</label>
            <input name="name" placeholder="e.g. Fleet account" required className={`${input} w-full`} />
          </div>
          <div className="sm:col-span-3">
            <label className={label}>Parts markup over cost</label>
            <div className="relative">
              <input name="parts_markup_pct" inputMode="decimal" required defaultValue="20" className={`${input} w-full pr-7 text-right`} />
              <span className="pointer-events-none absolute right-2.5 top-2 text-sm text-steel">%</span>
            </div>
          </div>
          <div className="sm:col-span-3">
            <label className={label}>Labour rate adjustment</label>
            <div className="relative">
              <input name="labour_rate_adjustment_pct" inputMode="decimal" required defaultValue="0" className={`${input} w-full pr-7 text-right`} />
              <span className="pointer-events-none absolute right-2.5 top-2 text-sm text-steel">%</span>
            </div>
          </div>
          <label className="flex items-center gap-1.5 text-xs text-steel sm:col-span-2">
            <input type="checkbox" name="is_default" value="on" />
            Make default
          </label>
          <button className={`${btn} sm:col-span-12`}>Add tier</button>
        </ActionForm>
      </section>

      {/* Tax --------------------------------------------------------------------------- */}
      <section className={`${card} p-5`}>
        <h2 className="mb-1 font-semibold">Tax</h2>
        <p className="mb-4 text-xs text-steel">
          Grip charges Ontario HST on labour and parts. Changing the rate here never alters invoices
          already issued — they keep the tax that was charged at the time.
        </p>

        <ActionForm action={saveTax} className="space-y-4" keepAfterSuccess>
          <div className="grid gap-3 sm:grid-cols-6">
            <div className="sm:col-span-2">
              <label className={label} htmlFor="hst">HST rate</label>
              <div className="relative">
                <input
                  id="hst" name="hst_pct" inputMode="decimal" required
                  defaultValue={tax.hst_bps != null ? String(tax.hst_bps / 100) : "13"}
                  className={`${input} w-full pr-7 text-right`}
                />
                <span className="pointer-events-none absolute right-2.5 top-2 text-sm text-steel">%</span>
              </div>
              <p className="mt-1 text-xs text-steel">Ontario is 13%.</p>
            </div>
            <p className="text-xs text-steel sm:col-span-4 sm:self-end">
              Your HST registration number is set under Shop details and printed on every quote and invoice.
            </p>
          </div>
          <button className={btn}>Save tax settings</button>
        </ActionForm>

        <div className="mt-5 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm">
          <div className="font-medium">Exempt</div>
          <p className="text-xs text-steel">
            Every shop also has an <strong>Exempt</strong> option that charges nothing. Set it on a
            customer so all their work is exempt, or on a single quote or invoice. An exempt invoice
            can&apos;t be issued until a reason is recorded against it.
          </p>
          {!tax.exempt_exists && (
            <p className="mt-2 text-xs text-red-700">
              This shop has no exempt option. Contact support — it should always be there.
            </p>
          )}
        </div>

        {tax.retired > 0 && (
          <p className="mt-3 text-xs text-steel">
            {tax.retired === 1 ? "One older tax rate was" : `${tax.retired} older tax rates were`} retired when
            Grip moved to Ontario HST. Documents that used {tax.retired === 1 ? "it" : "them"} are unchanged.
          </p>
        )}
      </section>
    </div>
  );
}

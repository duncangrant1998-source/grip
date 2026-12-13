import { requireSession } from "@/lib/auth";
import { getSettings } from "@/lib/admin-queries";
import { ActionForm } from "@/components/ActionForm";
import { TemplatePicker } from "../TemplatePicker";
import { LogoUpload } from "../LogoUpload";
import { btn, card, input, label } from "@/components/ui";
import { saveDocuments } from "../actions";

export const dynamic = "force-dynamic";

export default async function ShopDocumentsPage() {
  const session = await requireSession();
  const s = await getSettings(session);

  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <div>
        <h1 className="text-2xl font-bold">Quotes and invoices</h1>
        <p className="text-sm text-steel">How your documents look to customers.</p>
      </div>

      {/* Documents ------------------------------------------------------------------- */}
      <section className={`${card} p-5`}>
        <div className="mb-3">
          <label className={label}>Logo</label>
          <LogoUpload logoUrl={s.logo_url} />
        </div>
        <ActionForm action={saveDocuments} className="space-y-3" keepAfterSuccess>
          <div>
            <label className={label} htmlFor="footer">Footer</label>
            <textarea id="footer" name="invoice_footer" rows={3} defaultValue={s.invoice_footer ?? ""}
              placeholder="Warranty terms, payment details, thank-you note…" className={`${input} w-full`} />
          </div>
          <div>
            <label className={label}>Layout</label>
            <p className="mb-2 text-xs text-steel">Which style quotes and invoices print in — pick a layout, then nudge the logo within it.</p>
            <TemplatePicker defaultTemplate={s.invoice_template} defaultLogoPosition={s.invoice_logo_position} />
          </div>
          <button className={btn}>Save</button>
        </ActionForm>
      </section>
    </div>
  );
}

import { EXEMPT_REASON_LABELS, bpsToPercent, date, hours, money } from "@/lib/format";
import type { InvoiceLogoPosition } from "@/lib/admin-queries";
import type { OrderDetail, LabourLine, PartLine, TaxLine } from "@/lib/queries";

/**
 * The three built-in print layouts, chosen in My Shop > Details and applied
 * here. All three show the same data (see print/page.tsx for what's
 * deliberately left off a customer-facing document) — only the styling
 * changes. All three put the shop top left and the customer and vehicle top
 * right. `logoPosition` is honoured by all three: it moves the logo along its
 * own row above that header, so a shop isn't locked into one look just to
 * move its logo.
 */

type Shop = {
  legal_name: string | null; name: string; address_line1: string | null; city: string | null;
  region: string | null; postal_code: string | null; phone: string | null; email: string | null;
  logo_url: string | null; invoice_footer: string | null; hst_number: string | null;
};

type Order = OrderDetail;
type Labour = LabourLine;
type Part = PartLine;
type Tax = TaxLine;

export type PrintProps = {
  shop: Shop | undefined;
  order: Order;
  labour: Labour[];
  parts: Part[];
  taxes: Tax[];
  isInvoice: boolean;
  docTitle: string;
  docDate: Date | null;
  logoPosition: InvoiceLogoPosition;
};

function shopAddress(shop: Shop | undefined) {
  return [shop?.address_line1, [shop?.city, shop?.region].filter(Boolean).join(", "), shop?.postal_code]
    .filter(Boolean).join(" · ");
}

function Logo({ shop, className }: { shop: Shop | undefined; className?: string }) {
  if (!shop?.logo_url) return null;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={shop.logo_url} alt="" className={className} />;
}

function LogoRow({ shop, position, className }: { shop: Shop | undefined; position: InvoiceLogoPosition; className: string }) {
  if (!shop?.logo_url) return null;
  const justify = position === "left" ? "justify-start" : position === "right" ? "justify-end" : "justify-center";
  return (
    <div className={`mb-3 flex ${justify}`}>
      <Logo shop={shop} className={className} />
    </div>
  );
}

// --- Classic -------------------------------------------------------------------------
// The original Grip layout: plain two-column header, document title on its own
// ruled row beneath it. Businesslike, no colour.

export function ClassicTemplate(p: PrintProps) {
  const { shop, order, labour, parts, taxes, isInvoice, docTitle, docDate, logoPosition } = p;
  return (
    <article className="rounded-xl border border-slate-200 bg-white p-10 shadow-sm print:rounded-none print:border-0 print:p-0 print:shadow-none">
      <LogoRow shop={shop} position={logoPosition} className="h-12" />
      <header className="flex items-start justify-between gap-6">
        <div>
          <h1 className="text-xl font-bold">{shop?.legal_name ?? shop?.name}</h1>
          <p className="text-sm text-steel">{shopAddress(shop)}</p>
          <p className="text-sm text-steel">{[shop?.phone, shop?.email].filter(Boolean).join(" · ")}</p>
          {shop?.hst_number && <p className="text-sm text-steel">HST {shop.hst_number}</p>}
        </div>
        <CustomerVehicle order={order} />
      </header>

      <div className="mt-8 flex items-end justify-between gap-6 border-t border-slate-300 pt-4">
        <div>
          <div className="text-2xl font-bold uppercase tracking-wide">{docTitle}</div>
          <StatusBadge order={order} />
        </div>
        <div className="text-right text-sm text-steel">#{order.number} · {date(docDate)}</div>
      </div>

      <ConcernTable concern={order.concern} className="mt-6" />
      <JobsTable labour={labour} parts={parts} className="mt-6" />
      {order.notes && <Notes notes={order.notes} className="mt-6" />}

      <section className="ml-auto mt-8 max-w-xs space-y-1 text-sm">
        <Totals order={order} taxes={taxes} isInvoice={isInvoice} />
      </section>
      <ExemptNote order={order} className="mt-6" />
      <QuoteDisclaimer isInvoice={isInvoice} className="mt-8" />
      {shop?.invoice_footer && <Footer text={shop.invoice_footer} className="mt-8 border-t border-slate-200 pt-4" />}
    </article>
  );
}

// --- Modern --------------------------------------------------------------------------
// A coloured header band carries the logo, shop and customer; totals get a highlighted box.

export function ModernTemplate(p: PrintProps) {
  const { shop, order, labour, parts, taxes, isInvoice, docTitle, docDate, logoPosition } = p;

  return (
    <article className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm print:rounded-none print:border-0 print:shadow-none">
      <div className="bg-navy px-10 py-6 text-white print:bg-navy print:text-white">
        <LogoRow shop={shop} position={logoPosition} className="h-10 brightness-0 invert" />
        <div className="flex items-start justify-between gap-6">
          <div className="flex flex-col gap-1">
            <div className="text-lg font-bold">{shop?.legal_name ?? shop?.name}</div>
            <div className="text-xs text-blueline">{shopAddress(shop)}</div>
            <div className="text-xs text-blueline">{[shop?.phone, shop?.email].filter(Boolean).join(" · ")}</div>
          </div>
          <CustomerVehicle order={order} inverted />
        </div>
      </div>

      <div className="p-10 pt-8">
        <div className="flex items-end justify-between gap-6">
          <div>
            <div className="text-2xl font-extrabold uppercase tracking-wide text-shop">{docTitle}</div>
            <StatusBadge order={order} />
          </div>
          <div className="text-right text-xs text-steel">
            <div>#{order.number} · {date(docDate)}</div>
            {shop?.hst_number && <div>HST {shop.hst_number}</div>}
          </div>
        </div>
        <ConcernTable concern={order.concern} className="mt-6" />
        <JobsTable labour={labour} parts={parts} className="mt-6" />
        {order.notes && <Notes notes={order.notes} className="mt-6" />}

        <section className="ml-auto mt-8 max-w-xs space-y-1 rounded-lg bg-slate-50 p-4 text-sm">
          <Totals order={order} taxes={taxes} isInvoice={isInvoice} />
        </section>
        <ExemptNote order={order} className="mt-6" />
        <QuoteDisclaimer isInvoice={isInvoice} className="mt-8" />
        {shop?.invoice_footer && <Footer text={shop.invoice_footer} className="mt-8 border-t border-slate-200 pt-4" />}
      </div>
    </article>
  );
}

// --- Minimal -------------------------------------------------------------------------
// Quiet, centred body, generous whitespace, thin rules instead of boxed tables.

export function MinimalTemplate(p: PrintProps) {
  const { shop, order, labour, parts, taxes, isInvoice, docTitle, docDate, logoPosition } = p;

  return (
    <article className="rounded-xl border border-slate-200 bg-white p-12 shadow-sm print:rounded-none print:border-0 print:p-0 print:shadow-none">
      <LogoRow shop={shop} position={logoPosition} className="h-10" />
      <header className="flex items-start justify-between gap-6">
        <div className="space-y-2">
          <h1 className="text-lg font-semibold tracking-wide">{shop?.legal_name ?? shop?.name}</h1>
          <p className="text-xs text-steel">{shopAddress(shop)}</p>
          <p className="text-xs text-steel">{[shop?.phone, shop?.email].filter(Boolean).join(" · ")}</p>
          {shop?.hst_number && <p className="text-xs text-steel">HST {shop.hst_number}</p>}
        </div>
        <CustomerVehicle order={order} />
      </header>

      <div className="mt-8 text-center">
        <div className="text-sm font-semibold uppercase tracking-[0.2em] text-steel">{docTitle}</div>
        <div className="mt-1 text-xs text-steel">#{order.number} · {date(docDate)}</div>
        <StatusBadge order={order} />
      </div>

      <div className="mx-auto mt-8 h-px w-16 bg-slate-200" />

      <div className="mx-auto mt-8 max-w-xl">
        <ConcernTable concern={order.concern} className="mb-6" bare />
        <JobsTable labour={labour} parts={parts} className="" bare />
        {order.notes && <Notes notes={order.notes} className="mt-6" />}

        <section className="mx-auto mt-10 max-w-xs space-y-1 text-sm">
          <Totals order={order} taxes={taxes} isInvoice={isInvoice} />
        </section>
        <ExemptNote order={order} className="mt-6 text-center" />
        <QuoteDisclaimer isInvoice={isInvoice} className="mt-8 text-center" />
        {shop?.invoice_footer && (
          <Footer text={shop.invoice_footer} className="mt-10 border-t border-slate-100 pt-4 text-center" />
        )}
      </div>
    </article>
  );
}

// --- shared pieces ---------------------------------------------------------------------

function StatusBadge({ order, inverted }: { order: Order; inverted?: boolean }) {
  if (order.status === "paid" || order.status === "closed") {
    return (
      <div className={`mt-1 inline-block rounded border px-2 py-0.5 text-xs font-bold uppercase ${
        inverted ? "border-emerald-400 text-emerald-300" : "border-emerald-600 text-emerald-700"
      }`}>
        Paid
      </div>
    );
  }
  if (order.status === "cancelled") {
    return (
      <div className={`mt-1 inline-block rounded border px-2 py-0.5 text-xs font-bold uppercase ${
        inverted ? "border-red-400 text-red-300" : "border-red-600 text-red-700"
      }`}>
        Cancelled
      </div>
    );
  }
  return null;
}

/** Customer and vehicle, stacked and right-aligned for the top-right corner. */
function CustomerVehicle({ order, inverted }: { order: Order; inverted?: boolean }) {
  const muted = inverted ? "text-blueline" : "text-steel";
  const label = `text-xs font-semibold uppercase tracking-wide ${muted}`;
  return (
    <section className="space-y-3 text-right text-sm">
      <div>
        <div className={label}>Customer</div>
        <div className="font-medium">{order.customer_name}</div>
        {order.customer_phone && <div className={muted}>{order.customer_phone}</div>}
      </div>
      <div>
        <div className={label}>Vehicle</div>
        <div className="font-medium">{order.vehicle}</div>
        <div className={muted}>
          {[order.plate && `Plate ${order.plate}`, order.mileage_in != null && `${order.mileage_in.toLocaleString()} km`]
            .filter(Boolean).join(" · ")}
        </div>
        {order.vin && <div className={`font-mono text-xs ${muted}`}>VIN {order.vin}</div>}
      </div>
    </section>
  );
}

function ConcernTable({ concern, className, bare }: { concern: string | null; className: string; bare?: boolean }) {
  if (!concern) return null;
  return (
    <table className={`w-full text-sm ${className}`}>
      <thead className={`border-b ${bare ? "border-slate-200" : "border-slate-300"} text-left text-xs uppercase tracking-wide text-steel`}>
        <tr>
          <th className="py-2">Concern</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td className="whitespace-pre-wrap py-2">{concern}</td>
        </tr>
      </tbody>
    </table>
  );
}

/**
 * One block per job: the job and what it comes to, then its labour and the
 * parts used on it. Parts on no job are listed last.
 */
function JobsTable({ labour, parts, className, bare }: { labour: Labour[]; parts: Part[]; className: string; bare?: boolean }) {
  if (labour.length === 0 && parts.length === 0) return null;
  const jobIds = new Set(labour.map((l) => l.id));
  const blocks: { key: string; title: string; labour: Labour | null; parts: Part[] }[] = labour.map((l) => ({
    key: l.id, title: l.description, labour: l, parts: parts.filter((p) => p.labour_line_id === l.id),
  }));
  const loose = parts.filter((p) => !p.labour_line_id || !jobIds.has(p.labour_line_id));
  if (loose.length) blocks.push({ key: "none", title: labour.length ? "Other parts" : "Parts", labour: null, parts: loose });

  const labourAmount = (l: Labour) => (l.is_warranty ? 0 : Number(l.billed_hours) * Number(l.rate));
  const partAmount = (p: Part) => (p.is_warranty ? 0 : p.qty * Number(p.unit_price));
  const rule = bare ? "border-slate-200" : "border-slate-300";

  return (
    <table className={`w-full text-sm ${className}`}>
      <thead className={`border-b ${rule} text-left text-xs uppercase tracking-wide text-steel`}>
        <tr>
          <th className="py-2">Service</th>
          <th className="py-2 text-right">Qty / Hours</th>
          <th className="py-2 text-right">Price / Rate</th>
          <th className="py-2 text-right">Amount</th>
        </tr>
      </thead>
      {blocks.map((b) => (
        <tbody key={b.key} className={`border-b ${rule} break-inside-avoid`}>
          <tr className="font-semibold">
            <td className="pb-1 pt-3" colSpan={3}>{b.title}</td>
            <td className="pb-1 pt-3 text-right tabular-nums">
              {money((b.labour ? labourAmount(b.labour) : 0) + b.parts.reduce((n, p) => n + partAmount(p), 0))}
            </td>
          </tr>
          {b.labour && (
            <tr>
              <td className="py-1 pl-4">Labour{b.labour.is_warranty && " (warranty)"}</td>
              <td className="py-1 text-right tabular-nums">{hours(b.labour.billed_hours)}</td>
              <td className="py-1 text-right tabular-nums">{money(b.labour.rate)}</td>
              <td className="py-1 text-right tabular-nums">{money(labourAmount(b.labour))}</td>
            </tr>
          )}
          {b.parts.map((p) => (
            <tr key={p.id}>
              <td className="py-1 pl-4">
                {p.description} <span className="font-mono text-xs text-steel">{p.sku}</span>
                {p.is_warranty && " (warranty)"}
              </td>
              <td className="py-1 text-right tabular-nums">{p.qty}</td>
              <td className="py-1 text-right tabular-nums">{money(p.unit_price)}</td>
              <td className="py-1 text-right tabular-nums">{money(partAmount(p))}</td>
            </tr>
          ))}
        </tbody>
      ))}
    </table>
  );
}

function Notes({ notes, className }: { notes: string; className: string }) {
  return (
    <section className={`text-sm ${className}`}>
      <div className="text-xs font-semibold uppercase tracking-wide text-steel">Notes</div>
      <p className="mt-1 whitespace-pre-wrap">{notes}</p>
    </section>
  );
}

function Totals({ order, taxes, isInvoice }: { order: Order; taxes: Tax[]; isInvoice: boolean }) {
  return (
    <>
      <Line label="Labour" value={money(order.labour_subtotal)} />
      <Line label="Parts" value={money(order.parts_subtotal)} />
      <Line label="Subtotal" value={money(order.subtotal)} bold />
      {taxes.map((t) => (
        <Line key={t.component_name} label={`${t.component_name} (${bpsToPercent(t.rate_bps)})`} value={money(t.amount)} />
      ))}
      {taxes.length === 0 && order.exempt_reason && <Line label="HST" value="Exempt" />}
      <div className="border-t border-slate-300 pt-2">
        <Line label={isInvoice ? "Total due" : "Estimated total"} value={money(order.total)} bold large />
      </div>
    </>
  );
}

function ExemptNote({ order, className }: { order: Order; className: string }) {
  if (!order.exempt_reason) return null;
  return (
    <p className={`text-xs text-steel ${className}`}>
      <strong>No HST charged.</strong>{" "}
      {EXEMPT_REASON_LABELS[order.exempt_reason] ?? order.exempt_reason}
      {order.exempt_reference && ` · ${order.exempt_reference}`}
    </p>
  );
}

function QuoteDisclaimer({ isInvoice, className }: { isInvoice: boolean; className: string }) {
  if (isInvoice) return null;
  return <p className={`text-xs text-steel ${className}`}>This is a quote, not a bill. Final amounts may differ if the scope of work changes.</p>;
}

function Footer({ text, className }: { text: string; className: string }) {
  return <p className={`text-xs text-steel ${className}`}>{text}</p>;
}

function Line({ label, value, bold, large }: { label: string; value: string; bold?: boolean; large?: boolean }) {
  return (
    <div className={`flex justify-between ${bold ? "font-semibold" : ""} ${large ? "text-lg" : ""}`}>
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

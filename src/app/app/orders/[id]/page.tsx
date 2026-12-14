import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireSession, inShop } from "@/lib/auth";
import { can, canTransition, statusChoices, type WorkOrderStatus } from "@/lib/permissions";
import { getOrder, getShopTaxBps, listPricingTiers, listTaxRates, listTechnicians, searchParts, type PartLine } from "@/lib/queries";
import { getSettings, orderJobTime } from "@/lib/admin-queries";
import { resolvePartSearch } from "@/lib/parts-queries";
import {
  EXEMPT_REASON_LABELS, MODE_LABELS, bpsToPercent, dateTime, isDetailsEditable, isEditable,
  isInvoiced, isLabourEditable, money, STATUS_LABELS } from "@/lib/format";
import { QtyBox } from "@/components/QtyBox";
import { ActionForm } from "@/components/ActionForm";
import { formatDuration, formatLong } from "@/lib/dates";
import { bookingWhen } from "@/lib/booking";
import { getAppointment, getScheduleContext } from "@/lib/schedule-queries";
import { DueBadge } from "../../DeadlineList";
import { TaxRateOverride } from "@/components/TaxRateOverride";
import { TaxToggle } from "@/components/TaxToggle";
import { LineToggle } from "@/components/LineToggle";
import { LineSelect } from "@/components/LineSelect";
import { LiveRefresh } from "@/components/LiveRefresh";
import { ExemptionFields } from "@/components/ExemptionFields";
import { StatusBadge } from "@/components/StatusBadge";
import { btn, btnDanger, btnGhost, card, input, label } from "@/components/ui";
import {
  addPart, removePart, setExemption, setLabourMode, setPartLineManufacturerWarranty,
  setPartLinePricingTier, setPartLineQty, setPartLineTaxable, setPartLineWarranty, setTax, setTaxRate, transition, changeStatus,
  setPartLineJob, setDueDate,
} from "../actions";
import { describeAudit } from "./audit";
import { DetailsEditor, NotesBox } from "./AutoSave";
import { CustomerPanel } from "./CustomerPanel";
import { ClientMessagingPanel } from "./ClientMessagingPanel";
import { AddLabourForm, LabourRow } from "./LabourEditor";
import { CheckinPhotos } from "./CheckinPhotos";
import { PartPriceCells } from "./PartPriceCells";
import { PartWarrantyForm } from "./PartWarrantyForm";
import { JobStack, type Job } from "./JobStack";

export const dynamic = "force-dynamic";

/** Dropdown value standing for "price typed by hand" — never sent as a tier. */
const CUSTOM_PRICE = "__custom";

/** Stands for "not on a job" where a job id is expected. */
const LOOSE = "none";

/** One size for every box in the header's action row. */
const actionBox = "w-44";

const NEXT_STEP: Record<string, { to: WorkOrderStatus; label: string } | undefined> = {
  quote: { to: "approved", label: "Approve Quote" },
  approved: { to: "in_progress", label: "Start Work" },
  scheduled: { to: "in_progress", label: "Start Work" },
  in_progress: { to: "completed", label: "Complete Job" },
  completed: { to: "paid", label: "Mark Paid" },
  paid: { to: "closed", label: "Close Order" },
};

export default async function WorkOrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ partq?: string; panel?: string; cq?: string; job?: string }>;
}) {
  const session = await requireSession();
  if (!can(session.role, "workorders.view", session.extraRoles)) redirect("/app?denied=orders");

  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { partq = "", panel, cq = "", job: searchJob } = await searchParams;

  const data = await getOrder(session, id);
  if (!data) notFound();
  const { order, labour, parts, taxes, photos, audit } = data;

  const editable = isEditable(order.status);
  // Completing the job uses up the parts and issues the invoice, so lines stop being
  // editable there. A completed order can be moved back to correct it.
  const mayLabour = isLabourEditable(order.status) && can(session.role, "workorders.addLabour", session.extraRoles);
  // Notes are text for the customer: always open to whoever may edit labour.
  const mayNotes = order.status !== "cancelled" && can(session.role, "workorders.addLabour", session.extraRoles);
  const mayDetails = isDetailsEditable(order.status) && can(session.role, "workorders.addLabour", session.extraRoles);
  const mayChangeCustomer = isDetailsEditable(order.status) && can(session.role, "workorders.create", session.extraRoles);
  const mayPart = editable && can(session.role, "workorders.addPart", session.extraRoles);
  const mayOptions = can(session.role, "workorders.invoice", session.extraRoles) &&
    isDetailsEditable(order.status);
  // The rate can still be corrected on an issued invoice, until it is paid.
  const maySetRate = can(session.role, "documents.setTaxRate", session.extraRoles) &&
    !["paid", "closed", "cancelled"].includes(order.status);
  const shopTaxBps = maySetRate ? await getShopTaxBps(session) : 0;
  const mayCheckin = can(session.role, "workorders.checkin", session.extraRoles);
  const showCost = can(session.role, "parts.viewCost", session.extraRoles);
  const isTech = session.role === "technician";
  const flat = order.labour_billing_mode === "flat_rate";
  const jobTime = await orderJobTime(session, order.id);

  // A VIN typed into the part search finds parts for that vehicle.
  const partSearch = await resolvePartSearch(partq.trim());
  const [taxRates, techs, hits, shop, pricingTiers] = await Promise.all([
    mayOptions ? listTaxRates(session) : Promise.resolve([]),
    (mayLabour || mayPart) && !isTech ? listTechnicians(session) : Promise.resolve([]),
    mayPart && partq.trim() ? searchParts(session, partq.trim(), partSearch.vehicle) : Promise.resolve([]),
    getSettings(session),
    (mayPart || mayLabour) ? listPricingTiers(session, { activeOnly: true }) : Promise.resolve([]),
  ]);
  // Each tier carries two separate numbers (parts markup, labour adjustment);
  // say which one a dropdown is showing so "+0%" on labour isn't read as the
  // tier's parts markup. Keeps decimals like 12.5% instead of rounding them away.
  const pct = (bps: number) => `${bps >= 0 ? "+" : ""}${Number((bps / 100).toFixed(2))}%`;
  const tierOptions = pricingTiers.map((t) => ({
    value: t.id, label: `${t.name} — parts ${pct(t.parts_markup_bps)} over cost`,
  }));
  const labourTierOptions = pricingTiers.map((t) => ({
    value: t.id,
    label: `${t.name} — labour rate ${pct(t.labour_rate_adjustment_bps)}`,
  }));
  // What a new line prices at if nobody touches the dropdown: the customer's
  // own standing tier, or else the shop's default CP tier — never a bare,
  // unmarked-up catalog price, which is what the database itself now falls
  // back to as well.
  const shopDefaultTierId = pricingTiers.find((t) => t.is_default)?.id ?? null;
  const defaultTierId = order.customer_pricing_tier_id ?? shopDefaultTierId;
  const shopRate = Number(shop.default_labour_rate).toFixed(2);
  const provenance = (l: (typeof labour)[number]) =>
    l.edited_by_id && l.edited_by_id !== l.added_by_id
      ? { label: "Edited by" as const, name: l.edited_by, at: dateTime(l.edited_at ?? l.created_at) }
      : { label: "Added by" as const, name: l.added_by, at: dateTime(l.created_at) };

  const next = NEXT_STEP[order.status];
  const mayAdvance = next && canTransition(session.role, next.to, session.extraRoles);
  // Safe to deploy before migration 0032: until its function exists, the page
  // keeps the old Cancel button instead of a dropdown that would only error.
  const [{ ready }] = await inShop(session, (tx) => tx<{ ready: boolean }[]>`
    SELECT to_regprocedure('grip.set_work_order_status(uuid, grip.work_order_status)') IS NOT NULL AS ready`);
  const choices = ready
    ? statusChoices(session.role, order.status as WorkOrderStatus, session.extraRoles)
    : [];
  const mayCancel = !ready && ["quote", "approved", "scheduled", "in_progress"].includes(order.status) &&
    canTransition(session.role, "cancelled", session.extraRoles);
  // The slot this job holds on the calendar, if any. A cancelled or missed
  // booking no longer counts.
  const booking = order.appointment_id ? (await getAppointment(session, order.appointment_id))?.appt : undefined;
  const slot = booking && !["cancelled", "no_show"].includes(booking.status) ? booking : null;
  // A booking can be moved for as long as it hasn't started; a new one needs an approved (or scheduled) order.
  const movable = !!slot && ["scheduled", "confirmed", "arrived"].includes(slot.status);
  const maySchedule = (movable || (!slot && ["approved", "scheduled"].includes(order.status))) &&
    can(session.role, "appointments.edit", session.extraRoles);
  const hasBackorder = parts.some((p) => p.qty_backordered > 0);
  // Finished jobs have no countdown; their due date is left as it was.
  const open = ["quote", "approved", "scheduled", "in_progress"].includes(order.status);
  const maySetDue = open && can(session.role, "workorders.changeStatus", session.extraRoles);
  const { today } = await getScheduleContext(session);

  // --- jobs: each labour line is one, with the parts used on it ---------------
  const jobIds = new Set(labour.map((l) => l.id));
  const looseParts = parts.filter((p) => !p.labour_line_id || !jobIds.has(p.labour_line_id));
  // Which job's part search the address is showing.
  const searchingJob = searchJob && jobIds.has(searchJob) ? searchJob : LOOSE;

  const partsTable = (list: PartLine[]) => (
    <table className="w-full border-t border-slate-100 text-sm">
      <thead className="text-left text-xs uppercase tracking-wide text-steel">
        <tr>
          <th className="px-5 py-2">Part</th>
          <th className="px-3 py-2 text-right">Qty</th>
          <th className="px-3 py-2 text-right">Price</th>
          {showCost && <th className="px-3 py-2 text-right">Cost</th>}
          <th className="px-3 py-2 text-right">Amount</th>
          <th className="px-5 py-2">Added by</th>
          {mayPart && <th className="px-3 py-2"></th>}
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100">
        {list.map((p) => (
              <tr key={p.id} className="align-top">
                <td className="px-5 py-3">
                  <div className="font-medium">
                    {p.description}
                    {p.is_warranty && (
                      <span className="ml-2 rounded bg-emerald-50 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700">
                        Warranty — no charge
                      </span>
                    )}
                  </div>
                  <div className="font-mono text-xs text-steel">{p.sku}</div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <TaxToggle
                      action={setPartLineTaxable}
                      fields={{ work_order_id: order.id, line_id: p.id }}
                      checked={p.is_taxable}
                      disabled={!mayPart}
                      label="Taxable"
                    />
                    {p.manufacturer_warranty_text && (
                      <LineToggle
                        action={setPartLineManufacturerWarranty}
                        fields={{ work_order_id: order.id, line_id: p.id }}
                        fieldName="show"
                        checked={p.show_manufacturer_warranty}
                        disabled={!mayPart}
                        label="Show manufacturer warranty on invoice"
                      />
                    )}
                    {mayPart && labour.length > 0 && (
                      <LineSelect
                        action={setPartLineJob}
                        fields={{ work_order_id: order.id, line_id: p.id }}
                        fieldName="labour_line_id"
                        value={p.labour_line_id ?? ""}
                        options={labour.map((l) => ({ value: l.id, label: `Service: ${l.description}` }))}
                        emptyLabel="Not on a service"
                        label="Service"
                      />
                    )}
                    {mayPart && tierOptions.length > 0 && p.qty_consumed === 0 && (
                      <LineSelect
                        action={setPartLinePricingTier}
                        fields={{ work_order_id: order.id, line_id: p.id }}
                        fieldName="pricing_tier_id"
                        value={p.price_is_manual ? CUSTOM_PRICE : (p.pricing_tier_id ?? "")}
                        options={p.price_is_manual
                          ? [{ value: CUSTOM_PRICE, label: "Custom price", disabled: true }, ...tierOptions]
                          : tierOptions}
                        label="CP pricing tier"
                      />
                    )}
                  </div>
                  {mayPart && (
                    <PartWarrantyForm
                      orderId={order.id} lineId={p.id} isWarranty={p.is_warranty} techs={techs}
                    />
                  )}
                </td>
                <td className="px-3 py-3 text-right tabular-nums">
                  {mayPart && p.qty_consumed === 0 ? (
                    <QtyBox action={setPartLineQty} fields={{ work_order_id: order.id, line_id: p.id }} qty={p.qty} />
                  ) : p.qty}
                  <div className="mt-0.5 flex flex-wrap justify-end gap-1 whitespace-nowrap text-[11px]">
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-700">in stock {p.on_hand}</span>
                    {p.qty_consumed > 0 && <span className="rounded bg-violet-50 px-1.5 py-0.5 text-violet-700">used {p.qty_consumed}</span>}
                    {(p.qty_reserved > 0 || p.qty_consumed === 0) && <span className="rounded bg-blue-50 px-1.5 py-0.5 text-blue-700">reserved {p.qty_reserved}</span>}
                    {p.qty_backordered > 0 && <span className="rounded bg-amber-50 px-1.5 py-0.5 text-amber-800">backordered {p.qty_backordered}</span>}
                  </div>
                </td>
                <PartPriceCells
                  orderId={order.id} lineId={p.id} qty={p.qty} unitPrice={p.unit_price}
                  unitCost={p.unit_cost} showCost={showCost} isWarranty={p.is_warranty}
                  editable={mayPart}
                />
                <td className="px-5 py-3 text-xs text-steel">
                  {p.edited_by_id && p.edited_by_id !== p.added_by_id
                    ? <>Edited by {p.edited_by}<div>{dateTime(p.edited_at ?? p.created_at)}</div></>
                    : <>{p.added_by}<div>{dateTime(p.created_at)}</div></>}
                </td>
                {mayPart && (
                  <td className="px-3 py-3 text-right">
                    {p.qty_consumed === 0 && (
                      <ActionForm action={removePart} className="inline-block">
                        <input type="hidden" name="work_order_id" value={order.id} />
                        <input type="hidden" name="line_id" value={p.id} />
                        <button className={btnDanger} title="Delete this part from the order and return it to stock">Delete</button>
                      </ActionForm>
                    )}
                  </td>
                )}
              </tr>
        ))}
        {list.length === 0 && (
          <tr><td colSpan={(showCost ? 6 : 5) + (mayPart ? 1 : 0)} className="px-5 py-4 text-center text-steel">No parts on this service yet.</td></tr>
        )}
      </tbody>
    </table>
  );

  const partFinder = (jobId: string) => {
    if (!mayPart) return null;
    const searching = jobId === searchingJob;
    return (
          <div className="space-y-3 border-t border-slate-100 bg-slate-50 p-4">
            <form action={`/app/orders/${order.id}#job-${jobId}`} className="flex gap-2">
              <input type="hidden" name="job" value={jobId} />
              <input
                name="partq" defaultValue={searching ? partq : ""} aria-label="Search parts"
                placeholder="Find a part by SKU or description…" className={`${input} flex-1`}
              />
              <button className={btn}>Find</button>
            </form>

            {searching && partSearch.vehicle && (
              <p className="text-sm text-emerald-800">
                Parts for {partSearch.vehicle.label} (from the VIN), matched on their &ldquo;Fits&rdquo; list or description.
              </p>
            )}
            {searching && partSearch.vinError && <p className="text-sm text-red-700">{partSearch.vinError}</p>}
            {searching && partq.trim() && hits.length === 0 && (
              <p className="text-sm text-steel">No parts match &ldquo;{partq}&rdquo;.</p>
            )}

            {searching && hits.length > 0 && (
              <div className="divide-y divide-slate-200 rounded-md border border-slate-200 bg-white">
                {hits.map((h) => (
                  <ActionForm key={h.id} action={addPart} className="flex flex-wrap items-center gap-3 px-3 py-2.5 text-sm">
                    <input type="hidden" name="work_order_id" value={order.id} />
                    <input type="hidden" name="part_id" value={h.id} />
                    {jobId !== LOOSE && <input type="hidden" name="labour_line_id" value={jobId} />}
                    <div className="min-w-0 flex-1">
                      <div className="font-medium">{h.description}</div>
                      <div className="text-xs text-steel">
                        <span className="font-mono">{h.sku}</span>
                        {h.bin_location && ` · bin ${h.bin_location}`}
                        {" · "}{money(h.unit_price)}
                        {showCost && h.unit_cost != null && ` · cost ${money(h.unit_cost)}`}
                      </div>
                    </div>
                    <span className={`text-xs font-medium ${h.available > 0 ? "text-emerald-700" : "text-red-700"}`}>
                      {h.available} available
                    </span>
                    <input name="qty" defaultValue={1} inputMode="numeric" aria-label="Quantity" className={`${input} w-16`} />
                    {tierOptions.length > 0 && (
                      <select
                        name="pricing_tier_id" aria-label="CP pricing tier"
                        defaultValue={defaultTierId ?? ""}
                        className={`${input} px-2 py-1 text-xs`}
                      >
                        <option value="">Catalog price</option>
                        {tierOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                      </select>
                    )}
                    <label className="flex items-center gap-1 text-xs text-steel">
                      <input type="checkbox" name="allow_backorder" /> backorder
                    </label>
                    <button className={btn}>Add</button>
                  </ActionForm>
                ))}
              </div>
            )}
          </div>
    );
  };

  const amountOf = (list: PartLine[]) =>
    list.reduce((n, p) => n + (p.is_warranty ? 0 : p.qty * Number(p.unit_price)), 0);
  const flagsOf = (warranty: boolean, list: PartLine[]): Job["flags"] => [
    ...(warranty ? [{ text: "Warranty", tone: "green" as const }] : []),
    ...(list.some((p) => p.qty_backordered > 0) ? [{ text: "Backorder", tone: "amber" as const }] : []),
  ];

  const jobs: Job[] = labour.map((l) => {
    const own = parts.filter((p) => p.labour_line_id === l.id);
    return {
      id: l.id,
      title: l.description,
      tech: l.tech_name ?? "",
      partCount: own.length,
      labour: l.is_warranty ? 0 : Math.round(Number(l.billed_hours) * Number(l.rate) * 100) / 100,
      parts: amountOf(own),
      flags: flagsOf(l.is_warranty, own),
      content: (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-steel">
              <tr>
                <th className="px-5 py-2">Labour</th>
                <th className="px-3 py-2 text-right">Billed hrs</th>
                <th className="px-3 py-2 text-right">Actual hrs</th>
                <th className="px-3 py-2 text-right">Rate</th>
                <th className="px-3 py-2 text-right">Amount</th>
                <th className="px-5 py-2">Added / edited by</th>
              </tr>
            </thead>
            <tbody>
              <LabourRow
                orderId={order.id}
                line={{
                  id: l.id, description: l.description, billed_hours: l.billed_hours,
                  actual_hours: l.actual_hours, rate: l.rate,
                  billing_mode: l.billing_mode as "flat_rate" | "straight_time",
                  tech_id: l.tech_id, is_taxable: l.is_taxable, is_warranty: l.is_warranty,
                }}
                provenance={provenance(l)}
                editable={mayLabour}
                isTech={isTech}
                techs={techs}
              />
            </tbody>
          </table>
          {partsTable(own)}
          {partFinder(l.id)}
        </div>
      ),
    };
  });

  // Parts on no job: left from before jobs, or their job was deleted. Also
  // where parts go while an order has no job at all.
  const loose: Job | null = looseParts.length > 0 || (labour.length === 0 && mayPart) ? {
    id: LOOSE,
    title: "Parts not on a service",
    tech: "",
    partCount: looseParts.length,
    labour: 0,
    parts: amountOf(looseParts),
    flags: flagsOf(false, looseParts),
    content: (
      <div className="overflow-x-auto">
        {partsTable(looseParts)}
        {partFinder(LOOSE)}
      </div>
    ),
  } : null;

  return (
    <div className="space-y-6">
      <LiveRefresh />

      {/* Header ------------------------------------------------------------ */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link href="/app/orders" className="text-sm text-steel hover:text-ink">← Work orders</Link>
          <div className="mt-1 flex items-center gap-3">
            <h1 className="text-2xl font-bold">Work order #{order.number}</h1>
            <StatusBadge status={order.status} />
          </div>
          <div className="mt-2 flex flex-wrap items-start gap-x-6 gap-y-1 text-sm">
            <div>
              {can(session.role, "customers.view", session.extraRoles) ? (
                <Link href={`/app/customers/${order.customer_id}`} className="text-base font-semibold hover:underline">
                  {order.customer_name}
                </Link>
              ) : (
                <span className="text-base font-semibold">{order.customer_name}</span>
              )}
              <div className="text-steel">
                {[order.customer_phone, order.customer_email].filter(Boolean).join(" · ") || "No phone or email on file"}
              </div>
            </div>
            <div>
              <div className="font-medium">
                {order.vehicle}{order.plate && <span className="font-normal text-steel"> · {order.plate}</span>}
              </div>
              {order.vin && <div className="font-mono text-xs text-steel">VIN {order.vin}</div>}
            </div>
            {mayChangeCustomer && (
              <Link
                href={panel === "customer" ? `/app/orders/${order.id}` : `/app/orders/${order.id}?panel=customer`}
                className={btnGhost}
              >
                {panel === "customer" ? "Close" : "Change customer / vehicle"}
              </Link>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link href={`/app/orders/${order.id}/print`} className={`${btnGhost} ${actionBox} flex items-center justify-center`}>
            {isInvoiced(order.status) ? "View Invoice" : "View / Print Quote"}
          </Link>
          {mayCancel && (
            <ActionForm action={transition}>
              <input type="hidden" name="work_order_id" value={order.id} />
              <input type="hidden" name="to" value="cancelled" />
              <button className={`${btnDanger} ${actionBox}`}>Cancel Order</button>
            </ActionForm>
          )}
          {choices.length > 0 && (
            <ActionForm key={order.status} action={changeStatus} className="flex flex-wrap items-center gap-2">
              <input type="hidden" name="work_order_id" value={order.id} />
              <select name="to" defaultValue="" required aria-label="Change Status" className={`${input} ${actionBox}`}>
                <option value="" disabled>Change Status…</option>
                {choices.map((c) => (
                  <option key={c} value={c}>{STATUS_LABELS[c]}</option>
                ))}
              </select>
              <button className={`${btnGhost} ${actionBox}`}>Update</button>
            </ActionForm>
          )}
          {maySchedule && (
            <Link href={`/app/orders/${order.id}/schedule`} className={`${btn} ${actionBox} flex items-center justify-center whitespace-nowrap !px-2`}>
              {movable ? "Edit / Reschedule" : "Schedule Appointment"}
            </Link>
          )}
          {mayAdvance && next && (
            <ActionForm action={transition}>
              <input type="hidden" name="work_order_id" value={order.id} />
              <input type="hidden" name="to" value={next.to} />
              <button className={`${btn} ${actionBox}`}>{next.label}</button>
            </ActionForm>
          )}
        </div>
      </div>

      {slot && can(session.role, "appointments.view", session.extraRoles) && (
        <p className={`${card} px-5 py-3 text-sm`}>
          <span className="text-steel">Appointment: </span>
          <Link href={`/app/schedule/${slot.id}`} className="font-semibold hover:underline">
            {bookingWhen(slot.local_date, slot.start_min, { date: slot.end_date, min: slot.end_min })}
          </Link>
          <span className="text-steel">
            {slot.bay_name && ` · ${slot.bay_name}`}{slot.tech_name && ` · ${slot.tech_name}`}
          </span>
        </p>
      )}

      {(maySetDue || order.due_on) && (
        <div className={`${card} flex flex-wrap items-center gap-3 px-5 py-3 text-sm`}>
          <span className="text-steel">Due Date:</span>
          {maySetDue ? (
            <ActionForm key={order.due_on ?? "none"} action={setDueDate} className="flex flex-wrap items-center gap-2" keepAfterSuccess>
              <input type="hidden" name="work_order_id" value={order.id} />
              <input type="date" name="due_on" required aria-label="Due Date" defaultValue={order.due_on ?? ""}
                className={`${input} ${actionBox}`} />
              <button className={`${btnGhost} ${actionBox}`}>Save Due Date</button>
            </ActionForm>
          ) : (
            <span className="font-semibold">{formatLong(order.due_on!)}</span>
          )}
          {open && <DueBadge dueOn={order.due_on} today={today} />}
        </div>
      )}

      {hasBackorder && editable && (
        <p className="rounded-md bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Some parts on this order are on backorder. They are billed in full but only the
          in-stock quantity is reserved.
        </p>
      )}

      {mayChangeCustomer && panel === "customer" && (
        <CustomerPanel
          session={session} orderId={order.id} customerId={order.customer_id}
          vehicleId={order.vehicle_id} search={cq}
        />
      )}

      <DetailsEditor
        orderId={order.id} concern={order.concern} mileage={order.mileage_in} editable={mayDetails}
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_26rem] xl:items-start">
        <div className="min-w-0 space-y-6">
      {/* Jobs: labour and parts together ------------------------------------- */}
      <section id="parts" className={`${card} scroll-mt-4 overflow-hidden`}>
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
          <h2 className="font-semibold">Service</h2>
          <span className="text-xs text-steel">
            Default: {MODE_LABELS[order.labour_billing_mode]} · click a service to open it
          </span>
        </div>

        <JobStack
          orderId={order.id} jobs={jobs} loose={loose}
          openJob={partq.trim() ? searchingJob : undefined}
        />
        {labour.length === 0 && !loose && (
          <p className="px-5 py-6 text-center text-sm text-steel">No services yet.</p>
        )}

        {mayLabour && (
          <AddLabourForm
            orderId={order.id}
            hasServices={labour.length > 0}
            defaultMode={order.labour_billing_mode}
            isTech={isTech}
            techs={techs}
            shopRate={shopRate}
            tierOptions={labourTierOptions}
            defaultTierId={defaultTierId}
          />
        )}
      </section>

      {/* Notes for the customer --------------------------------------------------- */}
      <section className={`${card} p-5`}>
        <NotesBox orderId={order.id} value={order.notes} editable={mayNotes} />
      </section>
        </div>

        <aside className="space-y-6 xl:sticky xl:top-4">
      {/* The invoice total stays first in this column: add new side cards below it. */}
      {/* Totals --------------------------------------------------------------- */}
      <section className={`${card} p-5 text-sm`}>
        <Row label="Labour" value={money(order.labour_subtotal)} />
        <Row label="Parts" value={money(order.parts_subtotal)} />
        <Row label="Subtotal" value={money(order.subtotal)} strong />
        {taxes.map((t) => (
          <Row key={t.component_name} label={`${t.component_name} ${bpsToPercent(t.rate_bps)}`} value={money(t.amount)} muted />
        ))}
        {taxes.length === 0 && (
          <Row
            label={order.exempt_reason
              ? `No HST — ${EXEMPT_REASON_LABELS[order.exempt_reason] ?? order.exempt_reason}`
              : "No HST — reason not recorded"}
            value={money(0)} muted
          />
        )}
        <div className="mt-2 border-t border-slate-200 pt-2">
          <Row label="Total" value={money(order.total)} strong large />
        </div>
      </section>

      {/* Options: tax and labour mode ---------------------------------------- */}
      {mayOptions && (
        <div className={`${card} space-y-4 p-4`}>
          <ActionForm action={setTax} className="flex items-end gap-2" keepAfterSuccess>
            <input type="hidden" name="work_order_id" value={order.id} />
            <div className="flex-1">
              <label className={label} htmlFor="tax_rate_id">Tax</label>
              <select id="tax_rate_id" name="tax_rate_id" defaultValue={order.tax_rate_id ?? ""} className={`${input} w-full`}>
                {taxRates.map((t) => (
                  <option key={t.id} value={t.id}>{t.name} — {t.components}</option>
                ))}
              </select>
            </div>
            <button className={btnGhost}>Apply</button>
          </ActionForm>

          {/* No HST means the shop has to be able to say why. */}
          {order.is_exempt && (
            <div className="rounded-md border border-amber-200 bg-amber-50 p-3">
              <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-amber-900">
                Exempt — why?
              </div>
              <ActionForm action={setExemption} className="space-y-2" keepAfterSuccess>
                <input type="hidden" name="work_order_id" value={order.id} />
                <ExemptionFields reason={order.exempt_reason} reference={order.exempt_reference} compact />
                <button className={btnGhost}>Save reason</button>
              </ActionForm>
              {!order.exempt_reason && (
                <p className="mt-2 text-xs text-amber-900">
                  This order can&apos;t be completed until a reason is recorded.
                </p>
              )}
            </div>
          )}

          {mayLabour && (
            <ActionForm action={setLabourMode} className="flex items-end gap-2" keepAfterSuccess>
              <input type="hidden" name="work_order_id" value={order.id} />
              <div className="flex-1">
                <label className={label} htmlFor="mode">New labour lines are billed as</label>
                <select id="mode" name="mode" defaultValue={order.labour_billing_mode} className={`${input} w-full`}>
                  {Object.entries(MODE_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
              </div>
              <button className={btnGhost}>Apply</button>
            </ActionForm>
          )}
        </div>
      )}

      {(mayCheckin || photos.length > 0) && (
        <CheckinPhotos orderId={order.id} photos={photos} editable={mayCheckin} />
      )}

      <ClientMessagingPanel
        session={session} workOrderId={order.id} orderStatus={order.status}
        customerEmail={order.customer_email} customerPhone={order.customer_phone}
      />

      {maySetRate && (
        <TaxRateOverride action={setTaxRate} idName="work_order_id" id={order.id}
          overrideBps={order.tax_override_bps} shopBps={shopTaxBps} />
      )}

      {/* Time logged on this job ------------------------------------------------ */}
      {jobTime.length > 0 && (
        <section>
          <h2 className="mb-3 font-semibold">Time on this order</h2>
          <ul className={`${card} divide-y divide-slate-100 text-sm`}>
            {jobTime.map((t) => (
              <li key={t.employee_id} className="flex items-center justify-between px-4 py-2.5">
                <span>
                  {t.full_name}
                  {t.on_now && <span className="ml-2 text-xs font-medium text-emerald-700">on it now</span>}
                </span>
                <span className="tabular-nums text-steel">{formatDuration(t.minutes)}</span>
              </li>
            ))}
            <li className="flex items-center justify-between px-4 py-2.5 font-semibold">
              <span>Total</span>
              <span className="tabular-nums">{formatDuration(jobTime.reduce((n, t) => n + t.minutes, 0))}</span>
            </li>
          </ul>
        </section>
      )}

      {/* Activity ------------------------------------------------------------- */}
      <section>
        <h2 className="mb-3 font-semibold">Activity</h2>
        <ol className={`${card} divide-y divide-slate-100 text-sm`}>
          {audit.map((a) => (
            <li key={a.id} className="flex items-baseline justify-between gap-4 px-5 py-2.5">
              <span>
                <span className="font-medium">{a.actor ?? "System"}</span>{" "}
                <span className="text-steel">{describeAudit(a.action, a.diff)}</span>
              </span>
              <span className="shrink-0 text-xs text-steel">{dateTime(a.created_at)}</span>
            </li>
          ))}
        </ol>
      </section>
        </aside>
      </div>
    </div>
  );
}

function Row({
  label, value, strong, muted, large,
}: { label: string; value: string; strong?: boolean; muted?: boolean; large?: boolean }) {
  return (
    <div className={`flex justify-between py-0.5 ${muted ? "text-steel" : ""} ${strong ? "font-semibold" : ""} ${large ? "text-lg" : ""}`}>
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

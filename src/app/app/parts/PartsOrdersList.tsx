import Link from "next/link";
import type { PartsOrderRow } from "@/lib/parts-queries";
import { money } from "@/lib/format";
import { ClickRow } from "@/components/ClickRow";
import { StatusBadge } from "@/components/StatusBadge";
import { PagedTable } from "@/components/PagedTable";
import { num, stageRank, ts } from "@/lib/sort";
import { btnGhost } from "@/components/ui";

/**
 * The list behind both "Open work orders" and "Incoming work orders". A row
 * opens the order, which is where parts are added; the button goes straight to
 * the parts section of it.
 */
export function PartsOrdersList({
  rows, kind,
}: { rows: PartsOrderRow[]; kind: "open" | "incoming" }) {
  const incoming = kind === "incoming";

  return (
    <PagedTable
      colSpan={incoming ? 9 : 8}
      empty={
        incoming
          ? "Nothing booked in yet. Appointments that haven't arrived appear here with their quote."
          : "No vehicles in the shop right now."
      }
      columns={[
        { key: "number", label: "Order" },
        ...(incoming ? [{ key: "booked", label: "Booked for" }] : []),
        { key: "customer", label: "Customer" },
        { key: "vehicle", label: "Vehicle" },
        { key: "concern", label: "Concern" },
        { key: "status", label: "Status" },
        { key: "parts", label: "Parts" },
        { key: "value", label: "Parts value", align: "right" },
        { key: "action", label: "Action", sortable: false, className: "px-4 py-3" },
      ]}
      sortValues={rows.map((o) => ({
        number: o.number, booked: ts(o.appt_at), customer: o.customer, vehicle: `${o.vehicle} ${o.plate ?? ""}`.trim(),
        concern: o.concern, status: stageRank(o.status), parts: o.part_lines, value: o.part_lines > 0 ? num(o.parts_value) : null,
      }))}
      rows={rows.map((o) => (
        <ClickRow key={o.id} href={`/app/orders/${o.id}#parts`}>
          <td className="px-4 py-3 font-medium">
            <Link href={`/app/orders/${o.id}#parts`} className="hover:underline">#{o.number}</Link>
          </td>
          {incoming && (
            <td className="whitespace-nowrap px-4 py-3">
              <div className="font-medium">{o.appt_when}</div>
              <div className="text-xs text-steel capitalize">{o.appt_status}</div>
            </td>
          )}
          <td className="px-4 py-3">{o.customer}</td>
          <td className="px-4 py-3 text-steel">
            {o.vehicle}{o.plate && <span className="block text-xs">{o.plate}</span>}
          </td>
          <td className="max-w-xs truncate px-4 py-3 text-steel">{o.concern}</td>
          <td className="px-4 py-3"><StatusBadge status={o.status} /></td>
          <td className="px-4 py-3">
            {o.part_lines === 0 ? (
              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-steel">none yet</span>
            ) : (
              <span className="text-xs">
                {o.part_lines} line{o.part_lines === 1 ? "" : "s"}
                {o.backordered > 0 && (
                  <span className="ml-2 rounded bg-amber-50 px-1.5 py-0.5 font-medium text-amber-800">
                    {o.backordered} backordered
                  </span>
                )}
              </span>
            )}
          </td>
          <td className="px-4 py-3 text-right tabular-nums">{o.part_lines > 0 ? money(o.parts_value) : "—"}</td>
          <td className="px-4 py-3 text-right">
            <Link href={`/app/orders/${o.id}#parts`} className={btnGhost}>Add parts</Link>
          </td>
        </ClickRow>
      ))}
    />
  );
}

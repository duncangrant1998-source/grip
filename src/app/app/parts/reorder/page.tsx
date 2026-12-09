import Link from "next/link";
import { requireDepartment } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { reorderSuggestions } from "@/lib/parts-queries";
import { ActionForm } from "@/components/ActionForm";
import { btn, card } from "@/components/ui";
import { createReorder } from "../orders/actions";

import { PagedTable } from "@/components/PagedTable";
export const dynamic = "force-dynamic";

export default async function ReorderPage() {
  const session = await requireDepartment("parts");
  const groups = await reorderSuggestions(session);
  const canOrder = can(session.role, "purchaseOrders.manage", session.extraRoles);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Reorder</h1>
        <p className="text-sm text-steel">
          Parts at or below their reorder point. Stock already on order is counted, so a part
          you have ordered will not show up again.
        </p>
      </div>

      {groups.length === 0 && (
        <div className={`${card} p-8 text-center text-sm text-steel`}>
          Nothing needs reordering. Set a reorder point on a part to track it here.
        </div>
      )}

      {groups.map((g) => (
        <section key={g.supplier_id ?? "none"} className={`${card} overflow-x-auto`}>
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
            <h2 className="font-semibold">{g.supplier_name ?? "No supplier assigned"}</h2>
            {g.supplier_id && canOrder ? (
              <ActionForm action={createReorder}>
                <input type="hidden" name="supplier_id" value={g.supplier_id} />
                <button className={btn}>Create purchase order</button>
              </ActionForm>
            ) : (
              <span className="text-xs text-steel">Assign a supplier to these parts to order them here.</span>
            )}
          </div>
          <PagedTable
            columns={[{key:"part",label:"Part",className:"px-5 py-2"},{key:"available",label:"Available",align:"right",className:"px-3 py-2"},{key:"onOrder",label:"On order",align:"right",className:"px-3 py-2"},{key:"reorderAt",label:"Reorder at",align:"right",className:"px-3 py-2"},{key:"suggested",label:"Suggested order",align:"right",className:"px-5 py-2"}]}
            sortValues={g.items.map((i) => ({ part: i.description, available: i.available, onOrder: i.on_order, reorderAt: i.reorder_point, suggested: i.suggested }))}
            colSpan={5}
            empty="Nothing to reorder."
            bare
            paged={false}
            rows={g.items.map((i) => (
                <tr key={i.id}>
                  <td className="px-5 py-2.5">
                    <Link href={`/app/parts/${i.id}`} className="font-medium hover:underline">{i.description}</Link>
                    <div className="font-mono text-xs text-steel">{i.sku}</div>
                  </td>
                  <td className={`px-3 py-2.5 text-right tabular-nums ${i.available <= 0 ? "font-semibold text-red-700" : ""}`}>{i.available}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-steel">{i.on_order || ""}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-steel">{i.reorder_point}</td>
                  <td className="px-5 py-2.5 text-right font-semibold tabular-nums">{i.suggested}</td>
                </tr>
              ))}
          />
        </section>
      ))}
    </div>
  );
}

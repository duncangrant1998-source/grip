import { requireDepartment } from "@/lib/auth";
import {
  listWarrantyClaims, warrantyClaimsByPart, warrantyClaimsByTech,
} from "@/lib/admin-queries";
import { card } from "@/components/ui";
import { dateTime, money } from "@/lib/format";

import { PagedTable } from "@/components/PagedTable";
import { num, ts } from "@/lib/sort";
export const dynamic = "force-dynamic";

/**
 * Where warranty work shows up as a pattern rather than a one-off cost. A
 * part warrantied again and again is a sign for parts to stop ordering it;
 * a technician whose jobs keep coming back is a sign to look at the work,
 * not just the part.
 */
export default async function WarrantyMetricsPage() {
  const session = await requireDepartment("admin");
  const [claims, byPart, byTech] = await Promise.all([
    listWarrantyClaims(session),
    warrantyClaimsByPart(session),
    warrantyClaimsByTech(session),
  ]);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Warranty</h1>
        <p className="text-sm text-steel">
          Every part or labour line that was marked warranty — what it cost the shop, which part, and
          which technician was on the vehicle at the time.
        </p>
      </div>

      <div className="grid gap-6 sm:grid-cols-2">
        <section className={`${card} overflow-x-auto`}>
          <h2 className="border-b border-slate-100 px-5 py-3 font-semibold">By part</h2>
          {byPart.length === 0 ? (
            <p className="px-5 py-4 text-sm text-steel">No part has been warrantied yet.</p>
          ) : (
            <PagedTable
              columns={[{key:"part",label:"Part",className:"px-5 py-2"},{key:"claims",label:"Claims",align:"right",className:"px-3 py-2"},{key:"cost",label:"Cost to shop",align:"right",className:"px-3 py-2"}]}
              sortValues={byPart.map((p) => ({ part: `${p.part_description ?? "Deleted part"} ${p.part_sku ?? ""}`.trim(), claims: num(p.claims), cost: num(p.total_cost) }))}
              colSpan={3}
              empty="No part has been warrantied yet."
              bare
              paged={false}
              rows={byPart.map((p) => (
                  <tr key={p.part_id}>
                    <td className="px-5 py-2.5">
                      <div className="font-medium">{p.part_description ?? "Deleted part"}</div>
                      <div className="font-mono text-xs text-steel">{p.part_sku}</div>
                    </td>
                    <td className={`px-3 py-2.5 text-right tabular-nums ${Number(p.claims) >= 5 ? "font-semibold text-red-700" : ""}`}>
                      {p.claims}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{money(p.total_cost)}</td>
                  </tr>
                ))}
            />
          )}
        </section>

        <section className={`${card} overflow-x-auto`}>
          <h2 className="border-b border-slate-100 px-5 py-3 font-semibold">By technician</h2>
          {byTech.length === 0 ? (
            <p className="px-5 py-4 text-sm text-steel">No technician has a warranty claim on record yet.</p>
          ) : (
            <PagedTable
              columns={[{key:"tech",label:"Technician",className:"px-5 py-2"},{key:"claims",label:"Claims",align:"right",className:"px-3 py-2"},{key:"cost",label:"Cost to shop",align:"right",className:"px-3 py-2"}]}
              sortValues={byTech.map((t) => ({ tech: t.tech_name ?? "Former employee", claims: num(t.claims), cost: num(t.total_cost) }))}
              colSpan={3}
              empty="No technician has a warranty claim on record yet."
              bare
              paged={false}
              rows={byTech.map((t) => (
                  <tr key={t.tech_id}>
                    <td className="px-5 py-2.5 font-medium">{t.tech_name ?? "Former employee"}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{t.claims}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{money(t.total_cost)}</td>
                  </tr>
                ))}
            />
          )}
        </section>
      </div>

      <section className={`${card} overflow-x-auto`}>
        <h2 className="border-b border-slate-100 px-5 py-3 font-semibold">All claims</h2>
        {claims.length === 0 ? (
          <p className="px-5 py-4 text-sm text-steel">Nothing has been marked warranty yet.</p>
        ) : (
          <PagedTable
            columns={[{key:"order",label:"Work order",className:"px-5 py-2"},{key:"what",label:"What",className:"px-3 py-2"},{key:"tech",label:"Technician",className:"px-3 py-2"},{key:"cost",label:"Cost",align:"right",className:"px-3 py-2"},{key:"note",label:"Note",className:"px-3 py-2"},{key:"when",label:"When",className:"px-5 py-2"}]}
            sortValues={claims.map((c) => ({ order: num(c.work_order_number), what: c.kind === "part" ? (c.part_description ?? "Part") : "Labour", tech: c.tech_name, cost: num(c.cost), note: c.note, when: ts(c.created_at) }))}
            colSpan={6}
            empty="Nothing has been marked warranty yet."
            bare
            paged={false}
            rows={claims.map((c) => (
                <tr key={c.id}>
                  <td className="px-5 py-2.5">
                    <a href={`/app/orders/${c.work_order_id}`} className="font-medium text-shop hover:underline">
                      #{c.work_order_number}
                    </a>
                  </td>
                  <td className="px-3 py-2.5">
                    {c.kind === "part" ? (c.part_description ?? "Part") : "Labour"}
                    {c.part_sku && <div className="font-mono text-xs text-steel">{c.part_sku}</div>}
                  </td>
                  <td className="px-3 py-2.5">{c.tech_name ?? "—"}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{money(c.cost)}</td>
                  <td className="px-3 py-2.5 text-xs text-steel">{c.note ?? ""}</td>
                  <td className="px-5 py-2.5 text-xs text-steel">{dateTime(c.created_at)}</td>
                </tr>
              ))}
          />
        )}
      </section>
    </div>
  );
}

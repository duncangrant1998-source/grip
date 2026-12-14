import { requireSession, inShop } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { partsCsvFile, PART_HEADERS } from "@/lib/parts-csv";

export const dynamic = "force-dynamic";

/** The shop's active parts, in exactly the columns the importer reads. */
export async function GET() {
  const session = await requireSession();
  // It carries cost prices, so it is for the people who manage inventory.
  if (!can(session.role, "inventory.edit", session.extraRoles)) {
    return new Response("Not allowed", { status: 403 });
  }

  const rows = await inShop(session, (tx) => tx<Record<string, string | null>[]>`
    SELECT p.sku, p.description, p.category, p.subcategory, p.bin_location, s.name AS supplier, p.fitment,
           p.unit_cost::text AS unit_cost, p.unit_price::text AS unit_price,
           coalesce(st.qty_on_hand, 0)::text AS on_hand,
           p.reorder_point::text AS reorder_point, p.reorder_qty::text AS reorder_qty,
           CASE WHEN p.is_stocked THEN 'yes' ELSE 'no' END AS stocked,
           p.internal_warranty_text AS internal_warranty,
           p.manufacturer_warranty_text AS manufacturer_warranty,
           CASE WHEN p.manufacturer_warranty_apply_default THEN 'yes' ELSE 'no' END
             AS manufacturer_warranty_on_invoice
    FROM grip.parts p
    LEFT JOIN grip.part_stock st ON st.part_id = p.id
    LEFT JOIN grip.suppliers s ON s.id = p.supplier_id
    WHERE p.is_active
    ORDER BY p.category NULLS LAST, p.subcategory NULLS FIRST, p.sku`);

  const stamp = new Date().toISOString().slice(0, 10);
  return new Response(partsCsvFile(rows.map((r) => PART_HEADERS.map((h) => r[h]))), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="grip-parts-${stamp}.csv"`,
    },
  });
}

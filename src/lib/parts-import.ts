/**
 * Writing parsed spreadsheet rows into a shop's inventory. An import only ever
 * adds: a SKU already on file is reported and left exactly as it was.
 *
 * Inserts go in batches. One query per part would not finish inside a request
 * for a shop bringing over a few thousand.
 */
import type postgres from "postgres";
import type { ParsedPart, RowProblem } from "./parts-csv";

const BATCH = 500;

/** Splits rows into those that can be added and those whose SKU is taken. */
export async function splitExisting(tx: postgres.TransactionSql, parts: ParsedPart[]) {
  const rows = await tx<{ sku: string; is_active: boolean }[]>`
    SELECT upper(sku) AS sku, is_active FROM grip.parts`;
  const taken = new Map(rows.map((r) => [r.sku, r.is_active]));
  const fresh: ParsedPart[] = [];
  const problems: RowProblem[] = [];
  for (const p of parts) {
    const active = taken.get(p.sku.toUpperCase());
    if (active === undefined) fresh.push(p);
    else problems.push({
      row: p.row, sku: p.sku,
      reason: active ? "SKU already in inventory, left as it was" : "SKU belongs to an archived part",
    });
  }
  return { fresh, problems };
}

export async function insertParts(
  tx: postgres.TransactionSql,
  who: { tenantId: string; userId: string },
  parts: ParsedPart[],
): Promise<{ added: number; suppliersAdded: number }> {
  if (parts.length === 0) return { added: 0, suppliersAdded: 0 };

  const existing = await tx<{ id: string; name: string }[]>`SELECT id, name FROM grip.suppliers`;
  const suppliers = new Map(existing.map((s) => [s.name.trim().toLowerCase(), s.id]));
  let suppliersAdded = 0;
  for (const p of parts) {
    const key = p.supplier?.toLowerCase();
    if (!key || suppliers.has(key)) continue;
    const [s] = await tx<{ id: string }[]>`
      INSERT INTO grip.suppliers (tenant_id, name) VALUES (${who.tenantId}, ${p.supplier})
      RETURNING id`;
    suppliers.set(key, s.id);
    suppliersAdded++;
  }

  for (let i = 0; i < parts.length; i += BATCH) {
    const batch = parts.slice(i, i + BATCH);
    const values = batch.map((p) => ({
      tenant_id: who.tenantId,
      sku: p.sku, description: p.description, category: p.category, subcategory: p.subcategory,
      fitment: p.fitment, bin_location: p.bin_location,
      unit_cost: p.unit_cost, unit_price: p.unit_price,
      reorder_point: p.reorder_point, reorder_qty: p.reorder_qty,
      supplier_id: p.supplier ? suppliers.get(p.supplier.toLowerCase())! : null,
      is_stocked: p.is_stocked,
      internal_warranty_text: p.internal_warranty_text,
      manufacturer_warranty_text: p.manufacturer_warranty_text,
      manufacturer_warranty_apply_default: p.manufacturer_warranty_apply_default,
    }));
    const inserted = await tx<{ id: string; sku: string }[]>`
      INSERT INTO grip.parts ${tx(values)} RETURNING id, sku`;

    await tx`INSERT INTO grip.part_stock ${tx(inserted.map((r) => ({ part_id: r.id, tenant_id: who.tenantId })))}`;

    // Opening stock goes through the same function as every other stock change,
    // so each quantity has its adjustment and movement on record.
    const idBySku = new Map(inserted.map((r) => [r.sku, r.id]));
    const stocked = batch.filter((p) => p.on_hand > 0);
    if (stocked.length) {
      await tx`
        SELECT grip.adjust_stock(t.id, t.qty, 'CSV import', ${who.userId})
        FROM unnest(${stocked.map((p) => idBySku.get(p.sku)!)}::uuid[],
                    ${stocked.map((p) => p.on_hand)}::int[]) AS t(id, qty)`;
    }
  }

  await tx`SELECT grip.log_audit('part.imported', 'part', NULL, ${tx.json({ parts: parts.length })})`;
  return { added: parts.length, suppliersAdded };
}

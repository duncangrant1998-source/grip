/**
 * Supplier import and export. The columns written are the columns read, so an
 * exported file can be edited or loaded into another shop.
 */
import type postgres from "postgres";
import { parseCsv, toCsv, withHeaders } from "./csv";
import type { ActionState } from "./action";

export const SUPPLIER_HEADERS = [
  "name", "account_no", "phone", "email", "address", "city", "province", "postal_code",
  "hours", "lead_time_days", "delivery_notes", "active",
];

export type SupplierImportState = ActionState & {
  report?: { added: number; matched: number; skipped: { row: number; reason: string }[] };
};

export type NewSupplier = {
  name: string; account_no: string | null; phone: string | null; email: string | null;
  address_line1: string | null; city: string | null; region: string | null;
  postal_code: string | null; hours: string | null; lead_time_days: number;
  delivery_notes: string | null; is_active: boolean;
};

const MAX_ROWS = 2000;
const LIMITS = {
  name: 120, account_no: 60, phone: 40, email: 254, address: 120, city: 80,
  province: 40, postal_code: 20, hours: 300, delivery_notes: 1000,
};

export function supplierCsv(rows: NewSupplier[]): string {
  return toCsv(SUPPLIER_HEADERS, rows.map((s) => [
    s.name, s.account_no, s.phone, s.email, s.address_line1, s.city, s.region, s.postal_code,
    s.hours, String(s.lead_time_days), s.delivery_notes, s.is_active ? "yes" : "no",
  ]));
}

/** Reads a file into suppliers, reporting unusable rows by line rather than rejecting the lot. */
export function readSupplierCsv(text: string):
  | { error: string }
  | { suppliers: NewSupplier[]; skipped: { row: number; reason: string }[] } {
  const rows = withHeaders(parseCsv(text));
  if (rows.length === 0) return { error: "That file has no rows under its heading." };
  if (rows.length > MAX_ROWS) return { error: `That file has more than ${MAX_ROWS} rows. Split it up.` };
  if (!("name" in rows[0])) return { error: "The first row must be a heading, and must include a 'name' column." };

  const suppliers: NewSupplier[] = [];
  const skipped: { row: number; reason: string }[] = [];

  rows.forEach((r, i) => {
    const row = i + 2; // the heading is line 1
    // withHeaders drops case, spaces and underscores from the column names.
    const get = (header: string) => (r[header.replace(/_/g, "")] ?? "").trim();
    const skip = (reason: string) => { skipped.push({ row, reason }); };

    if (!get("name")) return skip("no name");
    const long = Object.entries(LIMITS).find(([h, max]) => get(h).length > max);
    if (long) return skip(`${long[0]} is too long`);
    const email = get("email");
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return skip("That email doesn't look right.");
    const lead = get("lead_time_days") || "2";
    if (!/^\d+$/.test(lead) || Number(lead) > 365) return skip("lead_time_days must be a whole number up to 365");

    suppliers.push({
      name: get("name"), account_no: get("account_no") || null, phone: get("phone") || null,
      email: email || null, address_line1: get("address") || null, city: get("city") || null,
      region: get("province") || null, postal_code: get("postal_code") || null,
      hours: get("hours") || null, lead_time_days: Number(lead),
      delivery_notes: get("delivery_notes") || null,
      is_active: !["no", "false", "0"].includes(get("active").toLowerCase()),
    });
  });

  return { suppliers, skipped };
}

/** Adds the suppliers not already on file (matched by name, any case). Never overwrites. */
export async function addSuppliers(tx: postgres.TransactionSql, tenantId: string, suppliers: NewSupplier[]) {
  let added = 0;
  let matched = 0;
  for (const s of suppliers) {
    const [row] = await tx<{ id: string }[]>`
      INSERT INTO grip.suppliers
        (tenant_id, name, account_no, phone, email, lead_time_days,
         address_line1, city, region, postal_code, hours, delivery_notes, is_active)
      VALUES (${tenantId}, ${s.name}, ${s.account_no}, ${s.phone}, ${s.email}, ${s.lead_time_days},
              ${s.address_line1}, ${s.city}, ${s.region}, ${s.postal_code}, ${s.hours},
              ${s.delivery_notes}, ${s.is_active})
      ON CONFLICT (tenant_id, lower(name)) DO NOTHING
      RETURNING id`;
    if (row) added++;
    else matched++;
  }
  return { added, matched };
}

import { requireDepartment, inShop } from "@/lib/auth";
import { supplierCsv, type NewSupplier } from "@/lib/supplier-csv";

export const dynamic = "force-dynamic";

/** The shop's suppliers as a spreadsheet, in the shape the importer reads. */
export async function GET() {
  const session = await requireDepartment("parts");

  const rows = await inShop(session, (tx) => tx<NewSupplier[]>`
    SELECT name, account_no, phone, email, address_line1, city, region, postal_code,
           hours, lead_time_days, delivery_notes, is_active
    FROM grip.suppliers ORDER BY name`);

  // The BOM keeps Excel from mangling accented names; the importer strips it.
  const csv = "﻿" + supplierCsv([...rows]);
  const stamp = new Date().toISOString().slice(0, 10);

  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="grip-suppliers-${stamp}.csv"`,
    },
  });
}

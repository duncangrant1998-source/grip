import Link from "next/link";
import { notFound } from "next/navigation";
import { requireDepartment } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { PART_COLUMNS, PART_HEADERS, SAMPLE_ROWS } from "@/lib/parts-csv";
import { btn, btnGhost, card } from "@/components/ui";
import { ImportParts } from "./ImportParts";
import { SortableTable } from "./SortableTable";

export const dynamic = "force-dynamic";
// A few thousand parts takes longer than the default allows.
export const maxDuration = 60;

export default async function PartsImportPage() {
  const session = await requireDepartment("parts");
  if (!can(session.role, "inventory.edit", session.extraRoles)) notFound();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Import / Export</h1>
        <Link href="/app/parts" className={btnGhost}>Back To Inventory</Link>
      </div>

      <section className={`${card} space-y-3 p-5`}>
        <h2 className="font-semibold">Export Inventory</h2>
        <p className="text-sm text-steel">Every active part with its stock, cost and price, as a CSV file.</p>
        <a href="/app/parts/import/export" download className={`${btn} inline-block`}>Export CSV</a>
      </section>

      <section className={`${card} space-y-3 p-5`}>
        <h2 className="font-semibold">Import Inventory</h2>
        <p className="text-sm text-steel">
          Use Check File first to see what will go in. Importing only adds new parts: a SKU you already have
          is skipped and left unchanged.
        </p>
        <ImportParts />
      </section>

      <section className={`${card} space-y-4 p-5`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold">Sample File</h2>
          <a href="/app/parts/import/sample" download className={btnGhost}>Download Sample CSV</a>
        </div>
        <p className="text-sm text-steel">
          The first row is the heading. Only <strong>sku</strong> and <strong>description</strong> are required.
          Columns can be in any order.
        </p>
        <SortableTable headers={PART_HEADERS} rows={SAMPLE_ROWS} />

        <h3 className="text-sm font-semibold">What Goes In Each Column</h3>
        <SortableTable
          headers={["Column", "Required", "What Goes In It"]} cellClass=""
          rows={PART_COLUMNS.map((c) => [c.key, c.required ? "Yes" : "No", c.help])}
        />
      </section>
    </div>
  );
}

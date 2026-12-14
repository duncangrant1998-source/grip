import Link from "next/link";
import { requireDepartment } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { listSuppliers } from "@/lib/parts-queries";
import { num } from "@/lib/sort";
import { ActionForm } from "@/components/ActionForm";
import { ClickRow } from "@/components/ClickRow";
import { PagedTable } from "@/components/PagedTable";
import { btn, btnGhost, card, input } from "@/components/ui";
import { createSupplier } from "../actions";
import { ImportSuppliers } from "./ImportSuppliers";
import { SupplierFields } from "./SupplierFields";

export const dynamic = "force-dynamic";

export default async function SuppliersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; panel?: string }>;
}) {
  const session = await requireDepartment("parts");
  const { q = "", panel } = await searchParams;
  const suppliers = await listSuppliers(session, q.trim());
  const canEdit = can(session.role, "purchaseOrders.manage", session.extraRoles);

  // Toggle a panel from its own button, keeping the search.
  const href = (target: "add" | "import") => {
    const p = new URLSearchParams();
    if (q) p.set("q", q);
    if (panel !== target) p.set("panel", target);
    const qs = p.toString();
    return `/app/parts/suppliers${qs ? `?${qs}` : ""}`;
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Suppliers</h1>
        <div className="flex w-full flex-wrap items-center gap-3 sm:w-auto">
          <form className="flex w-full gap-2 sm:w-auto">
            <input
              name="q" defaultValue={q} placeholder="Name, account, phone, email, address, part…"
              className={`${input} min-w-0 flex-1 sm:w-80 sm:flex-none`} aria-label="Search suppliers"
            />
            <button className={btn}>Search</button>
          </form>
          {canEdit && (
            <Link href={href("import")} className={btnGhost}>
              {panel === "import" ? "Close" : "Import CSV"}
            </Link>
          )}
          <a href="/app/parts/suppliers/export" className={btnGhost} download>Export CSV</a>
          {canEdit && (
            <Link href={href("add")} className={btn}>
              {panel === "add" ? "Close" : "Add A Supplier"}
            </Link>
          )}
        </div>
      </div>

      {canEdit && panel === "add" && (
        <section className={`${card} p-5`}>
          <h2 className="mb-4 font-semibold">Add a supplier</h2>
          <ActionForm action={createSupplier} className="space-y-4" keepAfterSuccess>
            <SupplierFields prefix="new" />
            <button className={btn}>Save Supplier</button>
          </ActionForm>
        </section>
      )}

      {canEdit && panel === "import" && (
        <section className={`${card} p-5`}>
          <h2 className="mb-2 font-semibold">Import from a spreadsheet</h2>
          <div className="space-y-4">
            <p className="max-w-3xl text-xs text-steel">
              One row per supplier. The heading must include <code>name</code>, and may also use{" "}
              <code>account_no</code>, <code>phone</code>, <code>email</code>, <code>address</code>,{" "}
              <code>city</code>, <code>province</code>, <code>postal_code</code>, <code>hours</code>,{" "}
              <code>lead_time_days</code>, <code>delivery_notes</code> and <code>active</code>.
              Anything else is ignored. Suppliers already on file are matched by name and left
              exactly as they are — an import only ever adds.
            </p>
            <ImportSuppliers />
          </div>
        </section>
      )}

      <PagedTable
        colSpan={8}
        empty={q ? "No suppliers match that search." : "No suppliers yet."}
        columns={[
          { key: "name", label: "Supplier" },
          { key: "account", label: "Account no." },
          { key: "phone", label: "Phone" },
          { key: "email", label: "Email" },
          { key: "address", label: "Address" },
          { key: "lead", label: "Lead time", align: "right" },
          { key: "parts", label: "Parts", align: "right" },
          { key: "open", label: "Open orders", align: "right" },
        ]}
        sortValues={suppliers.map((s) => ({
          name: s.name, account: s.account_no, phone: s.phone, email: s.email,
          address: [s.address_line1, s.city, s.region, s.postal_code].filter(Boolean).join(", "),
          lead: s.lead_time_days, parts: num(s.parts), open: num(s.open_pos),
        }))}
        rows={suppliers.map((s) => {
          const address = [s.address_line1, s.city, s.region, s.postal_code].filter(Boolean).join(", ");
          return (
            <ClickRow key={s.id} href={`/app/parts/suppliers/${s.id}`} className={s.is_active ? "" : "opacity-60"}>
              <td className="px-4 py-3 font-medium">
                <Link href={`/app/parts/suppliers/${s.id}`} className="hover:underline">{s.name}</Link>
                {!s.is_active && <span className="ml-2 text-xs font-normal text-steel">inactive</span>}
              </td>
              <td className="whitespace-nowrap px-4 py-3 text-steel">{s.account_no ?? "—"}</td>
              <td className="whitespace-nowrap px-4 py-3 text-steel">{s.phone ?? "—"}</td>
              <td className="px-4 py-3 text-steel">{s.email ?? "—"}</td>
              <td className="max-w-xs truncate px-4 py-3 text-steel">{address || "—"}</td>
              <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">
                {s.lead_time_days} day{s.lead_time_days === 1 ? "" : "s"}
              </td>
              <td className="px-4 py-3 text-right tabular-nums">{s.parts}</td>
              <td className="px-4 py-3 text-right tabular-nums">
                {Number(s.open_pos) > 0
                  ? <span className="font-medium">{s.open_pos}</span>
                  : <span className="text-steel">0</span>}
              </td>
            </ClickRow>
          );
        })}
      />
    </div>
  );
}

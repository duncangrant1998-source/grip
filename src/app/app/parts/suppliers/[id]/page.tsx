import Link from "next/link";
import { notFound } from "next/navigation";
import { requireDepartment } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { getSupplier } from "@/lib/parts-queries";
import { ActionForm } from "@/components/ActionForm";
import { btn, btnGhost, card } from "@/components/ui";
import { updateSupplier } from "../../actions";
import { SupplierFields } from "../SupplierFields";

export const dynamic = "force-dynamic";

export default async function SupplierPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ panel?: string }>;
}) {
  const session = await requireDepartment("parts");
  const { id } = await params;
  const { panel } = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const s = await getSupplier(session, id);
  if (!s) notFound();

  const canEdit = can(session.role, "purchaseOrders.manage", session.extraRoles);
  const address = [s.address_line1, s.city, s.region, s.postal_code].filter(Boolean).join(", ");

  return (
    <div className="space-y-6">
      <div>
        <Link href="/app/parts/suppliers" className="text-sm text-steel hover:text-ink">← Suppliers</Link>
        <div className="mt-1 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">
              {s.name}
              {!s.is_active && <span className="ml-2 text-sm font-normal text-steel">inactive</span>}
            </h1>
            <p className="text-sm text-steel">
              {[s.account_no && `Acct ${s.account_no}`, s.phone, s.email].filter(Boolean).join(" · ")}
            </p>
          </div>
          {canEdit && (
            <Link
              href={panel === "edit" ? `/app/parts/suppliers/${s.id}` : `/app/parts/suppliers/${s.id}?panel=edit`}
              className={btnGhost}
            >
              {panel === "edit" ? "Close" : "Edit Supplier Info"}
            </Link>
          )}
        </div>
      </div>

      {canEdit && panel === "edit" && (
        <section className={`${card} p-5`}>
          <h2 className="mb-4 font-semibold">Edit supplier info</h2>
          <ActionForm action={updateSupplier} className="space-y-4" keepAfterSuccess>
            <input type="hidden" name="id" value={s.id} />
            <SupplierFields s={s} prefix={`s-${s.id}`} />
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="is_active" defaultChecked={s.is_active} /> Active
            </label>
            <button className={btn}>Save Changes</button>
          </ActionForm>
        </section>
      )}

      <section className={`${card} p-5`}>
        <dl className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-[auto_minmax(0,1fr)]">
          <dt className="text-xs text-steel">Address</dt><dd>{address || "—"}</dd>
          <dt className="text-xs text-steel">Hours</dt><dd>{s.hours ?? "—"}</dd>
          <dt className="text-xs text-steel">Delivery</dt>
          <dd>
            <span className="font-medium">{s.lead_time_days}-day lead time</span>
            {s.delivery_notes && <span className="text-steel"> · {s.delivery_notes}</span>}
          </dd>
          <dt className="text-xs text-steel">Parts</dt><dd>{s.parts}</dd>
          <dt className="text-xs text-steel">Open orders</dt><dd>{s.open_pos}</dd>
        </dl>
      </section>
    </div>
  );
}

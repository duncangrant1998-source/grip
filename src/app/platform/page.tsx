import { requirePlatformAdmin } from "@/lib/auth";
import { listShops } from "@/lib/platform-queries";
import { card } from "@/components/ui";

import { PagedTable } from "@/components/PagedTable";
import { num } from "@/lib/sort";
export const dynamic = "force-dynamic";

export default async function PlatformPage() {
  const session = await requirePlatformAdmin();
  // With the platform-admin flag set, RLS lets this one query span tenants.
  // That is the only reason it works; the SQL has no bypass of its own.
  const shops = await listShops(session);

  return (
    <div className={`${card} overflow-hidden`}>
      <PagedTable
        columns={[{key:"name",label:"Shop"},{key:"code",label:"Code"},{key:"plan",label:"Plan"},{key:"status",label:"Status"},{key:"users",label:"Users",align:"right"},{key:"orders",label:"Work orders",align:"right"}]}
        sortValues={shops.map((s) => ({ name: s.name, code: s.slug, plan: s.plan, status: s.status, users: num(s.users), orders: num(s.orders) }))}
        colSpan={6}
        empty="No shops yet."
        bare
        shaded
        paged={false}
        rows={shops.map((s) => (
            <tr key={s.id}>
              <td className="px-4 py-3 font-medium">{s.name}</td>
              <td className="px-4 py-3 font-mono text-xs text-steel">{s.slug}</td>
              <td className="px-4 py-3">{s.plan}</td>
              <td className="px-4 py-3">{s.status}</td>
              <td className="px-4 py-3 text-right tabular-nums">{s.users}</td>
              <td className="px-4 py-3 text-right tabular-nums">{s.orders}</td>
            </tr>
          ))}
      />
    </div>
  );
}

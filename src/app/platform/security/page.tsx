import { requirePlatformAdmin } from "@/lib/auth";
import { listSecurityEvents } from "@/lib/platform-queries";
import { card } from "@/components/ui";
import { dateTime } from "@/lib/format";

import { PagedTable } from "@/components/PagedTable";
import { ts } from "@/lib/sort";
export const dynamic = "force-dynamic";

const KIND_LABEL: Record<string, string> = {
  failed_logins: "Repeated failed sign-ins",
  privilege_grant: "Privilege grant",
};

const KIND_STYLE: Record<string, string> = {
  failed_logins: "bg-red-50 text-red-700",
  privilege_grant: "bg-violet-50 text-violet-700",
};

export default async function SecurityPage() {
  const session = await requirePlatformAdmin();
  const events = await listSecurityEvents(session);

  return (
    <section className={`${card} overflow-hidden`}>
      <div className="border-b border-slate-100 px-5 py-3">
        <h2 className="font-semibold">Security events</h2>
        <p className="text-xs text-steel">
          Five or more failed sign-ins for one email within 15 minutes, and anyone promoted to
          shop admin or platform admin.
        </p>
      </div>
      <PagedTable
        columns={[{key:"when",label:"When",className:"px-4 py-2"},{key:"kind",label:"Kind",className:"px-4 py-2"},{key:"shop",label:"Shop",className:"px-4 py-2"},{key:"who",label:"Who",className:"px-4 py-2"},{key:"details",label:"Details",className:"px-4 py-2"}]}
        sortValues={events.map((e) => ({ when: ts(e.created_at), kind: KIND_LABEL[e.kind], shop: e.shop_name, who: e.user_name ?? (e.details.email as string | undefined), details: JSON.stringify(e.details) }))}
        colSpan={5}
        empty="Nothing flagged yet."
        bare
        shaded
        paged={false}
        rows={events.map((e) => (
            <tr key={e.id} className="align-top">
              <td className="px-4 py-3 whitespace-nowrap text-steel">{dateTime(e.created_at)}</td>
              <td className="px-4 py-3">
                <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${KIND_STYLE[e.kind]}`}>
                  {KIND_LABEL[e.kind]}
                </span>
              </td>
              <td className="px-4 py-3">{e.shop_name ?? "—"}</td>
              <td className="px-4 py-3">{e.user_name ?? (e.details.email as string | undefined) ?? "—"}</td>
              <td className="px-4 py-3 font-mono text-xs text-steel">
                {JSON.stringify(e.details)}
              </td>
            </tr>
          ))}
      />
    </section>
  );
}

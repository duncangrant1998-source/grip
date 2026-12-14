import Link from "next/link";
import { ClickRow } from "@/components/ClickRow";
import { PagedTable } from "@/components/PagedTable";
import { StatusBadge } from "@/components/StatusBadge";
import { formatShort } from "@/lib/dates";
import { dueLabel, dueState, DUE_SOON_DAYS, type DeadlineRow } from "@/lib/deadlines";
import { stageRank, ts } from "@/lib/sort";

const TONE = {
  overdue: "bg-red-50 text-red-700",
  soon: "bg-amber-50 text-amber-800",
  later: "bg-slate-100 text-slate-700",
  none: "bg-slate-100 text-slate-700",
};

export function DueBadge({ dueOn, today }: { dueOn: string | null; today: string }) {
  return (
    <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONE[dueState(dueOn, today)]}`}>
      {dueLabel(dueOn, today)}
    </span>
  );
}

const COLUMNS = [
  { key: "number", label: "Order" },
  { key: "customer", label: "Customer" },
  { key: "vehicle", label: "Vehicle" },
  { key: "concern", label: "Concern" },
  { key: "tech", label: "Technician" },
  { key: "advisor", label: "Advisor" },
  { key: "status", label: "Status" },
  { key: "due", label: "Due Date" },
  { key: "timeline", label: "Timeline" },
];

export function DeadlineList({ rows }: { rows: DeadlineRow[] }) {
  return (
    <section id="deadlines" className="scroll-mt-4 space-y-3">
      <div>
        <h2 className="text-lg font-bold">Job Deadlines</h2>
        <p className="text-sm text-steel">
          Your unfinished jobs that are overdue or due within {DUE_SOON_DAYS} days.
        </p>
      </div>
      <PagedTable
        columns={COLUMNS}
        colSpan={COLUMNS.length}
        empty="No jobs are overdue or due soon."
        sortValues={rows.map((r) => ({
          number: r.number, customer: r.customer_name, vehicle: r.vehicle, concern: r.concern,
          tech: r.tech_names, advisor: r.advisor_name, status: stageRank(r.status),
          // Timeline is the same order as the date: most overdue first.
          due: ts(r.due_on), timeline: ts(r.due_on),
        }))}
        rows={rows.map((r) => (
          <ClickRow key={r.id} href={`/app/orders/${r.id}`}>
            <td className="px-4 py-3 font-medium">
              <Link href={`/app/orders/${r.id}`} className="hover:underline">#{r.number}</Link>
            </td>
            <td className="px-4 py-3">{r.customer_name}</td>
            <td className="px-4 py-3 text-steel">{r.vehicle}</td>
            <td className="max-w-xs truncate px-4 py-3 text-steel">{r.concern}</td>
            <td className="px-4 py-3 text-steel">{r.tech_names ?? "Unassigned"}</td>
            <td className="px-4 py-3 text-steel">{r.advisor_name ?? "Unassigned"}</td>
            <td className="px-4 py-3">
              <StatusBadge status={r.status} />
              {r.backordered && <div className="mt-1 text-xs font-medium text-amber-800">Backorder</div>}
            </td>
            <td className="whitespace-nowrap px-4 py-3">{r.due_on ? formatShort(r.due_on) : "—"}</td>
            <td className="px-4 py-3"><DueBadge dueOn={r.due_on} today={r.today} /></td>
          </ClickRow>
        ))}
      />
    </section>
  );
}

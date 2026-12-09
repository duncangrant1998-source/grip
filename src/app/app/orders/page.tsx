import Link from "next/link";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth";
import { can, canTransition, type WorkOrderStatus } from "@/lib/permissions";
import { listOrders, ORDER_SCOPES, type OrderScope } from "@/lib/queries";
import { SectionShell } from "@/components/SectionShell";
import { ServiceNav } from "@/components/ServiceNav";
import { btn, input } from "@/components/ui";
import { LiveRefresh } from "@/components/LiveRefresh";
import { OrdersTable } from "./OrdersTable";

export const dynamic = "force-dynamic";

const SCOPES: Record<OrderScope, { title: string; blurb: string }> = {
  quotes: { title: "Quotes", blurb: "Waiting for the customer to approve." },
  approved: { title: "Approved", blurb: "Approved by the customer, not yet booked in." },
  scheduled: { title: "Scheduled", blurb: "Booked in, waiting for the vehicle." },
  in_progress: { title: "In Progress", blurb: "In the bay now." },
  completed: { title: "Completed", blurb: "Finished and invoiced, waiting for payment." },
  paid: { title: "Paid", blurb: "Paid, waiting to be closed." },
  closed: { title: "Closed", blurb: "Paid and filed away." },
  cancelled: { title: "Cancelled", blurb: "Cancelled orders." },
  all: { title: "All Orders", blurb: "Every work order, in every stage." },
};
// The one button a row offers: move the job to its next stage.
const NEXT_STEP: Record<string, { to: WorkOrderStatus; label: string } | undefined> = {
  quote: { to: "approved", label: "Approve" },
  approved: { to: "in_progress", label: "Start work" },
  scheduled: { to: "in_progress", label: "Start work" },
  in_progress: { to: "completed", label: "Complete" },
  completed: { to: "paid", label: "Mark paid" },
  paid: { to: "closed", label: "Close" },
};

export default async function OrdersPage({
  searchParams,
}: {
  searchParams: Promise<{ scope?: string; q?: string }>;
}) {
  const session = await requireSession();
  if (!can(session.role, "workorders.view", session.extraRoles)) redirect("/app?denied=orders");

  const sp = await searchParams;
  const scope: OrderScope = (ORDER_SCOPES as readonly string[]).includes(sp.scope ?? "") ? (sp.scope as OrderScope) : "all";
  const q = (sp.q ?? "").trim();

  const orders = await listOrders(session, { scope, q });
  const isTech = session.role === "technician";
  const showTabs = can(session.role, "appointments.view", session.extraRoles) || session.role !== "parts_advisor";

  return (
    <SectionShell
      nav={
        showTabs ? (
          <ServiceNav role={session.role} extraRoles={session.extraRoles} active={scope} />
        ) : undefined
      }
    >
    <div className="space-y-5">
      <LiveRefresh everyMs={10000} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{SCOPES[scope].title}</h1>
          <p className="text-sm text-steel">
            {isTech ? "Jobs assigned to you. " : ""}{SCOPES[scope].blurb}
          </p>
        </div>
        <div className="flex w-full flex-wrap items-center gap-3 sm:w-auto">
          <form className="flex w-full gap-2 sm:w-auto">
            <input type="hidden" name="scope" value={scope} />
            <input
              name="q" defaultValue={q} aria-label="Search work orders"
              placeholder="Number, customer, VIN, plate…"
              className={`${input} min-w-0 flex-1 sm:w-72 sm:flex-none`}
            />
            <button className={btn}>Search</button>
          </form>
          {can(session.role, "workorders.create", session.extraRoles) && (
            <Link href="/app/orders/new" className={btn}>New quote</Link>
          )}
        </div>
      </div>

      <OrdersTable
        emptyText={`Nothing here${q ? " matches that search" : " right now"}.`}
        rows={orders.map((o) => {
          const next = NEXT_STEP[o.status];
          return {
            id: o.id, number: o.number, customer_name: o.customer_name, vehicle: o.vehicle,
            concern: o.concern, status: o.status, total: o.total,
            updated_at: new Date(o.updated_at).toISOString(),
            next: next && canTransition(session.role, next.to, session.extraRoles) ? next : null,
          };
        })}
      />
    </div>
    </SectionShell>
  );
}

import Link from "next/link";
import { requireSession, inShop } from "@/lib/auth";
import { can, ROLE_LABELS } from "@/lib/permissions";
import { visibleOrders } from "@/lib/queries";
import { countToday } from "@/lib/schedule-queries";
import { pendingTimeOffCount } from "@/lib/admin-queries";
import { listCounterSales } from "@/lib/parts-queries";
import { deadlineRows, dueState } from "@/lib/deadlines";
import { LiveRefresh } from "@/components/LiveRefresh";
import { DeadlineList } from "./DeadlineList";

export const dynamic = "force-dynamic";

export default async function Dashboard({
  searchParams,
}: {
  searchParams: Promise<{ denied?: string }>;
}) {
  const session = await requireSession();
  const { denied } = await searchParams;

  // Each tile is gated by the same can() the rest of the app uses, so the
  // dashboard never advertises something the user would be refused.
  // "Today" is the shop's day, not the server's.
  const todayAppts = can(session.role, "appointments.view", session.extraRoles) ? await countToday(session) : 0;
  // Time off is addressed to a person, so anyone can have a request waiting on them.
  const timeOffWaiting = await pendingTimeOffCount(session, can(session.role, "staff.manage", session.extraRoles));
  // Separate from work orders on purpose: a counter sale is a walk-in retail
  // sale with no vehicle in the shop, not parts work on a service job.
  const openCounterSales = can(session.role, "counterSales.create", session.extraRoles)
    ? (await listCounterSales(session, "open")).length
    : 0;

  const stats = await inShop(session, async (tx) => {
    // Technicians count only their own jobs and appointments. Counts orders that
    // are approved, scheduled, in the bay, or finished and waiting to be paid or
    // closed. Quotes are tracked separately, on their own tab, so they don't
    // inflate this count.
    const [openOrders] = await tx<{ n: string }[]>`
      SELECT count(*) AS n FROM grip.work_orders w
      WHERE w.status IN ('approved', 'scheduled', 'in_progress', 'completed', 'paid') ${visibleOrders(tx, session)}`;
    const [lowStock] = await tx<{ n: string }[]>`
      SELECT count(*) AS n FROM grip.parts p
      JOIN grip.part_stock s ON s.part_id = p.id
      WHERE p.is_active AND p.is_stocked AND p.reorder_point > 0
        AND (s.qty_on_hand - s.qty_reserved) <= p.reorder_point`;
    const [openPOs] = await tx<{ n: string }[]>`
      SELECT count(*) AS n FROM grip.purchase_orders
      WHERE status IN ('ordered', 'partial')`;
    const [staff] = await tx<{ n: string }[]>`
      SELECT count(*) AS n FROM grip.employees WHERE is_active`;
    return {
      openOrders: Number(openOrders.n),
      lowStock: Number(lowStock.n),
      openPOs: Number(openPOs.n),
      staff: Number(staff.n),
    };
  });

  const deadlines = can(session.role, "workorders.view", session.extraRoles)
    ? await inShop(session, (tx) => deadlineRows(tx, session))
    : [];
  const count = (state: "overdue" | "soon") =>
    deadlines.filter((r) => dueState(r.due_on, r.today) === state).length;

  const tiles = [
    can(session.role, "workorders.view", session.extraRoles) && {
      label: "Overdue jobs", value: count("overdue"), href: "#deadlines",
    },
    can(session.role, "workorders.view", session.extraRoles) && {
      label: "Jobs due soon", value: count("soon"), href: "#deadlines",
    },
    can(session.role, "workorders.view", session.extraRoles) && {
      label: "Open work orders", value: stats.openOrders, href: "/app/orders",
    },
    can(session.role, "appointments.view", session.extraRoles) && {
      label: "Appointments today", value: todayAppts, href: "/app/schedule",
    },
    can(session.role, "inventory.view", session.extraRoles) && {
      label: "Parts at or below reorder point", value: stats.lowStock, href: "/app/parts?view=low",
    },
    can(session.role, "purchaseOrders.manage", session.extraRoles) && {
      label: "Purchase orders awaiting delivery", value: stats.openPOs, href: "/app/parts/orders",
    },
    can(session.role, "counterSales.create", session.extraRoles) && {
      label: "Open counter sales", value: openCounterSales, href: "/app/parts/sales?scope=open",
    },
    can(session.role, "staff.manage", session.extraRoles) && {
      label: "Active staff", value: stats.staff, href: "/app/admin",
    },
    timeOffWaiting > 0 && {
      label: "Time-off requests waiting for you", value: timeOffWaiting,
      href: can(session.role, "staff.manage", session.extraRoles) ? "/app/admin/timeoff" : "/app/time?tab=timeoff",
    },
  ].filter(Boolean) as { label: string; value: number; href: string }[];

  return (
    <div className="space-y-6">
      {denied && (
        <p role="alert" className="rounded-md bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Your {ROLE_LABELS[session.role].toLowerCase()} login doesn&apos;t have access to{" "}
          {denied}.
        </p>
      )}

      <div>
        <h1 className="text-2xl font-bold">Welcome, {session.fullName.split(" ")[0]}</h1>
        <p className="text-sm text-steel">{ROLE_LABELS[session.role]}</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {tiles.map((t) => (
          <Link
            key={t.label}
            href={t.href}
            className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-slate-300"
          >
            <div className="text-3xl font-bold tabular-nums">{t.value}</div>
            <div className="mt-1 text-sm text-steel">{t.label}</div>
          </Link>
        ))}
      </div>

      {can(session.role, "workorders.view", session.extraRoles) && (
        <>
          <LiveRefresh everyMs={30000} />
          <DeadlineList rows={deadlines} />
        </>
      )}
    </div>
  );
}

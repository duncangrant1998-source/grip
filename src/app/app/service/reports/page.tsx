import Link from "next/link";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth";
import { hasRole } from "@/lib/permissions";
import { advisorOrders, advisorStats, myJobs, techStats } from "@/lib/my-reports";
import { getScheduleContext } from "@/lib/schedule-queries";
import { reportRange } from "@/lib/report-range";
import { formatShort } from "@/lib/dates";
import { money } from "@/lib/format";
import { SectionShell } from "@/components/SectionShell";
import { ServiceNav } from "@/components/ServiceNav";
import { RangePicker } from "@/components/reports/RangePicker";
import { SortedTable } from "@/components/reports/SortedTable";
import { Tiles } from "@/components/reports/Tiles";

export const dynamic = "force-dynamic";

/** A service advisor's and a technician's own numbers. Nobody else's are ever read here. */
export default async function MyServiceReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const session = await requireSession();
  const isAdvisor = hasRole(session.role, "service_advisor", session.extraRoles);
  const isTech = hasRole(session.role, "technician", session.extraRoles);
  if (!isAdvisor && !isTech) redirect("/app?denied=reports");

  const ctx = await getScheduleContext(session);
  const range = reportRange(ctx.today, await searchParams);
  const { from, toExcl } = range;

  const [[advisor], orders, [tech], jobs] = await Promise.all([
    isAdvisor ? advisorStats(session, from, toExcl, session.userId) : [],
    isAdvisor ? advisorOrders(session, from, toExcl) : [],
    isTech ? techStats(session, from, toExcl, session.userId) : [],
    isTech ? myJobs(session, from, toExcl) : [],
  ]);

  return (
    <SectionShell nav={<ServiceNav role={session.role} extraRoles={session.extraRoles} active="reports" />}>
    <div className="space-y-6">
      <RangePicker title="My Reports" path="/app/service/reports" range={range} />

      {advisor && (
        <>
          {tech && <h2 className="text-lg font-bold">As Service Advisor</h2>}
          <Tiles
            tiles={[
              ["Hours sold", Number(advisor.hours_sold).toFixed(1), "on your completed orders, warranty not counted"],
              ["Appointments", advisor.appointments, `booked by you · ${advisor.no_shows} no-show${advisor.no_shows === 1 ? "" : "s"}`],
              ["Warranty items", advisor.warranty_items, "labour and part lines"],
              ["Orders completed", advisor.orders, `${advisor.quotes_written} written in this range`],
              ["Labour sales", money(advisor.labour_sales), "before tax"],
              ["Parts sales", money(advisor.parts_sales), "before tax"],
              ["Total sales", money(Number(advisor.labour_sales) + Number(advisor.parts_sales)), "before tax"],
              ["Average order", advisor.orders
                ? money((Number(advisor.labour_sales) + Number(advisor.parts_sales)) / advisor.orders) : "—"],
            ]}
          />
          <SortedTable
            title="Your Completed Orders"
            rows={orders}
            rowKey={(o) => o.id}
            href={(o) => `/app/orders/${o.id}`}
            empty="None of your orders were completed in this range."
            columns={[
              { label: "Order", value: (o) => o.number, cell: (o) => <Link href={`/app/orders/${o.id}`} className="font-medium hover:underline">#{o.number}</Link> },
              { label: "Completed", value: (o) => o.completed_on, cell: (o) => formatShort(o.completed_on) },
              { label: "Customer", value: (o) => o.customer_name },
              { label: "Hours sold", align: "right", value: (o) => Number(o.hours), cell: (o) => Number(o.hours).toFixed(1) },
              { label: "Total", align: "right", value: (o) => Number(o.total), cell: (o) => money(o.total) },
            ]}
          />
        </>
      )}

      {isTech && !tech && (
        <p className="text-sm text-steel">Your login is not linked to a staff record — ask an administrator.</p>
      )}

      {tech && (
        <>
          {advisor && <h2 className="text-lg font-bold">As Technician</h2>}
          <Tiles
            tiles={[
              ["Jobs worked", tech.jobs, `on ${tech.work_orders} work order${tech.work_orders === 1 ? "" : "s"}`],
              ["Average hours per job", tech.jobs ? (Number(tech.hours_charged) / tech.jobs).toFixed(2) : "—", "hours charged"],
              ["Hours charged", Number(tech.hours_charged).toFixed(1)],
              ["Warranty jobs", tech.warranty_jobs],
              ["Time on jobs", `${Number(tech.job_clock_hours).toFixed(1)} h`, "from your job clock"],
              ["Shift hours", `${Number(tech.shift_hours).toFixed(1)} h`, "from your time clock"],
              ["Hours charged vs shift", Number(tech.shift_hours) > 0
                ? `${((Number(tech.hours_charged) / Number(tech.shift_hours)) * 100).toFixed(0)}%` : "—"],
            ]}
          />
          <SortedTable
            title="Your Jobs"
            blurb="Jobs on work orders completed in this range."
            rows={jobs}
            rowKey={(j) => j.id}
            href={(j) => `/app/orders/${j.work_order_id}`}
            empty="No completed jobs in this range."
            columns={[
              { label: "Order", value: (j) => j.number, cell: (j) => <Link href={`/app/orders/${j.work_order_id}`} className="font-medium hover:underline">#{j.number}</Link> },
              { label: "Completed", value: (j) => j.completed_on, cell: (j) => formatShort(j.completed_on) },
              { label: "Service", value: (j) => j.description },
              { label: "Hours charged", align: "right", value: (j) => Number(j.hours), cell: (j) => Number(j.hours).toFixed(2) },
              { label: "Warranty", value: (j) => (j.is_warranty ? "Yes" : "No") },
            ]}
          />
        </>
      )}
    </div>
    </SectionShell>
  );
}

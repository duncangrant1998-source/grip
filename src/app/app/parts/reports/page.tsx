import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth";
import { hasRole } from "@/lib/permissions";
import { myPartsSold, partsStats } from "@/lib/my-reports";
import { getScheduleContext } from "@/lib/schedule-queries";
import { reportRange } from "@/lib/report-range";
import { money } from "@/lib/format";
import { RangePicker } from "@/components/reports/RangePicker";
import { SortedTable } from "@/components/reports/SortedTable";
import { Tiles } from "@/components/reports/Tiles";

export const dynamic = "force-dynamic";

/** A parts advisor's own numbers. */
export default async function MyPartsReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const session = await requireSession();
  if (!hasRole(session.role, "parts_advisor", session.extraRoles)) redirect("/app?denied=reports");

  const ctx = await getScheduleContext(session);
  const range = reportRange(ctx.today, await searchParams);
  const [[s], parts] = await Promise.all([
    partsStats(session, range.from, range.toExcl, session.userId),
    myPartsSold(session, range.from, range.toExcl),
  ]);
  const profit = Number(s.sales) - Number(s.cost);
  const margin = (sales: number, gain: number) => (sales > 0 ? `${((gain / sales) * 100).toFixed(1)}%` : "—");

  return (
    <div className="space-y-6">
      <RangePicker title="My Reports" path="/app/parts/reports" range={range} />
      <Tiles
        tiles={[
          ["Parts sold", s.parts_sold, "parts you added, on completed orders and sales"],
          ["Sales", money(s.sales), "before tax"],
          ["Profit", money(profit), `after ${money(s.cost)} cost`],
          ["Margin", margin(Number(s.sales), profit)],
          ["Work orders", s.work_orders, "with parts from you"],
          ["Counter sales", s.counter_sales],
          ["Warranty parts", s.warranty_parts, "charged at nothing"],
        ]}
      />
      <SortedTable
        title="Parts You Sold"
        rows={parts}
        rowKey={(p) => p.part_id}
        href={(p) => `/app/parts/${p.part_id}`}
        empty="No parts sold in this range."
        columns={[
          { label: "SKU", value: (p) => p.sku },
          { label: "Part", value: (p) => p.description },
          { label: "Qty", align: "right", value: (p) => p.qty },
          { label: "Sales", align: "right", value: (p) => Number(p.sales), cell: (p) => money(p.sales) },
          { label: "Cost", align: "right", value: (p) => Number(p.cost), cell: (p) => money(p.cost) },
          { label: "Profit", align: "right", value: (p) => Number(p.sales) - Number(p.cost), cell: (p) => money(Number(p.sales) - Number(p.cost)) },
        ]}
      />
    </div>
  );
}

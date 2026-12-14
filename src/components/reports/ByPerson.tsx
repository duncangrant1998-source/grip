import type { AdvisorStats, PartsStats, TechStats } from "@/lib/my-reports";
import { money } from "@/lib/format";
import { SortedTable } from "./SortedTable";

/** The main report's view of what each person did: the same numbers they see on their own tab. */
export function ByPerson({
  advisors, parts, techs,
}: {
  advisors: AdvisorStats[];
  parts: PartsStats[];
  techs: TechStats[];
}) {
  return (
    <>
      <SortedTable
        title="Service Advisors"
        rows={advisors}
        rowKey={(a) => a.user_id}
        empty="No service advisors yet."
        columns={[
          { label: "Name", value: (a) => a.full_name },
          { label: "Orders", align: "right", value: (a) => a.orders },
          { label: "Hours sold", align: "right", value: (a) => Number(a.hours_sold), cell: (a) => Number(a.hours_sold).toFixed(1) },
          { label: "Labour", align: "right", value: (a) => Number(a.labour_sales), cell: (a) => money(a.labour_sales) },
          { label: "Parts", align: "right", value: (a) => Number(a.parts_sales), cell: (a) => money(a.parts_sales) },
          { label: "Appointments", align: "right", value: (a) => a.appointments },
          { label: "Warranty items", align: "right", value: (a) => a.warranty_items },
        ]}
      />
      <SortedTable
        title="Parts Advisors"
        rows={parts}
        rowKey={(p) => p.user_id}
        empty="No parts advisors yet."
        columns={[
          { label: "Name", value: (p) => p.full_name },
          { label: "Parts sold", align: "right", value: (p) => p.parts_sold },
          { label: "Sales", align: "right", value: (p) => Number(p.sales), cell: (p) => money(p.sales) },
          { label: "Profit", align: "right", value: (p) => Number(p.sales) - Number(p.cost), cell: (p) => money(Number(p.sales) - Number(p.cost)) },
          { label: "Counter sales", align: "right", value: (p) => p.counter_sales },
          { label: "Warranty parts", align: "right", value: (p) => p.warranty_parts },
        ]}
      />
      <SortedTable
        title="Technician Jobs"
        rows={techs}
        rowKey={(t) => t.full_name + (t.user_id ?? "")}
        empty="No technicians yet."
        columns={[
          { label: "Name", value: (t) => t.full_name },
          { label: "Jobs", align: "right", value: (t) => t.jobs },
          { label: "Work orders", align: "right", value: (t) => t.work_orders },
          { label: "Hours charged", align: "right", value: (t) => Number(t.hours_charged), cell: (t) => Number(t.hours_charged).toFixed(1) },
          { label: "Average per job", align: "right", value: (t) => (t.jobs ? Number(t.hours_charged) / t.jobs : null), cell: (t) => (t.jobs ? (Number(t.hours_charged) / t.jobs).toFixed(2) : "—") },
          { label: "Warranty jobs", align: "right", value: (t) => t.warranty_jobs },
        ]}
      />
    </>
  );
}

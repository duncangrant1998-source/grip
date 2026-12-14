import { can, hasRole, type Role } from "@/lib/permissions";
import { SideNavList } from "@/components/SideNavList";

import type { OrderScope } from "@/lib/queries";

export type ServiceTab = "schedule" | OrderScope | "shortcuts" | "reports";

/** Every stage has its own tab; "All Orders" is the only list that mixes them. */
const ORDER_TABS: { key: OrderScope; label: string }[] = [
  { key: "quotes", label: "Quotes" },
  { key: "approved", label: "Approved" },
  { key: "scheduled", label: "Scheduled" },
  { key: "in_progress", label: "In Progress" },
  { key: "completed", label: "Completed" },
  { key: "paid", label: "Paid" },
  { key: "closed", label: "Closed" },
  { key: "cancelled", label: "Cancelled" },
  { key: "all", label: "All Orders" },
];

/** The service department's tabs. Server component: the active tab is passed in. */
export function ServiceNav({
  role,
  extraRoles = [],
  active,
}: {
  role: Role;
  extraRoles?: readonly Role[];
  active: ServiceTab;
}) {
  const tabs: { key: ServiceTab; href: string; label: string }[] = [];
  if (can(role, "appointments.view", extraRoles)) tabs.push({ key: "schedule", href: "/app/schedule", label: "Schedule" });
  if (can(role, "workorders.view", extraRoles)) {
    for (const t of ORDER_TABS) tabs.push({ key: t.key, href: `/app/orders?scope=${t.key}`, label: t.label });
  }
  if (can(role, "shortcuts.manage", extraRoles)) tabs.push({ key: "shortcuts", href: "/app/shortcuts", label: "Shortcuts" });
  // Their own numbers. The shop-wide report is under Administration.
  if (hasRole(role, "service_advisor", extraRoles) || hasRole(role, "technician", extraRoles)) {
    tabs.push({ key: "reports", href: "/app/service/reports", label: "Reports" });
  }

  return (
    <SideNavList
      items={tabs.map((t) => ({ href: t.href, label: t.label, active: active === t.key }))}
    />
  );
}

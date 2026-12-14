"use client";

import { usePathname } from "next/navigation";
import { SideNavList } from "@/components/SideNavList";

const TABS = [
  { href: "/app/parts/incoming", label: "Incoming Work Orders" },
  { href: "/app/parts/open", label: "Open Work Orders" },
  { href: "/app/parts/sales", label: "Counter Sales" },
  { href: "/app/parts", label: "Inventory", exact: true },
  { href: "/app/parts/suppliers", label: "Suppliers" },
  { href: "/app/parts/reorder", label: "Re-Order" },
  { href: "/app/parts/orders", label: "Purchase Orders" },
];

export function PartsNav({ showReports }: { showReports: boolean }) {
  const path = usePathname();
  const tabs = showReports ? [...TABS, { href: "/app/parts/reports", label: "Reports" }] : TABS;

  return (
    <SideNavList
      items={tabs.map((t) => ({
        href: t.href,
        label: t.label,
        active: t.exact
          ? path === t.href || /^\/app\/parts\/[0-9a-f-]{36}/.test(path)
          : path.startsWith(t.href),
      }))}
    />
  );
}

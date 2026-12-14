"use client";

import { usePathname } from "next/navigation";
import { SideNavList } from "@/components/SideNavList";

const TABS = [
  { href: "/app/parts/incoming", label: "Incoming Work Orders" },
  { href: "/app/parts/open", label: "Open Work Orders" },
  { href: "/app/parts/orders", label: "Purchase Orders" },
  { href: "/app/parts", label: "Inventory", exact: true },
  { href: "/app/parts/suppliers", label: "Suppliers" },
  { href: "/app/parts/reorder", label: "Re-Order" },
  { href: "/app/parts/sales", label: "Counter Sales" },
];

export function PartsNav() {
  const path = usePathname();

  return (
    <SideNavList
      items={TABS.map((t) => ({
        href: t.href,
        label: t.label,
        active: t.exact
          ? path === t.href || /^\/app\/parts\/[0-9a-f-]{36}/.test(path)
          : path.startsWith(t.href),
      }))}
    />
  );
}

"use client";

import { usePathname } from "next/navigation";
import { SideNavList } from "@/components/SideNavList";

const TABS = [
  { href: "/app/shop", label: "Details", exact: true },
  { href: "/app/shop/bays", label: "Bays" },
  { href: "/app/shop/hours", label: "Time Zone / Hours" },
  { href: "/app/shop/documents", label: "Quotes and invoices" },
  { href: "/app/shop/pricing", label: "Rates" },
  { href: "/app/shop/addons", label: "Add-ons" },
];

export function ShopNav() {
  const path = usePathname();

  return (
    <SideNavList
      items={TABS.map((t) => ({
        href: t.href,
        label: t.label,
        active: t.exact ? path === t.href : path.startsWith(t.href),
      }))}
    />
  );
}

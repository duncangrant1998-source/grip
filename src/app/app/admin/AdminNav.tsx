"use client";

import { usePathname } from "next/navigation";
import { SideNavList } from "@/components/SideNavList";

const TABS = [
  { href: "/app/admin", label: "Overview", exact: true },
  { href: "/app/admin/staff", label: "Staff" },
  { href: "/app/admin/pay", label: "Pay" },
  { href: "/app/admin/payroll", label: "Payroll costs" },
  { href: "/app/admin/shifts", label: "Shifts" },
  { href: "/app/admin/timesheets", label: "Timesheets" },
  { href: "/app/admin/timeoff", label: "Time off" },
  { href: "/app/admin/warranty", label: "Warranty" },
  { href: "/app/admin/overhead", label: "Overhead" },
  { href: "/app/admin/reports", label: "Reports" },
];

export function AdminNav({ isAdmin, showReports }: { isAdmin: boolean; showReports: boolean }) {
  const path = usePathname();
  const tabs = TABS.filter((t) => (t.href === "/app/admin/reports" ? showReports : isAdmin));

  return (
    <SideNavList
      items={tabs.map((t) => ({
        href: t.href,
        label: t.label,
        active: t.exact ? path === t.href : path === t.href || path.startsWith(`${t.href}/`),
      }))}
    />
  );
}

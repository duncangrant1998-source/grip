"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { navActive } from "@/components/ui";
import { isNavActive } from "@/lib/nav";

/** The public site's header links. Client-side so the current page can be shaded. */
export function SiteNavLinks({ links }: { links: { href: string; label: string }[] }) {
  const pathname = usePathname();

  return links.map((link) => {
    const active = isNavActive(link.href, pathname);
    return (
      <Link
        key={link.href}
        href={link.href}
        aria-current={active ? "page" : undefined}
        className={`hidden rounded-full px-3.5 py-2 font-medium transition sm:inline ${
          active ? navActive : "hover:bg-slate-100 hover:text-navy"
        }`}
      >
        {link.label}
      </Link>
    );
  });
}

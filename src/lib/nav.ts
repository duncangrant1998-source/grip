/**
 * Which top-bar tab owns the page you're on. A tab stays lit for everything
 * underneath it, including sections that live at their own URL — Service's
 * side menu leads to the schedule, the work order lists and shortcuts.
 */
const ALSO_OWNS: Record<string, string[]> = {
  "/app/service": ["/app/schedule", "/app/orders", "/app/shortcuts"],
  // Roles without the Service tab get "Work orders" instead.
  "/app/orders": ["/app/schedule"],
};

export function isNavActive(href: string, pathname: string): boolean {
  // Dashboard is the root of every portal URL, so only an exact match counts.
  if (href === "/app") return pathname === href;
  return [href, ...(ALSO_OWNS[href] ?? [])].some((root) => pathname === root || pathname.startsWith(`${root}/`));
}

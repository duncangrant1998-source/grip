import Link from "next/link";
import type { Bay } from "@/lib/schedule-queries";
import { navActive } from "@/components/ui";

/** All bays, or just one. */
export function BayFilter({
  bays, selected, href, onSelect,
}: {
  bays: Bay[];
  selected?: string;
  /** Either links (a server page) or a click handler (beside a form). */
  href?: (bayId?: string) => string;
  onSelect?: (bayId?: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1 text-sm" role="group" aria-label="Show bays">
      {[{ id: undefined, name: "All Bays" }, ...bays].map((b) => {
        const on = selected === b.id;
        const cls = `rounded-md px-3 py-1.5 font-medium ${on ? navActive : "text-steel hover:text-ink"}`;
        return href ? (
          <Link key={b.id ?? "all"} href={href(b.id)} className={cls} aria-current={on || undefined}>{b.name}</Link>
        ) : (
          <button key={b.id ?? "all"} type="button" className={cls} aria-pressed={on} onClick={() => onSelect?.(b.id)}>
            {b.name}
          </button>
        );
      })}
    </div>
  );
}

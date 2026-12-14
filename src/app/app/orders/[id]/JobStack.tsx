"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { btnGhost, input } from "@/components/ui";
import { money } from "@/lib/format";

/**
 * The jobs on a work order, one line each. Clicking a job's header opens its
 * labour and parts; clicking it again puts them away. Which jobs are open is
 * remembered for this order in this tab, so searching for a part (which
 * reloads the page) doesn't close everything.
 *
 * A closed job stays mounted, only hidden, so nothing typed in it is lost.
 */

export type Job = {
  id: string;
  title: string;
  tech: string;
  partCount: number;
  labour: number;
  parts: number;
  /** Short flags shown on the closed line: warranty, backorder. */
  flags: { text: string; tone: "green" | "amber" }[];
  content: ReactNode;
};

const SORTS = {
  added: "Order Added",
  title: "Service Name",
  tech: "Technician",
  partCount: "Number Of Parts",
  labour: "Labour Amount",
  parts: "Parts Amount",
  total: "Service Total",
} as const;
type Sort = keyof typeof SORTS;

const TONES = { green: "bg-emerald-50 text-emerald-700", amber: "bg-amber-50 text-amber-800" };

export function JobStack({
  orderId, jobs, loose, openJob,
}: {
  orderId: string;
  jobs: Job[];
  /** Parts that aren't on any job. Always listed last. */
  loose: Job | null;
  /** A job the address asks for, e.g. the one a part search was run in. */
  openJob?: string;
}) {
  const key = `grip.openJobs.${orderId}`;
  const [open, setOpen] = useState<Set<string>>(() => new Set(openJob ? [openJob] : []));
  const [sort, setSort] = useState<Sort>("added");
  const [desc, setDesc] = useState(false);
  const restored = useRef(false);
  const known = useRef<Set<string>>(new Set(jobs.map((j) => j.id)));

  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(key) ?? "[]") as string[];
      setOpen((cur) => new Set([...saved, ...cur]));
    } catch {
      // Storage can be unavailable; the jobs just start closed.
    }
    restored.current = true;
  }, [key]);

  useEffect(() => {
    if (!restored.current) return;
    try {
      sessionStorage.setItem(key, JSON.stringify([...open]));
    } catch {
      // As above.
    }
  }, [key, open]);

  // A job that was just added opens by itself, ready for its parts.
  const ids = jobs.map((j) => j.id).join();
  useEffect(() => {
    const fresh = jobs.filter((j) => !known.current.has(j.id)).map((j) => j.id);
    known.current = new Set(jobs.map((j) => j.id));
    if (fresh.length) setOpen((cur) => new Set([...cur, ...fresh]));
    // Only the set of ids matters, not each render's new array.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids]);

  const value = (j: Job) => (sort === "total" ? j.labour + j.parts : sort === "added" ? 0 : j[sort]);
  const sorted = sort === "added" ? [...jobs] : [...jobs].sort((a, b) => {
    const x = value(a), y = value(b);
    return typeof x === "string" ? x.localeCompare(y as string) : x - (y as number);
  });
  if (desc) sorted.reverse();
  const all = loose ? [...sorted, loose] : sorted;
  const allOpen = all.length > 0 && all.every((j) => open.has(j.id));

  const toggle = (id: string) =>
    setOpen((cur) => {
      const next = new Set(cur);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <>
      {all.length > 1 && (
        <div className="flex flex-wrap items-center justify-end gap-2 border-b border-slate-100 px-5 py-2">
          <label className="flex items-center gap-1.5 text-xs text-steel">
            Sort By
            <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} className={`${input} px-2 py-1 text-xs`}>
              {Object.entries(SORTS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <button type="button" className={btnGhost} onClick={() => setDesc(!desc)}>
            {desc ? "Descending ↓" : "Ascending ↑"}
          </button>
          <button type="button" className={btnGhost} onClick={() => setOpen(new Set(allOpen ? [] : all.map((j) => j.id)))}>
            {allOpen ? "Collapse All" : "Expand All"}
          </button>
        </div>
      )}

      <ul className="divide-y divide-slate-200">
        {all.map((j) => {
          const isOpen = open.has(j.id);
          const isLoose = j.id === loose?.id;
          return (
            <li key={j.id} id={`job-${j.id}`} className="scroll-mt-4">
              <button
                type="button" onClick={() => toggle(j.id)} aria-expanded={isOpen} aria-controls={`job-body-${j.id}`}
                className={`flex w-full items-center gap-3 px-5 py-3 text-left hover:bg-slate-50 ${isOpen ? "bg-slate-50" : ""}`}
              >
                <span aria-hidden className={`text-steel transition-transform ${isOpen ? "rotate-90" : ""}`}>▸</span>
                <span className="min-w-0 flex-1 break-words">
                  <span className="font-semibold">{j.title}</span>
                  {j.flags.map((f) => (
                    <span key={f.text} className={`ml-2 whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-medium ${TONES[f.tone]}`}>
                      {f.text}
                    </span>
                  ))}
                </span>
                <span className="hidden shrink-0 text-xs text-steel sm:block">
                  {[!isLoose && (j.tech || "Unassigned"), `${j.partCount} ${j.partCount === 1 ? "part" : "parts"}`]
                    .filter(Boolean).join(" · ")}
                </span>
                <span className="w-24 shrink-0 text-right font-semibold tabular-nums">{money(j.labour + j.parts)}</span>
              </button>
              <div id={`job-body-${j.id}`} hidden={!isOpen} className="border-t border-slate-100">
                {j.content}
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}

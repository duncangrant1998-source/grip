// Sorting helpers shared by the list components and the pages that feed them.
// Kept out of the client components so server pages can call ts() and num().

/** A value a column can be sorted by. Empty values (null, undefined, "") always sort last. */
export type SortValue = string | number | null | undefined;
export type SortValues = Record<string, SortValue>;

export type Sort = { key: string; dir: "asc" | "desc" } | null;

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const isEmpty = (v: SortValue) => v === null || v === undefined || v === "" || (typeof v === "number" && Number.isNaN(v));

/** Turn a date, ISO string or Postgres timestamp into a number that sorts chronologically. */
export function ts(v: string | Date | null | undefined): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = new Date(v).getTime();
  return Number.isNaN(n) ? null : n;
}
/** Turn a Postgres numeric (which arrives as a string) into a number. */
export function num(v: string | number | null | undefined): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isNaN(n) ? null : n;
}

/** Work order stages in the order a job moves through them, so a Status column sorts by progress, not alphabetically. */
const STAGES = ["quote", "approved", "scheduled", "in_progress", "completed", "paid", "closed", "cancelled"];
export const stageRank = (status: string | null | undefined): number | null => {
  const i = STAGES.indexOf(status ?? "");
  return i === -1 ? null : i;
};

/** Row order after sorting: indices into the original list. Ties keep the original order. */
export function sortedOrder(values: SortValues[] | undefined, count: number, sort: Sort): number[] {
  const order = Array.from({ length: count }, (_, i) => i);
  if (!sort || !values) return order;
  const { key, dir } = sort;
  const sign = dir === "asc" ? 1 : -1;
  return order.sort((a, b) => {
    const va = values[a]?.[key];
    const vb = values[b]?.[key];
    const ea = isEmpty(va);
    const eb = isEmpty(vb);
    if (ea || eb) return ea && eb ? a - b : ea ? 1 : -1; // empties last, either direction
    let c: number;
    if (typeof va === "number" && typeof vb === "number") c = va - vb;
    else c = collator.compare(String(va), String(vb));
    return c === 0 ? a - b : c * sign;
  });
}

/** Click cycle for a heading: ascending, then descending, then back to the list's own order. */
export function nextSort(current: Sort, key: string): Sort {
  if (!current || current.key !== key) return { key, dir: "asc" };
  return current.dir === "asc" ? { key, dir: "desc" } : null;
}


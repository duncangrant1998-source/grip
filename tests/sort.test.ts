import { describe, expect, it } from "vitest";
import { nextSort, num, sortedOrder, stageRank, ts, type SortValues } from "@/lib/sort";

const vals = (key: string, xs: (string | number | null)[]): SortValues[] => xs.map((v) => ({ [key]: v }));
const pick = <T,>(xs: T[], order: number[]) => order.map((i) => xs[i]);

describe("sortedOrder", () => {
  it("keeps the list's own order when no sort is chosen", () => {
    expect(sortedOrder(vals("a", [3, 1, 2]), 3, null)).toEqual([0, 1, 2]);
  });

  it("sorts numbers numerically, not as text", () => {
    const xs = [10, 9, 100, 1];
    const o = sortedOrder(vals("n", xs), 4, { key: "n", dir: "asc" });
    expect(pick(xs, o)).toEqual([1, 9, 10, 100]);
    const d = sortedOrder(vals("n", xs), 4, { key: "n", dir: "desc" });
    expect(pick(xs, d)).toEqual([100, 10, 9, 1]);
  });

  it("sorts text without regard to case and with numbers in natural order", () => {
    const xs = ["bay 10", "Bay 2", "apple", "Bay 1"];
    const o = sortedOrder(vals("s", xs), 4, { key: "s", dir: "asc" });
    expect(pick(xs, o)).toEqual(["apple", "Bay 1", "Bay 2", "bay 10"]);
  });

  it("always puts empty values last, whichever way it sorts", () => {
    const xs = [null, 5, "", 2, undefined as unknown as null];
    const asc = sortedOrder(vals("n", xs), 5, { key: "n", dir: "asc" });
    expect(pick(xs, asc).slice(0, 2)).toEqual([2, 5]);
    const desc = sortedOrder(vals("n", xs), 5, { key: "n", dir: "desc" });
    expect(pick(xs, desc).slice(0, 2)).toEqual([5, 2]);
  });

  it("keeps ties in their original order", () => {
    const rows: SortValues[] = [
      { k: 1, id: "a" }, { k: 0, id: "b" }, { k: 1, id: "c" }, { k: 0, id: "d" },
    ];
    expect(sortedOrder(rows, 4, { key: "k", dir: "asc" })).toEqual([1, 3, 0, 2]);
    expect(sortedOrder(rows, 4, { key: "k", dir: "desc" })).toEqual([0, 2, 1, 3]);
  });

  it("handles a missing sort-values list", () => {
    expect(sortedOrder(undefined, 3, { key: "a", dir: "asc" })).toEqual([0, 1, 2]);
  });
});

describe("nextSort", () => {
  it("cycles ascending, descending, then back to the default order", () => {
    const a = nextSort(null, "x");
    expect(a).toEqual({ key: "x", dir: "asc" });
    const b = nextSort(a, "x");
    expect(b).toEqual({ key: "x", dir: "desc" });
    expect(nextSort(b, "x")).toBeNull();
  });

  it("starts ascending when a different column is clicked", () => {
    expect(nextSort({ key: "x", dir: "desc" }, "y")).toEqual({ key: "y", dir: "asc" });
  });
});

describe("value helpers", () => {
  it("turns dates into sortable numbers, and bad or empty ones into null", () => {
    expect(ts("2026-12-09T10:00:00Z")).toBe(Date.parse("2026-12-09T10:00:00Z"));
    expect(ts(new Date(5))).toBe(5);
    expect(ts(null)).toBeNull();
    expect(ts("not a date")).toBeNull();
  });

  it("turns Postgres numerics into numbers", () => {
    expect(num("12.50")).toBe(12.5);
    expect(num(3)).toBe(3);
    expect(num(null)).toBeNull();
    expect(num("")).toBeNull();
  });

  it("ranks work order stages by progress, not alphabetically", () => {
    expect(stageRank("quote")).toBeLessThan(stageRank("approved")!);
    expect(stageRank("paid")).toBeLessThan(stageRank("closed")!);
    expect(stageRank("cancelled")).toBe(7);
    expect(stageRank("nonsense")).toBeNull();
  });
});

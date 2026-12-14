import { card } from "@/components/ui";

/** Headline numbers: label, value and an optional line under it. */
export function Tiles({ tiles }: { tiles: [string, string | number, string?][] }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {tiles.map(([label, value, sub]) => (
        <div key={label} className={`${card} p-5`}>
          <div className="text-xs text-steel">{label}</div>
          <div className="mt-1 text-2xl font-bold tabular-nums">{value}</div>
          {sub && <div className="mt-0.5 text-xs text-steel">{sub}</div>}
        </div>
      ))}
    </div>
  );
}

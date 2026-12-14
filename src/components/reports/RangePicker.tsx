import Link from "next/link";
import { btn, btnGhost, input, label } from "@/components/ui";
import { formatShort } from "@/lib/dates";
import type { reportRange } from "@/lib/report-range";

/** Heading, preset buttons and from/to form shared by the personal reports. */
export function RangePicker({
  title, path, range,
}: {
  title: string;
  path: string;
  range: ReturnType<typeof reportRange>;
}) {
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{title}</h1>
          <p className="text-sm text-steel">{formatShort(range.from)} – {formatShort(range.toIncl)}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {range.presets.map(([l, f, t]) => (
            <Link key={l} href={`${path}?from=${f}&to=${t}`} className={btnGhost}>{l}</Link>
          ))}
        </div>
      </div>
      <form className="flex flex-wrap items-end gap-3">
        <div>
          <label className={label} htmlFor="from">From</label>
          <input id="from" type="date" name="from" defaultValue={range.from} className={input} />
        </div>
        <div>
          <label className={label} htmlFor="to">To</label>
          <input id="to" type="date" name="to" defaultValue={range.toIncl} className={input} />
        </div>
        <button className={btn}>Show</button>
      </form>
    </>
  );
}

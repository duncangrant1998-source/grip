// Shared Tailwind class strings, so forms and buttons look the same everywhere.

export const input =
  "rounded-md border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-shop focus:ring-2 focus:ring-shop/20 disabled:opacity-60";

/** Every button is one size. The variants below differ only in colour. */
const btnSize = "capitalize rounded-md border px-3.5 py-2 text-sm font-semibold transition disabled:opacity-60";

export const btn = `${btnSize} border-ink bg-ink text-white hover:bg-ink-hover`;

export const btnGhost = `${btnSize} border-slate-300 bg-white hover:bg-slate-50`;

export const btnDanger = `${btnSize} border-red-200 bg-white text-red-700 hover:bg-red-50`;

export const card = "rounded-xl border border-slate-200 bg-white shadow-sm";

export const label = "mb-1 block text-xs font-medium text-steel";

export const STATUS_STYLES: Record<string, string> = {
  quote: "bg-slate-100 text-slate-700",
  approved: "bg-blue-50 text-blue-700",
  scheduled: "bg-sky-50 text-sky-700",
  in_progress: "bg-amber-50 text-amber-800",
  completed: "bg-violet-50 text-violet-700",
  paid: "bg-emerald-50 text-emerald-700",
  closed: "bg-emerald-100 text-emerald-800",
  cancelled: "bg-red-50 text-red-700",
};

/** The selected item in any top bar, side menu or tab row. */
export const navActive = "bg-shop-tint text-shop";

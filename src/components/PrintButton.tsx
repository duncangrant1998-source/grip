"use client";

export function PrintButton() {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="capitalize rounded-md bg-ink px-4 py-2 text-sm font-semibold text-white hover:bg-ink-hover"
    >
      Print / Save as PDF
    </button>
  );
}

"use client";

import { usePathname, useRouter } from "next/navigation";
import { useRef } from "react";

/**
 * Ties the calendar to the booking form beside it. Clicking an open slot puts the
 * job there and saves at once, keeping the length, technician and concern on the
 * form. Changing the form's date moves the calendar.
 */
export function CalendarPicker({
  view, className, children,
}: {
  view: string;
  className?: string;
  children: React.ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const path = usePathname();

  const set = (name: string, value: string) => {
    const field = root.current?.querySelector<HTMLInputElement | HTMLSelectElement>(`form [name="${name}"]`);
    if (field) field.value = value;
  };

  return (
    <div
      ref={root}
      className={className}
      onClickCapture={(e) => {
        const link = (e.target as HTMLElement).closest("a");
        // Ctrl or Shift click still opens the link the ordinary way.
        if (!link || e.ctrlKey || e.metaKey || e.shiftKey) return;
        const url = new URL(link.href);
        if (url.pathname !== path) return;
        const date = url.searchParams.get("date");
        const time = url.searchParams.get("time");
        const bay = url.searchParams.get("bay");
        if (date) set("date", date);
        if (time) set("time", time);
        if (bay) set("bay_id", bay === "none" ? "" : bay);
        if (!time) return;
        // An open slot: save it rather than just following the link.
        e.preventDefault();
        set("stay", view);
        root.current?.querySelector("form")?.requestSubmit();
        set("stay", ""); // the form has been read; Save goes back to the work order
      }}
      onChange={(e) => {
        const field = e.target as HTMLInputElement;
        // A date being typed passes through years like 0002 on its way.
        if (field.name === "date" && field.value >= "2000") {
          router.replace(`${path}?view=${view}&date=${field.value}`, { scroll: false });
        }
      }}
    >
      {children}
    </div>
  );
}

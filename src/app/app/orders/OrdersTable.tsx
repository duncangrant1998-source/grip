"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActionForm } from "@/components/ActionForm";
import { ClickRow } from "@/components/ClickRow";
import { StatusBadge } from "@/components/StatusBadge";
import { btn, btnGhost, card } from "@/components/ui";
import { dateTime, money } from "@/lib/format";
import { bulkTransition, transition } from "./actions";

export type OrderRow = {
  id: string;
  number: number;
  customer_name: string;
  vehicle: string;
  concern: string | null;
  status: string;
  total: string | number;
  updated_at: string;
  /** The one-click next stage for this row, or null when this person can't move it. */
  next: { to: string; label: string } | null;
};

/**
 * The order list with a checkbox on every row that can be moved on, a Select All
 * control, and a bar to move everything selected to its next stage in one go.
 * Selected orders are grouped by the stage they'd move to, so on the All Orders
 * list a mixed selection gets one button per group.
 */
export function OrdersTable({ rows, emptyText }: { rows: OrderRow[]; emptyText: string }) {
  const selectable = useMemo(() => rows.filter((r) => r.next), [rows]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const headRef = useRef<HTMLInputElement>(null);

  // The list refreshes itself; forget selections for orders that have moved on.
  useEffect(() => {
    setSelected((prev) => {
      const live = new Set(selectable.map((r) => r.id));
      const next = new Set([...prev].filter((id) => live.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [selectable]);

  const allSelected = selectable.length > 0 && selected.size === selectable.length;
  const someSelected = selected.size > 0 && !allSelected;
  useEffect(() => {
    if (headRef.current) headRef.current.indeterminate = someSelected;
  }, [someSelected]);

  const toggle = (id: string) =>
    setSelected((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(selectable.map((r) => r.id)));

  // Selected orders, grouped by the stage they would move to.
  const groups = useMemo(() => {
    const g = new Map<string, { label: string; to: string; ids: string[] }>();
    for (const r of selectable) {
      if (!r.next || !selected.has(r.id)) continue;
      const entry = g.get(r.next.to) ?? { label: r.next.label, to: r.next.to, ids: [] };
      entry.ids.push(r.id);
      g.set(r.next.to, entry);
    }
    return [...g.values()];
  }, [selectable, selected]);

  const showChecks = selectable.length > 0;
  const cols = showChecks ? 9 : 8;

  return (
    <div className="space-y-3">
      {showChecks && (
        <div className="flex flex-wrap items-start gap-3">
          <button type="button" className={btnGhost} onClick={toggleAll}>
            {allSelected ? "Clear Selection" : "Select All"}
          </button>
          {selected.size > 0 && (
            <>
              <span className="py-1.5 text-sm text-steel">{selected.size} selected</span>
              {groups.map((g) => (
                <ActionForm key={g.to} action={bulkTransition} className="inline-block">
                  {g.ids.map((id) => <input key={id} type="hidden" name="work_order_id" value={id} />)}
                  <input type="hidden" name="to" value={g.to} />
                  <button className={btn}>{g.label} ({g.ids.length})</button>
                </ActionForm>
              ))}
            </>
          )}
        </div>
      )}

      <div className={`${card} overflow-x-auto`}>
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-steel">
            <tr>
              {showChecks && (
                <th className="w-10 px-4 py-3">
                  <input
                    ref={headRef} type="checkbox" aria-label="Select all orders"
                    checked={allSelected} onChange={toggleAll}
                    className="h-4 w-4 cursor-pointer"
                  />
                </th>
              )}
              <th className="px-4 py-3">Order</th>
              <th className="px-4 py-3">Customer</th>
              <th className="px-4 py-3">Vehicle</th>
              <th className="px-4 py-3">Concern</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Total</th>
              <th className="px-4 py-3 text-right">Updated</th>
              <th className="px-4 py-3 text-right">Move to next stage</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((o) => (
              <ClickRow key={o.id} href={`/app/orders/${o.id}`}>
                {showChecks && (
                  <td className="px-4 py-3">
                    {o.next && (
                      <input
                        type="checkbox" aria-label={`Select order ${o.number}`}
                        checked={selected.has(o.id)} onChange={() => toggle(o.id)}
                        className="h-4 w-4 cursor-pointer"
                      />
                    )}
                  </td>
                )}
                <td className="px-4 py-3 font-medium">
                  <Link href={`/app/orders/${o.id}`} className="hover:underline">#{o.number}</Link>
                </td>
                <td className="px-4 py-3">{o.customer_name}</td>
                <td className="px-4 py-3 text-steel">{o.vehicle}</td>
                <td className="max-w-md truncate px-4 py-3 text-steel">{o.concern}</td>
                <td className="px-4 py-3"><StatusBadge status={o.status} /></td>
                <td className="px-4 py-3 text-right tabular-nums">{money(o.total)}</td>
                <td className="px-4 py-3 text-right text-xs text-steel">{dateTime(o.updated_at)}</td>
                <td className="px-4 py-3 text-right">
                  {o.next && (
                    <ActionForm action={transition} className="inline-block">
                      <input type="hidden" name="work_order_id" value={o.id} />
                      <input type="hidden" name="to" value={o.next.to} />
                      <button className={btnGhost}>{o.next.label}</button>
                    </ActionForm>
                  )}
                </td>
              </ClickRow>
            ))}
            {rows.length === 0 && (
              <tr><td colSpan={cols} className="px-4 py-10 text-center text-steel">{emptyText}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

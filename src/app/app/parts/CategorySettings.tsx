import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { ConfirmButton } from "@/components/ConfirmButton";
import { btn, btnGhost, card, input } from "@/components/ui";
import type { ManagedCategory } from "@/lib/parts-queries";
import { addCategory, removeCategory, renameCategory } from "./category-actions";

export type CategorySort = "name" | "parts";

const parts = (n: number) => `${n} ${n === 1 ? "part" : "parts"}`;

/** Inventory settings: add, rename and remove categories and sub-categories. */
export function CategorySettings({
  categories, sort, desc,
}: {
  categories: ManagedCategory[];
  sort: CategorySort;
  desc: boolean;
}) {
  const order = (a: { name: string; n: number }, b: { name: string; n: number }) =>
    (desc ? -1 : 1) * ((sort === "parts" ? a.n - b.n : 0) || a.name.localeCompare(b.name));

  const rows = categories
    .filter((c) => c.subcategory === null)
    .map((c) => ({
      ...c,
      name: c.category,
      subs: categories
        .filter((s) => s.subcategory !== null && s.category === c.category)
        .map((s) => ({ ...s, name: s.subcategory! }))
        .sort(order),
    }))
    .sort(order);

  const sortLink = (key: CategorySort, text: string) => {
    const nextDesc = sort === key ? !desc : key === "parts";
    return (
      <Link
        href={`/app/parts?panel=settings&sort=${key}${nextDesc ? "&dir=desc" : "&dir=asc"}`}
        className={`rounded-md px-2 py-1 font-medium ${sort === key ? "bg-slate-100" : "text-steel hover:text-ink"}`}
      >
        {text}{sort === key ? (desc ? " ↓" : " ↑") : ""}
      </Link>
    );
  };

  return (
    <section className={`${card} p-5`}>
      <h2 className="font-semibold">Inventory Settings</h2>
      <p className="mt-1 text-sm text-steel">
        Categories and sub-categories for your parts. Renaming one moves its parts with it. Removing one never
        deletes a part.
      </p>

      <ActionForm action={addCategory} className="mt-4 flex flex-wrap gap-2">
        <input name="name" required maxLength={60} aria-label="New category name"
          placeholder="New category, e.g. Brakes" className={`${input} min-w-0 flex-1 sm:max-w-xs`} />
        <button className={btn}>Add Category</button>
      </ActionForm>

      <div className="mt-4 flex items-center gap-1 text-xs">
        <span className="text-steel">Sort by</span>
        {sortLink("name", "Name")}
        {sortLink("parts", "Parts")}
      </div>

      {rows.length === 0 ? (
        <p className="mt-3 text-sm text-steel">No categories yet.</p>
      ) : (
        <ul className="mt-2 divide-y divide-slate-100 border-t border-slate-100">
          {rows.map((c) => (
            <li key={c.id} className="py-3">
              <Row row={c} count={c.n} removeNote={
                `${parts(c.n)} will become uncategorised${c.subs.length ? " and its sub-categories will be removed" : ""}.`
              } />
              <div className="ml-4 mt-2 space-y-2 border-l-2 border-slate-200 pl-3">
                {c.subs.map((s) => (
                  <Row key={s.id} row={s} count={s.n}
                    removeNote={`${parts(s.n)} will stay in ${c.name} with no sub-category.`} />
                ))}
                <details>
                  <summary className="cursor-pointer text-xs font-medium text-steel hover:text-ink">
                    Add Sub-Category
                  </summary>
                  <ActionForm action={addCategory} className="mt-2 flex flex-wrap gap-2">
                    <input type="hidden" name="parent_id" value={c.id} />
                    <input name="name" required maxLength={60} aria-label={`New sub-category under ${c.name}`}
                      placeholder="Sub-category, e.g. Pads" className={`${input} min-w-0 flex-1 sm:max-w-xs`} />
                    <button className={btnGhost}>Add</button>
                  </ActionForm>
                </details>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Row({
  row, count, removeNote,
}: {
  row: { id: string; name: string };
  count: number;
  removeNote: string;
}) {
  return (
    <div className="flex flex-wrap items-start gap-2">
      <ActionForm key={row.name} action={renameCategory} keepAfterSuccess
        className="flex w-full min-w-0 flex-wrap gap-2 sm:w-auto sm:max-w-md sm:flex-1">
        <input type="hidden" name="id" value={row.id} />
        <input name="name" required maxLength={60} defaultValue={row.name} aria-label={`Name of ${row.name}`}
          className={`${input} min-w-0 flex-1`} />
        <button className={btnGhost}>Rename</button>
      </ActionForm>
      <span className="ml-auto w-20 py-2 text-right sm:ml-0 text-xs tabular-nums text-steel">{parts(count)}</span>
      <ActionForm action={removeCategory} className="py-1">
        <input type="hidden" name="id" value={row.id} />
        <ConfirmButton label="Remove" title={`Remove ${row.name}?`} message={removeNote} confirmLabel="Remove" />
      </ActionForm>
    </div>
  );
}

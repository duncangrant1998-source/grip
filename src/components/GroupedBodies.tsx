import { Fragment } from "react";
import { groupRows, type StaffGroup } from "@/lib/staff-groups";

/** Table bodies with a category heading row over each set of people. */
export function GroupedBodies<T>({
  rows, employeeId, groupOf, columns, children,
}: {
  rows: readonly T[];
  employeeId: (row: T) => string;
  groupOf: ReadonlyMap<string, StaffGroup>;
  columns: number;
  children: (row: T) => React.ReactNode;
}) {
  return (
    <>
      {groupRows(rows, employeeId, groupOf).map(({ group, rows }) => (
        <tbody key={group} className="divide-y divide-slate-100 border-t border-slate-200">
          <tr className="bg-slate-100">
            <th colSpan={columns} scope="colgroup" className="px-5 py-2 text-left text-sm font-semibold">
              {group}
            </th>
          </tr>
          {rows.map((r, i) => <Fragment key={i}>{children(r)}</Fragment>)}
        </tbody>
      ))}
    </>
  );
}

/**
 * Job deadlines: which unfinished jobs are past their due date or close to it,
 * and which of them a given person should see.
 */
import type postgres from "postgres";
import { daysBetween } from "./dates";
import { hasRole, type Role } from "./permissions";

/** A job due this many days from today, or sooner, counts as due soon. */
export const DUE_SOON_DAYS = 3;

export type DueState = "overdue" | "soon" | "later" | "none";

export function dueState(dueOn: string | null, today: string): DueState {
  if (!dueOn) return "none";
  const left = daysBetween(today, dueOn);
  if (left < 0) return "overdue";
  return left <= DUE_SOON_DAYS ? "soon" : "later";
}

export function dueLabel(dueOn: string | null, today: string): string {
  if (!dueOn) return "No Due Date";
  const left = daysBetween(today, dueOn);
  if (left === 0) return "Due Today";
  const days = `${Math.abs(left)} ${Math.abs(left) === 1 ? "Day" : "Days"}`;
  return left < 0 ? `Overdue By ${days}` : `Due In ${days}`;
}

export type DeadlineRow = {
  id: string; number: number; status: string; concern: string | null;
  customer_name: string; vehicle: string;
  due_on: string | null; today: string;
  tech_names: string | null; advisor_name: string | null;
  backordered: boolean;
};

type Viewer = { userId: string; role: Role; extraRoles: readonly Role[] };

/**
 * Which jobs are "related to" someone, by every role they hold:
 *  - shop admin: all of them
 *  - service advisor: jobs they opened or are the advisor on, and jobs with no advisor
 *  - technician: jobs with a service or a booking assigned to them
 *  - parts advisor: jobs with parts on them, and jobs they opened
 */
function relatedTo(tx: postgres.TransactionSql, v: Viewer) {
  const is = (r: Role) => hasRole(v.role, r, v.extraRoles);
  const me = v.userId;
  return tx`(
    ${is("shop_admin")}::boolean
    OR (${is("service_advisor")}::boolean
        AND (w.service_advisor_id IS NULL OR w.service_advisor_id = ${me} OR w.opened_by = ${me}))
    OR (${is("technician")}::boolean AND (
          EXISTS (SELECT 1 FROM grip.work_order_labour_lines l
                  JOIN grip.employees e ON e.id = l.tech_id
                  WHERE l.work_order_id = w.id AND e.user_id = ${me})
          OR EXISTS (SELECT 1 FROM grip.appointments a
                     JOIN grip.employees e ON e.id = a.assigned_tech_id
                     WHERE a.id = w.appointment_id AND e.user_id = ${me})))
    OR (${is("parts_advisor")}::boolean AND (
          w.opened_by = ${me}
          OR EXISTS (SELECT 1 FROM grip.work_order_part_lines p WHERE p.work_order_id = w.id)))
  )`;
}

/**
 * Unfinished jobs that are overdue, due soon, or booked in with no due date.
 * A quote counts only while it holds a booking. Overdue come first, oldest first.
 */
export function deadlineRows(tx: postgres.TransactionSql, viewer: Viewer) {
  return tx<DeadlineRow[]>`
    WITH t AS (SELECT (now() AT TIME ZONE grip.shop_timezone())::date AS today)
    SELECT w.id, w.number, w.status, w.concern,
           c.display_name AS customer_name,
           trim(concat_ws(' ', v.year::text, v.make, v.model, v.trim)) AS vehicle,
           to_char(w.due_on, 'YYYY-MM-DD') AS due_on,
           to_char(t.today, 'YYYY-MM-DD') AS today,
           (SELECT string_agg(e.full_name, ', ' ORDER BY e.full_name) FROM grip.employees e
            WHERE e.id IN (
              SELECT l.tech_id FROM grip.work_order_labour_lines l WHERE l.work_order_id = w.id
              UNION SELECT a.assigned_tech_id FROM grip.appointments a WHERE a.id = w.appointment_id)) AS tech_names,
           u.full_name AS advisor_name,
           EXISTS (SELECT 1 FROM grip.work_order_part_lines p
                   WHERE p.work_order_id = w.id AND p.qty_backordered > 0) AS backordered
    FROM grip.work_orders w
    CROSS JOIN t
    JOIN grip.customers c ON c.id = w.customer_id
    JOIN grip.vehicles  v ON v.id = w.vehicle_id
    LEFT JOIN grip.users u ON u.id = w.service_advisor_id
    WHERE w.status IN ('quote', 'approved', 'scheduled', 'in_progress')
      AND (w.status <> 'quote' OR EXISTS (
            SELECT 1 FROM grip.appointments a
            WHERE a.id = w.appointment_id AND a.status NOT IN ('cancelled', 'no_show')))
      AND (w.due_on <= t.today + ${DUE_SOON_DAYS}::int
           OR (w.due_on IS NULL AND w.status IN ('scheduled', 'in_progress')))
      AND ${relatedTo(tx, viewer)}
    ORDER BY w.due_on NULLS LAST, w.number`;
}

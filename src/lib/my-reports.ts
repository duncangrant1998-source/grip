import "server-only";
import { inShop } from "./auth";
import type { Session } from "./session";

/*
 * What each person did between two of the shop's calendar days, `to` exclusive.
 * Every function returns one row per person: pass `userId` for someone's own
 * report, or null for the whole shop (Administration → Reports).
 *
 * Money and hours count on the day an order is completed, the same rule as the
 * main report (completing a job issues its invoice).
 */

export type AdvisorStats = {
  user_id: string; full_name: string;
  orders: number; hours_sold: string; labour_sales: string; parts_sales: string;
  warranty_items: number; quotes_written: number; appointments: number; no_shows: number;
};

export function advisorStats(session: Session, from: string, to: string, userId: string | null) {
  return inShop(session, (tx) => tx<AdvisorStats[]>`
    WITH tz AS (SELECT grip.shop_timezone() AS z),
    done AS (
      SELECT coalesce(w.service_advisor_id, w.opened_by) AS uid, w.id, w.labour_subtotal, w.parts_subtotal
      FROM grip.work_orders w, tz
      WHERE w.status IN ('completed', 'paid', 'closed')
        AND (w.invoiced_at AT TIME ZONE tz.z)::date >= ${from}::text::date
        AND (w.invoiced_at AT TIME ZONE tz.z)::date < ${to}::text::date
    )
    SELECT u.id AS user_id, u.full_name,
      (SELECT count(*)::int FROM done d WHERE d.uid = u.id) AS orders,
      coalesce((SELECT sum(l.billed_hours) FROM done d
                JOIN grip.work_order_labour_lines l ON l.work_order_id = d.id
                WHERE d.uid = u.id AND NOT l.is_warranty), 0) AS hours_sold,
      coalesce((SELECT sum(d.labour_subtotal) FROM done d WHERE d.uid = u.id), 0) AS labour_sales,
      coalesce((SELECT sum(d.parts_subtotal) FROM done d WHERE d.uid = u.id), 0) AS parts_sales,
      ((SELECT count(*) FROM done d JOIN grip.work_order_labour_lines l ON l.work_order_id = d.id
         WHERE d.uid = u.id AND l.is_warranty)
       + (SELECT count(*) FROM done d JOIN grip.work_order_part_lines p ON p.work_order_id = d.id
         WHERE d.uid = u.id AND p.is_warranty))::int AS warranty_items,
      (SELECT count(*)::int FROM grip.work_orders w
        WHERE coalesce(w.service_advisor_id, w.opened_by) = u.id
          AND (w.created_at AT TIME ZONE tz.z)::date >= ${from}::text::date
          AND (w.created_at AT TIME ZONE tz.z)::date < ${to}::text::date) AS quotes_written,
      (SELECT count(*)::int FROM grip.appointments a
        WHERE a.created_by = u.id AND a.status <> 'cancelled'
          AND (a.starts_at AT TIME ZONE tz.z)::date >= ${from}::text::date
          AND (a.starts_at AT TIME ZONE tz.z)::date < ${to}::text::date) AS appointments,
      (SELECT count(*)::int FROM grip.appointments a
        WHERE a.created_by = u.id AND a.status = 'no_show'
          AND (a.starts_at AT TIME ZONE tz.z)::date >= ${from}::text::date
          AND (a.starts_at AT TIME ZONE tz.z)::date < ${to}::text::date) AS no_shows
    FROM grip.users u, tz
    WHERE ${userId
      ? tx`u.id = ${userId}`
      : tx`u.is_active AND ('service_advisor' = ANY(u.role || u.extra_roles)
             OR ('shop_admin' = ANY(u.role || u.extra_roles) AND EXISTS (SELECT 1 FROM done d WHERE d.uid = u.id)))`}
    ORDER BY u.full_name`);
}

/** Orders this advisor wrote that were completed in the range. */
export function advisorOrders(session: Session, from: string, to: string) {
  return inShop(session, (tx) => tx<
    { id: string; number: number; completed_on: string; customer_name: string; hours: string; total: string }[]
  >`
    SELECT w.id, w.number, to_char(w.invoiced_at AT TIME ZONE tz.z, 'YYYY-MM-DD') AS completed_on,
           c.display_name AS customer_name,
           coalesce((SELECT sum(l.billed_hours) FROM grip.work_order_labour_lines l
                     WHERE l.work_order_id = w.id AND NOT l.is_warranty), 0) AS hours,
           w.subtotal AS total
    FROM grip.work_orders w
    JOIN grip.customers c ON c.id = w.customer_id
    CROSS JOIN (SELECT grip.shop_timezone() AS z) tz
    WHERE w.status IN ('completed', 'paid', 'closed')
      AND coalesce(w.service_advisor_id, w.opened_by) = ${session.userId}
      AND (w.invoiced_at AT TIME ZONE tz.z)::date >= ${from}::text::date
      AND (w.invoiced_at AT TIME ZONE tz.z)::date < ${to}::text::date
    ORDER BY w.invoiced_at DESC`);
}

/**
 * Every part sold in the range, on completed work orders and counter sales,
 * with who added it. A warranty part earns nothing but still costs the shop.
 */
const SOLD = (tx: import("postgres").TransactionSql, from: string, to: string) => tx`
  SELECT l.added_by_user_id AS uid, l.part_id, l.qty,
         CASE WHEN l.is_warranty THEN 0 ELSE l.qty * l.unit_price END AS sales,
         l.qty * l.unit_cost AS cost,
         CASE WHEN l.is_warranty THEN l.qty ELSE 0 END AS warranty_qty,
         w.id AS order_id, NULL::uuid AS sale_id
  FROM grip.work_order_part_lines l
  JOIN grip.work_orders w ON w.id = l.work_order_id
  WHERE w.status IN ('completed', 'paid', 'closed')
    AND (w.invoiced_at AT TIME ZONE grip.shop_timezone())::date >= ${from}::text::date
    AND (w.invoiced_at AT TIME ZONE grip.shop_timezone())::date < ${to}::text::date
  UNION ALL
  SELECT coalesce(l.added_by_user_id, s.sold_by), l.part_id, l.qty, l.qty * l.unit_price,
         l.qty * l.unit_cost, 0, NULL, s.id
  FROM grip.counter_sale_lines l
  JOIN grip.counter_sales s ON s.id = l.counter_sale_id
  WHERE s.status = 'completed'
    AND (s.completed_at AT TIME ZONE grip.shop_timezone())::date >= ${from}::text::date
    AND (s.completed_at AT TIME ZONE grip.shop_timezone())::date < ${to}::text::date`;

export type PartsStats = {
  user_id: string; full_name: string;
  parts_sold: number; sales: string; cost: string; warranty_parts: number;
  work_orders: number; counter_sales: number;
};

export function partsStats(session: Session, from: string, to: string, userId: string | null) {
  return inShop(session, (tx) => tx<PartsStats[]>`
    WITH sold AS (${SOLD(tx, from, to)})
    SELECT u.id AS user_id, u.full_name,
           coalesce(sum(s.qty), 0)::int AS parts_sold,
           coalesce(sum(s.sales), 0) AS sales,
           coalesce(sum(s.cost), 0) AS cost,
           coalesce(sum(s.warranty_qty), 0)::int AS warranty_parts,
           count(DISTINCT s.order_id)::int AS work_orders,
           count(DISTINCT s.sale_id)::int AS counter_sales
    FROM grip.users u
    LEFT JOIN sold s ON s.uid = u.id
    WHERE ${userId
      ? tx`u.id = ${userId}`
      : tx`u.is_active AND ('parts_advisor' = ANY(u.role || u.extra_roles)
             OR ('shop_admin' = ANY(u.role || u.extra_roles) AND s.uid IS NOT NULL))`}
    GROUP BY u.id, u.full_name
    ORDER BY u.full_name`);
}

/** The signed-in person's sales, one row per part. */
export function myPartsSold(session: Session, from: string, to: string) {
  return inShop(session, (tx) => tx<
    { part_id: string; sku: string; description: string; qty: number; sales: string; cost: string }[]
  >`
    WITH sold AS (${SOLD(tx, from, to)})
    SELECT p.id AS part_id, p.sku, p.description,
           sum(s.qty)::int AS qty, sum(s.sales) AS sales, sum(s.cost) AS cost
    FROM sold s JOIN grip.parts p ON p.id = s.part_id
    WHERE s.uid = ${session.userId}
    GROUP BY p.id, p.sku, p.description
    ORDER BY sum(s.sales) DESC, p.sku`);
}

export type TechStats = {
  user_id: string | null; full_name: string;
  work_orders: number; jobs: number; hours_charged: string; warranty_jobs: number;
  job_clock_hours: string; shift_hours: string;
};

export function techStats(session: Session, from: string, to: string, userId: string | null) {
  return inShop(session, (tx) => tx<TechStats[]>`
    WITH tz AS (SELECT grip.shop_timezone() AS z),
    jobs AS (
      SELECT l.tech_id, l.work_order_id, l.billed_hours, l.is_warranty
      FROM grip.work_order_labour_lines l
      JOIN grip.work_orders w ON w.id = l.work_order_id, tz
      WHERE w.status IN ('completed', 'paid', 'closed')
        AND (w.invoiced_at AT TIME ZONE tz.z)::date >= ${from}::text::date
        AND (w.invoiced_at AT TIME ZONE tz.z)::date < ${to}::text::date
    )
    SELECT e.user_id, e.full_name,
      (SELECT count(DISTINCT j.work_order_id)::int FROM jobs j WHERE j.tech_id = e.id) AS work_orders,
      (SELECT count(*)::int FROM jobs j WHERE j.tech_id = e.id) AS jobs,
      coalesce((SELECT sum(j.billed_hours) FROM jobs j WHERE j.tech_id = e.id), 0) AS hours_charged,
      (SELECT count(*)::int FROM jobs j WHERE j.tech_id = e.id AND j.is_warranty) AS warranty_jobs,
      round(coalesce((SELECT sum(extract(epoch FROM t.clock_out - t.clock_in) / 3600.0)
        FROM grip.job_time_entries t
        WHERE t.employee_id = e.id AND t.clock_out IS NOT NULL
          AND (t.clock_in AT TIME ZONE tz.z)::date >= ${from}::text::date
          AND (t.clock_in AT TIME ZONE tz.z)::date < ${to}::text::date), 0)::numeric, 2) AS job_clock_hours,
      round(coalesce((SELECT sum(extract(epoch FROM t.clock_out - t.clock_in) / 3600.0)
        FROM grip.time_entries t
        WHERE t.employee_id = e.id AND t.clock_out IS NOT NULL
          AND (t.clock_in AT TIME ZONE tz.z)::date >= ${from}::text::date
          AND (t.clock_in AT TIME ZONE tz.z)::date < ${to}::text::date), 0)::numeric, 2) AS shift_hours
    FROM grip.employees e, tz
    WHERE ${userId
      ? tx`e.user_id = ${userId} AND e.removed_at IS NULL`
      : tx`e.is_technician AND e.is_active AND e.removed_at IS NULL`}
    ORDER BY e.full_name`);
}

/** The signed-in technician's jobs on orders completed in the range. */
export function myJobs(session: Session, from: string, to: string) {
  return inShop(session, (tx) => tx<
    { id: string; work_order_id: string; number: number; completed_on: string; description: string;
      hours: string; is_warranty: boolean }[]
  >`
    SELECT l.id, w.id AS work_order_id, w.number,
           to_char(w.invoiced_at AT TIME ZONE tz.z, 'YYYY-MM-DD') AS completed_on,
           l.description, l.billed_hours AS hours, l.is_warranty
    FROM grip.work_order_labour_lines l
    JOIN grip.work_orders w ON w.id = l.work_order_id
    JOIN grip.employees e ON e.id = l.tech_id
    CROSS JOIN (SELECT grip.shop_timezone() AS z) tz
    WHERE e.user_id = ${session.userId}
      AND w.status IN ('completed', 'paid', 'closed')
      AND (w.invoiced_at AT TIME ZONE tz.z)::date >= ${from}::text::date
      AND (w.invoiced_at AT TIME ZONE tz.z)::date < ${to}::text::date
    ORDER BY w.invoiced_at DESC, l.created_at`);
}

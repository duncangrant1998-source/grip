-- Grip — 0039 — how each person is paid: hourly, straight time or salary.
--
--   hourly         clocked shift hours x rate
--   straight_time  hours the completed services pay (billed_hours) x rate
--   salary         a yearly figure, one twelfth per month, whatever is clocked
--
-- Pay is dated: a change applies from its effective date, so earlier months keep
-- the figures they were worked at.

ALTER TABLE grip.employees
  ADD COLUMN pay_type text NOT NULL DEFAULT 'hourly'
    CHECK (pay_type IN ('hourly', 'straight_time', 'salary')),
  ADD COLUMN annual_salary numeric(12,2) NOT NULL DEFAULT 0 CHECK (annual_salary >= 0);

CREATE TABLE grip.employee_pay_history (
  tenant_id      uuid NOT NULL REFERENCES grip.tenants(id) ON DELETE CASCADE,
  employee_id    uuid NOT NULL REFERENCES grip.employees(id) ON DELETE CASCADE,
  effective_from date NOT NULL,
  pay_type       text NOT NULL,
  hourly_rate    numeric(12,2) NOT NULL,
  annual_salary  numeric(12,2) NOT NULL,
  is_active      boolean NOT NULL,
  PRIMARY KEY (employee_id, effective_from)
);
CREATE INDEX employee_pay_history_tenant_idx ON grip.employee_pay_history (tenant_id);

ALTER TABLE grip.employee_pay_history ENABLE ROW LEVEL SECURITY;
CREATE POLICY employee_pay_history_tenant_isolation ON grip.employee_pay_history
  FOR ALL TO grip_app
  USING (grip.tenant_visible(tenant_id))
  WITH CHECK (grip.tenant_visible(tenant_id));
GRANT SELECT, INSERT, UPDATE, DELETE ON grip.employee_pay_history TO grip_app;

-- Everyone already on file has been hourly at their current rate.
INSERT INTO grip.employee_pay_history
SELECT tenant_id, id, DATE '1900-01-01', pay_type, hourly_rate, annual_salary, is_active
FROM grip.employees;

-- The effective date is today in the shop's timezone unless the transaction-local
-- setting grip.pay_from names one.
CREATE OR REPLACE FUNCTION grip.record_pay_history()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_tz     text := coalesce(
    (SELECT timezone FROM grip.tenant_settings WHERE tenant_id = NEW.tenant_id), 'America/Vancouver');
  v_chosen date := nullif(current_setting('grip.pay_from', true), '')::date;
  v_from   date;
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- A new salary starts the day the person is added, not at the dawn of time.
    v_from := CASE WHEN NEW.pay_type = 'salary' THEN (now() AT TIME ZONE v_tz)::date
                   ELSE DATE '1900-01-01' END;
  ELSE
    IF v_chosen IS NULL
       AND (NEW.pay_type, NEW.hourly_rate, NEW.annual_salary, NEW.is_active)
           IS NOT DISTINCT FROM (OLD.pay_type, OLD.hourly_rate, OLD.annual_salary, OLD.is_active) THEN
      RETURN NEW;
    END IF;
    v_from := coalesce(v_chosen, (now() AT TIME ZONE v_tz)::date);
    DELETE FROM grip.employee_pay_history WHERE employee_id = NEW.id AND effective_from >= v_from;
  END IF;

  INSERT INTO grip.employee_pay_history
  VALUES (NEW.tenant_id, NEW.id, v_from, NEW.pay_type, NEW.hourly_rate, NEW.annual_salary, NEW.is_active);
  RETURN NEW;
END;
$$;

CREATE TRIGGER employees_pay_history
  AFTER INSERT OR UPDATE OF pay_type, hourly_rate, annual_salary, is_active ON grip.employees
  FOR EACH ROW EXECUTE FUNCTION grip.record_pay_history();

-- What each person earned, by day, in [p_from, p_to).
CREATE OR REPLACE FUNCTION grip.report_pay(p_from date, p_to date)
RETURNS TABLE (employee_id uuid, work_date date, pay_type text, hours numeric, pay numeric)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  WITH tz AS (SELECT grip.shop_timezone() AS z),
  worked AS (
    SELECT t.employee_id AS emp, (t.clock_in AT TIME ZONE tz.z)::date AS d, 'hourly' AS kind,
           (extract(epoch FROM t.clock_out - t.clock_in) / 3600.0)::numeric AS hrs
    FROM grip.time_entries t CROSS JOIN tz
    WHERE t.clock_out IS NOT NULL
      AND t.clock_in >= p_from::timestamp AT TIME ZONE tz.z
      AND t.clock_in <  p_to::timestamp   AT TIME ZONE tz.z
    UNION ALL
    SELECT l.tech_id, (w.completed_at AT TIME ZONE tz.z)::date, 'straight_time', l.billed_hours
    FROM grip.work_order_labour_lines l
    JOIN grip.work_orders w ON w.id = l.work_order_id
    CROSS JOIN tz
    WHERE l.tech_id IS NOT NULL
      AND w.status <> 'cancelled' AND w.completed_at IS NOT NULL
      AND w.completed_at >= p_from::timestamp AT TIME ZONE tz.z
      AND w.completed_at <  p_to::timestamp   AT TIME ZONE tz.z
  )
  SELECT x.emp, x.d, h.pay_type, x.hrs, x.hrs * h.hourly_rate
  FROM worked x
  CROSS JOIN LATERAL (
    SELECT p.pay_type, p.hourly_rate FROM grip.employee_pay_history p
    WHERE p.employee_id = x.emp AND p.effective_from <= x.d
    ORDER BY p.effective_from DESC LIMIT 1
  ) h
  WHERE h.pay_type = x.kind
  UNION ALL
  -- Salary accrues by calendar day, up to today.
  SELECT e.id, g.d::date, h.pay_type, 0,
         h.annual_salary / 12
           / extract(day FROM date_trunc('month', g.d) + interval '1 month - 1 day')::numeric
  FROM grip.employees e
  CROSS JOIN tz
  CROSS JOIN LATERAL generate_series(
    p_from::timestamp,
    least(p_to - 1, (now() AT TIME ZONE tz.z)::date)::timestamp,
    interval '1 day') AS g(d)
  CROSS JOIN LATERAL (
    SELECT p.pay_type, p.annual_salary, p.is_active FROM grip.employee_pay_history p
    WHERE p.employee_id = e.id AND p.effective_from <= g.d::date
    ORDER BY p.effective_from DESC LIMIT 1
  ) h
  WHERE h.pay_type = 'salary' AND h.is_active;
$$;

-- The reports now cost people the way they are paid.
CREATE OR REPLACE FUNCTION grip.report_labour_cost(p_from date, p_to date, p_grain text)
RETURNS TABLE (period text, clocked_hours numeric, payroll_cost numeric)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  WITH tz AS (SELECT grip.shop_timezone() AS z),
  items AS (
    SELECT (t.clock_in AT TIME ZONE tz.z)::date AS d,
           (extract(epoch FROM t.clock_out - t.clock_in) / 3600.0)::numeric AS hrs, 0::numeric AS cost
    FROM grip.time_entries t
    JOIN grip.employees e ON e.id = t.employee_id AND e.is_technician
    CROSS JOIN tz
    WHERE t.clock_out IS NOT NULL
      AND t.clock_in >= p_from::timestamp AT TIME ZONE tz.z
      AND t.clock_in <  p_to::timestamp   AT TIME ZONE tz.z
    UNION ALL
    SELECT r.work_date, 0, r.pay
    FROM grip.report_pay(p_from, p_to) r
    JOIN grip.employees e ON e.id = r.employee_id AND e.is_technician
  )
  SELECT
    CASE p_grain
      WHEN 'month' THEN to_char(date_trunc('month', d::timestamp), 'YYYY-MM-DD')
      WHEN 'week'  THEN to_char(date_trunc('week',  d::timestamp), 'YYYY-MM-DD')
      ELSE              to_char(d, 'YYYY-MM-DD')
    END AS period,
    round(sum(hrs), 2), round(sum(cost), 2)
  FROM items
  GROUP BY 1
  ORDER BY 1;
$$;
GRANT EXECUTE ON FUNCTION grip.record_pay_history() TO grip_app;
GRANT EXECUTE ON FUNCTION grip.report_pay(date, date) TO grip_app;

CREATE OR REPLACE FUNCTION grip.report_technicians(p_from date, p_to date)
RETURNS TABLE (
  employee_id    uuid,
  full_name      text,
  hourly_rate    numeric,
  billed_hours   numeric,
  actual_hours   numeric,
  labour_revenue numeric,
  clocked_hours  numeric,
  payroll_cost   numeric
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  WITH tz AS (SELECT grip.shop_timezone() AS z),
  rng AS (
    SELECT (p_from::timestamp AT TIME ZONE tz.z) AS lo,
           (p_to::timestamp   AT TIME ZONE tz.z) AS hi
    FROM tz
  ),
  jobs AS (
    SELECT l.tech_id,
           sum(l.billed_hours) AS billed, sum(l.actual_hours) AS actual,
           sum(l.billed_hours * l.rate) AS revenue
    FROM grip.work_order_labour_lines l
    JOIN grip.work_orders w ON w.id = l.work_order_id
    CROSS JOIN rng
    WHERE w.status IN ('completed', 'paid', 'closed') AND w.invoiced_at >= rng.lo AND w.invoiced_at < rng.hi
      AND l.tech_id IS NOT NULL
    GROUP BY l.tech_id
  ),
  clock AS (
    SELECT t.employee_id,
           sum(extract(epoch FROM t.clock_out - t.clock_in) / 3600.0) AS hrs
    FROM grip.time_entries t CROSS JOIN rng
    WHERE t.clock_out IS NOT NULL AND t.clock_in >= rng.lo AND t.clock_in < rng.hi
    GROUP BY t.employee_id
  ),
  earned AS (
    SELECT r.employee_id, sum(r.pay) AS cost
    FROM grip.report_pay(p_from, p_to) r
    GROUP BY r.employee_id
  )
  SELECT e.id, e.full_name, e.hourly_rate,
         coalesce(j.billed, 0), coalesce(j.actual, 0), coalesce(j.revenue, 0),
         round(coalesce(c.hrs, 0)::numeric, 2),
         round(coalesce(p.cost, 0), 2)
  FROM grip.employees e
  LEFT JOIN jobs j ON j.tech_id = e.id
  LEFT JOIN clock c ON c.employee_id = e.id
  LEFT JOIN earned p ON p.employee_id = e.id
  WHERE e.is_technician AND (e.is_active OR j.tech_id IS NOT NULL OR c.employee_id IS NOT NULL)
  ORDER BY e.full_name;
$$;

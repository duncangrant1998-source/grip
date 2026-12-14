-- Grip — 0042 — employment standards that change what staff cost: overtime,
-- minimum wage, public holidays and long-service vacation pay. Held per shop and
-- editable, with Ontario's as the default for Ontario shops.
--
-- Sources (checked December 2026): Employment Standards Act, 2000 and the
-- Ministry's policy manual, Part VIII (flat rate mechanics) and Part X.

ALTER TABLE grip.employees
  ADD COLUMN hire_date date,
  -- Managers and supervisors, who the Act does not pay overtime.
  ADD COLUMN overtime_exempt boolean NOT NULL DEFAULT false;

CREATE TABLE grip.pay_rules (
  tenant_id           uuid PRIMARY KEY REFERENCES grip.tenants(id) ON DELETE CASCADE,
  -- NULL: no overtime.
  overtime_after      numeric(5,2) CHECK (overtime_after > 0 AND overtime_after <= 168),
  overtime_multiplier numeric(4,2) NOT NULL DEFAULT 1.5 CHECK (overtime_multiplier >= 1 AND overtime_multiplier <= 5),
  holiday_pay         boolean NOT NULL DEFAULT false,
  holiday_multiplier  numeric(4,2) NOT NULL DEFAULT 1.5 CHECK (holiday_multiplier >= 1 AND holiday_multiplier <= 5),
  -- NULL: vacation pay does not rise with service.
  long_service_years  integer CHECK (long_service_years BETWEEN 1 AND 60),
  long_service_pct    numeric(7,4) NOT NULL DEFAULT 6 CHECK (long_service_pct >= 0 AND long_service_pct <= 100)
);

CREATE TABLE grip.minimum_wages (
  tenant_id      uuid NOT NULL REFERENCES grip.tenants(id) ON DELETE CASCADE,
  effective_from date NOT NULL,
  hourly         numeric(8,2) NOT NULL CHECK (hourly >= 0),
  PRIMARY KEY (tenant_id, effective_from)
);

CREATE TABLE grip.public_holidays (
  tenant_id    uuid NOT NULL REFERENCES grip.tenants(id) ON DELETE CASCADE,
  holiday_date date NOT NULL,
  name         text NOT NULL,
  PRIMARY KEY (tenant_id, holiday_date)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pay_rules', 'minimum_wages', 'public_holidays'] LOOP
    EXECUTE format('ALTER TABLE grip.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON grip.%I FOR ALL TO grip_app
      USING (grip.tenant_visible(tenant_id)) WITH CHECK (grip.tenant_visible(tenant_id))',
      t || '_tenant_isolation', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON grip.%I TO grip_app', t);
  END LOOP;
END $$;

-- Rows already there are left alone.
CREATE OR REPLACE FUNCTION grip.load_ontario_pay_rules(p_tenant uuid)
RETURNS void
LANGUAGE sql
SET search_path = ''
AS $$
  INSERT INTO grip.pay_rules
    (tenant_id, overtime_after, overtime_multiplier, holiday_pay, holiday_multiplier,
     long_service_years, long_service_pct)
  VALUES (p_tenant, 44, 1.5, true, 1.5, 5, 6)
  ON CONFLICT DO NOTHING;

  INSERT INTO grip.minimum_wages (tenant_id, effective_from, hourly)
  VALUES (p_tenant, DATE '2025-10-01', 17.60), (p_tenant, DATE '2026-10-01', 17.95)
  ON CONFLICT DO NOTHING;

  INSERT INTO grip.public_holidays (tenant_id, holiday_date, name)
  SELECT p_tenant, v.d::date, v.n FROM (VALUES
    ('2026-01-01', 'New Year''s Day'), ('2026-02-16', 'Family Day'), ('2026-04-03', 'Good Friday'),
    ('2026-05-18', 'Victoria Day'), ('2026-07-01', 'Canada Day'), ('2026-09-07', 'Labour Day'),
    ('2026-10-12', 'Thanksgiving'), ('2026-12-25', 'Christmas Day'), ('2026-12-26', 'Boxing Day'),
    ('2027-01-01', 'New Year''s Day'), ('2027-02-15', 'Family Day'), ('2027-03-26', 'Good Friday'),
    ('2027-05-24', 'Victoria Day'), ('2027-07-01', 'Canada Day'), ('2027-09-06', 'Labour Day'),
    ('2027-10-11', 'Thanksgiving'), ('2027-12-25', 'Christmas Day'), ('2027-12-26', 'Boxing Day')
  ) AS v(d, n)
  ON CONFLICT DO NOTHING;
$$;
GRANT EXECUTE ON FUNCTION grip.load_ontario_pay_rules(uuid) TO grip_app;

-- A shop that says it is in Ontario starts with Ontario's figures.
CREATE OR REPLACE FUNCTION grip.default_ontario_payroll()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.country = 'CA' AND upper(trim(NEW.region)) IN ('ON', 'ONTARIO')
     AND (TG_OP = 'INSERT' OR NEW.region IS DISTINCT FROM OLD.region) THEN
    IF NOT EXISTS (SELECT 1 FROM grip.payroll_charges WHERE tenant_id = NEW.tenant_id) THEN
      PERFORM grip.load_ontario_payroll_charges(NEW.tenant_id);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM grip.pay_rules WHERE tenant_id = NEW.tenant_id) THEN
      PERFORM grip.load_ontario_pay_rules(NEW.tenant_id);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
GRANT EXECUTE ON FUNCTION grip.default_ontario_payroll() TO grip_app;
CREATE TRIGGER tenant_settings_default_payroll
  AFTER INSERT OR UPDATE OF region, country ON grip.tenant_settings
  FOR EACH ROW EXECUTE FUNCTION grip.default_ontario_payroll();

SELECT grip.load_ontario_pay_rules(tenant_id)
FROM grip.tenant_settings
WHERE country = 'CA' AND upper(trim(region)) IN ('ON', 'ONTARIO');

-- Wages at straight rate, as before.
CREATE OR REPLACE FUNCTION grip.report_pay_base(p_from date, p_to date)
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
GRANT EXECUTE ON FUNCTION grip.report_pay_base(date, date) TO grip_app;

-- What the rules add on top. Weeks run Monday to Sunday.
--   overtime         hourly: the extra half on hours past the weekly limit.
--                    straight time: the week's pay / non-overtime hours clocked
--                    is the regular rate, and overtime hours are paid at 1.5x it.
--                    salary: the same, from a fifty-second of the yearly figure.
--   minimum_wage     straight time: brings a finished week up to minimum wage.
--   holiday          four prior weeks' wages plus vacation pay, divided by 20.
--   holiday_premium  hourly staff clocked in on the holiday.
CREATE OR REPLACE FUNCTION grip.report_pay_extras(p_from date, p_to date)
RETURNS TABLE (employee_id uuid, work_date date, pay_type text, kind text, pay numeric)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  WITH tz AS (SELECT grip.shop_timezone() AS z, (now() AT TIME ZONE grip.shop_timezone())::date AS today),
  rules AS (SELECT * FROM grip.pay_rules WHERE tenant_id = grip.current_tenant_id()),
  -- Whole weeks around the range, plus the four a holiday looks back over.
  span AS (
    SELECT date_trunc('week', p_from::timestamp)::date - 28 AS first,
           date_trunc('week', (p_to - 1)::timestamp)::date + 7 AS next
  ),
  base AS MATERIALIZED (
    SELECT b.* FROM span, rules, grip.report_pay_base(span.first, span.next) b
  ),
  daily AS MATERIALIZED (
    SELECT d.emp, d.d, date_trunc('week', d.d::timestamp)::date AS week, d.hrs, h.pay_type AS kind,
           h.hourly_rate, h.annual_salary,
           EXISTS (SELECT 1 FROM grip.public_holidays p
                   WHERE p.tenant_id = grip.current_tenant_id() AND p.holiday_date = d.d) AS holiday
    FROM (
      SELECT t.employee_id AS emp, (t.clock_in AT TIME ZONE tz.z)::date AS d,
             sum(extract(epoch FROM t.clock_out - t.clock_in) / 3600.0)::numeric AS hrs
      FROM grip.time_entries t CROSS JOIN tz CROSS JOIN span
      WHERE t.clock_out IS NOT NULL
        AND t.clock_in >= span.first::timestamp AT TIME ZONE tz.z
        AND t.clock_in <  span.next::timestamp  AT TIME ZONE tz.z
      GROUP BY 1, 2
    ) d
    CROSS JOIN LATERAL (
      SELECT p.pay_type, p.hourly_rate, p.annual_salary FROM grip.employee_pay_history p
      WHERE p.employee_id = d.emp AND p.effective_from <= d.d
      ORDER BY p.effective_from DESC LIMIT 1
    ) h
  ),
  -- Hours past the limit, by the day they happen. Holiday hours paid at the
  -- premium don't count toward it.
  over_days AS (
    SELECT x.*, greatest(0, x.run - r.overtime_after) - greatest(0, x.run - x.hrs - r.overtime_after) AS ot
    FROM (
      SELECT d.*, sum(d.hrs) OVER (PARTITION BY d.emp, d.week ORDER BY d.d) AS run
      FROM daily d, rules r
      WHERE NOT (d.holiday AND r.holiday_pay AND d.kind = 'hourly')
    ) x, rules r
    WHERE r.overtime_after IS NOT NULL
  ),
  weeks AS (
    SELECT d.emp, d.week, max(d.d) AS last_day, sum(d.hrs) AS hrs,
           (array_agg(d.kind ORDER BY d.d DESC))[1] AS kind,
           (array_agg(d.annual_salary ORDER BY d.d DESC))[1] AS annual_salary
    FROM daily d
    GROUP BY d.emp, d.week
  ),
  weekly AS (
    SELECT w.*, e.overtime_exempt,
           least(w.hrs, coalesce(r.overtime_after, w.hrs)) AS regular,
           greatest(0, w.hrs - r.overtime_after) AS ot,
           r.overtime_multiplier AS mult,
           coalesce(m.hourly, 0) AS minimum,
           coalesce((SELECT sum(b.pay) FROM base b
                     WHERE b.employee_id = w.emp AND b.pay_type = 'straight_time'
                       AND b.work_date >= w.week AND b.work_date < w.week + 7), 0) AS flat,
           w.week + 6 < tz.today AS finished
    FROM weeks w
    JOIN grip.employees e ON e.id = w.emp
    CROSS JOIN rules r
    CROSS JOIN tz
    LEFT JOIN LATERAL (
      SELECT hourly FROM grip.minimum_wages
      WHERE tenant_id = grip.current_tenant_id() AND effective_from <= w.last_day
      ORDER BY effective_from DESC LIMIT 1
    ) m ON true
  ),
  holidays AS (
    SELECT e.id AS emp, p.holiday_date AS d, date_trunc('week', p.holiday_date::timestamp)::date AS week,
           h.pay_type AS kind, e.hire_date, r.long_service_years, r.long_service_pct
    FROM grip.public_holidays p
    CROSS JOIN rules r
    CROSS JOIN tz
    CROSS JOIN grip.employees e
    CROSS JOIN LATERAL (
      SELECT q.pay_type, q.is_active FROM grip.employee_pay_history q
      WHERE q.employee_id = e.id AND q.effective_from <= p.holiday_date
      ORDER BY q.effective_from DESC LIMIT 1
    ) h
    WHERE p.tenant_id = grip.current_tenant_id()
      AND r.holiday_pay AND h.is_active AND h.pay_type <> 'salary'
      AND p.holiday_date >= p_from AND p.holiday_date < p_to AND p.holiday_date <= tz.today
      AND (e.hire_date IS NULL OR e.hire_date <= p.holiday_date)
  ),
  extras AS (
    SELECT o.emp, o.d, o.kind AS pt, 'overtime' AS what, o.ot * o.hourly_rate * (r.overtime_multiplier - 1) AS amount
    FROM over_days o
    JOIN grip.employees e ON e.id = o.emp AND NOT e.overtime_exempt
    CROSS JOIN rules r
    WHERE o.kind = 'hourly' AND o.ot > 0
    UNION ALL
    SELECT w.emp, w.last_day, w.kind, 'minimum_wage', greatest(0, w.minimum * w.regular - w.flat)
    FROM weekly w
    WHERE w.kind = 'straight_time' AND w.finished
    UNION ALL
    SELECT w.emp, w.last_day, w.kind, 'overtime', w.ot * w.mult * greatest(w.flat / w.regular, w.minimum)
    FROM weekly w
    WHERE w.kind = 'straight_time' AND w.finished AND NOT w.overtime_exempt AND w.ot > 0 AND w.regular > 0
    UNION ALL
    SELECT w.emp, w.last_day, w.kind, 'overtime', w.ot * w.mult * (w.annual_salary / 52) / w.regular
    FROM weekly w
    WHERE w.kind = 'salary' AND NOT w.overtime_exempt AND w.ot > 0 AND w.regular > 0
    UNION ALL
    SELECT d.emp, d.d, d.kind, 'holiday_premium', d.hrs * d.hourly_rate * (r.holiday_multiplier - 1)
    FROM daily d CROSS JOIN rules r
    WHERE r.holiday_pay AND d.holiday AND d.kind = 'hourly'
    UNION ALL
    SELECT h.emp, h.d, h.kind, 'holiday',
           greatest(0,
             coalesce((SELECT sum(b.pay) FROM base b
                       WHERE b.employee_id = h.emp AND b.pay_type <> 'salary'
                         AND b.work_date >= h.week - 28 AND b.work_date < h.week), 0)
             -- Overtime hours are not regular wages.
             - coalesce((SELECT sum(o.ot * o.hourly_rate) FROM over_days o
                         JOIN grip.employees e ON e.id = o.emp AND NOT e.overtime_exempt
                         WHERE o.emp = h.emp AND o.kind = 'hourly'
                           AND o.d >= h.week - 28 AND o.d < h.week), 0))
           * (1 + CASE
                    WHEN h.hire_date <= (h.d - make_interval(years => h.long_service_years))::date
                      THEN greatest(v.pct, CASE WHEN v.pct > 0 THEN h.long_service_pct ELSE 0 END)
                    ELSE v.pct
                  END / 100) / 20
    FROM holidays h
    CROSS JOIN LATERAL (
      SELECT coalesce(sum(CASE WHEN o.applies IS FALSE THEN 0 ELSE coalesce(o.rate_pct, c.rate_pct) END), 0) AS pct
      FROM grip.payroll_charges c
      LEFT JOIN grip.employee_payroll_rates o ON o.charge_id = c.id AND o.employee_id = h.emp
      WHERE c.tenant_id = grip.current_tenant_id() AND c.adds_to_wages AND c.name ILIKE '%vacation%'
        AND c.year = (SELECT max(y.year) FROM grip.payroll_charges y
                      WHERE y.tenant_id = grip.current_tenant_id() AND y.year <= extract(year FROM h.d))
    ) v
  )
  SELECT x.emp, x.d, x.pt, x.what, x.amount
  FROM extras x
  WHERE x.amount > 0 AND x.d >= p_from AND x.d < p_to;
$$;
GRANT EXECUTE ON FUNCTION grip.report_pay_extras(date, date) TO grip_app;

-- Everything that costs staff pay reads this, so the rules reach all of it.
CREATE OR REPLACE FUNCTION grip.report_pay(p_from date, p_to date)
RETURNS TABLE (employee_id uuid, work_date date, pay_type text, hours numeric, pay numeric)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT * FROM grip.report_pay_base(p_from, p_to)
  UNION ALL
  SELECT x.employee_id, x.work_date, x.pay_type, 0, x.pay FROM grip.report_pay_extras(p_from, p_to) x;
$$;

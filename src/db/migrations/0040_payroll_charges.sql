-- Grip — 0040 — the shop's payroll costs on top of wages (vacation pay, CPP,
-- EI, workers' compensation, or whatever applies where the shop is), by year
-- and editable by the shop.

CREATE TABLE grip.payroll_charges (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES grip.tenants(id) ON DELETE CASCADE,
  year          integer NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  name          text NOT NULL,
  rate_pct      numeric(7,4) NOT NULL CHECK (rate_pct >= 0 AND rate_pct <= 100),
  -- Per person per year. exempt_amount is spread evenly through the year;
  -- the charge applies to earnings above over_amount, up to up_to_amount.
  exempt_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (exempt_amount >= 0),
  over_amount   numeric(12,2) NOT NULL DEFAULT 0 CHECK (over_amount >= 0),
  up_to_amount  numeric(12,2) CHECK (up_to_amount > 0),
  -- Paid to the person (vacation pay), so the other charges apply to it too.
  adds_to_wages boolean NOT NULL DEFAULT false,
  on_salary     boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX payroll_charges_name_idx ON grip.payroll_charges (tenant_id, year, lower(name));

ALTER TABLE grip.payroll_charges ENABLE ROW LEVEL SECURITY;
CREATE POLICY payroll_charges_tenant_isolation ON grip.payroll_charges
  FOR ALL TO grip_app
  USING (grip.tenant_visible(tenant_id))
  WITH CHECK (grip.tenant_visible(tenant_id));
GRANT SELECT, INSERT, UPDATE, DELETE ON grip.payroll_charges TO grip_app;

-- Ontario employer figures for 2026 and 2027. Rows already there are left alone.
-- WSIB is the class P (Other services) rate; a shop's own statement may differ.
CREATE OR REPLACE FUNCTION grip.load_ontario_payroll_charges(p_tenant uuid)
RETURNS void
LANGUAGE sql
SET search_path = ''
AS $$
  INSERT INTO grip.payroll_charges
    (tenant_id, year, name, rate_pct, exempt_amount, over_amount, up_to_amount, adds_to_wages, on_salary)
  SELECT p_tenant, v.* FROM (VALUES
    (2026, 'Vacation pay', 4.00,    0,     0,      NULL::numeric, true,  false),
    (2026, 'CPP',          5.95, 3500,     0,      74600,         false, true),
    (2026, 'CPP2',         4.00,    0, 74600,      85000,         false, true),
    (2026, 'EI',           2.28,    0,     0,      68900,         false, true),
    (2026, 'WSIB',         1.28,    0,     0,     121700,         false, true),
    (2027, 'Vacation pay', 4.00,    0,     0,      NULL,          true,  false),
    (2027, 'CPP',          5.75, 3500,     0,      76700,         false, true),
    (2027, 'CPP2',         4.00,    0, 76700,      87400,         false, true),
    (2027, 'EI',           2.30,    0,     0,      70800,         false, true),
    (2027, 'WSIB',         1.29,    0,     0,     126700,         false, true)
  ) AS v
  ON CONFLICT DO NOTHING;
$$;
GRANT EXECUTE ON FUNCTION grip.load_ontario_payroll_charges(uuid) TO grip_app;

SELECT grip.load_ontario_payroll_charges(tenant_id)
FROM grip.tenant_settings
WHERE country = 'CA' AND upper(trim(region)) IN ('ON', 'ONTARIO');

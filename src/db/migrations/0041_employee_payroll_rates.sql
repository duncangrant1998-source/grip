-- Grip — 0041 — payroll costs that differ for one person: their own percentage or
-- limits, or a cost that doesn't apply to them. No row means the shop's rate.

CREATE TABLE grip.employee_payroll_rates (
  tenant_id     uuid NOT NULL REFERENCES grip.tenants(id) ON DELETE CASCADE,
  employee_id   uuid NOT NULL REFERENCES grip.employees(id) ON DELETE CASCADE,
  charge_id     uuid NOT NULL REFERENCES grip.payroll_charges(id) ON DELETE CASCADE,
  applies       boolean NOT NULL DEFAULT true,
  rate_pct      numeric(7,4) NOT NULL CHECK (rate_pct >= 0 AND rate_pct <= 100),
  exempt_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (exempt_amount >= 0),
  over_amount   numeric(12,2) NOT NULL DEFAULT 0 CHECK (over_amount >= 0),
  up_to_amount  numeric(12,2) CHECK (up_to_amount > 0),
  PRIMARY KEY (employee_id, charge_id)
);
CREATE INDEX employee_payroll_rates_tenant_idx ON grip.employee_payroll_rates (tenant_id);
CREATE INDEX employee_payroll_rates_charge_idx ON grip.employee_payroll_rates (charge_id);

ALTER TABLE grip.employee_payroll_rates ENABLE ROW LEVEL SECURITY;
CREATE POLICY employee_payroll_rates_tenant_isolation ON grip.employee_payroll_rates
  FOR ALL TO grip_app
  USING (grip.tenant_visible(tenant_id))
  WITH CHECK (grip.tenant_visible(tenant_id));
GRANT SELECT, INSERT, UPDATE, DELETE ON grip.employee_payroll_rates TO grip_app;

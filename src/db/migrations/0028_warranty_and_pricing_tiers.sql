-- Grip — 0028 — schema for four shop-side additions:
--
--   * parts carry their own internal and manufacturer/supplier warranty text,
--     and a part line can show the manufacturer's wording on the invoice
--   * a work order can carry vehicle check-in photos (the walk-around done
--     when a car arrives), so a damage dispute has something to point at
--   * customer pricing (CP) tiers — a markup over cost for parts, and a rate
--     adjustment for labour — settable per customer and overridable per line
--   * a warranty ledger: marking a line as warranty zeroes what the customer
--     pays for it and records the claim (which part, which tech) so the
--     admin side can see which parts or technicians keep coming back
--   * recurring business costs (rent, utilities, insurance, pay...) the admin
--     can log, to compare against what is coming in
--
-- All additive. Nothing here changes what an existing shop already sees:
-- every new column defaults to "off"/zero/null and every new table is empty
-- until someone uses the feature.

-- ---------------------------------------------------------------------------
-- Parts: internal + manufacturer warranty text
-- ---------------------------------------------------------------------------

ALTER TABLE grip.parts
  ADD COLUMN IF NOT EXISTS internal_warranty_text text,
  ADD COLUMN IF NOT EXISTS manufacturer_warranty_text text,
  -- Whether a new line for this part defaults to showing the manufacturer's
  -- warranty on the invoice. The advisor can still flip it per line.
  ADD COLUMN IF NOT EXISTS manufacturer_warranty_apply_default boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN grip.parts.internal_warranty_text IS
  'What the shop itself warranties on this part. Never printed on a customer document — internal reference only.';
COMMENT ON COLUMN grip.parts.manufacturer_warranty_text IS
  'The manufacturer or supplier''s warranty terms. Printed on a work order line only when that line''s show_manufacturer_warranty is on.';

-- ---------------------------------------------------------------------------
-- Customer pricing (CP) tiers
-- ---------------------------------------------------------------------------
-- A tier is a markup over a part's cost, and a percentage adjustment to the
-- shop's labour rate. "Standard" (the walk-in rate) is a tier like any other,
-- just the one flagged as default. Rates are basis points, same convention
-- as tax — no floating point near money.

CREATE TABLE grip.customer_pricing_tiers (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                 uuid NOT NULL REFERENCES grip.tenants(id) ON DELETE CASCADE,
  name                      text NOT NULL,
  -- Parts price = cost * (1 + parts_markup_bps / 10000). 2000 = 20% over cost.
  parts_markup_bps          integer NOT NULL DEFAULT 2000
                              CHECK (parts_markup_bps >= 0 AND parts_markup_bps <= 100000),
  -- Suggested labour rate = shop's default rate * (1 + adjustment / 10000).
  -- Negative allowed (a discounted rate); the advisor can still type any rate.
  labour_rate_adjustment_bps integer NOT NULL DEFAULT 0
                              CHECK (labour_rate_adjustment_bps >= -10000 AND labour_rate_adjustment_bps <= 100000),
  is_default                boolean NOT NULL DEFAULT false,
  is_active                 boolean NOT NULL DEFAULT true,
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX customer_pricing_tiers_tenant_name_key
  ON grip.customer_pricing_tiers (tenant_id, lower(name));
CREATE UNIQUE INDEX customer_pricing_tiers_one_default_per_tenant
  ON grip.customer_pricing_tiers (tenant_id) WHERE is_default;

ALTER TABLE grip.tenant_settings
  ADD COLUMN IF NOT EXISTS default_parts_markup_bps integer NOT NULL DEFAULT 2000
    CHECK (default_parts_markup_bps >= 0 AND default_parts_markup_bps <= 100000);
COMMENT ON COLUMN grip.tenant_settings.default_parts_markup_bps IS
  'The markup a new "Standard" pricing tier is created with. What a regular walk-in customer pays over cost.';

ALTER TABLE grip.customers
  ADD COLUMN IF NOT EXISTS pricing_tier_id uuid REFERENCES grip.customer_pricing_tiers(id) ON DELETE SET NULL;
COMMENT ON COLUMN grip.customers.pricing_tier_id IS
  'Standing CP tier for this customer (a fleet account, a friends-and-family rate...). Null means the shop''s default tier.';

ALTER TABLE grip.work_order_part_lines
  ADD COLUMN IF NOT EXISTS pricing_tier_id uuid REFERENCES grip.customer_pricing_tiers(id) ON DELETE SET NULL,
  -- Snapshotted per line, same spirit as unit_price: shown on the invoice
  -- only when the advisor has it switched on for this particular use.
  ADD COLUMN IF NOT EXISTS show_manufacturer_warranty boolean NOT NULL DEFAULT false,
  -- Warranty work: the customer pays nothing for this line. Cost is still
  -- tracked (unit_cost * qty already on the row) so margin/warranty reporting
  -- is not affected.
  ADD COLUMN IF NOT EXISTS is_warranty boolean NOT NULL DEFAULT false;

ALTER TABLE grip.work_order_labour_lines
  ADD COLUMN IF NOT EXISTS pricing_tier_id uuid REFERENCES grip.customer_pricing_tiers(id) ON DELETE SET NULL,
  -- Warranty labour: billed_hours stays (so the customer can still be told
  -- how long the job took) but the customer is charged nothing for it.
  ADD COLUMN IF NOT EXISTS is_warranty boolean NOT NULL DEFAULT false;

-- ---------------------------------------------------------------------------
-- Vehicle check-in photos
-- ---------------------------------------------------------------------------
-- The walk-around a service advisor does when a car arrives: four sides plus
-- anything else worth a photo, with a damage note. Kept on the work order so
-- "it was like that when it came in" has something behind it. Stored as bytes
-- in the database, same reasoning as the shop logo (no object storage wired up
-- yet) but capped higher since these are evidence photos, not a letterhead.

CREATE TYPE grip.checkin_photo_position AS ENUM ('front', 'rear', 'left', 'right', 'other');

CREATE TABLE grip.work_order_checkin_photos (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES grip.tenants(id) ON DELETE CASCADE,
  work_order_id uuid NOT NULL REFERENCES grip.work_orders(id) ON DELETE CASCADE,
  position      grip.checkin_photo_position NOT NULL DEFAULT 'other',
  note          text,
  mime_type     text NOT NULL,
  byte_size     integer NOT NULL,
  content       bytea NOT NULL,
  created_by    uuid REFERENCES grip.users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX checkin_photos_wo_idx ON grip.work_order_checkin_photos (tenant_id, work_order_id, created_at);

-- ---------------------------------------------------------------------------
-- Warranty ledger
-- ---------------------------------------------------------------------------
-- Append-only, same spirit as stock_movements: a record of every time a line
-- was put on warranty, which part (if any) and which technician it is
-- attributed to, so admin can see a part that keeps coming back or a tech
-- whose jobs keep generating warranty work. Not updated or deleted — turning
-- warranty off a line does not erase that it once happened.

CREATE TYPE grip.warranty_claim_kind AS ENUM ('part', 'labour');

CREATE TABLE grip.warranty_claims (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES grip.tenants(id) ON DELETE CASCADE,
  work_order_id  uuid NOT NULL REFERENCES grip.work_orders(id) ON DELETE CASCADE,
  kind           grip.warranty_claim_kind NOT NULL,
  part_line_id   uuid REFERENCES grip.work_order_part_lines(id) ON DELETE SET NULL,
  labour_line_id uuid REFERENCES grip.work_order_labour_lines(id) ON DELETE SET NULL,
  -- Kept even if the part or tech record is later removed — the claim still
  -- happened, so sku/name are snapshotted alongside the id.
  part_id        uuid REFERENCES grip.parts(id) ON DELETE SET NULL,
  part_sku       text,
  part_description text,
  tech_id        uuid REFERENCES grip.employees(id) ON DELETE SET NULL,
  tech_name      text,
  cost           numeric(12,2) NOT NULL DEFAULT 0,
  note           text,
  created_by     uuid REFERENCES grip.users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (kind = 'part' OR part_line_id IS NULL),
  CHECK (kind = 'labour' OR labour_line_id IS NULL)
);
CREATE INDEX warranty_claims_tenant_part_idx ON grip.warranty_claims (tenant_id, part_id);
CREATE INDEX warranty_claims_tenant_tech_idx ON grip.warranty_claims (tenant_id, tech_id);
CREATE INDEX warranty_claims_wo_idx ON grip.warranty_claims (work_order_id);

-- ---------------------------------------------------------------------------
-- Business overhead
-- ---------------------------------------------------------------------------
-- What it costs the shop to be open: rent, utilities, disposal fees, insurance,
-- pay, or anything else the admin wants tracked, to compare against revenue.

CREATE TYPE grip.expense_frequency AS ENUM ('monthly', 'annual', 'one_time');

CREATE TABLE grip.business_expenses (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES grip.tenants(id) ON DELETE CASCADE,
  name        text NOT NULL,
  category    text,
  amount      numeric(12,2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
  frequency   grip.expense_frequency NOT NULL DEFAULT 'monthly',
  note        text,
  is_active   boolean NOT NULL DEFAULT true,
  created_by  uuid REFERENCES grip.users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX business_expenses_tenant_idx ON grip.business_expenses (tenant_id) WHERE is_active;

-- ---------------------------------------------------------------------------
-- RLS + grants for everything new
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'customer_pricing_tiers', 'work_order_checkin_photos', 'warranty_claims', 'business_expenses'
  ]
  LOOP
    EXECUTE format('ALTER TABLE grip.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON grip.%I
         FOR ALL TO grip_app
         USING (grip.tenant_visible(tenant_id))
         WITH CHECK (grip.tenant_visible(tenant_id))',
      t || '_tenant_isolation', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON grip.%I TO grip_app', t);
  END LOOP;
END $$;

-- The warranty ledger is append-only, same as stock_movements and audit_log.
REVOKE UPDATE, DELETE ON grip.warranty_claims FROM grip_app;

-- ---------------------------------------------------------------------------
-- Give every existing shop a "Standard" pricing tier
-- ---------------------------------------------------------------------------
-- So the feature is immediately usable rather than an empty picker. Built at
-- whatever default markup the shop already has (2000 bps / 20% out of the
-- box), flagged as the default tier. No customer is assigned to it — a null
-- pricing_tier_id already means "use the shop's default tier".

INSERT INTO grip.customer_pricing_tiers (tenant_id, name, parts_markup_bps, labour_rate_adjustment_bps, is_default)
SELECT t.id, 'Standard', coalesce(ts.default_parts_markup_bps, 2000), 0, true
FROM grip.tenants t
LEFT JOIN grip.tenant_settings ts ON ts.tenant_id = t.id
WHERE NOT EXISTS (
  SELECT 1 FROM grip.customer_pricing_tiers WHERE tenant_id = t.id AND is_default
);

-- Grip — 0029 — functions for 0028's tables: CP pricing tiers, warranty on a
-- line, vehicle check-in photos, business overhead.
--
-- Same rules as every other migration here: SECURITY INVOKER, runs as
-- grip_app under RLS, actor identity from the verified session setting.

-- ---------------------------------------------------------------------------
-- Customer pricing tiers
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION grip.create_pricing_tier(
  p_name                       text,
  p_parts_markup_pct           numeric,
  p_labour_rate_adjustment_pct numeric DEFAULT 0,
  p_is_default                 boolean DEFAULT false
)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := grip.current_tenant_id();
  v_id     uuid;
BEGIN
  IF coalesce(trim(p_name), '') = '' THEN
    RAISE EXCEPTION 'give the tier a name' USING ERRCODE = 'check_violation';
  END IF;

  IF p_is_default THEN
    UPDATE grip.customer_pricing_tiers SET is_default = false WHERE tenant_id = v_tenant AND is_default;
  END IF;

  INSERT INTO grip.customer_pricing_tiers
    (tenant_id, name, parts_markup_bps, labour_rate_adjustment_bps, is_default)
  VALUES
    (v_tenant, trim(p_name), round(p_parts_markup_pct * 100)::integer,
     round(p_labour_rate_adjustment_pct * 100)::integer, p_is_default)
  RETURNING id INTO v_id;

  PERFORM grip.log_audit('pricing_tier.created', 'pricing_tier', v_id,
    jsonb_build_object('name', trim(p_name), 'parts_markup_pct', p_parts_markup_pct));
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION grip.update_pricing_tier(
  p_id                         uuid,
  p_name                       text,
  p_parts_markup_pct           numeric,
  p_labour_rate_adjustment_pct numeric,
  p_is_default                 boolean,
  p_is_active                  boolean
)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := grip.current_tenant_id();
BEGIN
  PERFORM 1 FROM grip.customer_pricing_tiers WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'pricing tier not found'; END IF;
  IF coalesce(trim(p_name), '') = '' THEN
    RAISE EXCEPTION 'give the tier a name' USING ERRCODE = 'check_violation';
  END IF;

  IF p_is_default THEN
    UPDATE grip.customer_pricing_tiers
    SET is_default = false WHERE tenant_id = v_tenant AND is_default AND id <> p_id;
  END IF;

  UPDATE grip.customer_pricing_tiers
  SET name = trim(p_name),
      parts_markup_bps = round(p_parts_markup_pct * 100)::integer,
      labour_rate_adjustment_bps = round(p_labour_rate_adjustment_pct * 100)::integer,
      is_default = p_is_default,
      -- A retired default stops being default too — one or the other, never both.
      is_active = p_is_active OR p_is_default,
      updated_at = now()
  WHERE id = p_id;

  PERFORM grip.log_audit('pricing_tier.updated', 'pricing_tier', p_id,
    jsonb_build_object('name', trim(p_name)));
END;
$$;

-- What a part line's price and a labour line's suggested rate should be under
-- a tier. Centralised so add-time and change-after-the-fact use one formula.
CREATE OR REPLACE FUNCTION grip.tiered_part_price(p_unit_cost numeric, p_tier_id uuid)
RETURNS numeric
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_tier_id IS NULL OR p_unit_cost IS NULL OR p_unit_cost <= 0 THEN NULL
    ELSE round(p_unit_cost * (1 + t.parts_markup_bps / 10000.0), 2)
  END
  FROM grip.customer_pricing_tiers t WHERE t.id = p_tier_id
$$;

CREATE OR REPLACE FUNCTION grip.tiered_labour_rate(p_shop_rate numeric, p_tier_id uuid)
RETURNS numeric
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_tier_id IS NULL OR p_shop_rate IS NULL THEN NULL
    ELSE round(p_shop_rate * (1 + t.labour_rate_adjustment_bps / 10000.0), 2)
  END
  FROM grip.customer_pricing_tiers t WHERE t.id = p_tier_id
$$;

-- Changing the tier on a part line already on an open order recomputes its
-- price right away — the whole point of the dropdown being per line.
CREATE OR REPLACE FUNCTION grip.set_part_line_pricing_tier(p_line_id uuid, p_tier_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_user  uuid := grip.current_user_id();
  v_line  grip.work_order_part_lines%ROWTYPE;
  v_wo    grip.work_orders%ROWTYPE;
  v_part  grip.parts%ROWTYPE;
  v_price numeric;
BEGIN
  SELECT * INTO v_line FROM grip.work_order_part_lines WHERE id = p_line_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'part line not found'; END IF;
  SELECT * INTO v_wo FROM grip.work_orders WHERE id = v_line.work_order_id FOR UPDATE;
  PERFORM grip.assert_work_order_editable(v_wo.status);

  IF p_tier_id IS NOT NULL THEN
    PERFORM 1 FROM grip.customer_pricing_tiers WHERE id = p_tier_id AND is_active;
    IF NOT FOUND THEN RAISE EXCEPTION 'pricing tier not found'; END IF;
  END IF;

  SELECT * INTO v_part FROM grip.parts WHERE id = v_line.part_id;
  v_price := grip.tiered_part_price(v_part.unit_cost, p_tier_id);

  UPDATE grip.work_order_part_lines
  SET pricing_tier_id = p_tier_id,
      unit_price = coalesce(v_price, v_line.unit_price),
      edited_by_user_id = v_user, edited_at = now(), updated_at = now()
  WHERE id = p_line_id;

  PERFORM grip.recalculate_work_order(v_line.work_order_id);
  PERFORM grip.log_audit('part.pricing_tier_changed', 'work_order', v_line.work_order_id,
    jsonb_build_object('line', p_line_id, 'tier', p_tier_id, 'price', coalesce(v_price, v_line.unit_price)));
END;
$$;

-- ---------------------------------------------------------------------------
-- Manufacturer warranty shown on the invoice, per part line
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION grip.set_part_line_manufacturer_warranty(p_line_id uuid, p_show boolean)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_user uuid := grip.current_user_id();
  v_line grip.work_order_part_lines%ROWTYPE;
  v_wo   grip.work_orders%ROWTYPE;
BEGIN
  SELECT * INTO v_line FROM grip.work_order_part_lines WHERE id = p_line_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'part line not found'; END IF;
  SELECT * INTO v_wo FROM grip.work_orders WHERE id = v_line.work_order_id FOR UPDATE;
  PERFORM grip.assert_work_order_editable(v_wo.status);

  IF v_line.show_manufacturer_warranty = p_show THEN RETURN; END IF;

  UPDATE grip.work_order_part_lines
  SET show_manufacturer_warranty = p_show, edited_by_user_id = v_user, edited_at = now(), updated_at = now()
  WHERE id = p_line_id;

  PERFORM grip.log_audit('part.manufacturer_warranty_display_changed', 'work_order', v_line.work_order_id,
    jsonb_build_object('line', p_line_id, 'show', p_show));
END;
$$;

-- ---------------------------------------------------------------------------
-- Warranty on a line: the customer pays nothing, the claim is logged
-- ---------------------------------------------------------------------------

-- Turning warranty ON for a part line needs a technician attributed to it —
-- part lines carry no tech of their own, unlike labour, so the advisor says
-- who was on the vehicle when the work that is now failing was done.
CREATE OR REPLACE FUNCTION grip.set_part_line_warranty(
  p_line_id   uuid,
  p_warranty  boolean,
  p_tech_id   uuid DEFAULT NULL,
  p_note      text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_user uuid := grip.current_user_id();
  v_line grip.work_order_part_lines%ROWTYPE;
  v_wo   grip.work_orders%ROWTYPE;
  v_part grip.parts%ROWTYPE;
  v_tech grip.employees%ROWTYPE;
BEGIN
  SELECT * INTO v_line FROM grip.work_order_part_lines WHERE id = p_line_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'part line not found'; END IF;
  SELECT * INTO v_wo FROM grip.work_orders WHERE id = v_line.work_order_id FOR UPDATE;
  PERFORM grip.assert_work_order_editable(v_wo.status);

  IF v_line.is_warranty = p_warranty THEN RETURN; END IF;

  IF p_tech_id IS NOT NULL THEN
    SELECT * INTO v_tech FROM grip.employees WHERE id = p_tech_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'technician not found'; END IF;
  END IF;

  UPDATE grip.work_order_part_lines
  SET is_warranty = p_warranty, edited_by_user_id = v_user, edited_at = now(), updated_at = now()
  WHERE id = p_line_id;

  IF p_warranty THEN
    SELECT * INTO v_part FROM grip.parts WHERE id = v_line.part_id;
    INSERT INTO grip.warranty_claims
      (tenant_id, work_order_id, kind, part_line_id, part_id, part_sku, part_description,
       tech_id, tech_name, cost, note, created_by)
    VALUES
      (v_wo.tenant_id, v_line.work_order_id, 'part', p_line_id, v_line.part_id,
       v_part.sku, v_part.description, p_tech_id, v_tech.full_name,
       v_line.qty * v_line.unit_cost, nullif(trim(coalesce(p_note, '')), ''), v_user);
  END IF;

  PERFORM grip.recalculate_work_order(v_line.work_order_id);
  PERFORM grip.log_audit('part.warranty_changed', 'work_order', v_line.work_order_id,
    jsonb_build_object('line', p_line_id, 'warranty', p_warranty, 'tech', p_tech_id));
END;
$$;

-- Labour already carries its own tech_id, so turning warranty on needs nothing
-- further from the advisor.
CREATE OR REPLACE FUNCTION grip.set_labour_line_warranty(
  p_line_id  uuid,
  p_warranty boolean,
  p_note     text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_user uuid := grip.current_user_id();
  v_line grip.work_order_labour_lines%ROWTYPE;
  v_wo   grip.work_orders%ROWTYPE;
  v_tech grip.employees%ROWTYPE;
BEGIN
  SELECT * INTO v_line FROM grip.work_order_labour_lines WHERE id = p_line_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'labour line not found'; END IF;
  SELECT * INTO v_wo FROM grip.work_orders WHERE id = v_line.work_order_id FOR UPDATE;
  PERFORM grip.assert_work_order_labour_editable(v_wo.status);

  IF v_line.is_warranty = p_warranty THEN RETURN; END IF;

  UPDATE grip.work_order_labour_lines
  SET is_warranty = p_warranty, edited_by_user_id = v_user, edited_at = now(), updated_at = now()
  WHERE id = p_line_id;

  IF p_warranty THEN
    IF v_line.tech_id IS NOT NULL THEN
      SELECT * INTO v_tech FROM grip.employees WHERE id = v_line.tech_id;
    END IF;
    INSERT INTO grip.warranty_claims
      (tenant_id, work_order_id, kind, labour_line_id, tech_id, tech_name, cost, note, created_by)
    VALUES
      (v_wo.tenant_id, v_line.work_order_id, 'labour', p_line_id, v_line.tech_id,
       v_tech.full_name, v_line.billed_hours * v_line.rate, nullif(trim(coalesce(p_note, '')), ''), v_user);
  END IF;

  PERFORM grip.recalculate_work_order(v_line.work_order_id);
  PERFORM grip.log_audit('labour.warranty_changed', 'work_order', v_line.work_order_id,
    jsonb_build_object('line', p_line_id, 'warranty', p_warranty));
END;
$$;

-- ---------------------------------------------------------------------------
-- Totals: a warranty line charges the customer nothing
-- ---------------------------------------------------------------------------
-- Replaces 0004's version. The only change is the two FILTER clauses: a
-- warranty line keeps its hours/qty and rate/price (so efficiency and cost
-- tracking are unaffected) but contributes zero to what the customer owes.

CREATE OR REPLACE FUNCTION grip.recalculate_work_order(p_work_order_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_wo              grip.work_orders%ROWTYPE;
  v_labour          numeric(12,2) := 0;
  v_parts           numeric(12,2) := 0;
  v_taxable_labour  numeric(12,2) := 0;
  v_taxable_parts   numeric(12,2) := 0;
  v_tax_total       numeric(12,2) := 0;
  v_rate            grip.tax_rates%ROWTYPE;
  v_component       RECORD;
  v_base            numeric(12,2);
  v_amount          numeric(12,2);
BEGIN
  SELECT * INTO v_wo FROM grip.work_orders WHERE id = p_work_order_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'work order % not found in this tenant', p_work_order_id;
  END IF;

  SELECT
    coalesce(sum(billed_hours * rate) FILTER (WHERE NOT is_warranty), 0),
    coalesce(sum(billed_hours * rate) FILTER (WHERE is_taxable AND NOT is_warranty), 0)
  INTO v_labour, v_taxable_labour
  FROM grip.work_order_labour_lines WHERE work_order_id = p_work_order_id;

  SELECT
    coalesce(sum(qty * unit_price) FILTER (WHERE NOT is_warranty), 0),
    coalesce(sum(qty * unit_price) FILTER (WHERE is_taxable AND NOT is_warranty), 0)
  INTO v_parts, v_taxable_parts
  FROM grip.work_order_part_lines WHERE work_order_id = p_work_order_id;

  DELETE FROM grip.work_order_taxes WHERE work_order_id = p_work_order_id;

  IF v_wo.tax_rate_id IS NOT NULL THEN
    SELECT * INTO v_rate FROM grip.tax_rates WHERE id = v_wo.tax_rate_id;

    IF FOUND THEN
      FOR v_component IN
        SELECT * FROM grip.tax_rate_components
        WHERE tax_rate_id = v_rate.id
        ORDER BY sort_order, name
      LOOP
        v_base :=
          (CASE WHEN v_rate.applies_to_labour THEN v_taxable_labour ELSE 0 END) +
          (CASE WHEN v_rate.applies_to_parts  THEN v_taxable_parts  ELSE 0 END);

        v_amount := round(v_base * v_component.rate_bps / 10000.0, 2);
        v_tax_total := v_tax_total + v_amount;

        INSERT INTO grip.work_order_taxes
          (tenant_id, work_order_id, component_name, rate_bps, taxable_base, amount, sort_order)
        VALUES
          (v_wo.tenant_id, p_work_order_id, v_component.name, v_component.rate_bps,
           v_base, v_amount, v_component.sort_order);
      END LOOP;
    END IF;
  END IF;

  UPDATE grip.work_orders
  SET labour_subtotal = v_labour,
      parts_subtotal  = v_parts,
      subtotal        = v_labour + v_parts,
      tax_total       = v_tax_total,
      total           = v_labour + v_parts + v_tax_total
  WHERE id = p_work_order_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- add_part_to_work_order / add_labour_line — CP tier + warranty-on-add
-- ---------------------------------------------------------------------------
-- Replaces 0005's version. New trailing parameters only, so every existing
-- caller (service shortcuts included) is unaffected and keeps catalog pricing
-- unless a tier is actually in play.
--
-- A new trailing parameter changes the function's type signature, which
-- CREATE OR REPLACE treats as a different overload rather than a
-- replacement — so the old signature is dropped explicitly first, the same
-- way 0006 and 0013 do it when a signature changes.
DROP FUNCTION IF EXISTS grip.add_part_to_work_order(uuid, uuid, integer, uuid, boolean, numeric);

CREATE OR REPLACE FUNCTION grip.add_part_to_work_order(
  p_work_order_id   uuid,
  p_part_id         uuid,
  p_qty             integer,
  p_user_id         uuid,
  p_allow_backorder boolean DEFAULT false,
  p_unit_price      numeric DEFAULT NULL,
  p_pricing_tier_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_tenant     uuid := grip.current_tenant_id();
  v_wo         grip.work_orders%ROWTYPE;
  v_part       grip.parts%ROWTYPE;
  v_stock      grip.part_stock%ROWTYPE;
  v_customer   grip.customers%ROWTYPE;
  v_available  integer;
  v_reserve    integer;
  v_backorder  integer;
  v_tier_id    uuid;
  v_price      numeric;
  v_line_id    uuid;
BEGIN
  IF p_qty <= 0 THEN
    RAISE EXCEPTION 'quantity must be positive';
  END IF;

  SELECT * INTO v_wo FROM grip.work_orders WHERE id = p_work_order_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'work order % not found in this tenant', p_work_order_id;
  END IF;
  IF v_wo.status NOT IN ('quote', 'approved', 'in_progress') THEN
    RAISE EXCEPTION 'cannot add parts to a work order that is %', v_wo.status
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT * INTO v_part FROM grip.parts WHERE id = p_part_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'part % not found in this tenant', p_part_id;
  END IF;

  SELECT * INTO v_stock FROM grip.part_stock WHERE part_id = p_part_id FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO grip.part_stock (part_id, tenant_id) VALUES (p_part_id, v_tenant)
    RETURNING * INTO v_stock;
  END IF;

  v_available := v_stock.qty_on_hand - v_stock.qty_reserved;
  v_reserve   := least(p_qty, greatest(v_available, 0));
  v_backorder := p_qty - v_reserve;

  IF v_backorder > 0 AND NOT p_allow_backorder THEN
    RAISE EXCEPTION
      'insufficient stock for %: % available, % requested',
      v_part.sku, greatest(v_available, 0), p_qty
      USING ERRCODE = 'check_violation';
  END IF;

  IF v_reserve > 0 THEN
    UPDATE grip.part_stock
    SET qty_reserved = qty_reserved + v_reserve, updated_at = now()
    WHERE part_id = p_part_id;

    INSERT INTO grip.stock_movements
      (tenant_id, part_id, kind, delta, ref_type, ref_id, user_id, note)
    VALUES
      (v_tenant, p_part_id, 'reserve', v_reserve, 'work_order', p_work_order_id,
       p_user_id, 'reserved for work order ' || v_wo.number);
  END IF;

  -- Pricing: an explicit price wins outright (the advisor typed one). Failing
  -- that, an explicit tier for this line, then the customer's own standing
  -- tier, then the part's catalog price — never the shop's default tier
  -- silently, so a shop that has never touched pricing tiers sees no change.
  SELECT * INTO v_customer FROM grip.customers WHERE id = v_wo.customer_id;
  v_tier_id := coalesce(p_pricing_tier_id, v_customer.pricing_tier_id);
  v_price := grip.tiered_part_price(v_part.unit_cost, v_tier_id);

  INSERT INTO grip.work_order_part_lines
    (tenant_id, work_order_id, part_id, description, qty, unit_cost, unit_price,
     qty_reserved, qty_backordered, added_by_user_id, pricing_tier_id, show_manufacturer_warranty)
  VALUES
    (v_tenant, p_work_order_id, p_part_id, v_part.description, p_qty,
     v_part.unit_cost, coalesce(p_unit_price, v_price, v_part.unit_price),
     v_reserve, v_backorder, p_user_id, v_tier_id, v_part.manufacturer_warranty_apply_default)
  RETURNING id INTO v_line_id;

  PERFORM grip.recalculate_work_order(p_work_order_id);
  PERFORM grip.log_audit('part.added', 'work_order', p_work_order_id,
    jsonb_build_object('line', v_line_id, 'sku', v_part.sku, 'description', v_part.description,
                       'qty', p_qty, 'reserved', v_reserve, 'backordered', v_backorder),
    p_user_id);
  RETURN v_line_id;
END;
$$;

DROP FUNCTION IF EXISTS grip.add_labour_line(
  uuid, text, numeric, numeric, numeric, grip.labour_billing_mode, uuid, boolean);

CREATE OR REPLACE FUNCTION grip.add_labour_line(
  p_work_order_id uuid,
  p_description   text,
  p_hours         numeric,
  p_actual_hours  numeric DEFAULT NULL,
  p_rate          numeric DEFAULT NULL,
  p_mode          grip.labour_billing_mode DEFAULT NULL,
  p_tech_id       uuid DEFAULT NULL,
  p_taxable       boolean DEFAULT true,
  p_pricing_tier_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_tenant   uuid := grip.current_tenant_id();
  v_user     uuid := grip.current_user_id();
  v_wo       grip.work_orders%ROWTYPE;
  v_settings grip.tenant_settings%ROWTYPE;
  v_customer grip.customers%ROWTYPE;
  v_mode     grip.labour_billing_mode;
  v_rate     numeric;
  v_billed   numeric;
  v_actual   numeric;
  v_tier_id  uuid;
  v_id       uuid;
BEGIN
  IF coalesce(trim(p_description), '') = '' THEN
    RAISE EXCEPTION 'a labour line needs a description' USING ERRCODE = 'check_violation';
  END IF;
  IF p_hours IS NULL OR p_hours < 0 THEN
    RAISE EXCEPTION 'hours cannot be negative' USING ERRCODE = 'check_violation';
  END IF;

  SELECT * INTO v_wo FROM grip.work_orders WHERE id = p_work_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'work order not found'; END IF;
  PERFORM grip.assert_work_order_labour_editable(v_wo.status);

  IF p_tech_id IS NOT NULL THEN
    PERFORM 1 FROM grip.employees WHERE id = p_tech_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'technician not found'; END IF;
  END IF;

  SELECT * INTO v_settings FROM grip.tenant_settings WHERE tenant_id = v_tenant;
  SELECT * INTO v_customer FROM grip.customers WHERE id = v_wo.customer_id;
  v_mode := coalesce(p_mode, v_wo.labour_billing_mode);

  -- Same precedence as parts: an explicit rate wins; otherwise an explicit
  -- tier for this line, then the customer's own tier, then the shop rate.
  v_tier_id := coalesce(p_pricing_tier_id, v_customer.pricing_tier_id);
  v_rate := coalesce(p_rate, grip.tiered_labour_rate(v_settings.default_labour_rate, v_tier_id),
                      v_settings.default_labour_rate, 0);

  IF v_mode = 'straight_time' THEN
    v_billed := p_hours;
    v_actual := p_hours;
  ELSE
    v_billed := p_hours;
    v_actual := coalesce(p_actual_hours, 0);
  END IF;

  INSERT INTO grip.work_order_labour_lines
    (tenant_id, work_order_id, description, billed_hours, actual_hours, rate,
     billing_mode, tech_id, is_taxable, added_by_user_id, pricing_tier_id)
  VALUES
    (v_tenant, p_work_order_id, trim(p_description), v_billed, v_actual, v_rate,
     v_mode, p_tech_id, p_taxable, v_user, v_tier_id)
  RETURNING id INTO v_id;

  PERFORM grip.recalculate_work_order(p_work_order_id);
  PERFORM grip.log_audit('labour.added', 'work_order', p_work_order_id,
    jsonb_build_object('line', v_id, 'description', trim(p_description),
                       'hours', v_billed, 'rate', v_rate, 'mode', v_mode));
  RETURN v_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- Vehicle check-in photos
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION grip.add_checkin_photo(
  p_work_order_id uuid,
  p_position      grip.checkin_photo_position,
  p_note          text,
  p_mime_type     text,
  p_byte_size     integer,
  p_content       bytea
)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := grip.current_tenant_id();
  v_user   uuid := grip.current_user_id();
  v_id     uuid;
BEGIN
  PERFORM 1 FROM grip.work_orders WHERE id = p_work_order_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'work order not found'; END IF;

  IF p_byte_size IS NULL OR p_byte_size <= 0 OR p_byte_size > 8_000_000 THEN
    RAISE EXCEPTION 'photos must be under 8 MB' USING ERRCODE = 'check_violation';
  END IF;

  INSERT INTO grip.work_order_checkin_photos
    (tenant_id, work_order_id, position, note, mime_type, byte_size, content, created_by)
  VALUES
    (v_tenant, p_work_order_id, p_position, nullif(trim(coalesce(p_note, '')), ''),
     p_mime_type, p_byte_size, p_content, v_user)
  RETURNING id INTO v_id;

  PERFORM grip.log_audit('checkin_photo.added', 'work_order', p_work_order_id,
    jsonb_build_object('photo', v_id, 'position', p_position));
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION grip.remove_checkin_photo(p_photo_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_photo grip.work_order_checkin_photos%ROWTYPE;
BEGIN
  SELECT * INTO v_photo FROM grip.work_order_checkin_photos WHERE id = p_photo_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'photo not found'; END IF;

  DELETE FROM grip.work_order_checkin_photos WHERE id = p_photo_id;
  PERFORM grip.log_audit('checkin_photo.removed', 'work_order', v_photo.work_order_id,
    jsonb_build_object('photo', p_photo_id, 'position', v_photo.position));
END;
$$;

-- ---------------------------------------------------------------------------
-- Business overhead
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION grip.create_business_expense(
  p_name      text,
  p_category  text,
  p_amount    numeric,
  p_frequency grip.expense_frequency,
  p_note      text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := grip.current_tenant_id();
  v_user   uuid := grip.current_user_id();
  v_id     uuid;
BEGIN
  IF coalesce(trim(p_name), '') = '' THEN
    RAISE EXCEPTION 'give the cost a name' USING ERRCODE = 'check_violation';
  END IF;
  IF p_amount IS NULL OR p_amount < 0 THEN
    RAISE EXCEPTION 'amount cannot be negative' USING ERRCODE = 'check_violation';
  END IF;

  INSERT INTO grip.business_expenses
    (tenant_id, name, category, amount, frequency, note, created_by)
  VALUES
    (v_tenant, trim(p_name), nullif(trim(coalesce(p_category, '')), ''), p_amount, p_frequency,
     nullif(trim(coalesce(p_note, '')), ''), v_user)
  RETURNING id INTO v_id;

  PERFORM grip.log_audit('business_expense.created', 'business_expense', v_id,
    jsonb_build_object('name', trim(p_name), 'amount', p_amount, 'frequency', p_frequency));
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION grip.update_business_expense(
  p_id        uuid,
  p_name      text,
  p_category  text,
  p_amount    numeric,
  p_frequency grip.expense_frequency,
  p_note      text,
  p_is_active boolean
)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  PERFORM 1 FROM grip.business_expenses WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'cost not found'; END IF;
  IF coalesce(trim(p_name), '') = '' THEN
    RAISE EXCEPTION 'give the cost a name' USING ERRCODE = 'check_violation';
  END IF;
  IF p_amount IS NULL OR p_amount < 0 THEN
    RAISE EXCEPTION 'amount cannot be negative' USING ERRCODE = 'check_violation';
  END IF;

  UPDATE grip.business_expenses
  SET name = trim(p_name), category = nullif(trim(coalesce(p_category, '')), ''),
      amount = p_amount, frequency = p_frequency, note = nullif(trim(coalesce(p_note, '')), ''),
      is_active = p_is_active, updated_at = now()
  WHERE id = p_id;

  PERFORM grip.log_audit('business_expense.updated', 'business_expense', p_id,
    jsonb_build_object('name', trim(p_name), 'amount', p_amount));
END;
$$;

GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA grip TO grip_app;

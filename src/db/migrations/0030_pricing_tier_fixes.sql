-- Follow-up to 0028/0029, from the first round of feedback on the warranty
-- and CP pricing tier work:
--
--   * A part or labour line added with no tier in play should price at the
--     shop's DEFAULT CP tier (e.g. cost + 20%), not the part's bare catalog
--     price — the whole point of "default CP pricing" is that it is what
--     happens unless someone overrides it, not an opt-in a shop has to find.
--     0029's comment reasoning ("never the shop's default tier silently")
--     had this backwards for the common case.
--   * Admin needs to actually delete a pricing tier, not just deactivate it.
--     customer_pricing_tiers' three referencing columns were already
--     ON DELETE SET NULL (0028), so a real delete is already safe at the FK
--     level — this just adds the function to do it.

-- ---------------------------------------------------------------------------
-- Pricing precedence: explicit > per-line tier > customer's tier > shop
-- default tier > catalog/shop rate
-- ---------------------------------------------------------------------------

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

  -- Pricing: an explicit price wins outright (the advisor typed one).
  -- Failing that, an explicit tier for this line, then the customer's own
  -- standing tier, then the shop's default CP tier (this is what makes
  -- "default CP pricing" actually the default), and only if a shop has no
  -- default tier at all does it fall back to the part's bare catalog price.
  SELECT * INTO v_customer FROM grip.customers WHERE id = v_wo.customer_id;
  v_tier_id := coalesce(
    p_pricing_tier_id,
    v_customer.pricing_tier_id,
    (SELECT id FROM grip.customer_pricing_tiers
      WHERE tenant_id = v_tenant AND is_default AND is_active LIMIT 1)
  );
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
  -- tier for this line, then the customer's own tier, then the shop's
  -- default CP tier, then the plain shop rate.
  v_tier_id := coalesce(
    p_pricing_tier_id,
    v_customer.pricing_tier_id,
    (SELECT id FROM grip.customer_pricing_tiers
      WHERE tenant_id = v_tenant AND is_default AND is_active LIMIT 1)
  );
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
-- Deleting a pricing tier outright (not just deactivating it)
-- ---------------------------------------------------------------------------
-- Every referencing column (customers.pricing_tier_id, and the two work
-- order line tables' pricing_tier_id) is already ON DELETE SET NULL (0028),
-- so the delete itself is safe — this just gives admin a function to call
-- instead of raw SQL. Lines already on a work order keep the price they
-- were given; only the tier reference on them clears.

CREATE OR REPLACE FUNCTION grip.delete_pricing_tier(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  DELETE FROM grip.customer_pricing_tiers WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'pricing tier not found'; END IF;
END;
$$;

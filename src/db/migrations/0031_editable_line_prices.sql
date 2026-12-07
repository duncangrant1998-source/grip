-- Editable line prices
--
-- 1. Labour: an advisor can type the line's total and Grip works the rate
--    out from the billed hours. A rate held to 2 decimals can't do that
--    exactly (2.4 h for $400 needs 166.666...), so the saved total drifted a
--    cent off what was typed. Rates are now kept to 4 decimals, which puts
--    hours x rate back on the typed total once rounded to the cent.
--
-- 2. Parts: the price on a part line can now be typed directly, the same as a
--    labour charge. Same precision reasoning for unit_price (qty 3 for $100).
--    A hand-typed price is flagged so the per-line CP tier dropdown can say
--    "Custom price" instead of still claiming a tier's markup.

ALTER TABLE grip.work_order_labour_lines ALTER COLUMN rate       TYPE numeric(12,4);
ALTER TABLE grip.work_order_part_lines   ALTER COLUMN unit_price TYPE numeric(12,4);

ALTER TABLE grip.work_order_part_lines
  ADD COLUMN IF NOT EXISTS price_is_manual boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN grip.work_order_part_lines.price_is_manual IS
  'True once someone typed this line''s price by hand; cleared again when a CP tier is picked for the line.';

-- ---------------------------------------------------------------------------
-- Type a part line's price
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION grip.set_part_line_price(p_line_id uuid, p_unit_price numeric)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_user  uuid := grip.current_user_id();
  v_line  grip.work_order_part_lines%ROWTYPE;
  v_wo    grip.work_orders%ROWTYPE;
  v_price numeric(12,4);
BEGIN
  SELECT * INTO v_line FROM grip.work_order_part_lines WHERE id = p_line_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'part line not found'; END IF;
  SELECT * INTO v_wo FROM grip.work_orders WHERE id = v_line.work_order_id FOR UPDATE;
  PERFORM grip.assert_work_order_editable(v_wo.status);

  IF p_unit_price IS NULL OR p_unit_price < 0 THEN
    RAISE EXCEPTION 'price cannot be negative' USING ERRCODE = 'check_violation';
  END IF;

  v_price := p_unit_price;

  -- Nothing changed: no new edit, no noise in the activity trail.
  IF v_line.unit_price = v_price THEN RETURN; END IF;

  UPDATE grip.work_order_part_lines
  SET unit_price = v_price,
      price_is_manual = true,
      edited_by_user_id = v_user, edited_at = now(), updated_at = now()
  WHERE id = p_line_id;

  PERFORM grip.recalculate_work_order(v_line.work_order_id);
  PERFORM grip.log_audit('part.price_edited', 'work_order', v_line.work_order_id,
    jsonb_build_object('line', p_line_id, 'description', v_line.description,
                       'from', v_line.unit_price, 'to', v_price, 'qty', v_line.qty));
END;
$$;

-- ---------------------------------------------------------------------------
-- Picking a tier replaces a hand-typed price, so the flag clears with it
-- ---------------------------------------------------------------------------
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
      -- Only a tier that actually set a price replaces the typed one.
      price_is_manual = CASE WHEN v_price IS NULL THEN v_line.price_is_manual ELSE false END,
      edited_by_user_id = v_user, edited_at = now(), updated_at = now()
  WHERE id = p_line_id;

  PERFORM grip.recalculate_work_order(v_line.work_order_id);
  PERFORM grip.log_audit('part.pricing_tier_changed', 'work_order', v_line.work_order_id,
    jsonb_build_object('line', p_line_id, 'tier', p_tier_id, 'price', coalesce(v_price, v_line.unit_price)));
END;
$$;

GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA grip TO grip_app;

-- Grip — 0035 — a tax rate typed by hand on one invoice.
--
-- The shop's HST rate stays the default. An advisor (service or parts) can put a
-- different rate on a single work order or counter sale. NULL means "no
-- override". The override survives the shop changing its default rate, and is
-- dropped when someone picks a tax option or the customer's rate takes over.

ALTER TABLE grip.work_orders
  ADD COLUMN IF NOT EXISTS tax_override_bps integer CHECK (tax_override_bps BETWEEN 1 AND 3000);
ALTER TABLE grip.counter_sales
  ADD COLUMN IF NOT EXISTS tax_override_bps integer CHECK (tax_override_bps BETWEEN 1 AND 3000);

-- Patch the stored definitions rather than restate four long functions. Each
-- swap must find its text, or the migration fails.
DO $patch$
DECLARE
  v_patch text[];
  v_def   text;
BEGIN
  FOREACH v_patch SLICE 1 IN ARRAY ARRAY[
    ['grip.recalculate_work_order(uuid)',    'v_component.rate_bps', 'coalesce(v_wo.tax_override_bps, v_component.rate_bps)'],
    ['grip.recalculate_counter_sale(uuid)',  'v_component.rate_bps', 'coalesce(v_sale.tax_override_bps, v_component.rate_bps)'],
    ['grip.set_work_order_tax(uuid,uuid)',   'SET tax_rate_id = p_tax_rate_id', 'SET tax_rate_id = p_tax_rate_id, tax_override_bps = NULL'],
    ['grip.set_counter_sale_tax(uuid,uuid)', 'SET tax_rate_id = p_tax_rate_id', 'SET tax_rate_id = p_tax_rate_id, tax_override_bps = NULL']
  ] LOOP
    v_def := pg_get_functiondef(v_patch[1]::regprocedure);
    IF position(v_patch[2] IN v_def) = 0 THEN
      RAISE EXCEPTION 'expected text not found in %', v_patch[1];
    END IF;
    EXECUTE replace(v_def, v_patch[2], v_patch[3]);
  END LOOP;
END
$patch$;

-- A different customer (or anything else that swaps the rate) drops the override.
CREATE OR REPLACE FUNCTION grip.clear_tax_override()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.tax_rate_id IS DISTINCT FROM OLD.tax_rate_id
     AND NEW.tax_override_bps IS NOT DISTINCT FROM OLD.tax_override_bps THEN
    NEW.tax_override_bps := NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER work_orders_clear_tax_override
  BEFORE UPDATE OF tax_rate_id ON grip.work_orders
  FOR EACH ROW EXECUTE FUNCTION grip.clear_tax_override();
CREATE OR REPLACE TRIGGER counter_sales_clear_tax_override
  BEFORE UPDATE OF tax_rate_id ON grip.counter_sales
  FOR EACH ROW EXECUTE FUNCTION grip.clear_tax_override();

-- p_bps NULL puts the document back on the shop's rate.
CREATE OR REPLACE FUNCTION grip.set_work_order_tax_rate(p_work_order_id uuid, p_bps integer)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_wo  grip.work_orders%ROWTYPE;
  v_hst uuid;
  v_default integer;
BEGIN
  SELECT * INTO v_wo FROM grip.work_orders WHERE id = p_work_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'work order not found'; END IF;
  -- Completed is allowed: that is when the invoice exists and a wrong rate shows.
  IF v_wo.status IN ('paid', 'closed', 'cancelled') THEN
    RAISE EXCEPTION 'tax cannot be changed on a work order that is %', v_wo.status
      USING ERRCODE = 'check_violation';
  END IF;
  IF p_bps IS NOT NULL AND p_bps NOT BETWEEN 1 AND 3000 THEN
    RAISE EXCEPTION 'enter a tax rate above 0%% and no more than 30%% (for no tax, choose Exempt)'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT r.id, c.rate_bps INTO v_hst, v_default
  FROM grip.tax_rates r JOIN grip.tax_rate_components c ON c.tax_rate_id = r.id
  WHERE lower(r.name) = 'hst' AND r.is_active ORDER BY c.sort_order LIMIT 1;
  IF v_hst IS NULL THEN RAISE EXCEPTION 'tax rate not found'; END IF;

  UPDATE grip.work_orders
  SET tax_rate_id = v_hst,
      tax_override_bps = nullif(p_bps, v_default),
      exempt_reason = NULL, exempt_reference = NULL
  WHERE id = p_work_order_id;

  PERFORM grip.recalculate_work_order(p_work_order_id);
  PERFORM grip.log_audit('work_order.tax_rate_changed', 'work_order', p_work_order_id,
    jsonb_build_object('from_bps', v_wo.tax_override_bps, 'to_bps', nullif(p_bps, v_default)));
END;
$$;

CREATE OR REPLACE FUNCTION grip.set_counter_sale_tax_rate(p_sale_id uuid, p_bps integer)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_old integer;
  v_hst uuid;
  v_default integer;
BEGIN
  PERFORM grip.assert_counter_sale_open(p_sale_id);
  IF p_bps IS NOT NULL AND p_bps NOT BETWEEN 1 AND 3000 THEN
    RAISE EXCEPTION 'enter a tax rate above 0%% and no more than 30%% (for no tax, choose Exempt)'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT r.id, c.rate_bps INTO v_hst, v_default
  FROM grip.tax_rates r JOIN grip.tax_rate_components c ON c.tax_rate_id = r.id
  WHERE lower(r.name) = 'hst' AND r.is_active ORDER BY c.sort_order LIMIT 1;
  IF v_hst IS NULL THEN RAISE EXCEPTION 'tax rate not found'; END IF;

  SELECT tax_override_bps INTO v_old FROM grip.counter_sales WHERE id = p_sale_id FOR UPDATE;

  UPDATE grip.counter_sales
  SET tax_rate_id = v_hst,
      tax_override_bps = nullif(p_bps, v_default),
      exempt_reason = NULL, exempt_reference = NULL
  WHERE id = p_sale_id;

  PERFORM grip.recalculate_counter_sale(p_sale_id);
  PERFORM grip.log_audit('counter_sale.tax_rate_changed', 'counter_sale', p_sale_id,
    jsonb_build_object('from_bps', v_old, 'to_bps', nullif(p_bps, v_default)));
END;
$$;

GRANT EXECUTE ON FUNCTION grip.set_work_order_tax_rate(uuid, integer) TO grip_app;
GRANT EXECUTE ON FUNCTION grip.set_counter_sale_tax_rate(uuid, integer) TO grip_app;

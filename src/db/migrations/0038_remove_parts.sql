-- Removing parts from inventory.
--
-- The row is kept but switched off, because past work orders, sales and
-- purchase orders point at it. Its SKU is freed for reuse.

DROP INDEX grip.parts_tenant_sku_key;
CREATE UNIQUE INDEX parts_tenant_sku_key ON grip.parts (tenant_id, upper(sku)) WHERE is_active;

CREATE OR REPLACE FUNCTION grip.remove_parts_from_inventory(p_part_ids uuid[])
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_part  grip.parts%ROWTYPE;
  v_stock grip.part_stock%ROWTYPE;
  v_why   text;
BEGIN
  FOR v_part IN
    SELECT * FROM grip.parts WHERE id = ANY(p_part_ids) AND is_active ORDER BY id FOR UPDATE
  LOOP
    SELECT * INTO v_stock FROM grip.part_stock WHERE part_id = v_part.id FOR UPDATE;

    -- Anything still in motion would be left pointing at a part nobody can find.
    v_why := CASE
      WHEN coalesce(v_stock.qty_reserved, 0) > 0 OR EXISTS (
             SELECT 1 FROM grip.work_order_part_lines l
             JOIN grip.work_orders w ON w.id = l.work_order_id
             WHERE l.part_id = v_part.id AND w.status::text NOT IN ('completed', 'paid', 'closed', 'cancelled'))
        THEN 'it is on an open work order'
      WHEN EXISTS (
             SELECT 1 FROM grip.counter_sale_lines l
             JOIN grip.counter_sales s ON s.id = l.counter_sale_id
             WHERE l.part_id = v_part.id AND s.status = 'open')
        THEN 'it is on an open counter sale'
      WHEN coalesce(v_stock.qty_on_order, 0) > 0 OR EXISTS (
             SELECT 1 FROM grip.purchase_order_lines l
             JOIN grip.purchase_orders po ON po.id = l.purchase_order_id
             WHERE l.part_id = v_part.id AND l.qty_received < l.qty_ordered
               AND po.status::text IN ('draft', 'ordered', 'partial'))
        THEN 'it is on an open purchase order'
    END;
    IF v_why IS NOT NULL THEN
      RAISE EXCEPTION 'Nothing was deleted: % can''t be removed because %.', v_part.sku, v_why;
    END IF;

    -- Write the remaining stock off so the history shows where it went.
    IF coalesce(v_stock.qty_on_hand, 0) <> 0 THEN
      PERFORM grip.adjust_stock(v_part.id, -v_stock.qty_on_hand, 'Removed from inventory', grip.current_user_id());
    END IF;

    DELETE FROM grip.service_shortcut_parts WHERE part_id = v_part.id;
    UPDATE grip.parts SET is_active = false WHERE id = v_part.id;
    PERFORM grip.log_audit('part.removed', 'part', v_part.id,
      jsonb_build_object('sku', v_part.sku, 'on_hand', coalesce(v_stock.qty_on_hand, 0)));
  END LOOP;
END;
$$;

GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA grip TO grip_app;

-- Grip — 0032 — move a work order to any status, forwards or back.
--
-- 0007's transition_work_order only walks forward, so a button pressed by
-- mistake could not be undone. This sits on top of it: forward moves still go
-- through it one step at a time (so every rule it enforces still applies), and
-- backward moves undo what the forward steps did — above all, stock.

CREATE OR REPLACE FUNCTION grip.set_work_order_status(
  p_work_order_id uuid,
  p_to            grip.work_order_status
)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_tenant  uuid := grip.current_tenant_id();
  v_user    uuid := grip.current_user_id();
  v_wo      grip.work_orders%ROWTYPE;
  v_line    grip.work_order_part_lines%ROWTYPE;
  v_flow    grip.work_order_status[] :=
    ARRAY['quote', 'approved', 'in_progress', 'completed', 'invoiced', 'paid']::grip.work_order_status[];
  v_done    constant integer := 4;   -- position of 'completed' in v_flow
  v_now     grip.work_order_status;
  v_target  integer;
  v_avail   integer;
  v_need    integer;
  v_take    integer;
  i         integer;
BEGIN
  SELECT * INTO v_wo FROM grip.work_orders WHERE id = p_work_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'work order not found'; END IF;
  IF v_wo.status = p_to THEN RETURN; END IF;

  v_now := v_wo.status;

  -- Reopening a cancelled order: take its parts back off the shelf. Anything
  -- sold or promised elsewhere in the meantime becomes a backorder.
  IF v_now = 'cancelled' THEN
    FOR v_line IN
      SELECT * FROM grip.work_order_part_lines
      WHERE work_order_id = p_work_order_id
      ORDER BY part_id
    LOOP
      v_need := v_line.qty - v_line.qty_reserved - v_line.qty_consumed;
      CONTINUE WHEN v_need <= 0;

      SELECT qty_on_hand - qty_reserved INTO v_avail
      FROM grip.part_stock WHERE part_id = v_line.part_id FOR UPDATE;
      v_take := least(v_need, greatest(coalesce(v_avail, 0), 0));

      IF v_take > 0 THEN
        UPDATE grip.part_stock
        SET qty_reserved = qty_reserved + v_take, updated_at = now()
        WHERE part_id = v_line.part_id;

        INSERT INTO grip.stock_movements
          (tenant_id, part_id, kind, delta, ref_type, ref_id, user_id, note)
        VALUES
          (v_tenant, v_line.part_id, 'reserve', v_take, 'work_order', p_work_order_id,
           v_user, 'work order ' || v_wo.number || ' reopened');
      END IF;

      UPDATE grip.work_order_part_lines
      SET qty_reserved = qty_reserved + v_take, qty_backordered = v_need - v_take
      WHERE id = v_line.id;
    END LOOP;

    UPDATE grip.work_orders
    SET status = 'quote', approved_at = NULL, completed_at = NULL,
        invoiced_at = NULL, paid_at = NULL
    WHERE id = p_work_order_id;
    v_now := 'quote';
  END IF;

  v_target := array_position(v_flow, p_to);   -- NULL when cancelling

  -- Leaving "completed or later" for anything earlier: the parts never left.
  IF array_position(v_flow, v_now) >= v_done AND (v_target IS NULL OR v_target < v_done) THEN
    FOR v_line IN
      SELECT * FROM grip.work_order_part_lines
      WHERE work_order_id = p_work_order_id AND qty_consumed > 0
      ORDER BY part_id
    LOOP
      PERFORM 1 FROM grip.part_stock WHERE part_id = v_line.part_id FOR UPDATE;

      UPDATE grip.part_stock
      SET qty_on_hand  = qty_on_hand + v_line.qty_consumed,
          qty_reserved = qty_reserved + v_line.qty_consumed,
          updated_at   = now()
      WHERE part_id = v_line.part_id;

      INSERT INTO grip.stock_movements
        (tenant_id, part_id, kind, delta, ref_type, ref_id, user_id, note)
      VALUES
        (v_tenant, v_line.part_id, 'return', v_line.qty_consumed, 'work_order',
         p_work_order_id, v_user, 'work order ' || v_wo.number || ' moved back'),
        (v_tenant, v_line.part_id, 'reserve', v_line.qty_consumed, 'work_order',
         p_work_order_id, v_user, 'work order ' || v_wo.number || ' moved back');

      UPDATE grip.work_order_part_lines
      SET qty_reserved = qty_reserved + qty_consumed, qty_consumed = 0
      WHERE id = v_line.id;
    END LOOP;
  END IF;

  IF p_to = 'cancelled' THEN
    PERFORM grip.cancel_work_order(p_work_order_id, v_user);
    UPDATE grip.work_orders
    SET completed_at = NULL, invoiced_at = NULL, paid_at = NULL
    WHERE id = p_work_order_id;

  ELSIF v_target < array_position(v_flow, v_now) THEN
    UPDATE grip.work_orders
    SET status       = p_to,
        approved_at  = CASE WHEN v_target >= 2 THEN approved_at END,
        completed_at = CASE WHEN v_target >= 4 THEN completed_at END,
        invoiced_at  = CASE WHEN v_target >= 5 THEN invoiced_at END,
        paid_at      = NULL
    WHERE id = p_work_order_id;

    -- Keep the booking in step. If its slot has since been given away, the
    -- booking is left as it is rather than blocking the correction.
    IF v_wo.appointment_id IS NOT NULL AND v_target < v_done THEN
      BEGIN
        UPDATE grip.appointments
        SET status = (CASE WHEN p_to = 'in_progress' THEN 'in_progress' ELSE 'arrived' END)::grip.appointment_status
        WHERE id = v_wo.appointment_id AND status IN ('in_progress', 'completed');
      EXCEPTION WHEN exclusion_violation THEN
        NULL;
      END;
    END IF;

  ELSE
    FOR i IN array_position(v_flow, v_now) + 1 .. v_target LOOP
      PERFORM grip.transition_work_order(p_work_order_id, v_flow[i]);
    END LOOP;
  END IF;

  PERFORM grip.log_audit('work_order.status_changed', 'work_order', p_work_order_id,
    jsonb_build_object('from', v_wo.status, 'to', p_to));
END;
$$;

GRANT EXECUTE ON FUNCTION grip.set_work_order_status(uuid, grip.work_order_status) TO grip_app;

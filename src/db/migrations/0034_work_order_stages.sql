-- Grip — 0034 — the new work order stages, and the rules behind them.
--
--   quote -> approved -> scheduled -> in_progress -> completed -> paid -> closed
--   (cancelled from anywhere)
--
-- What changed from the old quote/approved/in_progress/completed/invoiced/paid:
--
--   * INVOICED IS GONE. Completing a job now issues the invoice: it is the moment
--     the order locks, the exempt-reason rule is enforced, and revenue is counted.
--     invoiced_at is still stamped (at completion) so reports keep one date to
--     read. Anything previously "invoiced" becomes "completed".
--   * SCHEDULED sits between approved and in progress. An approved order whose
--     booking is live moves to it by itself; if the booking is cancelled it drops
--     back to approved. It can also be chosen by hand.
--   * CLOSED is the final step after paid — the order is filed away.

ALTER TABLE grip.work_orders ADD COLUMN IF NOT EXISTS closed_at timestamptz;

-- ---------------------------------------------------------------------------
-- Existing rows
-- ---------------------------------------------------------------------------

-- Billed but unpaid is exactly what "completed" now means.
UPDATE grip.work_orders SET status = 'completed' WHERE status = 'invoiced';

-- Approved orders that already have a live booking are, by the new rule, scheduled.
UPDATE grip.work_orders w
SET status = 'scheduled'
FROM grip.appointments a
WHERE w.status = 'approved'
  AND a.id = w.appointment_id
  AND a.status IN ('scheduled', 'confirmed', 'arrived');

-- ---------------------------------------------------------------------------
-- Every function that lists statuses, brought in line
-- ---------------------------------------------------------------------------
-- Many functions across the earlier migrations name the open statuses in an
-- IN (...) list. Rather than restate a dozen large functions to change a list in
-- each, their stored definitions are patched here. Each swap must hit at least
-- one function or the migration fails — a silent miss would leave an old rule in
-- place — and a final scan refuses to finish while any function still names
-- 'invoiced'.

DO $swap$
DECLARE
  v_swaps jsonb := $json$[
    ["('quote', 'approved', 'in_progress', 'completed')", "('quote', 'approved', 'scheduled', 'in_progress')"],
    ["('quote', 'approved', 'in_progress')",              "('quote', 'approved', 'scheduled', 'in_progress')"],
    ["('invoiced', 'paid', 'cancelled')",                 "('completed', 'paid', 'closed', 'cancelled')"],
    ["('invoiced', 'paid')",                              "('completed', 'paid', 'closed')"],
    ["('approved', 'in_progress', 'completed')",          "('approved', 'scheduled', 'in_progress', 'completed')"]
  ]$json$;
  v_swap  jsonb;
  v_hits  integer[] := ARRAY[0, 0, 0, 0, 0];
  v_i     integer;
  f       record;
  v_def   text;
  v_new   text;
BEGIN
  FOR f IN
    SELECT p.oid, p.proname FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'grip' AND p.prokind = 'f'
    ORDER BY p.proname, p.oid
  LOOP
    v_def := pg_get_functiondef(f.oid);
    v_new := v_def;
    v_i := 0;
    FOR v_swap IN SELECT * FROM jsonb_array_elements(v_swaps) LOOP
      v_i := v_i + 1;
      IF position(v_swap->>0 IN v_new) > 0 THEN
        v_new := replace(v_new, v_swap->>0, v_swap->>1);
        v_hits[v_i] := v_hits[v_i] + 1;
      END IF;
    END LOOP;

    -- The dashboard's "work in progress" is money not yet invoiced; a completed
    -- order is invoiced now, so it no longer belongs in it.
    IF position('wip_orders' IN v_new) > 0 THEN
      v_new := replace(v_new,
        'WHERE status IN (''approved'', ''scheduled'', ''in_progress'', ''completed'')',
        'WHERE status IN (''approved'', ''scheduled'', ''in_progress'')');
    END IF;

    IF v_new <> v_def THEN
      EXECUTE v_new;
    END IF;
  END LOOP;

  FOR v_i IN 1 .. array_length(v_hits, 1) LOOP
    IF v_hits[v_i] = 0 THEN
      RAISE EXCEPTION 'status list swap % matched no function — the migration is out of step with the schema', v_i;
    END IF;
  END LOOP;
END;
$swap$;

-- ---------------------------------------------------------------------------
-- Completing a job issues the invoice
-- ---------------------------------------------------------------------------

DROP FUNCTION IF EXISTS grip.invoice_work_order(uuid);

CREATE OR REPLACE FUNCTION grip.complete_work_order(
  p_work_order_id uuid,
  p_user_id       uuid
)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := grip.current_tenant_id();
  v_wo     grip.work_orders%ROWTYPE;
  v_line   grip.work_order_part_lines%ROWTYPE;
BEGIN
  SELECT * INTO v_wo FROM grip.work_orders WHERE id = p_work_order_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'work order % not found in this tenant', p_work_order_id;
  END IF;
  IF v_wo.status IN ('completed', 'paid', 'closed', 'cancelled') THEN
    RAISE EXCEPTION 'work order % is already %', v_wo.number, v_wo.status;
  END IF;

  -- An exempt invoice with nothing to back it up is the one the CRA asks about.
  IF grip.rate_is_exempt(v_wo.tax_rate_id) AND v_wo.exempt_reason IS NULL THEN
    RAISE EXCEPTION 'this invoice charges no HST — record why it is exempt before completing it'
      USING ERRCODE = 'check_violation';
  END IF;

  -- Completing the job is where reserved stock actually leaves the shelf.
  FOR v_line IN
    SELECT * FROM grip.work_order_part_lines
    WHERE work_order_id = p_work_order_id AND qty_reserved > 0
    ORDER BY part_id          -- consistent lock order; no deadlock between jobs
  LOOP
    PERFORM 1 FROM grip.part_stock WHERE part_id = v_line.part_id FOR UPDATE;

    UPDATE grip.part_stock
    SET qty_on_hand  = qty_on_hand - v_line.qty_reserved,
        qty_reserved = qty_reserved - v_line.qty_reserved,
        updated_at   = now()
    WHERE part_id = v_line.part_id;

    INSERT INTO grip.stock_movements
      (tenant_id, part_id, kind, delta, ref_type, ref_id, user_id, note)
    VALUES
      (v_tenant, v_line.part_id, 'consume', -v_line.qty_reserved,
       'work_order', p_work_order_id, p_user_id,
       'consumed on work order ' || v_wo.number);

    UPDATE grip.work_order_part_lines
    SET qty_consumed = qty_consumed + v_line.qty_reserved,
        qty_reserved = 0
    WHERE id = v_line.id;
  END LOOP;

  PERFORM grip.recalculate_work_order(p_work_order_id);
  UPDATE grip.work_orders
  SET status = 'completed', completed_at = now(), invoiced_at = now()
  WHERE id = p_work_order_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- The forward state machine
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION grip.transition_work_order(
  p_work_order_id uuid,
  p_to            grip.work_order_status
)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_user uuid := grip.current_user_id();
  v_wo   grip.work_orders%ROWTYPE;
  v_ok   boolean;
BEGIN
  SELECT * INTO v_wo FROM grip.work_orders WHERE id = p_work_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'work order not found'; END IF;

  v_ok := CASE v_wo.status
    WHEN 'quote'       THEN p_to IN ('approved', 'cancelled')
    WHEN 'approved'    THEN p_to IN ('scheduled', 'in_progress', 'cancelled')
    WHEN 'scheduled'   THEN p_to IN ('in_progress', 'cancelled')
    WHEN 'in_progress' THEN p_to IN ('completed', 'cancelled')
    WHEN 'completed'   THEN p_to = 'paid'
    WHEN 'paid'        THEN p_to = 'closed'
    ELSE false
  END;

  IF NOT v_ok THEN
    RAISE EXCEPTION 'a work order that is % cannot move to %', v_wo.status, p_to
      USING ERRCODE = 'check_violation';
  END IF;

  CASE p_to
    WHEN 'approved' THEN
      UPDATE grip.work_orders SET status = 'approved', approved_at = now()
      WHERE id = p_work_order_id;
      -- Approving an order that already has a live booking schedules it.
      IF v_wo.appointment_id IS NOT NULL THEN
        UPDATE grip.work_orders SET status = 'scheduled'
        WHERE id = p_work_order_id
          AND EXISTS (SELECT 1 FROM grip.appointments a
                      WHERE a.id = v_wo.appointment_id
                        AND a.status IN ('scheduled', 'confirmed', 'arrived'));
      END IF;
    WHEN 'scheduled' THEN
      UPDATE grip.work_orders SET status = 'scheduled' WHERE id = p_work_order_id;
    WHEN 'in_progress' THEN
      UPDATE grip.work_orders SET status = 'in_progress' WHERE id = p_work_order_id;
    WHEN 'completed' THEN
      PERFORM grip.complete_work_order(p_work_order_id, v_user);
    WHEN 'paid' THEN
      UPDATE grip.work_orders SET status = 'paid', paid_at = now()
      WHERE id = p_work_order_id;
    WHEN 'closed' THEN
      UPDATE grip.work_orders SET status = 'closed', closed_at = now()
      WHERE id = p_work_order_id;
    WHEN 'cancelled' THEN
      PERFORM grip.cancel_work_order(p_work_order_id, v_user);
    ELSE
      RAISE EXCEPTION 'unsupported transition';
  END CASE;

  IF v_wo.appointment_id IS NOT NULL THEN
    IF p_to = 'in_progress' THEN
      UPDATE grip.appointments SET status = 'in_progress'
      WHERE id = v_wo.appointment_id AND status IN ('scheduled', 'confirmed', 'arrived');
    ELSIF p_to = 'completed' THEN
      UPDATE grip.appointments SET status = 'completed'
      WHERE id = v_wo.appointment_id AND status IN ('scheduled', 'confirmed', 'arrived', 'in_progress');
    END IF;
  END IF;

  PERFORM grip.log_audit('work_order.' || p_to::text, 'work_order', p_work_order_id,
    jsonb_build_object('from', v_wo.status, 'to', p_to));
END;
$$;

-- ---------------------------------------------------------------------------
-- Move to any status, forwards or back (the status dropdown)
-- ---------------------------------------------------------------------------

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
    ARRAY['quote', 'approved', 'scheduled', 'in_progress', 'completed', 'paid', 'closed']::grip.work_order_status[];
  v_done    constant integer := 5;   -- position of 'completed' in v_flow
  v_now     grip.work_order_status;
  v_cur     grip.work_order_status;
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
        invoiced_at = NULL, paid_at = NULL, closed_at = NULL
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
    SET completed_at = NULL, invoiced_at = NULL, paid_at = NULL, closed_at = NULL
    WHERE id = p_work_order_id;

  ELSIF v_target < array_position(v_flow, v_now) THEN
    -- Moving back un-does the timestamps of every stage left behind. Pulling an
    -- order back out of "completed" also withdraws its invoice: it is re-issued,
    -- and counted in revenue again, when the job is completed a second time.
    UPDATE grip.work_orders
    SET status       = p_to,
        approved_at  = CASE WHEN v_target >= 2 THEN approved_at END,
        completed_at = CASE WHEN v_target >= 5 THEN completed_at END,
        invoiced_at  = CASE WHEN v_target >= 5 THEN invoiced_at END,
        paid_at      = CASE WHEN v_target >= 6 THEN paid_at END,
        closed_at    = NULL
    WHERE id = p_work_order_id;

    -- Keep the booking in step. If its slot has since been given away, the
    -- booking is left as it is rather than blocking the correction.
    IF v_wo.appointment_id IS NOT NULL AND v_target < v_done THEN
      BEGIN
        UPDATE grip.appointments
        SET status = (CASE p_to WHEN 'in_progress' THEN 'in_progress'
                                WHEN 'scheduled'   THEN 'scheduled'
                                ELSE 'arrived' END)::grip.appointment_status
        WHERE id = v_wo.appointment_id AND status IN ('in_progress', 'completed');
      EXCEPTION WHEN exclusion_violation THEN
        NULL;
      END;
    END IF;

  ELSE
    FOR i IN array_position(v_flow, v_now) + 1 .. v_target LOOP
      SELECT status INTO v_cur FROM grip.work_orders WHERE id = p_work_order_id;
      -- Approving may already have scheduled it (a live booking).
      CONTINUE WHEN array_position(v_flow, v_cur) >= i;
      -- "Scheduled" is optional on the way past: a job with no booking goes
      -- straight from approved to in progress.
      CONTINUE WHEN v_flow[i] = 'scheduled' AND i < v_target;
      PERFORM grip.transition_work_order(p_work_order_id, v_flow[i]);
    END LOOP;
  END IF;

  PERFORM grip.log_audit('work_order.status_changed', 'work_order', p_work_order_id,
    jsonb_build_object('from', v_wo.status, 'to', p_to));
END;
$$;

-- ---------------------------------------------------------------------------
-- A cancelled booking un-schedules its order
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION grip.set_appointment_status(
  p_id uuid, p_to grip.appointment_status
)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_appt grip.appointments%ROWTYPE;
  v_ok   boolean;
  v_wo   grip.work_orders%ROWTYPE;
BEGIN
  SELECT * INTO v_appt FROM grip.appointments WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'appointment not found'; END IF;

  v_ok := CASE v_appt.status
    WHEN 'scheduled'   THEN p_to IN ('confirmed', 'arrived', 'cancelled', 'no_show')
    WHEN 'confirmed'   THEN p_to IN ('arrived', 'cancelled', 'no_show')
    WHEN 'arrived'     THEN p_to IN ('in_progress', 'cancelled')
    WHEN 'in_progress' THEN p_to = 'completed'
    ELSE false
  END;
  IF NOT v_ok THEN
    RAISE EXCEPTION 'an appointment that is % cannot be marked %', v_appt.status, p_to
      USING ERRCODE = 'check_violation';
  END IF;

  UPDATE grip.appointments SET status = p_to WHERE id = p_id;
  PERFORM grip.log_audit('appointment.' || p_to::text, 'appointment', p_id,
    jsonb_build_object('from', v_appt.status, 'to', p_to));

  IF p_to IN ('cancelled', 'no_show') THEN
    -- The booking is gone, so the order is no longer scheduled.
    UPDATE grip.work_orders SET status = 'approved'
    WHERE appointment_id = p_id AND status = 'scheduled';

    -- Every booking has a quote, so a cancelled one would leave a stray quote in
    -- the Quotes list forever. If the quote is still untouched — a quote, with no
    -- labour and no parts on it — it is cancelled with the booking. Anything with
    -- work on it is left alone: someone has put effort in and can decide.
    SELECT * INTO v_wo FROM grip.work_orders
    WHERE appointment_id = p_id AND status = 'quote' FOR UPDATE;
    IF FOUND
       AND NOT EXISTS (SELECT 1 FROM grip.work_order_labour_lines WHERE work_order_id = v_wo.id)
       AND NOT EXISTS (SELECT 1 FROM grip.work_order_part_lines   WHERE work_order_id = v_wo.id)
    THEN
      PERFORM grip.transition_work_order(v_wo.id, 'cancelled');
    END IF;
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- Linking a booking schedules the order — whichever way it is linked
-- ---------------------------------------------------------------------------
-- The calendar's Schedule button, the booking form and the cancel path all link
-- or unlink by setting work_orders.appointment_id. A trigger, rather than each
-- caller remembering, keeps the stage in step: an approved order that gains a
-- live booking becomes scheduled, and a scheduled order that loses its booking
-- falls back to approved.

CREATE OR REPLACE FUNCTION grip.work_order_follow_booking()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.appointment_id IS NOT NULL
     AND NEW.appointment_id IS DISTINCT FROM OLD.appointment_id
     AND NEW.status = 'approved'
     AND EXISTS (SELECT 1 FROM grip.appointments a
                 WHERE a.id = NEW.appointment_id
                   AND a.status IN ('scheduled', 'confirmed', 'arrived'))
  THEN
    NEW.status := 'scheduled';
  ELSIF NEW.appointment_id IS NULL
        AND OLD.appointment_id IS NOT NULL
        AND NEW.status = 'scheduled' AND OLD.status = 'scheduled'
  THEN
    NEW.status := 'approved';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS work_orders_follow_booking ON grip.work_orders;
CREATE TRIGGER work_orders_follow_booking
  BEFORE UPDATE OF appointment_id ON grip.work_orders
  FOR EACH ROW EXECUTE FUNCTION grip.work_order_follow_booking();

-- ---------------------------------------------------------------------------
-- Nothing may still speak the old language
-- ---------------------------------------------------------------------------

DO $check$
DECLARE
  f record;
BEGIN
  FOR f IN
    SELECT p.proname FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'grip' AND p.prokind = 'f'
      AND pg_get_functiondef(p.oid) LIKE '%''invoiced''%'
  LOOP
    RAISE EXCEPTION 'function grip.% still refers to the retired "invoiced" status', f.proname;
  END LOOP;
END;
$check$;

GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA grip TO grip_app;

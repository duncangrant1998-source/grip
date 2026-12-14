-- Jobs: every labour (service) line is a job, and a part line can belong to one.
--
-- labour_line_id is nullable on purpose: parts that were on an order before
-- this, or whose job is deleted, stay on the order (and on the bill) as
-- "not on a job" until someone moves them.

ALTER TABLE grip.work_order_part_lines
  ADD COLUMN IF NOT EXISTS labour_line_id uuid
  REFERENCES grip.work_order_labour_lines(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS wo_part_lines_job_idx
  ON grip.work_order_part_lines (labour_line_id);

-- A new part line goes on the job named by the transaction-local setting
-- grip.job_id (set by whoever is adding it), else on the order's only job.
-- A job on a different work order is refused.
CREATE OR REPLACE FUNCTION grip.place_part_line_on_job()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.labour_line_id IS NULL THEN
    NEW.labour_line_id := nullif(current_setting('grip.job_id', true), '')::uuid;
    IF NEW.labour_line_id IS NULL AND
       (SELECT count(*) FROM grip.work_order_labour_lines WHERE work_order_id = NEW.work_order_id) = 1 THEN
      SELECT id INTO NEW.labour_line_id
      FROM grip.work_order_labour_lines WHERE work_order_id = NEW.work_order_id;
    END IF;
  END IF;

  IF NEW.labour_line_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM grip.work_order_labour_lines
       WHERE id = NEW.labour_line_id AND work_order_id = NEW.work_order_id) THEN
    RAISE EXCEPTION 'That job is not on this work order.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS wo_part_lines_job ON grip.work_order_part_lines;
CREATE TRIGGER wo_part_lines_job
  BEFORE INSERT OR UPDATE OF labour_line_id ON grip.work_order_part_lines
  FOR EACH ROW EXECUTE FUNCTION grip.place_part_line_on_job();

-- Move a part to another job, or off every job (NULL).
CREATE OR REPLACE FUNCTION grip.set_part_line_job(p_line_id uuid, p_labour_line_id uuid)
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

  IF v_line.labour_line_id IS NOT DISTINCT FROM p_labour_line_id THEN RETURN; END IF;

  UPDATE grip.work_order_part_lines
  SET labour_line_id = p_labour_line_id, edited_by_user_id = v_user, edited_at = now(), updated_at = now()
  WHERE id = p_line_id;

  PERFORM grip.log_audit('part.moved', 'work_order', v_line.work_order_id,
    jsonb_build_object('line', p_line_id, 'description', v_line.description,
      'job', (SELECT description FROM grip.work_order_labour_lines WHERE id = p_labour_line_id)));
END;
$$;

GRANT EXECUTE ON FUNCTION grip.set_part_line_job(uuid, uuid) TO grip_app;
GRANT EXECUTE ON FUNCTION grip.place_part_line_on_job() TO grip_app;

-- Existing orders with exactly one job: its parts can only be that job's.
-- Orders with several jobs are left for a person to sort out.
UPDATE grip.work_order_part_lines p
SET labour_line_id = l.id
FROM grip.work_order_labour_lines l
WHERE l.work_order_id = p.work_order_id
  AND p.labour_line_id IS NULL
  AND (SELECT count(*) FROM grip.work_order_labour_lines x WHERE x.work_order_id = p.work_order_id) = 1;

-- A shortcut's parts go on the job the same shortcut adds.
CREATE OR REPLACE FUNCTION grip.apply_service_shortcut(
  p_work_order_id uuid,
  p_code          text,
  p_tech_id       uuid,
  p_labour        boolean,
  p_parts         boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_sc          grip.service_shortcuts%ROWTYPE;
  v_wo          grip.work_orders%ROWTYPE;
  r             record;
  v_line        uuid;
  v_labour      integer := 0;
  v_parts       integer := 0;
  v_backordered integer := 0;
  v_bo          integer;
  v_job         uuid;
  v_first_job   uuid;
  v_prev_job    text := coalesce(current_setting('grip.job_id', true), '');
BEGIN
  SELECT * INTO v_sc FROM grip.service_shortcuts
  WHERE code = upper(trim(coalesce(p_code, ''))) AND is_active;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No shortcut with the code "%".', upper(trim(coalesce(p_code, '')))
      USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_wo FROM grip.work_orders WHERE id = p_work_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'work order not found'; END IF;
  PERFORM grip.assert_work_order_editable(v_wo.status);

  IF p_labour THEN
    FOR r IN SELECT * FROM grip.service_shortcut_labour
             WHERE shortcut_id = v_sc.id ORDER BY sort_order, id
    LOOP
      v_job := grip.add_labour_line(p_work_order_id, r.description, r.hours, NULL,
                                    r.rate, r.billing_mode, p_tech_id, r.is_taxable);
      v_first_job := coalesce(v_first_job, v_job);
      v_labour := v_labour + 1;
    END LOOP;
  END IF;

  -- The shortcut's parts belong to the job it just created.
  IF v_first_job IS NOT NULL THEN
    PERFORM set_config('grip.job_id', v_first_job::text, true);
  END IF;

  IF p_parts THEN
    FOR r IN SELECT * FROM grip.service_shortcut_parts
             WHERE shortcut_id = v_sc.id ORDER BY sort_order, id
    LOOP
      v_line := grip.add_part_to_work_order(p_work_order_id, r.part_id, r.qty,
                                            grip.current_user_id(), true);
      SELECT qty_backordered INTO v_bo FROM grip.work_order_part_lines WHERE id = v_line;
      v_backordered := v_backordered + coalesce(v_bo, 0);
      v_parts := v_parts + 1;
    END LOOP;
  END IF;

  PERFORM set_config('grip.job_id', v_prev_job, true);

  IF v_labour + v_parts = 0 THEN
    RAISE EXCEPTION 'Nothing on "%" can be added by your role, or it is empty.', v_sc.code
      USING ERRCODE = 'P0001';
  END IF;

  PERFORM grip.log_audit('shortcut.applied', 'work_order', p_work_order_id,
    jsonb_build_object('code', v_sc.code, 'name', v_sc.name,
                       'labour', v_labour, 'parts', v_parts, 'backordered', v_backordered));

  RETURN jsonb_build_object('name', v_sc.name, 'labour', v_labour,
                            'parts', v_parts, 'backordered', v_backordered);
END;
$$;

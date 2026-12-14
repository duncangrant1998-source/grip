-- Grip — 0044 — every booked job has a due date.
--
-- work_orders.due_on is the day the job is expected to be done, as the shop
-- counts days. Booking fills it with the last day of the booking; the service
-- desk can set it later for long or time-sensitive work.

ALTER TABLE grip.work_orders ADD COLUMN due_on date;

CREATE FUNCTION grip.work_order_default_due()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.due_on IS NULL AND NEW.appointment_id IS NOT NULL THEN
    SELECT ((a.ends_at - interval '1 second') AT TIME ZONE coalesce(s.timezone, 'America/Vancouver'))::date
      INTO NEW.due_on
    FROM grip.appointments a
    LEFT JOIN grip.tenant_settings s ON s.tenant_id = a.tenant_id
    WHERE a.id = NEW.appointment_id;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER work_orders_default_due
  BEFORE INSERT OR UPDATE OF appointment_id ON grip.work_orders
  FOR EACH ROW EXECUTE FUNCTION grip.work_order_default_due();

-- Jobs already booked and still unfinished get the last day of their booking.
UPDATE grip.work_orders w
SET due_on = ((a.ends_at - interval '1 second') AT TIME ZONE coalesce(
      (SELECT s.timezone FROM grip.tenant_settings s WHERE s.tenant_id = w.tenant_id),
      'America/Vancouver'))::date
FROM grip.appointments a
WHERE a.id = w.appointment_id
  AND a.status NOT IN ('cancelled', 'no_show')
  AND w.status IN ('quote', 'approved', 'scheduled', 'in_progress');

CREATE INDEX work_orders_tenant_due_idx ON grip.work_orders (tenant_id, due_on)
  WHERE status IN ('quote', 'approved', 'scheduled', 'in_progress');

GRANT EXECUTE ON FUNCTION grip.work_order_default_due() TO grip_app;

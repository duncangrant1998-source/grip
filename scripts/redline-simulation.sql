-- Redline Performance demo simulation: four weeks of history plus 90 days booked.
-- Demo data only. Touches the 'redline' shop and no other, adds rows without
-- deleting any, and refuses to run twice. Paste into the database SQL console
-- with read-only off and run it as one statement. It is not a migration.
DO $sim$
DECLARE
  v_t uuid; v_tz text; v_admin uuid; v_svc uuid; v_parts uuid; v_tech uuid;
  v_role text := current_setting('role');
  v_today date; v_start date; v_end date; d date;
  v_lane record; v_job record; v_cur numeric; v_from numeric; v_to numeric;
  v_dist int; v_appt uuid; v_wo uuid; v_line uuid; v_pline uuid; v_st text; v_r float;
  v_cust uuid; v_veh uuid; v_emp uuid; v_id uuid; v_po uuid; v_sup uuid;
  v_ts timestamptz; v_i int := 0; v_n int; v_min int; v_past boolean;
  v_emps uuid[]; v_bays uuid[]; v_custs uuid[]; v_vehs uuid[]; v_photo bytea;
  r record; s jsonb; p jsonb; v_fleet uuid; v_dealer uuid;
BEGIN
  SELECT id INTO STRICT v_t FROM grip.tenants WHERE slug = 'redline';
  IF EXISTS (SELECT 1 FROM grip.audit_log WHERE tenant_id = v_t AND action = 'simulation.loaded') THEN
    RAISE EXCEPTION 'The Redline simulation is already loaded.';
  END IF;
  SELECT coalesce(timezone, 'America/Toronto') INTO v_tz FROM grip.tenant_settings WHERE tenant_id = v_t;
  SELECT id INTO STRICT v_admin FROM grip.users WHERE tenant_id = v_t AND email = 'admin@redline.test';
  SELECT id INTO STRICT v_svc   FROM grip.users WHERE tenant_id = v_t AND email = 'service@redline.test';
  SELECT id INTO STRICT v_parts FROM grip.users WHERE tenant_id = v_t AND email = 'parts@redline.test';
  SELECT id INTO STRICT v_tech  FROM grip.users WHERE tenant_id = v_t AND email = 'tech@redline.test';
  v_today := (now() AT TIME ZONE v_tz)::date;
  v_start := DATE '2026-11-16';
  v_end   := v_today + 89;
  PERFORM setseed(0.42);

  -- From here every statement runs as the app does: Redline only.
  PERFORM set_config('role', 'grip_app', true);
  PERFORM set_config('app.tenant_id', v_t::text, true);
  PERFORM set_config('app.user_id', v_admin::text, true);
  PERFORM set_config('app.is_platform_admin', 'false', true);

  ---------------------------------------------------------------- staff and pay
  IF NOT EXISTS (SELECT 1 FROM grip.employees WHERE full_name = 'Morgan Tran') THEN
    INSERT INTO grip.employees (tenant_id, full_name, job_title, hourly_rate, billable_rate, is_technician, pay_type, hire_date)
    VALUES (v_t, 'Morgan Tran', 'Journeyman Technician', 36.00, 125.00, true, 'straight_time', DATE '2024-05-06');
  END IF;
  UPDATE grip.employees SET hire_date = DATE '2019-03-04' WHERE full_name = 'Alex Novak' AND hire_date IS NULL;
  UPDATE grip.employees SET hire_date = DATE '2025-09-02' WHERE full_name = 'Pat Oyelaran' AND hire_date IS NULL;
  UPDATE grip.employees SET hire_date = DATE '2023-01-09' WHERE hire_date IS NULL;
  PERFORM set_config('grip.pay_from', '2026-01-01', true);
  UPDATE grip.employees SET pay_type = 'salary', annual_salary = 78000, overtime_exempt = true WHERE full_name = 'Casey Lund';
  PERFORM set_config('grip.pay_from', '', true);

  ---------------------------------------------------------------- pricing tiers
  IF NOT EXISTS (SELECT 1 FROM grip.customer_pricing_tiers WHERE is_default) THEN
    PERFORM grip.create_pricing_tier('Standard', 20, 0, true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM grip.customer_pricing_tiers WHERE lower(name) = 'fleet') THEN
    PERFORM grip.create_pricing_tier('Fleet', 15, -10, false);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM grip.customer_pricing_tiers WHERE lower(name) = 'dealer') THEN
    PERFORM grip.create_pricing_tier('Dealer', 10, -15, false);
  END IF;
  SELECT id INTO v_fleet  FROM grip.customer_pricing_tiers WHERE lower(name) = 'fleet';
  SELECT id INTO v_dealer FROM grip.customer_pricing_tiers WHERE lower(name) = 'dealer';

  ---------------------------------------------------------------- suppliers and parts
  INSERT INTO grip.suppliers (tenant_id, name, account_no, phone, lead_time_days, city, region)
  SELECT v_t, x.n, x.a, x.ph, x.l, x.c, 'ON' FROM (VALUES
    ('Lakeshore Brake Supply', 'LBS-2207', '416-555-0131', 2, 'Mississauga'),
    ('Northern Fluids Wholesale', 'NFW-0934', '905-555-0164', 3, 'Vaughan')) x(n,a,ph,l,c)
  WHERE NOT EXISTS (SELECT 1 FROM grip.suppliers q WHERE lower(q.name) = lower(x.n));

  FOR r IN SELECT * FROM (VALUES
    ('BF-DOT4','DOT 4 brake fluid, 500 mL','Fluids','Brake','B-02',6.20,18.00,12,'Lakeshore Brake Supply'),
    ('CL-50','Coolant premix, 3.78 L','Fluids','Coolant','B-03',11.40,29.00,10,'Northern Fluids Wholesale'),
    ('ATF-LV','Low viscosity ATF, 1 L','Fluids','Transmission','B-04',8.90,21.00,24,'Northern Fluids Wholesale'),
    ('AF-2210','Engine air filter','Engine','Filters','B-12',9.80,32.00,6,'Great Lakes Auto Parts'),
    ('CF-3301','Cabin air filter','HVAC','Filters','B-13',8.10,34.00,6,'Great Lakes Auto Parts'),
    ('BP-R220','Ceramic brake pads, rear','Brakes','Pads','A-03',39.50,99.00,6,'Lakeshore Brake Supply'),
    ('RT-R330','Brake rotor, rear','Brakes','Rotors','A-04',47.00,118.00,4,'Lakeshore Brake Supply'),
    ('WB-140','Wiper blade set','Body','Wipers','E-01',14.00,39.00,8,'Great Lakes Auto Parts'),
    ('BAT-H6','AGM battery, group H6','Electrical','Batteries','D-03',168.00,289.00,3,'Great Lakes Auto Parts'),
    ('ST-4410','Strut assembly, front','Suspension','Struts','F-01',112.00,245.00,2,'Great Lakes Auto Parts'),
    ('SB-LINK','Sway bar end link','Suspension','Links','F-02',18.50,54.00,4,'Great Lakes Auto Parts'),
    ('SER-6PK','Serpentine belt','Engine','Belts','D-08',17.00,48.00,4,'Great Lakes Auto Parts'),
    ('WP-880','Water pump','Engine','Cooling','D-09',74.00,179.00,2,'Great Lakes Auto Parts'),
    ('TS-TPMS','TPMS sensor','Wheels','Sensors','E-04',24.00,69.00,8,'Great Lakes Auto Parts')
  ) x(sku,dsc,cat,sub,bin,cost,price,rp,sup) LOOP
    IF NOT EXISTS (SELECT 1 FROM grip.parts WHERE upper(sku) = r.sku) THEN
      SELECT id INTO v_sup FROM grip.suppliers WHERE name = r.sup LIMIT 1;
      INSERT INTO grip.parts (tenant_id, sku, description, category, subcategory, bin_location, unit_cost, unit_price,
                              reorder_point, reorder_qty, supplier_id, fitment)
      VALUES (v_t, r.sku, r.dsc, r.cat, r.sub, r.bin, r.cost, r.price, r.rp, r.rp * 2, v_sup, NULL)
      RETURNING id INTO v_id;
      INSERT INTO grip.part_stock (part_id, tenant_id) VALUES (v_id, v_t) ON CONFLICT DO NOTHING;
    END IF;
  END LOOP;

  UPDATE grip.parts SET manufacturer_warranty_text = '12 months / 20,000 km manufacturer warranty',
         internal_warranty_text = 'Shop covers labour for 90 days'
   WHERE upper(sku) IN ('BAT-H6','ST-4410','WP-880','ALT-7781','BP-R220') AND manufacturer_warranty_text IS NULL;

  -- Stock arrives the way it really would: ordered and received on purchase orders.
  PERFORM set_config('app.user_id', v_parts::text, true);
  FOR r IN SELECT DISTINCT supplier_id AS sid FROM grip.parts WHERE is_active AND supplier_id IS NOT NULL LOOP
    v_po := grip.create_purchase_order(r.sid, v_start, NULL);
    FOR v_job IN SELECT id, sku FROM grip.parts WHERE supplier_id = r.sid AND is_active LOOP
      v_n := CASE WHEN v_job.sku IN ('OIL-5W30') THEN 2400 WHEN v_job.sku = 'OF-0090' THEN 420
                  WHEN v_job.sku = 'SP-IR6' THEN 320 WHEN v_job.sku IN ('ATF-LV','BF-DOT4','CL-50') THEN 180
                  WHEN v_job.sku IN ('BP-1234','BP-R220','AF-2210','CF-3301') THEN 110 ELSE 45 END;
      PERFORM grip.add_purchase_order_line(v_po, v_job.id, v_n, NULL);
    END LOOP;
    PERFORM grip.place_purchase_order(v_po);
    FOR v_job IN SELECT id, qty_ordered FROM grip.purchase_order_lines WHERE purchase_order_id = v_po LOOP
      PERFORM grip.receive_purchase_order_line(v_job.id, v_job.qty_ordered, v_parts);
    END LOOP;
    UPDATE grip.purchase_orders SET created_at = (v_start - 4)::timestamp AT TIME ZONE v_tz, expected_at = v_start WHERE id = v_po;
  END LOOP;

  IF NOT EXISTS (SELECT 1 FROM grip.service_shortcuts WHERE code = 'RBP') THEN
    INSERT INTO grip.service_shortcuts (tenant_id, code, name) VALUES (v_t, 'RBP', 'Rear brake pads') RETURNING id INTO v_id;
    INSERT INTO grip.service_shortcut_labour (tenant_id, shortcut_id, description, hours, sort_order)
    VALUES (v_t, v_id, 'Replace rear brake pads', 1.5, 0);
    INSERT INTO grip.service_shortcut_parts (tenant_id, shortcut_id, part_id, qty, sort_order)
    SELECT v_t, v_id, id, 1, 1 FROM grip.parts WHERE upper(sku) = 'BP-R220';
  END IF;

  ---------------------------------------------------------------- customers
  PERFORM set_config('app.user_id', v_svc::text, true);
  FOR v_i IN 1..60 LOOP
    SELECT (ARRAY['Aisha','Ben','Carla','Devon','Elena','Farid','Grace','Hugo','Isla','Jonah','Kiran','Lena','Mateo','Nadia','Owen','Paige','Quinn','Rosa','Silas','Tara'])[1 + (v_i - 1) % 20]
           || ' ' || (ARRAY['Abbott','Bergeron','Castillo','Dhillon','Ellis','Fontaine','Grant','Huang','Ivanov','Jansen','Khalil','Lapointe','Moreau','Nguyen','Okafor','Petrov','Quigley','Russo','Sandhu','Tremblay','Usher'])[1 + (v_i * 7) % 21] AS n
      INTO r;
    IF v_i % 12 = 0 THEN
      r.n := (ARRAY['Harbourfront Courier','Maple City Plumbing','Bluewater Electric','Summit Roofing','Eastgate Florists'])[v_i / 12];
    END IF;
    INSERT INTO grip.customers (tenant_id, display_name, phone, email, address_line1, city, region, postal_code, pricing_tier_id)
    VALUES (v_t, r.n, '416-555-' || lpad((1000 + v_i)::text, 4, '0'),
            lower(replace(r.n, ' ', '.')) || '@example.com', (100 + v_i * 3) || ' Queen St E', 'Toronto', 'ON', 'M5A 1S1',
            CASE WHEN v_i % 12 = 0 THEN v_fleet WHEN v_i % 29 = 0 THEN v_dealer END)
    RETURNING id INTO v_cust;
    INSERT INTO grip.vehicles (tenant_id, customer_id, vin, year, make, model, plate, current_mileage)
    VALUES (v_t, v_cust, 'DEMOSIM' || lpad(v_i::text, 10, '0'), 2012 + v_i % 13,
            (ARRAY['Honda','Toyota','Ford','Subaru','Mazda','Volkswagen','Chevrolet','Hyundai','BMW','Ram'])[1 + v_i % 10],
            (ARRAY['Civic','RAV4','F-150','WRX','Mazda3','Golf GTI','Silverado','Elantra','330i','1500'])[1 + v_i % 10],
            'SIM ' || lpad(v_i::text, 3, '0'), 30000 + v_i * 3100);
  END LOOP;
  SELECT array_agg(c.id ORDER BY c.display_name, c.id), array_agg(v.id ORDER BY c.display_name, c.id)
    INTO v_custs, v_vehs
    FROM grip.customers c
    CROSS JOIN LATERAL (SELECT id FROM grip.vehicles WHERE customer_id = c.id ORDER BY created_at, id LIMIT 1) v;

  SELECT array_agg(id ORDER BY sort_order, name) INTO v_bays FROM grip.bays WHERE is_active;

  ---------------------------------------------------------------- time off (before booking)
  BEGIN
    PERFORM set_config('app.user_id', v_tech::text, true);
    v_id := grip.request_time_off(v_today + 43, v_today + 47, 'Winter holiday with family', v_admin);
    PERFORM set_config('app.user_id', v_admin::text, true);
    PERFORM grip.decide_time_off(v_id, true, 'Booked around it.');
  EXCEPTION WHEN exclusion_violation THEN NULL;
  END;
  BEGIN
    PERFORM set_config('app.user_id', v_parts::text, true);
    v_id := grip.request_time_off(v_today + 56, v_today + 57, 'Moving day', v_admin);
  EXCEPTION WHEN exclusion_violation THEN NULL;
  END;
  BEGIN
    PERFORM set_config('app.user_id', v_svc::text, true);
    v_id := grip.request_time_off(v_today + 15, v_today + 17, 'Extra days after New Year', v_admin);
    PERFORM set_config('app.user_id', v_admin::text, true);
    PERFORM grip.decide_time_off(v_id, false, 'Too many bookings that week - can we do February?');
  EXCEPTION WHEN exclusion_violation THEN NULL;
  END;

  ---------------------------------------------------------------- jobs, past and booked
  CREATE TEMP TABLE sim_jobs (k int, concern text, minutes int, services jsonb) ON COMMIT DROP;
  INSERT INTO sim_jobs VALUES
    (1,'Oil change and tire rotation',60,'[{"d":"Lube, oil and filter service","h":0.8,"p":[["OF-0090",1],["OIL-5W30",5]]},{"d":"Rotate tires and set pressures","h":0.4,"p":[]}]'),
    (2,'Front brakes grinding',150,'[{"d":"Replace front pads and rotors","h":2.4,"p":[["BP-1234",1],["RT-5567",2]]}]'),
    (3,'Rear brakes and fluid flush',180,'[{"d":"Replace rear pads and rotors","h":2.0,"p":[["BP-R220",1],["RT-R330",2]]},{"d":"Brake fluid flush","h":1.0,"p":[["BF-DOT4",2]]}]'),
    (4,'Check engine light',120,'[{"d":"Diagnostic time","h":1.0,"p":[]},{"d":"Replace spark plugs","h":1.2,"p":[["SP-IR6",4]]}]'),
    (5,'Seasonal inspection and filters',90,'[{"d":"Multi-point inspection","h":1.0,"p":[]},{"d":"Replace air and cabin filters","h":0.5,"p":[["AF-2210",1],["CF-3301",1],["WB-140",1]]}]'),
    (6,'Clunk over bumps',240,'[{"d":"Replace front struts","h":3.2,"p":[["ST-4410",2]]},{"d":"Replace sway bar end links","h":0.8,"p":[["SB-LINK",2]]}]'),
    (7,'Overheating',240,'[{"d":"Cooling system pressure test","h":0.8,"p":[]},{"d":"Replace water pump","h":3.0,"p":[["WP-880",1],["CL-50",2]]}]'),
    (8,'Will not start in the cold',60,'[{"d":"Battery and charging test, replace battery","h":1.0,"p":[["BAT-H6",1]]}]'),
    (9,'Alignment after winter tires',90,'[{"d":"Four wheel alignment","h":1.5,"p":[]}]'),
    (10,'Transmission service',120,'[{"d":"Drain and fill transmission fluid","h":1.6,"p":[["ATF-LV",6]]}]'),
    (11,'Timing belt due',300,'[{"d":"Replace timing belt kit","h":4.5,"p":[["TB-2200",1],["CL-50",2]]},{"d":"Replace serpentine belt","h":0.5,"p":[["SER-6PK",1]]}]'),
    (12,'Performance tune and dyno prep',240,'[{"d":"Performance tune","h":4.0,"p":[["OF-0090",1],["OIL-5W30",6]]}]'),
    (13,'TPMS light on',60,'[{"d":"Replace TPMS sensor and relearn","h":0.8,"p":[["TS-TPMS",1]]}]');

  d := v_start;
  WHILE d <= v_end LOOP
    IF extract(isodow FROM d) < 6 AND NOT EXISTS (SELECT 1 FROM grip.public_holidays WHERE holiday_date = d) THEN
      v_dist := d - v_today;
      v_past := v_dist < 0;
      FOR v_lane IN
        SELECT e.id AS tech, e.full_name, x.ord
        FROM (VALUES ('Alex Novak',1),('Pat Oyelaran',2),('Morgan Tran',3)) x(n,ord)
        JOIN grip.employees e ON e.full_name = x.n AND e.is_active
        WHERE NOT EXISTS (SELECT 1 FROM grip.time_off_requests t WHERE t.employee_id = e.id
                            AND t.status = 'approved' AND d BETWEEN t.from_date AND t.to_date)
        ORDER BY x.ord
      LOOP
        CONTINUE WHEN v_lane.full_name = 'Pat Oyelaran' AND extract(isodow FROM d) = 1;
        v_cur := CASE WHEN v_lane.full_name = 'Pat Oyelaran' THEN 10 ELSE 8 END;
        v_to  := CASE WHEN v_lane.full_name = 'Pat Oyelaran' THEN 18 ELSE 16 END;
        WHILE v_cur <= v_to - 1 LOOP
          SELECT * INTO v_job FROM sim_jobs WHERE minutes <= (v_to - v_cur) * 60 ORDER BY random() LIMIT 1;
          -- Leave some openings; more of them the further out the day is.
          IF NOT v_past AND random() < (CASE WHEN v_dist <= 14 THEN 0.07 WHEN v_dist <= 45 THEN 0.15 ELSE 0.27 END) THEN
            v_cur := v_cur + ceil(v_job.minutes / 30.0) / 2.0;
            CONTINUE;
          END IF;
          v_i := 1 + floor(random() * array_length(v_custs, 1))::int;
          v_cust := v_custs[v_i]; v_veh := v_vehs[v_i];
          v_ts := (d::timestamp + v_cur * interval '1 hour') AT TIME ZONE v_tz;
          PERFORM set_config('app.user_id', v_svc::text, true);
          BEGIN
            v_wo := grip.create_appointment_with_order(v_cust, v_veh, d::timestamp + v_cur * interval '1 hour',
                      v_job.minutes, v_bays[1 + (v_lane.ord - 1) % array_length(v_bays, 1)], v_lane.tech, v_job.concern);
          EXCEPTION WHEN exclusion_violation OR check_violation THEN
            v_cur := v_cur + 0.5;
            CONTINUE;
          END;
          SELECT appointment_id INTO v_appt FROM grip.work_orders WHERE id = v_wo;

          FOR s IN SELECT * FROM jsonb_array_elements(v_job.services) LOOP
            PERFORM set_config('app.user_id', v_svc::text, true);
            v_line := grip.add_labour_line(v_wo, s->>'d', (s->>'h')::numeric,
                        CASE WHEN v_past THEN round(((s->>'h')::numeric * (0.8 + random() * 0.35))::numeric, 2) ELSE 0 END,
                        NULL, NULL, v_lane.tech, true);
            -- Parts are pulled for work within three weeks; later jobs are labour estimates.
            IF v_dist <= 21 THEN
              PERFORM set_config('grip.job_id', v_line::text, true);
              PERFORM set_config('app.user_id', v_parts::text, true);
              FOR p IN SELECT * FROM jsonb_array_elements(s->'p') LOOP
                SELECT id INTO v_id FROM grip.parts WHERE upper(sku) = p->>0 AND is_active;
                CONTINUE WHEN v_id IS NULL;
                v_pline := grip.add_part_to_work_order(v_wo, v_id, (p->>1)::int, v_parts, true);
                IF p->>0 IN ('BAT-H6','ST-4410','WP-880','BP-R220') THEN
                  PERFORM grip.set_part_line_manufacturer_warranty(v_pline, true);
                END IF;
                IF v_past AND random() < 0.035 THEN
                  PERFORM grip.set_part_line_warranty(v_pline, true, v_lane.tech, 'Part failed early - replaced under warranty');
                END IF;
              END LOOP;
              PERFORM set_config('grip.job_id', '', true);
            END IF;
            IF v_past AND random() < 0.012 THEN
              PERFORM set_config('app.user_id', v_svc::text, true);
              PERFORM grip.set_labour_line_warranty(v_line, true, 'Comeback - redone at no charge');
            END IF;
          END LOOP;

          PERFORM set_config('app.user_id', v_svc::text, true);
          IF random() < 0.02 AND (SELECT tax_rate_id FROM grip.work_orders WHERE id = v_wo) =
               (SELECT default_tax_rate_id FROM grip.tenant_settings WHERE tenant_id = v_t) THEN
            PERFORM grip.set_work_order_tax_rate(v_wo, 500);
          END IF;

          v_r := random();
          IF v_past THEN
            v_st := CASE WHEN v_r < 0.02 THEN 'cancelled' WHEN v_dist >= -5 AND v_r < 0.30 THEN 'completed'
                         WHEN v_dist >= -10 AND v_r < 0.45 THEN 'paid' ELSE 'closed' END;
          ELSIF v_dist = 0 AND v_cur < 11 THEN v_st := 'in_progress';
          ELSIF v_dist <= 14 THEN v_st := CASE WHEN v_r < 0.04 THEN 'cancelled' WHEN v_r < 0.13 THEN 'quote' ELSE 'scheduled' END;
          ELSE v_st := CASE WHEN v_r < 0.35 THEN 'quote' ELSE 'scheduled' END;
          END IF;

          IF v_st = 'cancelled' THEN
            PERFORM grip.set_work_order_status(v_wo, 'cancelled');
            PERFORM grip.set_appointment_status(v_appt, 'cancelled');
          ELSIF v_st <> 'quote' THEN
            PERFORM grip.set_work_order_status(v_wo, (CASE v_st WHEN 'scheduled' THEN 'approved' ELSE v_st END)::grip.work_order_status);
          END IF;

          IF v_past THEN
            UPDATE grip.work_orders SET
              created_at   = v_ts - interval '4 days',
              approved_at  = CASE WHEN approved_at  IS NOT NULL THEN v_ts - interval '2 days' END,
              completed_at = CASE WHEN completed_at IS NOT NULL THEN v_ts + v_job.minutes * interval '1 minute' END,
              invoiced_at  = CASE WHEN invoiced_at  IS NOT NULL THEN v_ts + v_job.minutes * interval '1 minute' END,
              paid_at      = CASE WHEN paid_at      IS NOT NULL THEN v_ts + v_job.minutes * interval '1 minute' END,
              closed_at    = CASE WHEN closed_at    IS NOT NULL THEN v_ts + interval '1 day' END
            WHERE id = v_wo;
            IF v_st <> 'cancelled' THEN
              BEGIN
              INSERT INTO grip.job_time_entries (tenant_id, employee_id, work_order_id, clock_in, clock_out)
              VALUES (v_t, v_lane.tech, v_wo, v_ts, v_ts + v_job.minutes * interval '1 minute');
              EXCEPTION WHEN exclusion_violation THEN NULL;
              END;
            END IF;
          END IF;
          v_cur := v_cur + ceil(v_job.minutes / 30.0) / 2.0;
        END LOOP;
      END LOOP;
    END IF;
    d := d + 1;
  END LOOP;

  ---------------------------------------------------------------- due dates: some overdue, some long jobs
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'grip' AND table_name = 'work_orders' AND column_name = 'due_on') THEN
    v_n := 0;
    FOR r IN SELECT * FROM (VALUES
        ('Restoration: front subframe and bushings', 'in_progress', -3),
        ('Engine swap - waiting on mounts', 'in_progress', 1),
        ('Turbo kit install', 'approved', 6),
        ('Frame repair, insurance deadline', 'approved', -1),
        ('Track car cage and fire system', 'approved', 45)) x(concern, st, due) LOOP
      v_n := v_n + 1;
      v_wo := grip.create_work_order(v_custs[v_n * 7], v_vehs[v_n * 7], r.concern, NULL);
      PERFORM grip.add_labour_line(v_wo, r.concern, 12 + v_n * 3, 0, NULL, NULL,
                (SELECT id FROM grip.employees WHERE full_name = 'Alex Novak'), true);
      PERFORM grip.set_work_order_status(v_wo, r.st::grip.work_order_status);
      EXECUTE 'UPDATE grip.work_orders SET due_on = $1, created_at = now() - interval ''20 days'' WHERE id = $2'
        USING v_today + r.due, v_wo;
    END LOOP;
  END IF;

  -- A few estimates waiting on the customer, not yet booked.
  FOR v_i IN 1..8 LOOP
    v_wo := grip.create_work_order(v_custs[v_i * 5 + 2], v_vehs[v_i * 5 + 2],
      (ARRAY['Estimate: lowering springs','Estimate: exhaust replacement','Estimate: clutch job','Estimate: AC repair'])[1 + v_i % 4], NULL);
    PERFORM grip.add_labour_line(v_wo, 'Labour estimate', 2 + v_i % 4, 0, NULL, NULL, NULL, true);
    IF v_i > 6 THEN PERFORM grip.apply_service_shortcut(v_wo, 'RBP', NULL, true, true); END IF;
  END LOOP;

  ---------------------------------------------------------------- check-in photos
  v_photo := decode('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CiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACkpGbaPeoySTzWc6ijoddDCSq6vREm9fWjevrUVFZe2kdn9n0+7Jd6+tG9fWoqKPbSD+z6fd/wBfIl3r60b19aioo9tIP7Pp93/XyJd6+tG9fWoqKPbSD+z6fd/18iXevrRvX1qKij20g/s+n3f9fIl3r60b19aioo9tIP7Pp93/AF8iXevrRvX1qKij20g/s+n3f9fIl3r60b19aioo9tIP7Pp93/XyJd6+tG9fWoqKPbSD+z6fd/18iXevrRvX1qKij20g/s+n3f8AXyJd6+tG9fWoqKPbSD+z6fd/18iXevrRvX1qKij20g/s+n3f9fIl3r60b19aioo9tIP7Pp93/XyJd6+tG9fWoqKPbSD+z6fd/wBfImBz0pagBI6VIrZ4PWtYVVLRnJXwcqa5lqh9FFFaHGFFFFABRRRQAUlLTX+6aG7K5UI80lHuRk5OaSiiuFu59EkoqyCiiigYUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFWLGznv7lbe3Xc56k9FHqfaplJRV3sBDFFJNII4Y2kc9FUZJ/CtW28N6nPgtEsKldwMjY/DAyQfqK1Z7mx8NRLbWsaz3pX53PBGfX26fL6fmcW517U7jIa6ZF3bgI/kx7ZHOPqa4lVr1taSSj3fX0X+ZF5PYtv4T1FUZhJbsQMhQ5yfbkVm3el31kC1zbSIoGSw+ZRzjkjihNV1FHVhfXGVORmQkfketaln4ouFzHqEa3ML8N8oBwevHQjGePfrT/ANrhrpL8GHvIwKAcHIroNb0eJoP7T0rD2zjc6L/D7j29R2+nTn66aNaNWPNH/hik1JEwORmlpkf3afXpRd0mfP1Yck3FBRRRTMwooooAKa/3DTqa/wBw0p/CzWj/ABI+qIqKKK4j6AKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigArqfCyx22k3uo7N8ibhg8cKu7APbOf0FctXS+E7mKSO40ucDbMCwGcbsjDDr6Y6e9cWPTdB9tL+hM9jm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', 'base64');
  FOR r IN SELECT w.id FROM grip.work_orders w JOIN grip.appointments a ON a.id = w.appointment_id
           WHERE w.status IN ('in_progress','scheduled') AND a.starts_at >= v_today::timestamp AT TIME ZONE v_tz
           ORDER BY a.starts_at LIMIT 8 LOOP
    PERFORM grip.add_checkin_photo(r.id, 'front', 'Existing scuff on front bumper - noted at walkaround',
                                   'image/jpeg', length(v_photo), v_photo);
  END LOOP;

  ---------------------------------------------------------------- counter sales
  PERFORM set_config('app.user_id', v_parts::text, true);
  d := v_start;
  WHILE d < v_today LOOP
    IF extract(isodow FROM d) < 6 THEN
      FOR v_i IN 1..(1 + floor(random() * 3)::int) LOOP
        v_id := grip.create_counter_sale(NULL, NULL);
        SELECT id INTO v_sup FROM grip.parts WHERE upper(sku) IN ('WB-140','OIL-5W30','OF-0090','CF-3301','AF-2210','SP-IR6','BF-DOT4') ORDER BY random() LIMIT 1;
        PERFORM grip.add_part_to_counter_sale(v_id, v_sup, 1 + floor(random() * 4)::int, v_parts, true);
        PERFORM grip.complete_counter_sale(v_id);
        UPDATE grip.counter_sales SET created_at = (d::timestamp + interval '12 hours') AT TIME ZONE v_tz,
               completed_at = (d::timestamp + interval '12 hours') AT TIME ZONE v_tz WHERE id = v_id;
      END LOOP;
    END IF;
    d := d + 1;
  END LOOP;
  FOR v_i IN 1..3 LOOP
    v_id := grip.create_counter_sale(v_custs[v_i * 3], NULL);
    SELECT id INTO v_sup FROM grip.parts WHERE upper(sku) = (ARRAY['BAT-H6','WB-140','BP-1234'])[v_i];
    PERFORM grip.add_part_to_counter_sale(v_id, v_sup, v_i, v_parts, true);
    IF v_i = 3 THEN PERFORM grip.cancel_counter_sale(v_id); END IF;
  END LOOP;

  ---------------------------------------------------------------- purchase orders in every state, low stock
  FOR v_i IN 1..4 LOOP
    SELECT id INTO v_sup FROM grip.suppliers WHERE name = (ARRAY['Great Lakes Auto Parts','Lakeshore Brake Supply','Northern Fluids Wholesale','Great Lakes Auto Parts'])[v_i];
    v_po := grip.create_purchase_order(v_sup, v_today + v_i + 1, NULL);
    FOR r IN SELECT id FROM grip.parts WHERE supplier_id = v_sup AND is_active ORDER BY sku OFFSET v_i - 1 LIMIT 3 LOOP
      PERFORM grip.add_purchase_order_line(v_po, r.id, 6, NULL);
    END LOOP;
    IF v_i IN (1, 2, 4) THEN PERFORM grip.place_purchase_order(v_po); END IF;
    IF v_i = 2 THEN
      SELECT id INTO v_id FROM grip.purchase_order_lines WHERE purchase_order_id = v_po ORDER BY id LIMIT 1;
      PERFORM grip.receive_purchase_order_line(v_id, 3, v_parts);
    END IF;
    IF v_i = 4 THEN PERFORM grip.cancel_purchase_order(v_po); END IF;
  END LOOP;
  FOR r IN SELECT p.id, p.reorder_point, s.qty_reserved FROM grip.parts p JOIN grip.part_stock s ON s.part_id = p.id
           WHERE upper(p.sku) IN ('SB-LINK','WP-880','TB-2200') LOOP
    PERFORM grip.count_stock(r.id, r.qty_reserved + greatest(r.reorder_point - 1, 0), 'Cycle count');
  END LOOP;

  ---------------------------------------------------------------- shifts and time clock
  PERFORM set_config('app.user_id', v_admin::text, true);
  INSERT INTO grip.shifts (tenant_id, employee_id, starts_at, ends_at)
  SELECT v_t, e.id,
         (g.d::date + CASE WHEN e.full_name = 'Pat Oyelaran' THEN time '10:00' ELSE time '08:00' END) AT TIME ZONE v_tz,
         (g.d::date + CASE WHEN e.full_name = 'Pat Oyelaran' THEN time '18:00' ELSE time '16:00' END) AT TIME ZONE v_tz
  FROM grip.employees e
  CROSS JOIN generate_series(v_start, v_end, interval '1 day') g(d)
  WHERE e.is_active
    AND extract(isodow FROM g.d) BETWEEN CASE WHEN e.full_name = 'Pat Oyelaran' THEN 2 ELSE 1 END
                                     AND CASE WHEN e.full_name = 'Pat Oyelaran' THEN 6 ELSE 5 END
    AND NOT EXISTS (SELECT 1 FROM grip.public_holidays h WHERE h.holiday_date = g.d::date)
    AND NOT EXISTS (SELECT 1 FROM grip.time_off_requests t WHERE t.employee_id = e.id AND t.status = 'approved'
                      AND g.d::date BETWEEN t.from_date AND t.to_date)
    AND NOT EXISTS (SELECT 1 FROM grip.shifts q WHERE q.employee_id = e.id AND (q.starts_at AT TIME ZONE v_tz)::date = g.d::date);

  INSERT INTO grip.time_entries (tenant_id, employee_id, clock_in, clock_out)
  SELECT v_t, s.employee_id,
         s.starts_at - (floor(random() * 8)::int) * interval '1 minute',
         -- Alex stays late the week of Nov 30, so overtime shows up.
         s.ends_at + (floor(random() * 10)::int) * interval '1 minute'
           + CASE WHEN e.full_name = 'Alex Novak' AND (s.starts_at AT TIME ZONE v_tz)::date BETWEEN DATE '2026-11-30' AND DATE '2026-12-04'
                  THEN interval '2 hours' ELSE interval '0' END
  FROM grip.shifts s JOIN grip.employees e ON e.id = s.employee_id
  WHERE (s.starts_at AT TIME ZONE v_tz)::date >= v_start AND (s.starts_at AT TIME ZONE v_tz)::date < v_today
    AND NOT EXISTS (SELECT 1 FROM grip.time_entries q WHERE q.employee_id = s.employee_id
                      AND (q.clock_in AT TIME ZONE v_tz)::date = (s.starts_at AT TIME ZONE v_tz)::date);

  ---------------------------------------------------------------- overhead
  INSERT INTO grip.business_expenses (tenant_id, name, category, amount, frequency, created_by)
  SELECT v_t, x.n, x.c, x.a, x.f::grip.expense_frequency, v_admin FROM (VALUES
    ('Building rent','Rent',6200,'monthly'), ('Hydro and gas','Utilities',980,'monthly'),
    ('Garage liability insurance','Insurance',8400,'annual'), ('Waste oil and tire disposal','Disposal',240,'monthly'),
    ('Shop software','Software',150,'monthly'), ('Alignment rack calibration','Equipment',650,'one_time')) x(n,c,a,f)
  WHERE NOT EXISTS (SELECT 1 FROM grip.business_expenses q WHERE q.category = x.c AND q.is_active);

  ---------------------------------------------------------------- staff messages
  FOR r IN SELECT * FROM (VALUES
    (1, v_svc, v_tech,  'Bay 1 customer is waiting on the brake job - how far along?'),
    (2, v_tech, v_svc,  'Pads are in. Rotors going on now, about 40 minutes.'),
    (3, v_tech, v_parts,'Need a water pump for the overheating job, is one on the shelf?'),
    (4, v_parts, v_tech,'One in bin D-09. I will walk it over.'),
    (5, v_admin, v_svc, 'January is filling up. Hold one bay open Friday afternoons for walk-ins.'),
    (6, v_svc, v_admin, 'Will do. Two insurance jobs are close to their deadlines, check the dashboard.'),
    (7, v_admin, v_parts,'Please review the re-order list before the holiday closure.')) x(o, a, b, body) ORDER BY o LOOP
    PERFORM set_config('app.user_id', r.a::text, true);
    PERFORM grip.send_message(r.b, r.body);
  END LOOP;

  ---------------------------------------------------------------- client messaging add-on and support
  PERFORM set_config('app.is_platform_admin', 'true', true);
  IF NOT EXISTS (SELECT 1 FROM grip.shop_addons WHERE tenant_id = v_t AND addon_key = 'client_messaging') THEN
    INSERT INTO grip.shop_addons (tenant_id, addon_key, status, requested_by, requested_at, granted_at, note)
    VALUES (v_t, 'client_messaging', 'active', v_admin, now(), now(), 'Demo simulation');
  END IF;
  PERFORM set_config('app.is_platform_admin', 'false', true);
  PERFORM set_config('app.user_id', v_svc::text, true);
  v_i := 0;
  FOR r IN SELECT w.id FROM grip.work_orders w JOIN grip.appointments a ON a.id = w.appointment_id
           WHERE w.status = 'scheduled' AND a.starts_at > now() ORDER BY a.starts_at LIMIT 5 LOOP
    v_i := v_i + 1;
    v_id := grip.send_client_message(r.id, (CASE WHEN v_i % 2 = 0 THEN 'sms' ELSE 'email' END)::grip.message_channel,
              'Hi from Redline Performance - just confirming your upcoming appointment.');
    PERFORM grip.set_client_message_outcome(v_id, 'failed', 'Email/text sending isn''t configured yet (demo).');
  END LOOP;

  PERFORM set_config('app.user_id', v_admin::text, true);
  PERFORM grip.create_support_request('Demo: question about invoice layout',
    'Sample request from the Redline simulation. Can the logo sit on the right side of invoices?');

  PERFORM grip.log_audit('simulation.loaded', 'tenant', v_t, jsonb_build_object('from', v_start, 'to', v_end));

  -- Warranty claims are append-only for the app, so backdating them uses the owner.
  PERFORM set_config('role', v_role, true);
  UPDATE grip.warranty_claims c SET created_at = w.completed_at
    FROM grip.work_orders w WHERE w.id = c.work_order_id AND c.tenant_id = v_t AND w.completed_at IS NOT NULL;
END
$sim$;

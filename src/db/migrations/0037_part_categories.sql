-- Inventory categories as a list a shop manages, not just whatever was typed on a part.
--
-- One row per category (subcategory NULL) and one per sub-category under it.
-- parts.category / parts.subcategory stay as text; a trigger keeps the two in step,
-- so a new name typed on a part joins the list and "brakes" lands in "Brakes".

CREATE TABLE grip.part_categories (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES grip.tenants(id) ON DELETE CASCADE,
  category    text NOT NULL,
  subcategory text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX part_categories_name_key
  ON grip.part_categories (tenant_id, lower(category), lower(coalesce(subcategory, '')));

ALTER TABLE grip.part_categories ENABLE ROW LEVEL SECURITY;
CREATE POLICY part_categories_tenant_isolation ON grip.part_categories
  USING (grip.tenant_visible(tenant_id))
  WITH CHECK (grip.tenant_visible(tenant_id));
GRANT SELECT, INSERT, UPDATE, DELETE ON grip.part_categories TO grip_app;

-- Existing names, keeping each one's most used spelling.
INSERT INTO grip.part_categories (tenant_id, category)
SELECT DISTINCT ON (tenant_id, lower(category)) tenant_id, category
FROM grip.parts WHERE category IS NOT NULL
GROUP BY tenant_id, category
ORDER BY tenant_id, lower(category), count(*) DESC, category;

INSERT INTO grip.part_categories (tenant_id, category, subcategory)
SELECT DISTINCT ON (p.tenant_id, lower(p.category), lower(p.subcategory))
       p.tenant_id, c.category, p.subcategory
FROM grip.parts p
JOIN grip.part_categories c
  ON c.tenant_id = p.tenant_id AND c.subcategory IS NULL AND lower(c.category) = lower(p.category)
WHERE p.subcategory IS NOT NULL
GROUP BY p.tenant_id, c.category, lower(p.category), p.subcategory
ORDER BY p.tenant_id, lower(p.category), lower(p.subcategory), count(*) DESC, p.subcategory;

UPDATE grip.parts p SET category = c.category
FROM grip.part_categories c
WHERE c.tenant_id = p.tenant_id AND c.subcategory IS NULL
  AND lower(c.category) = lower(p.category) AND p.category <> c.category;

UPDATE grip.parts p SET subcategory = c.subcategory
FROM grip.part_categories c
WHERE c.tenant_id = p.tenant_id AND lower(c.category) = lower(p.category)
  AND lower(c.subcategory) = lower(p.subcategory) AND p.subcategory <> c.subcategory;

CREATE OR REPLACE FUNCTION grip.register_part_category()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_name text;
BEGIN
  IF NEW.category IS NULL THEN RETURN NEW; END IF;

  INSERT INTO grip.part_categories (tenant_id, category)
  VALUES (NEW.tenant_id, NEW.category) ON CONFLICT DO NOTHING;
  SELECT category INTO v_name FROM grip.part_categories
  WHERE tenant_id = NEW.tenant_id AND subcategory IS NULL AND lower(category) = lower(NEW.category);
  NEW.category := v_name;

  IF NEW.subcategory IS NOT NULL THEN
    INSERT INTO grip.part_categories (tenant_id, category, subcategory)
    VALUES (NEW.tenant_id, NEW.category, NEW.subcategory) ON CONFLICT DO NOTHING;
    SELECT subcategory INTO v_name FROM grip.part_categories
    WHERE tenant_id = NEW.tenant_id AND lower(category) = lower(NEW.category)
      AND lower(subcategory) = lower(NEW.subcategory);
    NEW.subcategory := v_name;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER parts_register_category
  BEFORE INSERT OR UPDATE OF category, subcategory ON grip.parts
  FOR EACH ROW EXECUTE FUNCTION grip.register_part_category();

-- Rename a category or sub-category, carrying its parts with it.
CREATE OR REPLACE FUNCTION grip.rename_part_category(p_id uuid, p_name text)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_row grip.part_categories%ROWTYPE;
BEGIN
  SELECT * INTO v_row FROM grip.part_categories WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'That category no longer exists.'; END IF;

  IF v_row.subcategory IS NULL THEN
    IF EXISTS (SELECT 1 FROM grip.part_categories
               WHERE tenant_id = v_row.tenant_id AND lower(category) = lower(p_name)
                 AND lower(category) <> lower(v_row.category)) THEN
      RAISE EXCEPTION 'You already have a category with that name.';
    END IF;
    -- The list first, so the parts trigger finds the new name.
    UPDATE grip.part_categories SET category = p_name
    WHERE tenant_id = v_row.tenant_id AND category = v_row.category;
    UPDATE grip.parts SET category = p_name
    WHERE tenant_id = v_row.tenant_id AND category = v_row.category;
  ELSE
    IF EXISTS (SELECT 1 FROM grip.part_categories
               WHERE tenant_id = v_row.tenant_id AND category = v_row.category
                 AND id <> p_id AND lower(subcategory) = lower(p_name)) THEN
      RAISE EXCEPTION 'That category already has a sub-category with that name.';
    END IF;
    UPDATE grip.part_categories SET subcategory = p_name WHERE id = p_id;
    UPDATE grip.parts SET subcategory = p_name
    WHERE tenant_id = v_row.tenant_id AND category = v_row.category AND subcategory = v_row.subcategory;
  END IF;

  PERFORM grip.log_audit('part_category.renamed', 'part_category', p_id,
    jsonb_build_object('from', coalesce(v_row.subcategory, v_row.category), 'to', p_name));
END;
$$;

-- Remove a category (with its sub-categories) or one sub-category. Parts are kept.
CREATE OR REPLACE FUNCTION grip.remove_part_category(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_row grip.part_categories%ROWTYPE;
BEGIN
  SELECT * INTO v_row FROM grip.part_categories WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'That category no longer exists.'; END IF;

  IF v_row.subcategory IS NULL THEN
    UPDATE grip.parts SET category = NULL, subcategory = NULL
    WHERE tenant_id = v_row.tenant_id AND category = v_row.category;
    DELETE FROM grip.part_categories
    WHERE tenant_id = v_row.tenant_id AND category = v_row.category;
  ELSE
    UPDATE grip.parts SET subcategory = NULL
    WHERE tenant_id = v_row.tenant_id AND category = v_row.category AND subcategory = v_row.subcategory;
    DELETE FROM grip.part_categories WHERE id = p_id;
  END IF;

  PERFORM grip.log_audit('part_category.removed', 'part_category', p_id,
    jsonb_build_object('name', coalesce(v_row.subcategory, v_row.category)));
END;
$$;

-- Move parts into a category or sub-category; a NULL target takes them out of any.
CREATE OR REPLACE FUNCTION grip.move_parts_to_category(p_part_ids uuid[], p_category_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_row grip.part_categories%ROWTYPE;
  v_id  uuid;
BEGIN
  IF p_category_id IS NOT NULL THEN
    SELECT * INTO v_row FROM grip.part_categories WHERE id = p_category_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'That category no longer exists.'; END IF;
  END IF;

  FOR v_id IN
    UPDATE grip.parts SET category = v_row.category, subcategory = v_row.subcategory
    WHERE id = ANY(p_part_ids) AND is_active
    RETURNING id
  LOOP
    PERFORM grip.log_audit('part.moved', 'part', v_id,
      jsonb_build_object('category', v_row.category, 'subcategory', v_row.subcategory));
  END LOOP;
END;
$$;

GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA grip TO grip_app;

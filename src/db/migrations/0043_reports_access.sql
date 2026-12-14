-- Grip — 0043 — who can see Reports.
--
-- Reports used to follow from the role: every shop admin saw them. Now the
-- shop owner (grip.users.is_shop_owner, "primary admin") always can, and
-- everyone else, other administrators included, only once the owner allows it.

ALTER TABLE grip.users
  ADD COLUMN can_view_reports boolean NOT NULL DEFAULT false;

DROP FUNCTION grip.resolve_session(uuid);

CREATE FUNCTION grip.resolve_session(p_session_id uuid)
RETURNS TABLE (
  user_id           uuid,
  tenant_id         uuid,
  role              grip.user_role,
  full_name         text,
  tenant_slug       text,
  is_platform_admin boolean,
  extra_roles       grip.user_role[],
  is_shop_owner     boolean,
  can_view_reports  boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.id, u.tenant_id, u.role, u.full_name, t.slug,
         (pa.user_id IS NOT NULL), u.extra_roles, u.is_shop_owner,
         (u.is_shop_owner OR u.can_view_reports)
  FROM grip.sessions s
  JOIN grip.users u ON u.id = s.user_id
  JOIN grip.tenants t ON t.id = u.tenant_id
  LEFT JOIN grip.platform_admins pa ON pa.user_id = u.id
  WHERE s.id = p_session_id
    AND s.revoked_at IS NULL
    AND s.expires_at > now()
    AND u.is_active;
$$;

REVOKE ALL ON FUNCTION grip.resolve_session(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION grip.resolve_session(uuid) TO grip_app;

-- Only the shop owner may allow or remove access.
CREATE FUNCTION grip.set_reports_access(p_user_id uuid, p_allowed boolean)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_user grip.users%ROWTYPE;
BEGIN
  PERFORM 1 FROM grip.users
  WHERE id = grip.current_user_id() AND is_shop_owner AND is_active;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'only the shop owner can change who sees Reports' USING ERRCODE = 'check_violation';
  END IF;

  SELECT * INTO v_user FROM grip.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'login not found'; END IF;
  IF v_user.is_shop_owner THEN
    RAISE EXCEPTION 'the shop owner always has access to Reports' USING ERRCODE = 'check_violation';
  END IF;

  UPDATE grip.users SET can_view_reports = p_allowed WHERE id = p_user_id;

  PERFORM grip.log_audit('user.reports_access_changed', 'user', p_user_id,
    jsonb_build_object('from', v_user.can_view_reports, 'to', p_allowed));
END;
$$;

REVOKE ALL ON FUNCTION grip.set_reports_access(uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION grip.set_reports_access(uuid, boolean) TO grip_app;

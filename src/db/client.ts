import postgres from "postgres";

/**
 * Two connections, two different Postgres roles.
 *
 *  - `appSql`   serves requests. Every transaction on it runs as `grip_app`
 *               (NOBYPASSRLS, owns no tables), so if a policy would hide a row,
 *               it is hidden. Only use it through the two helpers below.
 *  - `ownerSql` connects as the owning role, which DOES bypass RLS. Migrations,
 *               seeds and test fixtures only. Never reachable from a request.
 */

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable ${name}`);
  return value;
}

/**
 * The pools live on globalThis, not in module scope.
 *
 * In development Next re-evaluates this module on every hot reload. A pool
 * held in a module variable is then orphaned, still open and never closed, and
 * a few dozen edits later Postgres has run out of connection slots (it did:
 * 87 idle connections from one dev session, enough to make the test suite fail
 * with "remaining connection slots are reserved"). Keeping the pool on the
 * global means every reload finds and reuses the one that already exists. In
 * production the module is loaded once, so this changes nothing there.
 */
const g = globalThis as unknown as {
  __gripAppSql?: postgres.Sql;
  __gripOwnerSql?: postgres.Sql;
};

export function appSql(): postgres.Sql {
  // prepare: false — DATABASE_URL in production runs through Neon's pooled
  // (pgbouncer, transaction-mode) endpoint, which cannot hold prepared
  // statements across pooled connections.
  g.__gripAppSql ??= postgres(required("DATABASE_URL"), { max: 10, prepare: false });
  return g.__gripAppSql;
}

export function ownerSql(): postgres.Sql {
  g.__gripOwnerSql ??= postgres(required("DATABASE_URL_OWNER"), { max: 4, prepare: false });
  return g.__gripOwnerSql;
}

export type TenantContext = {
  tenantId: string;
  userId: string;
  isPlatformAdmin: boolean;
};

/**
 * Every request transaction switches to the restricted role before it reads or
 * writes anything. DATABASE_URL is supposed to sign in as that role already,
 * but the hosted one comes from the database integration and signs in as the
 * owner, which skips row-level security: every shop saw every shop's rows.
 * Switching here means isolation does not depend on how the URL is configured,
 * and a role that is not allowed to switch gets an error instead of the data.
 * `true` makes it last for this transaction only, like SET LOCAL ROLE.
 */
const asAppRole = (tx: postgres.TransactionSql) =>
  tx`SELECT set_config('role', 'grip_app', true)`;

/**
 * Run `fn` inside a transaction scoped to one tenant and one user.
 *
 * The three settings are set LOCAL, so they live and die with the transaction
 * and cannot leak to the next borrower of a pooled connection. Row-level
 * security policies read them through `current_tenant_id()` /
 * `current_user_id()` / `current_is_platform_admin()`.
 *
 * This is the ONLY sanctioned way to read or write tenant data. A query issued
 * outside it has no `app.tenant_id` set, and `current_tenant_id()` raises
 * rather than quietly returning nothing.
 */
export async function withTenant<T>(
  ctx: TenantContext,
  fn: (tx: postgres.TransactionSql) => Promise<T>,
): Promise<T> {
  return appSql().begin(async (tx) => {
    await asAppRole(tx);
    await tx`SELECT set_config('app.tenant_id', ${ctx.tenantId}, true)`;
    await tx`SELECT set_config('app.user_id', ${ctx.userId}, true)`;
    await tx`SELECT set_config('app.is_platform_admin', ${String(ctx.isPlatformAdmin)}, true)`;
    return fn(tx);
  }) as Promise<T>;
}

/**
 * For the handful of pre-authentication queries (looking up a user by email at
 * login, validating a session cookie). These touch tables whose policies do not
 * depend on a tenant being chosen yet.
 */
export async function withoutTenant<T>(
  fn: (tx: postgres.TransactionSql) => Promise<T>,
): Promise<T> {
  return appSql().begin(async (tx) => {
    await asAppRole(tx);
    return fn(tx);
  }) as Promise<T>;
}

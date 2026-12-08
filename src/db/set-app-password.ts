/**
 * Sets (or rotates) the password on the restricted `grip_app` role.
 *
 * Migration 0001 creates `grip_app` with LOGIN but no password — baking a
 * password into a checked-in SQL file would put it in git history. This runs
 * on the OWNER connection, after migrations, as a build step, reading the
 * password from an environment variable that is never committed.
 *
 * It then makes sure whatever role DATABASE_URL signs in as can switch to
 * `grip_app` (src/db/client.ts does that on every request), and checks that
 * row-level security really applies afterwards. A failure stops the build, so
 * a deployment that could leak one shop's data to another never goes live.
 */
import postgres from "postgres";
import { config } from "dotenv";

config({ path: ".env.local" });
config({ path: ".env" });

async function ensureIsolation(owner: postgres.Sql, runtimeUrl: string) {
  const runtime = postgres(runtimeUrl, { max: 1, prepare: false, onnotice: () => {} });
  try {
    const [{ role }] = await runtime<{ role: string }[]>`SELECT current_user AS role`;
    if (role !== "grip_app") {
      await owner`GRANT grip_app TO ${owner(role)}`;
    }

    const exposed = await runtime.begin(async (tx) => {
      await tx`SELECT set_config('role', 'grip_app', true)`;
      return tx<{ relname: string }[]>`
        SELECT c.relname
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'grip' AND c.relkind = 'r' AND c.relname <> 'schema_migrations'
          AND NOT row_security_active(c.oid)`;
    });
    if (exposed.length > 0) {
      throw new Error(
        `row-level security does not apply to: ${exposed.map((r) => r.relname).join(", ")}`,
      );
    }
    console.log(`Shop isolation verified (DATABASE_URL signs in as ${role}).`);
  } finally {
    await runtime.end();
  }
}

async function main() {
  const ownerUrl = process.env.DATABASE_URL_OWNER;
  if (!ownerUrl) throw new Error("DATABASE_URL_OWNER is not set");

  const runtimeUrl = process.env.DATABASE_URL;
  if (!runtimeUrl) throw new Error("DATABASE_URL is not set");

  const password = process.env.GRIP_APP_DB_PASSWORD;
  const sql = postgres(ownerUrl, { max: 1, prepare: false, onnotice: () => {} });
  try {
    if (password) {
      await sql.unsafe(`ALTER ROLE grip_app WITH PASSWORD '${password.replace(/'/g, "''")}'`);
      console.log("grip_app password set.");
    } else {
      console.log("GRIP_APP_DB_PASSWORD not set — grip_app password left as-is.");
    }
    await ensureIsolation(sql, runtimeUrl);
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error("\nPreparing the grip_app role failed:", err.message ?? err);
  process.exit(1);
});

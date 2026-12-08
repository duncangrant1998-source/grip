/**
 * The other isolation tests connect as grip_app. A hosted database may instead
 * hand the app its OWNER role (Neon's Vercel integration does), which skips
 * row-level security and shows every shop's rows to every shop. These run the
 * app's own helpers over the owner connection to prove they hold even then.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appSql, withTenant, withoutTenant } from "@/db/client";
import { owner, closeAll } from "./helpers";

let shops: { id: string; user_id: string }[];
let original: string | undefined;

beforeAll(async () => {
  original = process.env.DATABASE_URL;
  process.env.DATABASE_URL = process.env.DATABASE_URL_OWNER;
  shops = await owner()<{ id: string; user_id: string }[]>`
    SELECT t.id, min(u.id::text)::uuid AS user_id
    FROM grip.tenants t JOIN grip.users u ON u.tenant_id = t.id
    WHERE t.slug IN ('redline', 'northside') GROUP BY t.id`;
});

afterAll(async () => {
  await appSql().end();
  process.env.DATABASE_URL = original;
  await closeAll();
});

describe("app connection that could bypass row-level security", () => {
  it("shows each shop only its own tax rates, suppliers and parts", async () => {
    expect(shops).toHaveLength(2);
    for (const shop of shops) {
      const seen = await withTenant(
        { tenantId: shop.id, userId: shop.user_id, isPlatformAdmin: false },
        (tx) => tx<{ tenant_id: string }[]>`
          SELECT tenant_id FROM grip.tax_rates
          UNION SELECT tenant_id FROM grip.suppliers
          UNION SELECT tenant_id FROM grip.parts`,
      );
      expect(seen.map((r) => r.tenant_id)).toEqual([shop.id]);
    }
  });

  it("runs every request as the restricted role, signed in or not", async () => {
    const [signedOut] = await withoutTenant((tx) => tx`SELECT current_user AS role`);
    const [signedIn] = await withTenant(
      { tenantId: shops[0].id, userId: shops[0].user_id, isPlatformAdmin: false },
      (tx) => tx`SELECT current_user AS role`,
    );
    expect([signedOut.role, signedIn.role]).toEqual(["grip_app", "grip_app"]);
  });

  it("gives every login in a shop that shop's records, and no other shop's", async () => {
    // Add a few more logins to each shop, beyond the one per role that is seeded.
    for (const shop of shops) {
      for (const n of [1, 2, 3]) {
        await owner()`
          INSERT INTO grip.users (tenant_id, email, password_hash, full_name, role)
          VALUES (${shop.id}, ${`extra${n}-${shop.id}@example.test`}, 'x', 'Extra Login', 'service_advisor')`;
      }
    }
    try {
      const tables = await owner()<{ table_name: string }[]>`
        SELECT c.relname AS table_name
        FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id'
        WHERE c.relnamespace = 'grip'::regnamespace AND c.relkind = 'r'
          AND has_table_privilege('grip_app', c.oid, 'SELECT')`;
      expect(tables.length).toBeGreaterThan(20);

      for (const shop of shops) {
        const users = await owner()<{ id: string }[]>`
          SELECT id FROM grip.users WHERE tenant_id = ${shop.id}`;
        expect(users.length).toBeGreaterThanOrEqual(7);

        const views = new Set<string>();
        for (const user of users) {
          const view = await withTenant(
            { tenantId: shop.id, userId: user.id, isPlatformAdmin: false },
            async (tx) => {
              const counts: string[] = [];
              for (const { table_name } of tables) {
                const [row] = await tx<{ n: number; foreign_rows: number }[]>`
                  SELECT count(*)::int AS n,
                         count(*) FILTER (WHERE tenant_id <> ${shop.id})::int AS foreign_rows
                  FROM grip.${tx(table_name)}`;
                expect(row.foreign_rows, table_name).toBe(0);
                // Direct messages are private to their two people by design.
                if (!table_name.startsWith("message")) counts.push(`${table_name}:${row.n}`);
              }
              return counts.join();
            },
          );
          views.add(view);
        }
        expect(views.size).toBe(1); // every coworker sees the same shop records
      }
    } finally {
      await owner()`DELETE FROM grip.users WHERE email LIKE 'extra%@example.test'`;
    }
  });
});

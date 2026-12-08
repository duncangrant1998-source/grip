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
});

/**
 * Order numbers are always fresh within a shop, and a platform operator using
 * the ordinary shop screens sees only their own shop — otherwise two shops'
 * "#1001"s are listed side by side and look like a duplicate.
 */
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db/client", async () => {
  const { app, asTenant } = await import("./helpers");
  return {
    withTenant: (ctx: Parameters<typeof asTenant>[1], fn: Parameters<typeof asTenant>[2]) =>
      asTenant(app(), ctx, fn),
    withoutTenant: () => { throw new Error("not used"); },
  };
});

import { asOperator, inShop } from "../src/lib/auth";
import type { Session } from "../src/lib/session";
import { app, asTenant, closeAll, owner } from "./helpers";

afterAll(async () => {
  await owner()`DELETE FROM grip.tenants WHERE slug LIKE 'numbers-%'`;
  await closeAll();
});

async function shop(slug: string) {
  const [t] = await owner()<{ id: string }[]>`
    INSERT INTO grip.tenants (name, slug) VALUES (${slug}, ${slug}) RETURNING id`;
  return t.id;
}

const nobody = "00000000-0000-0000-0000-000000000000";

describe("order numbers", () => {
  it("never hands the same number out twice, even when orders are created at once", async () => {
    const tenantId = await shop(`numbers-a-${Date.now()}`);
    for (const kind of ["purchase_order", "work_order"]) {
      const results = await Promise.all(
        Array.from({ length: 25 }, () =>
          asTenant(app(), { tenantId, userId: nobody }, (tx) =>
            tx<{ n: number }[]>`SELECT grip.next_document_number(${kind}) AS n`)),
      );
      expect(new Set(results.map((r) => r[0].n)).size).toBe(25);
    }
  });

  it("shows an operator only their own shop on shop screens", async () => {
    const own = await shop(`numbers-own-${Date.now()}`);
    const other = await shop(`numbers-other-${Date.now()}`);
    for (const tenantId of [own, other]) {
      await owner()`
        INSERT INTO grip.suppliers (tenant_id, name) VALUES (${tenantId}, 'Same Supplier')`;
    }
    const operator = { tenantId: own, userId: nobody, isPlatformAdmin: true } as Session;

    const inside = await inShop(operator, (tx) =>
      tx<{ tenant_id: string }[]>`SELECT tenant_id FROM grip.suppliers`);
    expect(inside.map((r) => r.tenant_id)).toEqual([own]);

    // The console still works across shops.
    const console_ = await asOperator(operator, (tx) =>
      tx`SELECT id FROM grip.tenants WHERE id IN (${own}, ${other})`);
    expect(console_).toHaveLength(2);
  });

  it("refuses cross-shop access to anyone who is not an operator", () => {
    const staff = { tenantId: nobody, userId: nobody, isPlatformAdmin: false } as Session;
    expect(() => asOperator(staff, async () => 1)).toThrow();
  });
});

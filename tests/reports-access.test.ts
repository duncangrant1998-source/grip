import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { app, asTenant, closeAll, createShop, dropShops, owner, type Shop } from "./helpers";
import { reportsView } from "../src/lib/permissions";

const SLUG = "reports-access";
let shop: Shop;

const set = (actor: string, target: string, allowed: boolean) =>
  asTenant(app(), { tenantId: shop.tenantId, userId: actor }, (tx) =>
    tx`SELECT grip.set_reports_access(${target}, ${allowed})`);

const flag = async (id: string) =>
  (await owner()<{ can_view_reports: boolean }[]>`SELECT can_view_reports FROM grip.users WHERE id = ${id}`)[0]
    .can_view_reports;

beforeAll(async () => {
  await dropShops(SLUG);
  shop = await createShop(SLUG);
});
afterAll(async () => {
  await dropShops(SLUG);
  await closeAll();
});

describe("reports access", () => {
  it("lets the owner allow and remove access", async () => {
    const tech = shop.users.technician;
    expect(await flag(tech)).toBe(false);
    await set(shop.users.shop_admin, tech, true);
    expect(await flag(tech)).toBe(true);
    await set(shop.users.shop_admin, tech, false);
    expect(await flag(tech)).toBe(false);
  });

  it("refuses everyone else, another administrator included", async () => {
    const [second] = await owner()<{ id: string }[]>`
      INSERT INTO grip.users (tenant_id, email, password_hash, full_name, role)
      VALUES (${shop.tenantId}, ${"second@" + SLUG + ".test"}, 'x', 'Second admin', 'shop_admin')
      RETURNING id`;
    await expect(set(second.id, second.id, true)).rejects.toThrow(/only the shop owner/);
    await expect(set(shop.users.service_advisor, shop.users.technician, true)).rejects.toThrow(/only the shop owner/);
  });

  it("decides what each person sees", () => {
    expect(reportsView("shop_admin", false)).toBeNull();
    expect(reportsView("shop_admin", true)).toBe("full");
    expect(reportsView("service_advisor", true)).toBe("full");
    expect(reportsView("parts_advisor", true)).toBe("parts");
    expect(reportsView("parts_advisor", false)).toBeNull();
  });
});

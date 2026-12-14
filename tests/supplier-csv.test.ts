import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { addSuppliers, readSupplierCsv, supplierCsv, type NewSupplier } from "../src/lib/supplier-csv";
import { app, asTenant, closeAll, createShop, dropShops, type Shop } from "./helpers";

const one: NewSupplier = {
  name: "Great Lakes Auto Parts", account_no: "A-1", phone: "416-555-0177", email: null,
  address_line1: "300 Industrial Pkwy", city: "Toronto", region: "ON", postal_code: "L4K 3C3",
  hours: "Mon-Fri 7:30-5:00, Sat 8:00-12:00", lead_time_days: 1,
  delivery_notes: 'Free over "$150"', is_active: false,
};

describe("supplier CSV", () => {
  test("an exported file reads back unchanged", () => {
    expect(readSupplierCsv("﻿" + supplierCsv([one]))).toEqual({ suppliers: [one], skipped: [] });
  });

  test("bad rows are reported by line and the rest kept", () => {
    const r = readSupplierCsv("Name,Email,Lead Time Days\nGood,,\n,a@b.ca,1\nBad,nope,1\nSlow,,abc\n");
    if ("error" in r) throw new Error(r.error);
    expect(r.suppliers.map((s) => [s.name, s.lead_time_days, s.is_active])).toEqual([["Good", 2, true]]);
    expect(r.skipped.map((s) => s.row)).toEqual([3, 4, 5]);
  });

  test("a file with no name column is refused", () => {
    expect(readSupplierCsv("phone\n1")).toHaveProperty("error");
  });
});

describe("adding imported suppliers", () => {
  let shop: Shop;
  beforeAll(async () => { await dropShops("supplier-csv"); shop = await createShop("supplier-csv"); });
  afterAll(async () => { await dropShops("supplier-csv"); await closeAll(); });

  test("only ever adds, matching names in any case", async () => {
    const ctx = { tenantId: shop.tenantId, userId: shop.users.parts_advisor };
    const first = await asTenant(app(), ctx, (tx) => addSuppliers(tx, shop.tenantId, [one]));
    const again = await asTenant(app(), ctx, (tx) =>
      addSuppliers(tx, shop.tenantId, [{ ...one, name: "great lakes auto parts", phone: "000" }]));
    expect(first).toEqual({ added: 1, matched: 0 });
    expect(again).toEqual({ added: 0, matched: 1 });
    const rows = await asTenant(app(), ctx, (tx) => tx`SELECT phone FROM grip.suppliers`);
    expect(rows.map((r) => r.phone)).toEqual(["416-555-0177"]);
  });
});

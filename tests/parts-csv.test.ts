/** The parts spreadsheet: reading it, and adding its rows to one shop only. */
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { app, owner, asTenant, assertAppRoleIsRestricted, createShop, closeAll, dropShops, type Shop } from "./helpers";
import { partsCsvFile, readPartsSheet, PART_HEADERS, SAMPLE_ROWS } from "../src/lib/parts-csv";
import { insertParts, splitExisting } from "../src/lib/parts-import";

const read = (text: string) => {
  const s = readPartsSheet(text);
  if (s.error !== undefined) throw new Error(s.error);
  return s;
};

describe("reading a parts file", () => {
  test("the sample file reads with no problems", () => {
    const s = read(partsCsvFile(SAMPLE_ROWS));
    expect(s.problems).toEqual([]);
    expect(s.ignored).toEqual([]);
    expect(s.parts).toHaveLength(SAMPLE_ROWS.length);
    expect(s.parts[0]).toMatchObject({ sku: "BP-1234", unit_price: 79.99, on_hand: 6, is_stocked: true });
  });

  test("other headings, dollar signs and unknown columns", () => {
    const s = read('Part Number,Name,Cost,Price,Qty,Colour\nA1,Widget,"$1,200.50",5,"1,000",red');
    expect(s.parts[0]).toMatchObject({ sku: "A1", unit_cost: 1200.5, on_hand: 1000, is_stocked: true });
    expect(s.ignored).toEqual(["Colour"]);
  });

  test("bad rows are reported by number and the rest kept", () => {
    const s = read("sku,description,unit_cost,on_hand,subcategory\n" +
      "A,ok,1,1,\n,no sku,1,1,\nB,bad cost,abc,1,\nC,half,1,1.5,\na,repeat,1,1,\nD,orphan,1,1,Pads\n,,,,");
    expect(s.parts.map((p) => p.sku)).toEqual(["A"]);
    expect(s.problems.map((p) => p.row)).toEqual([3, 4, 5, 6, 7]);
  });

  test("files that can't be used say why", () => {
    expect(readPartsSheet("").error).toContain("empty");
    expect(readPartsSheet("sku,price\nA,1").error).toContain("description");
    expect(readPartsSheet("sku;description\nA;b").error).toContain("commas");
    expect(readPartsSheet("PK\u0003\u0004").error).toContain("Excel");
  });

  test("formula-looking text is guarded on the way out and restored on the way in", () => {
    const row = PART_HEADERS.map((h) => (h === "sku" ? "-X1" : h === "description" ? "=1+1" : ""));
    const file = partsCsvFile([row]);
    expect(file).toContain("'=1+1");
    expect(read(file).parts[0]).toMatchObject({ sku: "-X1", description: "=1+1" });
  });
});

describe("importing into a shop", () => {
  let shop: Shop;
  let other: Shop;
  type Row = Record<string, any>;

  beforeAll(async () => {
    await assertAppRoleIsRestricted();
    await dropShops("csv-shop", "csv-other");
    shop = await createShop("csv-shop");
    other = await createShop("csv-other");
  });
  afterAll(async () => {
    await dropShops("csv-shop", "csv-other");
    await closeAll();
  });

  const run = (text: string) => {
    const who = { tenantId: shop.tenantId, userId: shop.users.parts_advisor };
    return asTenant(app(), who, async (tx) => {
      const { fresh, problems } = await splitExisting(tx, read(text).parts);
      return { ...(await insertParts(tx, who, fresh)), problems };
    });
  };

  test("adds parts with stock and supplier, and never overwrites", async () => {
    const file = "sku,description,category,supplier,on_hand,unit_price\n" +
      "NEW-1,Hose,Cooling,Gates,4,12\nbp-1234,Changed,,,9,1\nNEW-2,Clamp,cooling,gates,0,1";
    const done = await run(file);
    expect(done).toMatchObject({ added: 2, suppliersAdded: 1 });
    expect(done.problems.map((p) => p.row)).toEqual([3]);

    const rows = await owner()<Row[]>`
      SELECT p.sku, p.category, st.qty_on_hand, s.name AS supplier,
             (SELECT count(*)::int FROM grip.stock_movements m WHERE m.part_id = p.id) AS moves
      FROM grip.parts p JOIN grip.part_stock st ON st.part_id = p.id
      LEFT JOIN grip.suppliers s ON s.id = p.supplier_id
      WHERE p.tenant_id = ${shop.tenantId} AND p.sku LIKE 'NEW-%' ORDER BY p.sku`;
    expect(rows).toEqual([
      { sku: "NEW-1", category: "Cooling", qty_on_hand: 4, supplier: "Gates", moves: 1 },
      { sku: "NEW-2", category: "Cooling", qty_on_hand: 0, supplier: "Gates", moves: 0 },
    ]);

    expect((await run(file)).added).toBe(0);
    const [{ n }] = await owner()<Row[]>`
      SELECT count(*)::int AS n FROM grip.parts WHERE tenant_id = ${other.tenantId} AND sku LIKE 'NEW-%'`;
    expect(n).toBe(0);
  });

  test("a deleted part's SKU can be imported again", async () => {
    await owner()`UPDATE grip.parts SET is_active = false WHERE tenant_id = ${shop.tenantId} AND sku = 'NEW-2'`;
    expect((await run("sku,description,on_hand\nNEW-2,Clamp again,3")).added).toBe(1);
  });

  test("a few thousand parts go in quickly", async () => {
    const lines = Array.from({ length: 3000 }, (_, i) => `BULK-${i},Part ${i},Bulk,2`);
    const started = Date.now();
    expect((await run(`sku,description,category,on_hand\n${lines.join("\n")}`)).added).toBe(3000);
    expect(Date.now() - started).toBeLessThan(20_000);
  });
});

/** Inventory categories a shop manages: adding, renaming, removing, and isolation. */
import { beforeAll, afterAll, describe, expect, test } from "vitest";
import {
  app, owner, asTenant, assertAppRoleIsRestricted,
  createShop, closeAll, dropShops, type Shop,
} from "./helpers";

let shop: Shop;
let other: Shop;
type Row = Record<string, any>;

const as = <T>(fn: Parameters<typeof asTenant<T>>[2], s: Shop = shop) =>
  asTenant(app(), { tenantId: s.tenantId, userId: s.users.parts_advisor }, fn);
const file = (part: string, category: string | null, subcategory: string | null = null, s: Shop = shop) =>
  as((tx) => tx`UPDATE grip.parts SET category = ${category}, subcategory = ${subcategory}
    WHERE id = ${s.parts[part]}`, s);
const partRow = async (part: string, s: Shop = shop) =>
  (await owner()<Row[]>`SELECT category, subcategory FROM grip.parts WHERE id = ${s.parts[part]}`)[0];
const list = async (s: Shop = shop) =>
  (await as((tx) => tx<Row[]>`SELECT category, subcategory FROM grip.part_categories
    ORDER BY category, subcategory NULLS FIRST`, s)).map((r) => [r.category, r.subcategory].filter(Boolean).join("/"));
const idOf = async (category: string, subcategory: string | null = null, s: Shop = shop) =>
  (await owner()<Row[]>`SELECT id FROM grip.part_categories WHERE tenant_id = ${s.tenantId}
    AND category = ${category} AND subcategory IS NOT DISTINCT FROM ${subcategory}`)[0].id as string;

beforeAll(async () => {
  await assertAppRoleIsRestricted();
  await dropShops("cat-shop", "cat-other");
  shop = await createShop("cat-shop");
  other = await createShop("cat-other");
});
afterAll(async () => {
  await dropShops("cat-shop", "cat-other");
  await closeAll();
});

describe("part categories", () => {
  test("a name typed on a part joins the list, and spelling is kept consistent", async () => {
    await file("BP-1234", "Brakes", "Pads");
    await file("ALT-7781", "brakes", "pads");
    expect(await list()).toEqual(["Brakes", "Brakes/Pads"]);
    expect(await partRow("ALT-7781")).toEqual({ category: "Brakes", subcategory: "Pads" });
  });

  test("renaming carries the parts along, including a change of capitals", async () => {
    await as(async (tx) => tx`SELECT grip.rename_part_category(${await idOf("Brakes")}, 'Braking')`);
    await as(async (tx) => tx`SELECT grip.rename_part_category(${await idOf("Braking", "Pads")}, 'PADS')`);
    await as(async (tx) => tx`SELECT grip.rename_part_category(${await idOf("Braking")}, 'BRAKING')`);
    expect(await list()).toEqual(["BRAKING", "BRAKING/PADS"]);
    expect(await partRow("BP-1234")).toEqual({ category: "BRAKING", subcategory: "PADS" });
  });

  test("renaming onto an existing name is refused", async () => {
    await file("OF-0090", "Filters");
    const id = await idOf("Filters");
    await expect(as((tx) => tx`SELECT grip.rename_part_category(${id}, 'braking')`))
      .rejects.toThrow("already have a category");
  });

  test("removing keeps the parts", async () => {
    await as(async (tx) => tx`SELECT grip.remove_part_category(${await idOf("BRAKING", "PADS")})`);
    expect(await partRow("BP-1234")).toEqual({ category: "BRAKING", subcategory: null });
    await as(async (tx) => tx`SELECT grip.remove_part_category(${await idOf("BRAKING")})`);
    expect(await partRow("BP-1234")).toEqual({ category: null, subcategory: null });
    expect(await list()).toEqual(["Filters"]);
  });

  test("ticked parts can be moved to another category, or out of any", async () => {
    await as(async (tx) => tx`INSERT INTO grip.part_categories (tenant_id, category, subcategory)
      VALUES (${shop.tenantId}, 'Filters', 'Oil')`);
    const ids = [shop.parts["BP-1234"], shop.parts["ALT-7781"]];
    const target = await idOf("Filters", "Oil");
    await as((tx) => tx`SELECT grip.move_parts_to_category(${ids}::uuid[], ${target}::uuid)`);
    expect(await partRow("BP-1234")).toEqual({ category: "Filters", subcategory: "Oil" });
    expect(await partRow("ALT-7781")).toEqual({ category: "Filters", subcategory: "Oil" });
    await as((tx) => tx`SELECT grip.move_parts_to_category(${[shop.parts["ALT-7781"]]}::uuid[], NULL)`);
    expect(await partRow("ALT-7781")).toEqual({ category: null, subcategory: null });
  });

  test("deleting removes parts from inventory, writes off stock and frees the SKU", async () => {
    const remove = (ids: string[], s = shop) =>
      as((tx) => tx`SELECT grip.remove_parts_from_inventory(${ids}::uuid[])`, s);
    await remove([shop.parts["ALT-7781"]], other);
    const active = async () => (await owner()<Row[]>`SELECT is_active FROM grip.parts
      WHERE id = ${shop.parts["ALT-7781"]}`)[0].is_active;
    expect(await active()).toBe(true);

    await owner()`UPDATE grip.part_stock SET qty_reserved = 1 WHERE part_id = ${shop.parts["BP-1234"]}`;
    await expect(remove([shop.parts["ALT-7781"], shop.parts["BP-1234"]])).rejects.toThrow("open work order");
    expect(await active()).toBe(true);

    await remove([shop.parts["ALT-7781"]]);
    expect(await active()).toBe(false);
    const [stock] = await owner()<Row[]>`SELECT qty_on_hand FROM grip.part_stock WHERE part_id = ${shop.parts["ALT-7781"]}`;
    expect(stock.qty_on_hand).toBe(0);
    await owner()`INSERT INTO grip.parts (tenant_id, sku, description) VALUES (${shop.tenantId}, 'ALT-7781', 'again')`;
  });

  test("one shop can't see or touch another's categories", async () => {
    await file("BP-1234", "Filters", null, other);
    const theirs = await idOf("Filters", null, other);
    await expect(as((tx) => tx`SELECT grip.remove_part_category(${theirs})`)).rejects.toThrow("no longer exists");
    await as((tx) => tx`SELECT grip.move_parts_to_category(${[other.parts["BP-1234"]]}::uuid[], NULL)`);
    expect(await list(other)).toEqual(["Filters"]);
    expect(await partRow("BP-1234", other)).toEqual({ category: "Filters", subcategory: null });
  });
});

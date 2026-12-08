/** Editing quantities on existing lines, and the stock counts that follow. */
import { beforeAll, afterAll, describe, expect, test } from "vitest";
import {
  app, owner, asTenant, assertAppRoleIsRestricted,
  createShop, stockOf, closeAll, dropShops, type Shop,
} from "./helpers";
import { setWorkOrderPartQty, setPurchaseOrderLineQty } from "../src/lib/line-qty";

type Row = Record<string, any>;
let shop: Shop;

const as = <T>(fn: Parameters<typeof asTenant<T>>[2]) =>
  asTenant(app(), { tenantId: shop.tenantId, userId: shop.users.shop_admin }, fn);

const stock = async (sku: string) => {
  const s = await stockOf(shop.parts[sku]);
  return [s.onHand, s.reserved];
};

beforeAll(async () => {
  await assertAppRoleIsRestricted();
  await dropShops("qty-shop");
  shop = await createShop("qty-shop", { "BP-1234": 5, "RT-5567": 0 });
});

afterAll(async () => {
  await dropShops("qty-shop");
  await closeAll();
});

describe("work order part quantity", () => {
  test("reserves, backorders the shortfall, then releases in reverse", async () => {
    const [wo] = await as((tx) => tx<Row[]>`
      SELECT grip.create_work_order(${shop.customerId}, ${shop.vehicleId}, 'Brakes', NULL) AS id`);
    const [l] = await as((tx) => tx<Row[]>`
      SELECT grip.add_part_to_work_order(${wo.id}, ${shop.parts["BP-1234"]}, 2,
                                         ${shop.users.shop_admin}, false) AS id`);
    const set = (qty: number) =>
      as((tx) => setWorkOrderPartQty(tx, shop.users.shop_admin, wo.id, l.id, qty));
    const line = async () =>
      (await owner()<Row[]>`SELECT * FROM grip.work_order_part_lines WHERE id = ${l.id}`)[0];

    await set(8);
    let r = await line();
    expect([r.qty, r.qty_reserved, r.qty_backordered]).toEqual([8, 5, 3]);
    expect(await stock("BP-1234")).toEqual([5, 5]);

    await set(1);
    r = await line();
    expect([r.qty, r.qty_reserved, r.qty_backordered]).toEqual([1, 1, 0]);
    expect(await stock("BP-1234")).toEqual([5, 1]);

    await as((tx) => tx`SELECT grip.cancel_work_order(${wo.id}, ${shop.users.shop_admin})`);
    await expect(set(3)).rejects.toThrow();
  });
});

describe("purchase order quantity", () => {
  test("draft, placed, part received and completed by lowering", async () => {
    const [s] = await owner()<Row[]>`
      INSERT INTO grip.suppliers (tenant_id, name) VALUES (${shop.tenantId}, 'Supplier') RETURNING id`;
    const [po] = await as((tx) => tx<Row[]>`
      SELECT grip.create_purchase_order(${s.id}) AS id`);
    const [l] = await as((tx) => tx<Row[]>`
      SELECT grip.add_purchase_order_line(${po.id}, ${shop.parts["RT-5567"]}, 4) AS id`);
    const set = (qty: number) => as((tx) => setPurchaseOrderLineQty(tx, po.id, l.id, qty));
    const onOrder = async () => (await owner()<Row[]>`
      SELECT qty_on_order FROM grip.part_stock WHERE part_id = ${shop.parts["RT-5567"]}`)[0]?.qty_on_order ?? 0;
    const status = async () =>
      (await owner()<Row[]>`SELECT status FROM grip.purchase_orders WHERE id = ${po.id}`)[0].status;

    await set(6);
    expect(await onOrder()).toBe(0);
    await as((tx) => tx`SELECT grip.place_purchase_order(${po.id})`);
    await set(10);
    expect(await onOrder()).toBe(10);

    await as((tx) => tx`SELECT grip.receive_purchase_order_line(${l.id}, 3, ${shop.users.shop_admin})`);
    await expect(set(2)).rejects.toThrow(/already received/);
    await set(3);
    expect(await onOrder()).toBe(0);
    expect(await status()).toBe("received");
    await expect(set(5)).rejects.toThrow(/closed/);
  });
});

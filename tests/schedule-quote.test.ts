/**
 * Scheduling an approved quote (which moves it to the scheduled stage): the same database steps as the scheduleWorkOrder
 * action, run as the restricted app role. A quote with no booking gets one and is
 * linked to it, and a clash with another booking leaves the order unscheduled.
 */
import { beforeAll, afterAll, describe, expect, test } from "vitest";
import {
  app, owner, asTenant, assertAppRoleIsRestricted,
  createShop, closeAll, dropShops, type Shop,
} from "./helpers";

let shop: Shop;
let bay: string;
type Row = Record<string, any>;

const as = <T>(fn: Parameters<typeof asTenant<T>>[2]) =>
  asTenant(app(), { tenantId: shop.tenantId, userId: shop.users.service_advisor }, fn);

const approvedQuote = async () => {
  const [{ id }] = await as((tx) => tx<Row[]>`
    SELECT grip.create_work_order(${shop.customerId}, ${shop.vehicleId}, 'Brakes', NULL) AS id`);
  await as((tx) => tx`SELECT grip.transition_work_order(${id}, 'approved')`);
  return id as string;
};

const schedule = (order: string, at: string) =>
  as(async (tx) => {
    const [{ id }] = await tx<Row[]>`
      SELECT grip.create_appointment(${shop.customerId}, ${shop.vehicleId},
        ${at}::text::timestamp, 60, ${bay}, NULL, 'Brakes') AS id`;
    await tx`UPDATE grip.work_orders SET appointment_id = ${id} WHERE id = ${order}`;
    await tx`SELECT grip.log_audit('work_order.scheduled', 'work_order', ${order},
      jsonb_build_object('starts_local', ${at}::text))`;
  });

const orderOf = async (id: string) =>
  (await owner()<Row[]>`SELECT status, appointment_id FROM grip.work_orders WHERE id = ${id}`)[0];

beforeAll(async () => {
  await assertAppRoleIsRestricted();
  await dropShops("sq-shop");
  shop = await createShop("sq-shop");
  await owner()`
    INSERT INTO grip.tenant_settings (tenant_id, default_labour_rate, labour_billing_mode, default_tax_rate_id, timezone)
    VALUES (${shop.tenantId}, 100.00, 'flat_rate', ${shop.taxRateId}, 'America/Toronto')`;
  [{ id: bay }] = await owner()<Row[]>`
    INSERT INTO grip.bays (tenant_id, name) VALUES (${shop.tenantId}, 'Bay 1') RETURNING id`;
});

afterAll(async () => {
  await dropShops("sq-shop");
  await closeAll();
});

describe("scheduling an approved quote", () => {
  test("books the slot, links it and moves the order to scheduled", async () => {
    const order = await approvedQuote();
    await schedule(order, "2031-05-01 09:00");
    const after = await orderOf(order);
    expect(after.status).toBe("scheduled");
    expect(after.appointment_id).not.toBeNull();
  });

  test("approving a quote that already holds a booking schedules it straight away", async () => {
    const [{ id }] = await as((tx) => tx<Row[]>`
      SELECT grip.create_appointment_with_order(${shop.customerId}, ${shop.vehicleId},
        ${"2031-05-03 09:00"}::text::timestamp, 60, ${bay}, NULL, 'Brakes') AS id`);
    expect((await orderOf(id)).status).toBe("quote");
    await as((tx) => tx`SELECT grip.transition_work_order(${id}, 'approved')`);
    expect((await orderOf(id)).status).toBe("scheduled");
  });

  test("cancelling the booking drops a scheduled order back to approved", async () => {
    const order = await approvedQuote();
    await schedule(order, "2031-05-04 09:00");
    const { appointment_id } = await orderOf(order);
    await as((tx) => tx`SELECT grip.set_appointment_status(${appointment_id}, 'cancelled')`);
    expect((await orderOf(order)).status).toBe("approved");
  });

  test("starting a scheduled job starts its appointment", async () => {
    const order = await approvedQuote();
    await schedule(order, "2031-05-05 09:00");
    const { appointment_id } = await orderOf(order);
    await as((tx) => tx`SELECT grip.transition_work_order(${order}, 'in_progress')`);
    expect((await orderOf(order)).status).toBe("in_progress");
    const [a] = await owner()<Row[]>`SELECT status FROM grip.appointments WHERE id = ${appointment_id}`;
    expect(a.status).toBe("in_progress");
  });

  test("a taken bay is refused and nothing is linked", async () => {
    await schedule(await approvedQuote(), "2031-05-02 09:00");
    const second = await approvedQuote();
    await expect(schedule(second, "2031-05-02 09:30")).rejects.toThrow(/already booked/);
    expect((await orderOf(second)).appointment_id).toBeNull();
  });
});

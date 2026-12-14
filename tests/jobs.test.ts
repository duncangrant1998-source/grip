import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { app, asTenant, assertAppRoleIsRestricted, closeAll, createShop, owner, type Shop } from "./helpers";

/** Migration 0036: a part line belongs to a job (a labour line) on its own order. */

let shop: Shop;

beforeAll(async () => {
  await assertAppRoleIsRestricted();
  shop = await createShop("jobs-" + Date.now(), { PAD: 50 });
});
afterAll(async () => { await closeAll(); });

const run = <T>(fn: Parameters<typeof asTenant<T>>[2]) =>
  asTenant(app(), { tenantId: shop.tenantId, userId: shop.users.service_advisor }, fn);

const newOrder = () => run(async (tx) => {
  const [r] = await tx<{ id: string }[]>`
    SELECT grip.create_work_order(${shop.customerId}, ${shop.vehicleId}, null, null) AS id`;
  return r.id;
});
const addJob = (wo: string, name: string) => run(async (tx) => {
  const [r] = await tx<{ id: string }[]>`SELECT grip.add_labour_line(${wo}, ${name}, 1) AS id`;
  return r.id;
});
const addPart = (wo: string, job = "") => run(async (tx) => {
  await tx`SELECT set_config('grip.job_id', ${job}, true)`;
  const [r] = await tx<{ id: string }[]>`
    SELECT grip.add_part_to_work_order(${wo}, ${Object.values(shop.parts)[0]}, 1, ${shop.users.service_advisor}) AS id`;
  return r.id;
});
const jobOf = async (line: string) =>
  (await owner()<{ labour_line_id: string | null }[]>`
    SELECT labour_line_id FROM grip.work_order_part_lines WHERE id = ${line}`)[0].labour_line_id;

describe("parts on jobs", () => {
  it("puts a part on the job it was added to, or the only job there is", async () => {
    const wo = await newOrder();
    expect(await jobOf(await addPart(wo))).toBeNull();
    const a = await addJob(wo, "Brakes");
    expect(await jobOf(await addPart(wo))).toBe(a);
    const b = await addJob(wo, "Oil");
    expect(await jobOf(await addPart(wo))).toBeNull();
    expect(await jobOf(await addPart(wo, b))).toBe(b);
  });

  it("moves a part between jobs and keeps it when its job is deleted", async () => {
    const wo = await newOrder();
    const a = await addJob(wo, "Brakes");
    const b = await addJob(wo, "Oil");
    const line = await addPart(wo, a);
    await run((tx) => tx`SELECT grip.set_part_line_job(${line}, ${b})`);
    expect(await jobOf(line)).toBe(b);
    await run((tx) => tx`SELECT grip.remove_labour_line(${b})`);
    expect(await jobOf(line)).toBeNull();
  });

  it("refuses a job from another work order", async () => {
    const wo = await newOrder();
    const other = await addJob(await newOrder(), "Tires");
    await expect(addPart(wo, other)).rejects.toThrow(/not on this work order/);
    const line = await addPart(wo);
    await expect(run((tx) => tx`SELECT grip.set_part_line_job(${line}, ${other})`))
      .rejects.toThrow(/not on this work order/);
  });

  it("puts a shortcut's parts on the job the shortcut adds", async () => {
    const wo = await newOrder();
    await addJob(wo, "Already here");
    const [sc] = await owner()<{ id: string }[]>`
      INSERT INTO grip.service_shortcuts (tenant_id, code, name)
      VALUES (${shop.tenantId}, 'LOF', 'Oil change') RETURNING id`;
    await owner()`
      INSERT INTO grip.service_shortcut_labour (tenant_id, shortcut_id, description, hours)
      VALUES (${shop.tenantId}, ${sc.id}, 'Oil change', 1)`;
    await owner()`
      INSERT INTO grip.service_shortcut_parts (tenant_id, shortcut_id, part_id, qty)
      VALUES (${shop.tenantId}, ${sc.id}, ${Object.values(shop.parts)[0]}, 1)`;
    await run((tx) => tx`SELECT grip.apply_service_shortcut(${wo}, 'LOF', ${null}, true, true)`);
    const [row] = await owner()<{ description: string }[]>`
      SELECT l.description FROM grip.work_order_part_lines p
      JOIN grip.work_order_labour_lines l ON l.id = p.labour_line_id WHERE p.work_order_id = ${wo}`;
    expect(row.description).toBe("Oil change");
  });
});

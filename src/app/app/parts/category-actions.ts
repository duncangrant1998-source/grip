"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { inShop } from "@/lib/auth";
import { runAction, type ActionState } from "@/lib/action";

const uuid = z.string().uuid();
const name = z.string().trim().min(1, "Give it a name.").max(60, "Keep it to 60 characters.")
  .refine((v) => v !== "__none__", "Pick a different name.");

function bad(p: { success: false; error: z.ZodError }): ActionState {
  return { error: p.error.issues[0]?.message ?? "Check the form and try again." };
}

export async function addCategory(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({ name, parent_id: uuid.optional() }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);
  const c = parsed.data;

  const result = await runAction("inventory.edit", async (session) => {
    await inShop(session, async (tx) => {
      if (!c.parent_id) {
        await tx`INSERT INTO grip.part_categories (tenant_id, category)
          VALUES (${session.tenantId}, ${c.name})`;
        return;
      }
      const rows = await tx`
        INSERT INTO grip.part_categories (tenant_id, category, subcategory)
        SELECT tenant_id, category, ${c.name} FROM grip.part_categories
        WHERE id = ${c.parent_id} AND subcategory IS NULL
        RETURNING id`;
      if (rows.length === 0) {
        throw Object.assign(new Error("That category no longer exists."), { code: "P0001" });
      }
    });
    revalidatePath("/app/parts", "layout");
  });
  return result.error === "That already exists." ? { error: "You already have one with that name." } : result;
}

export async function renameCategory(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({ id: uuid, name }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);

  return runAction("inventory.edit", async (session) => {
    await inShop(session, (tx) => tx`
      SELECT grip.rename_part_category(${parsed.data.id}, ${parsed.data.name})`);
    revalidatePath("/app/parts", "layout");
  });
}

export async function removeCategory(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({ id: uuid }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return bad(parsed);

  return runAction("inventory.edit", async (session) => {
    await inShop(session, (tx) => tx`SELECT grip.remove_part_category(${parsed.data.id})`);
    revalidatePath("/app/parts", "layout");
  });
}

/** The bar under the inventory table: its two buttons act on the ticked parts. */
export async function updateSelectedParts(prev: ActionState, form: FormData): Promise<ActionState> {
  return form.get("intent") === "delete" ? deleteParts(form) : moveParts(prev, form);
}

async function deleteParts(form: FormData): Promise<ActionState> {
  const parsed = z.array(uuid).min(1, "Tick at least one part.").max(1000, "Delete up to 1000 parts at a time.")
    .safeParse(form.getAll("part_id"));
  if (!parsed.success) return bad(parsed);

  return runAction("inventory.edit", async (session) => {
    await inShop(session, (tx) => tx`SELECT grip.remove_parts_from_inventory(${parsed.data}::uuid[])`);
    revalidatePath("/app/parts", "layout");
  });
}

/** Move the ticked parts into one category or sub-category ("none" takes them out of any). */
async function moveParts(_prev: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z.object({
    ids: z.array(uuid).min(1, "Tick at least one part.").max(1000, "Move up to 1000 parts at a time."),
    target: z.union([z.literal("none"), uuid], { errorMap: () => ({ message: "Choose a category." }) }),
  }).safeParse({ ids: form.getAll("part_id"), target: form.get("target") });
  if (!parsed.success) return bad(parsed);
  const { ids, target } = parsed.data;

  return runAction("inventory.edit", async (session) => {
    await inShop(session, (tx) => tx`SELECT grip.move_parts_to_category(${ids}::uuid[], ${target === "none" ? null : target}::uuid)`);
    revalidatePath("/app/parts", "layout");
  });
}

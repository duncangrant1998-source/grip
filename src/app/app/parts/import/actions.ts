"use server";

import { revalidatePath } from "next/cache";
import { inShop } from "@/lib/auth";
import { runAction, type ActionState } from "@/lib/action";
import { readPartsSheet, type RowProblem } from "@/lib/parts-csv";
import { insertParts, splitExisting } from "@/lib/parts-import";

const MAX_BYTES = 1_500_000;

export type PartsImportState = ActionState & {
  report?: {
    imported: boolean;
    /** Parts added, or for a check, parts that would be. */
    count: number;
    suppliersAdded: number;
    preview: string[][];
    problems: RowProblem[];
    ignored: string[];
  };
};

/** Excel's plain "CSV" is not UTF-8; reading it as if it were mangles accents. */
function decode(bytes: ArrayBuffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/**
 * "Check File" and "Import" are the same run; only Import writes. A bad row is
 * reported by its row number and the good rows still go in.
 */
export async function importParts(_prev: PartsImportState, form: FormData): Promise<PartsImportState> {
  const file = form.get("file");
  const write = form.get("intent") === "import";
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a CSV file first." };
  if (file.size > MAX_BYTES) return { error: "That file is larger than 1.5 MB. Split it up." };

  const sheet = readPartsSheet(decode(await file.arrayBuffer()));
  if (sheet.error !== undefined) return { error: sheet.error };

  let report: PartsImportState["report"];
  const result = await runAction("inventory.edit", async (session) => {
    await inShop(session, async (tx) => {
      const { fresh, problems } = await splitExisting(tx, sheet.parts);
      const done = write
        ? await insertParts(tx, session, fresh)
        : { added: fresh.length, suppliersAdded: 0 };
      report = {
        imported: write,
        count: done.added,
        suppliersAdded: done.suppliersAdded,
        preview: write ? [] : fresh.map((p) => [
          String(p.row), p.sku, p.description, [p.category, p.subcategory].filter(Boolean).join(" › "),
          p.bin_location ?? "", p.supplier ?? "", p.unit_cost.toFixed(2), p.unit_price.toFixed(2), String(p.on_hand),
        ]),
        problems: [...sheet.problems, ...problems].sort((a, b) => a.row - b.row),
        ignored: sheet.ignored,
      };
    });
    if (write) revalidatePath("/app/parts", "layout");
  });

  return result.error ? result : { ...result, report };
}

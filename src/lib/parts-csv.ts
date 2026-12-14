/**
 * The parts spreadsheet: one definition of its columns, shared by the import,
 * the export, the sample file and the on-screen format guide, so they can't
 * drift apart. No database here; see parts-import.ts for the writing half.
 */
import { parseCsv, toCsv } from "./csv";

export type PartColumn = {
  key: string;
  required?: boolean;
  help: string;
  /** Other headings accepted on the way in, as other systems tend to write them. */
  aliases?: string[];
};

export const PART_COLUMNS: PartColumn[] = [
  { key: "sku", required: true, help: "Part number. Each one must be unique. Up to 60 characters.", aliases: ["partnumber", "partno", "part#"] },
  { key: "description", required: true, help: "What the part is. Up to 200 characters.", aliases: ["name", "partname"] },
  { key: "category", help: "New names are added to your categories." },
  { key: "subcategory", help: "Needs a category on the same row." },
  { key: "bin_location", help: "Where it sits on the shelf.", aliases: ["bin", "location"] },
  { key: "supplier", help: "Supplier name. A new name is added to your suppliers.", aliases: ["vendor"] },
  { key: "fitment", help: "Vehicles it fits.", aliases: ["fits"] },
  { key: "unit_cost", help: "What you pay, e.g. 24.50. Blank means 0.", aliases: ["cost"] },
  { key: "unit_price", help: "Sell price, e.g. 49.99. Blank means 0.", aliases: ["price", "sellprice"] },
  { key: "on_hand", help: "Whole number in stock now. Blank means 0.", aliases: ["qty", "quantity", "qtyonhand", "openingstock"] },
  { key: "reorder_point", help: "Reorder when stock reaches this whole number.", aliases: ["reorderat"] },
  { key: "reorder_qty", help: "How many to reorder. Whole number." },
  { key: "stocked", help: "yes or no. Blank means yes.", aliases: ["isstocked"] },
  { key: "internal_warranty", help: "The warranty your shop gives." },
  { key: "manufacturer_warranty", help: "The maker's or supplier's warranty." },
  { key: "manufacturer_warranty_on_invoice", help: "yes or no. Blank means no." },
];

export const PART_HEADERS = PART_COLUMNS.map((c) => c.key);

export const SAMPLE_ROWS: string[][] = [
  ["BP-1234", "Front brake pad set", "Brakes", "Pads", "A-12", "NAPA", "Toyota Camry 2012-2017", "38.50", "79.99", "6", "2", "4", "yes", "12 months labour", "Lifetime on defects", "yes"],
  ["OF-0090", "Oil filter", "Filters", "Oil", "B-03", "Wix", "", "4.25", "11.95", "24", "10", "24", "yes", "", "", "no"],
  ["SHOP-RAG", "Shop rags, box of 50", "Shop supplies", "", "", "", "", "12.00", "0", "3", "0", "0", "no", "", "", "no"],
];

/** Excel only reads UTF-8 correctly with a BOM; the importer strips it again. */
export function partsCsvFile(rows: (string | null)[][]): string {
  return "﻿" + toCsv(PART_HEADERS, rows.map((r) => r.map(guardFormula)));
}

/** A cell starting =, +, - or @ is run as a formula by spreadsheets; an apostrophe stops that. */
function guardFormula(v: string | null): string | null {
  return v && /^[=+\-@]/.test(v) ? `'${v}` : v;
}

export type ParsedPart = {
  row: number;
  sku: string; description: string;
  category: string | null; subcategory: string | null;
  bin_location: string | null; supplier: string | null; fitment: string | null;
  unit_cost: number; unit_price: number;
  on_hand: number; reorder_point: number; reorder_qty: number;
  is_stocked: boolean;
  internal_warranty_text: string | null; manufacturer_warranty_text: string | null;
  manufacturer_warranty_apply_default: boolean;
};

export type RowProblem = { row: number; sku: string; reason: string };

export type ParsedSheet =
  | { error: string }
  | { error?: undefined; parts: ParsedPart[]; problems: RowProblem[]; ignored: string[] };

export const MAX_PART_ROWS = 5000;

const loose = (s: string) => s.trim().toLowerCase().replace(/[\s_-]+/g, "");

const HEADING = new Map<string, string>(
  PART_COLUMNS.flatMap((c) => [c.key, ...(c.aliases ?? [])].map((h) => [loose(h), c.key] as const)),
);

class Bad extends Error {}

/** Reads a whole file, keeping the good rows and saying what is wrong with each bad one. */
export function readPartsSheet(text: string): ParsedSheet {
  if (text.startsWith("PK")) {
    return { error: "That is an Excel workbook, not a CSV. In Excel use Save As and choose CSV." };
  }
  const rows = parseCsv(text);
  if (rows.length === 0) return { error: "That file is empty." };

  const [headings, ...body] = rows;
  if (headings.length === 1 && /[;\t]/.test(headings[0])) {
    return { error: "Columns must be separated by commas. Save the file as CSV (comma delimited)." };
  }

  const at = new Map<string, number>();
  const ignored: string[] = [];
  for (const [i, h] of headings.entries()) {
    const key = HEADING.get(loose(h));
    if (!key) { if (h.trim()) ignored.push(h.trim()); continue; }
    if (at.has(key)) return { error: `The heading has two "${key}" columns. Remove one.` };
    at.set(key, i);
  }
  const missing = PART_COLUMNS.filter((c) => c.required && !at.has(c.key)).map((c) => c.key);
  if (missing.length) {
    return { error: `The first row must be a heading that includes: ${missing.join(", ")}.` };
  }
  if (body.length === 0) return { error: "That file has no rows under its heading." };
  if (body.length > MAX_PART_ROWS) {
    return { error: `That file has more than ${MAX_PART_ROWS} rows. Split it up.` };
  }

  const parts: ParsedPart[] = [];
  const problems: RowProblem[] = [];
  const seen = new Set<string>();

  body.forEach((cells, i) => {
    const row = i + 2; // the heading is row 1
    const get = (key: string) =>
      (cells[at.get(key) ?? -1] ?? "").trim().replace(/^'(?=[=+\-@])/, "");
    // Spreadsheets often leave rows of bare commas at the bottom.
    if (cells.every((c) => !c.trim())) return;

    try {
      const part: ParsedPart = {
        row,
        sku: need(get("sku"), "sku", 60),
        description: need(get("description"), "description", 200),
        category: opt(get("category"), "category", 60),
        subcategory: opt(get("subcategory"), "subcategory", 60),
        bin_location: opt(get("bin_location"), "bin_location", 40),
        supplier: opt(get("supplier"), "supplier", 120),
        fitment: opt(get("fitment"), "fitment", 300),
        unit_cost: amount(get("unit_cost"), "unit_cost"),
        unit_price: amount(get("unit_price"), "unit_price"),
        on_hand: count(get("on_hand"), "on_hand", 1_000_000),
        reorder_point: count(get("reorder_point"), "reorder_point", 100_000),
        reorder_qty: count(get("reorder_qty"), "reorder_qty", 100_000),
        is_stocked: flag(get("stocked"), "stocked", true),
        internal_warranty_text: opt(get("internal_warranty"), "internal_warranty", 1000),
        manufacturer_warranty_text: opt(get("manufacturer_warranty"), "manufacturer_warranty", 1000),
        manufacturer_warranty_apply_default:
          flag(get("manufacturer_warranty_on_invoice"), "manufacturer_warranty_on_invoice", false),
      };
      if (part.subcategory && !part.category) throw new Bad("has a subcategory but no category");
      if (part.category === "__none__") throw new Bad("category: pick a different name");
      const key = part.sku.toUpperCase();
      if (seen.has(key)) throw new Bad("same SKU as an earlier row");
      seen.add(key);
      parts.push(part);
    } catch (e) {
      if (!(e instanceof Bad)) throw e;
      problems.push({ row, sku: get("sku"), reason: e.message });
    }
  });

  return { parts, problems, ignored };
}

function opt(v: string, col: string, max: number): string | null {
  if (v.length > max) throw new Bad(`${col} is longer than ${max} characters`);
  return v || null;
}

function need(v: string, col: string, max: number): string {
  if (!v) throw new Bad(`${col} is missing`);
  return opt(v, col, max)!;
}

/** Takes "1234.5", "$1,234.50"; refuses anything it would have to guess at. */
function amount(v: string, col: string): number {
  if (!v) return 0;
  const s = v.replace(/^\$\s*/, "");
  if (!/^(\d+|\d{1,3}(,\d{3})+)(\.\d*)?$|^\.\d+$/.test(s)) {
    throw new Bad(`${col} "${v}" is not an amount of 0 or more`);
  }
  const n = Number(s.replace(/,/g, ""));
  if (n > 1_000_000) throw new Bad(`${col} is too large`);
  return n;
}

function count(v: string, col: string, max: number): number {
  if (!v) return 0;
  if (!/^(\d+|\d{1,3}(,\d{3})+)(\.0+)?$/.test(v)) throw new Bad(`${col} "${v}" is not a whole number of 0 or more`);
  const n = Number(v.replace(/,/g, ""));
  if (n > max) throw new Bad(`${col} is too large`);
  return n;
}

function flag(v: string, col: string, blank: boolean): boolean {
  if (!v) return blank;
  const s = v.toLowerCase();
  if (["yes", "y", "true", "1"].includes(s)) return true;
  if (["no", "n", "false", "0"].includes(s)) return false;
  throw new Bad(`${col} "${v}" should be yes or no`);
}

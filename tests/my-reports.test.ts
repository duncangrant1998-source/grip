import { describe, expect, it } from "vitest";
import { hasRole } from "../src/lib/permissions";
import { reportRange } from "../src/lib/report-range";

describe("personal reports", () => {
  it("go by the roles someone holds, not by what their permissions imply", () => {
    expect(hasRole("shop_admin", "service_advisor")).toBe(false);
    expect(hasRole("technician", "parts_advisor", ["parts_advisor"])).toBe(true);
  });

  it("default to this month, with the last day included", () => {
    expect(reportRange("2026-12-14", {})).toMatchObject({ from: "2026-12-01", toIncl: "2026-12-14", toExcl: "2026-12-15" });
  });
});

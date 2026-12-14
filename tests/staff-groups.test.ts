import { describe, expect, it } from "vitest";
import { groupStaff, shiftGroups, workingCount } from "@/lib/staff-groups";
import type { Role } from "@/lib/permissions";

const person = (full_name: string, role: Role | null, over: Partial<{ is_technician: boolean; hourly_rate: string; extra_roles: Role[] }> = {}) => ({
  full_name, role, extra_roles: [] as Role[], is_technician: role === "technician",
  email: null, hourly_rate: "20", is_active: true, on_clock: false, ...over,
});

const names = (groups: ReturnType<typeof groupStaff<ReturnType<typeof person>>>) =>
  groups.map((g) => [g.group, g.members.map((m) => m.full_name)]);

describe("staff list categories", () => {
  it("lists Admin, Service, Parts, then Technician, each person once", () => {
    const staff = [
      person("Alex", "technician"),
      person("Casey", "shop_admin"),
      person("Jordan", "parts_advisor"),
      person("Pat", null, { is_technician: true }),
      person("Sam", "service_advisor", { extra_roles: ["parts_advisor"] }),
    ];
    expect(names(groupStaff(staff))).toEqual([
      ["Admin", ["Casey"]], ["Service", ["Sam"]], ["Parts", ["Jordan"]], ["Technician", ["Alex", "Pat"]],
    ]);
  });

  it("keeps someone with no login who is not a technician under Other", () => {
    expect(names(groupStaff([person("Robin", null)]))).toEqual([["Other", ["Robin"]]]);
  });

  it("sorts inside each category", () => {
    const staff = [
      person("Alex", "technician", { hourly_rate: "24" }),
      person("Blair", "technician", { hourly_rate: "42" }),
    ];
    expect(names(groupStaff(staff, "pay", true))).toEqual([["Technician", ["Blair", "Alex"]]]);
  });
});

describe("shift coverage", () => {
  const alex = { ...person("Alex", "technician"), id: "a" };
  const shift = { employee_id: "a", local_date: "2026-12-07" };
  const off = (status: string) => ({ employee_id: "a", status, from_date: "2026-12-07", to_date: "2026-12-09" });

  it("keeps all four role categories, even empty ones", () => {
    expect(shiftGroups([alex]).map((g) => [g.group, g.members.length])).toEqual([
      ["Admin", 0], ["Service", 0], ["Parts", 0], ["Technician", 1],
    ]);
  });

  it("does not count approved time off, but does count an unanswered request", () => {
    expect(workingCount([alex], "2026-12-07", [shift], [off("approved")])).toBe(0);
    expect(workingCount([alex], "2026-12-07", [shift], [off("pending")])).toBe(1);
    expect(workingCount([alex], "2026-12-08", [shift], [])).toBe(0);
  });
});

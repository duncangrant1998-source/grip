import { ROLE_LABELS, type Role } from "./permissions";

/** The Staff list's categories, in the order they appear. */
export const STAFF_GROUPS = ["Admin", "Service", "Parts", "Technician", "Other"] as const;
export type StaffGroup = (typeof STAFF_GROUPS)[number];

export const STAFF_SORTS = ["name", "roles", "signin", "pay", "reports", "status"] as const;
export type StaffSort = (typeof STAFF_SORTS)[number];

type Member = {
  full_name: string;
  role: Role | null;
  extra_roles: readonly Role[];
  is_technician: boolean;
  email: string | null;
  hourly_rate: string | number;
  is_active: boolean;
  on_clock: boolean;
  is_shop_owner?: boolean;
  can_view_reports?: boolean;
};

const GROUP_FOR_ROLE: Record<Role, StaffGroup> = {
  shop_admin: "Admin",
  service_advisor: "Service",
  parts_advisor: "Parts",
  technician: "Technician",
};

/**
 * Each person is listed once, under their primary role. Someone with no login
 * has no role, so the technician flag decides; anyone left over is "Other".
 */
export function staffGroup(s: Pick<Member, "role" | "is_technician">): StaffGroup {
  if (s.role) return GROUP_FOR_ROLE[s.role];
  return s.is_technician ? "Technician" : "Other";
}

const roleText = (s: Member) =>
  (s.role ? [s.role, ...s.extra_roles] : []).map((r) => ROLE_LABELS[r]).join(", ");

const statusRank = (s: Member) => (!s.is_active ? 2 : s.on_clock ? 0 : 1);

/** Owner first, then allowed, then not. */
const reportsRank = (s: Member) => (s.is_shop_owner ? 0 : s.can_view_reports ? 1 : 2);

const COMPARE: Record<StaffSort, (a: Member, b: Member) => number> = {
  name: (a, b) => a.full_name.localeCompare(b.full_name),
  roles: (a, b) => roleText(a).localeCompare(roleText(b)),
  signin: (a, b) => (a.email ?? "").localeCompare(b.email ?? ""),
  pay: (a, b) => Number(a.hourly_rate) - Number(b.hourly_rate),
  reports: (a, b) => reportsRank(a) - reportsRank(b),
  status: (a, b) => statusRank(a) - statusRank(b),
};

/**
 * Splits staff into their categories, sorting within each one. Empty categories
 * are left out. With no sort chosen the incoming order is kept (active people
 * first, then by name).
 */
export function groupStaff<T extends Member>(staff: readonly T[], sort?: StaffSort, desc = false) {
  const rows = [...staff];
  if (sort) {
    const dir = desc ? -1 : 1;
    rows.sort((a, b) => dir * COMPARE[sort](a, b) || a.full_name.localeCompare(b.full_name));
  }
  return STAFF_GROUPS.map((group) => ({ group, members: rows.filter((s) => staffGroup(s) === group) }))
    .filter((g) => g.members.length > 0);
}

/** The categories a shop needs to see covered, whether or not anyone is in them. */
export const ROLE_GROUPS = ["Admin", "Service", "Parts", "Technician"] as const;

/**
 * Staff by category for the shift views. Unlike the Staff list, the four role
 * categories are always present: an empty one is exactly what needs to be seen.
 */
export function shiftGroups<T extends Member>(people: readonly T[]) {
  return STAFF_GROUPS.map((group) => ({ group, members: people.filter((p) => staffGroup(p) === group) }))
    .filter((g) => g.group !== "Other" || g.members.length > 0);
}

/**
 * How many of these people are working on a day: they have a shift and no
 * approved time off. A time-off request still waiting for an answer counts.
 */
export function workingCount(
  members: readonly { id: string }[],
  date: string,
  shifts: readonly { employee_id: string; local_date: string }[],
  timeOff: readonly { employee_id: string; status: string; from_date: string; to_date: string }[],
): number {
  return members.filter(
    (m) =>
      shifts.some((s) => s.employee_id === m.id && s.local_date === date) &&
      !timeOff.some(
        (r) => r.employee_id === m.id && r.status === "approved" && r.from_date <= date && date <= r.to_date,
      ),
  ).length;
}

/**
 * Splits rows that belong to a person (time entries, time-off requests) into
 * categories, keeping their order. Empty categories are left out.
 */
export function groupRows<T>(
  rows: readonly T[],
  employeeId: (row: T) => string,
  groupOf: ReadonlyMap<string, StaffGroup>,
) {
  return STAFF_GROUPS.map((group) => ({
    group,
    rows: rows.filter((r) => (groupOf.get(employeeId(r)) ?? "Other") === group),
  })).filter((g) => g.rows.length > 0);
}

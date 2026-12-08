import { describe, expect, test } from "vitest";
import { bookingDays, bookingEnd, bookingLength } from "@/lib/booking";

const shop = { open_hour: 7, close_hour: 18 }; // an 11 hour day

describe("booking length", () => {
  test("hours that fit stay on the day", () => {
    expect(bookingEnd("2027-01-12", 9 * 60, 2.5, "hours", shop)).toEqual({ date: "2027-01-12", min: 690 });
  });

  test("hours past closing carry on from opening", () => {
    // 2 h left on the first day, 11 h the second, 3 h the third.
    expect(bookingEnd("2027-01-12", 16 * 60, 16, "hours", shop)).toEqual({ date: "2027-01-14", min: 600 });
    expect(bookingEnd("2027-01-12", 16 * 60, 13, "hours", shop)).toEqual({ date: "2027-01-13", min: 1080 });
  });

  test("days run to closing on the last day", () => {
    expect(bookingEnd("2027-01-30", 9 * 60, 3, "days", shop)).toEqual({ date: "2027-02-01", min: 1080 });
    expect(bookingEnd("2027-01-12", 19 * 60, 1, "days", shop)).toBeNull();
    expect(bookingEnd("2027-01-12", 9 * 60, 1.5, "days", shop)).toBeNull();
  });

  test("a saved booking reads back as it was entered", () => {
    for (const [length, unit] of [[2.5, "hours"], [16, "hours"], [3, "days"]] as const) {
      const end = bookingEnd("2027-01-12", 16 * 60, length, unit, shop)!;
      expect(bookingLength("2027-01-12", 16 * 60, end, shop)).toEqual({ length, unit });
    }
  });

  test("a long job shows on each day it touches, within shop hours", () => {
    const job = { local_date: "2027-01-12", start_min: 540, end_date: "2027-01-14", end_min: 600 };
    expect(bookingDays([job], "2027-01-13", "2027-01-20", shop).map((d) => [d.local_date, d.start_min, d.minutes]))
      .toEqual([["2027-01-13", 420, 660], ["2027-01-14", 420, 180]]);
  });
});

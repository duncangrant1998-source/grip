import { describe, expect, it } from "vitest";
import { isNavActive } from "../src/lib/nav";

const TABS = ["/app", "/app/service", "/app/parts", "/app/customers", "/app/messages", "/app/admin", "/app/reports", "/app/shop", "/app/time"];
const lit = (path: string) => TABS.filter((href) => isNavActive(href, path));

describe("top bar highlighting", () => {
  it("keeps Service lit across its side menu", () => {
    for (const path of ["/app/service", "/app/schedule", "/app/schedule/new", "/app/orders", "/app/orders/abc", "/app/shortcuts"]) {
      expect(lit(path)).toEqual(["/app/service"]);
    }
  });

  it("keeps a tab lit on its sub-pages", () => {
    expect(lit("/app/parts/orders/abc")).toEqual(["/app/parts"]);
    expect(lit("/app/shop/bays")).toEqual(["/app/shop"]);
    expect(lit("/app/admin/staff")).toEqual(["/app/admin"]);
  });

  it("lights Dashboard only on the dashboard, and nothing on the account page", () => {
    expect(lit("/app")).toEqual(["/app"]);
    expect(lit("/app/account")).toEqual([]);
  });

  it("lights Work orders for roles without the Service tab", () => {
    expect(isNavActive("/app/orders", "/app/schedule")).toBe(true);
  });
});

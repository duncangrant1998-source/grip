/**
 * Dark mode for the signed-in app.
 *
 * Every colour below is a CSS variable whose fallback is the normal light
 * colour, so light mode is unchanged and pages keep using the same class names.
 * Dark values apply only while a `data-theme="dark"` element is on the page
 * (the portal and platform layouts), so the public website is never affected.
 *
 * Text and surfaces are listed separately: `text-red-700` has to get lighter in
 * dark mode, while a solid `bg-red-700` button with white text must not.
 */
import plugin from "tailwindcss/plugin";
import colors from "tailwindcss/colors";

/** shade -> dark hex */
type Shades = Record<string, string>;
type Palette = Record<string, Shades>;

const channels = (hex: string) =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(" ");

const darkVars: Record<string, string> = {};

/** A colour that reads `--name` in dark mode and `light` otherwise. */
function themed(name: string, light: string, dark: string) {
  darkVars[`--${name}`] = channels(dark);
  return `rgb(var(--${name}, ${channels(light)}) / <alpha-value>)`;
}

function palette(prefix: string, table: Palette) {
  const defaults = colors as unknown as Record<string, Shades>;
  return Object.fromEntries(
    Object.entries(table).map(([hue, shades]) => [
      hue,
      Object.fromEntries(
        Object.entries(shades).map(([shade, dark]) => [
          shade,
          themed(`${prefix}-${hue}-${shade}`, defaults[hue]![shade]!, dark),
        ]),
      ),
    ]),
  );
}

const surfaces: Palette = {
  slate: { 50: "#20252e", 100: "#262d38", 200: "#303847", 300: "#465063" },
  red: { 50: "#3a1b1e", 100: "#4c2226" },
  emerald: { 50: "#122e26", 100: "#173c30", 200: "#1f513f" },
  amber: { 50: "#362a12", 200: "#5c4715" },
  blue: { 50: "#172a47", 200: "#24416d" },
  violet: { 50: "#2a2147", 200: "#43336f" },
  sky: { 50: "#12303f" },
  orange: { 50: "#38240f" },
  rose: { 50: "#3b1a24" },
  cyan: { 50: "#0f2f36" },
};

const lines: Palette = {
  slate: { 100: "#272e39", 200: "#313947", 300: "#465063" },
  red: { 200: "#6e2b30" },
  emerald: { 200: "#1f513f", 300: "#2a6b53" },
  amber: { 100: "#453613", 200: "#5c4715", 300: "#7a5e1a" },
  blue: { 200: "#24416d", 300: "#30558c" },
  violet: { 200: "#43336f", 300: "#57448c" },
  rose: { 200: "#6b2b3e" },
  cyan: { 200: "#1b5360" },
};

const text: Palette = {
  slate: { 300: "#4b5567", 400: "#7b8798", 600: "#aab4c3", 700: "#c8d0dc", 800: "#dde3ec" },
  red: { 600: "#f87171", 700: "#fca5a5", 800: "#fecaca" },
  emerald: { 700: "#6ee7b7", 800: "#a7f3d0", 900: "#d1fae5" },
  amber: { 700: "#fcd34d", 800: "#fde68a", 900: "#fef3c7" },
  blue: { 700: "#93c5fd", 800: "#bfdbfe", 900: "#dbeafe" },
  violet: { 700: "#c4b5fd", 900: "#ede9fe" },
  sky: { 700: "#7dd3fc" },
  rose: { 900: "#ffe4e6" },
  cyan: { 900: "#cffafe" },
};

const CARD = "#191d25";

const inkText = themed("ink-text", "#12151a", "#e6eaf0");
const inkFill = themed("ink-fill", "#12151a", "#4a5568");
const inkHover = themed("ink-hover", "#000000", "#5a667c");

export const extend = {
  colors: {
    ink: inkText,
    "ink-hover": inkHover,
    steel: themed("steel", "#5b6673", "#9ca7b6"),
    shop: "#d64818",
    "shop-tint": themed("shop-tint", "#fbede9", "#40251b"),
  },
  textColor: {
    ...palette("t", text),
    shop: themed("t-shop", "#d64818", "#ff7d4d"),
  },
  backgroundColor: {
    ...palette("b", surfaces),
    white: themed("card", "#ffffff", CARD),
    ink: inkFill,
    // Solid dark fills (time off, chart labour): lifted so they show on a dark card.
    slate: {
      ...palette("b", surfaces).slate,
      700: themed("b-slate-700", colors.slate[700], "#8793a6"),
      800: themed("b-slate-800", colors.slate[800], "#55617a"),
    },
  },
  borderColor: {
    ...palette("l", lines),
    DEFAULT: themed("line", colors.gray[200], "#313947").replace("<alpha-value>", "1"),
    ink: inkFill,
  },
  fill: {
    slate: {
      500: themed("f-slate-500", colors.slate[500], "#9ca7b6"),
      700: themed("f-slate-700", colors.slate[700], "#8793a6"),
    },
  },
  stroke: {
    slate: { 200: themed("s-slate-200", colors.slate[200], "#313947") },
  },
};

export const darkMode = plugin(({ addBase }) => {
  // The page behind the cards is darker than the cards themselves.
  const page = { "--b-slate-50": channels("#20252e") };
  addBase({
    // Screen only: invoices and reports always print light.
    "@media screen": {
      ':root:has([data-theme="dark"])': { colorScheme: "dark", ...darkVars, ...page },
      ':root:has([data-theme="dark"]) body': { backgroundColor: "#101319" },
      '[data-theme="dark"] .logo-light': { display: "none" },
      '[data-theme="dark"] .logo-dark': { display: "block" },
      // A preview of a printed sheet stays white, whatever the app is set to.
      ':root:has([data-theme="dark"]) .paper': {
        colorScheme: "light",
        color: "#12151a",
        backgroundColor: "#ffffff",
        ...Object.fromEntries(Object.keys(darkVars).map((name) => [name, "initial"])),
      },
    },
  });
});

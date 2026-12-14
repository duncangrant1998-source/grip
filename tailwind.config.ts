import type { Config } from "tailwindcss";
import { darkMode, extend } from "./tailwind.dark";

export default {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      ...extend,
      colors: {
        ...extend.colors,
        navy: "#1b2a41",
        blueline: "#c7d2e0",
      },
      fontFamily: {
        landing: ['"Work Sans"', "sans-serif"],
      },
      keyframes: {
        "fade-up": {
          "0%": { opacity: "0", transform: "translateY(14px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        float: {
          "0%, 100%": { transform: "translateY(0)" },
          "50%": { transform: "translateY(-8px)" },
        },
      },
      animation: {
        "fade-up": "fade-up 0.6s ease-out both",
        float: "float 6s ease-in-out infinite",
      },
    },
  },
  plugins: [darkMode],
} satisfies Config;

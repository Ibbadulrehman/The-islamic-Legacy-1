import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        background: "var(--background)",
        foreground: "var(--foreground)",
        emerald: {
          50: "#f0fdf4",
          100: "#dcfce7",
          200: "#bbf7d0",
          300: "#86efac",
          400: "#4ade80",
          500: "#22c55e",
          600: "#16a34a",
          700: "#15803d",
          800: "#065f46", // Deep forest
          900: "#064e3b", // Deep emerald
          950: "#022c22", // Ultra dark emerald
        },
        gold: {
          50: "#fbf9f1",
          100: "#f5f0db",
          200: "#ede0b5",
          300: "#e0cb88",
          400: "#d4af37", // Primary classic gold
          500: "#c5a059", // Warm antique gold
          600: "#b38728",
          700: "#8d641d",
          800: "#73501d",
          900: "#60421d",
          950: "#38230b",
        },
        ivory: {
          50: "#ffffff",
          100: "#fdfbf7",
          200: "#faf8f5",
          300: "#f5f0e6",
          400: "#eee4d1",
          500: "#e2d2b7",
        },
      },
      fontFamily: {
        serif: ["Playfair Display", "Cinzel", "Georgia", "serif"],
        sans: ["Plus Jakarta Sans", "Inter", "system-ui", "-apple-system", "sans-serif"],
      },
      boxShadow: {
        gold: "0 4px 20px -2px rgba(212, 175, 55, 0.25)",
        "gold-lg": "0 10px 25px -3px rgba(212, 175, 55, 0.35)",
        emerald: "0 10px 25px -3px rgba(6, 78, 59, 0.3)",
      },
      backgroundImage: {
        "gold-gradient": "linear-gradient(135deg, #d4af37 0%, #f3e5ab 50%, #c5a059 100%)",
        "emerald-gradient": "linear-gradient(135deg, #064e3b 0%, #065f46 60%, #022c22 100%)",
      },
    },
  },
  plugins: [],
};
export default config;

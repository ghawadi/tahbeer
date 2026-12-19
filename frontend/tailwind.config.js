/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  darkMode: ["class", '[data-theme="dark"]'],
  theme: {
    extend: {
      colors: {
        bg: "rgb(var(--c-bg) / <alpha-value>)",
        surface: "rgb(var(--c-surface) / <alpha-value>)",
        surface2: "rgb(var(--c-surface2) / <alpha-value>)",
        ink: "rgb(var(--c-ink) / <alpha-value>)",
        muted: "rgb(var(--c-muted) / <alpha-value>)",
        line: "rgb(var(--c-line) / <alpha-value>)",
        brand: "rgb(var(--c-brand) / <alpha-value>)",
        brand2: "rgb(var(--c-brand2) / <alpha-value>)",
        gold: "rgb(var(--c-gold) / <alpha-value>)",
        goldsoft: "rgb(var(--c-goldsoft) / <alpha-value>)",
        danger: "rgb(var(--c-danger) / <alpha-value>)",
        success: "rgb(var(--c-success) / <alpha-value>)",
        warn: "rgb(var(--c-warn) / <alpha-value>)",
      },
      fontFamily: {
        display: ['"Noto Kufi Arabic"', '"Plus Jakarta Sans"', "system-ui", "sans-serif"],
        sans: ['"IBM Plex Sans Arabic"', '"Inter"', "system-ui", "sans-serif"],
        latin: ['"Inter"', '"IBM Plex Sans Arabic"', "system-ui", "sans-serif"],
        quran: ['"KFGQPC Uthmanic Script HAFS"', '"Amiri"', "serif"],
        amiri: ['"Amiri"', "serif"],
      },
      boxShadow: {
        soft: "0 10px 35px -18px rgb(var(--c-ink) / 0.35)",
        lift: "0 22px 50px -24px rgb(var(--c-ink) / 0.45)",
        glow: "0 0 0 1px rgb(var(--c-gold) / 0.35), 0 18px 45px -25px rgb(var(--c-brand) / 0.55)",
      },
      borderRadius: {
        "4xl": "2rem",
      },
    },
  },
  plugins: [],
};

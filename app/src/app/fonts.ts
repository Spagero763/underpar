import localFont from "next/font/local";

export const display = localFont({
  src: [
    { path: "../fonts/bodoni-moda.woff2", style: "normal", weight: "400 900" },
    { path: "../fonts/bodoni-moda-italic.woff2", style: "italic", weight: "400 900" },
  ],
  variable: "--font-display",
  display: "swap",
  fallback: ["Didot", "Georgia", "serif"],
});

export const text = localFont({
  src: [
    { path: "../fonts/archivo.woff2", style: "normal", weight: "100 900" },
    { path: "../fonts/archivo-italic.woff2", style: "italic", weight: "100 900" },
  ],
  variable: "--font-text",
  display: "swap",
  declarations: [{ prop: "font-stretch", value: "62% 125%" }],
  fallback: ["Helvetica Neue", "Arial", "sans-serif"],
});

export const mono = localFont({
  src: [{ path: "../fonts/spline-sans-mono.woff2", style: "normal", weight: "300 700" }],
  variable: "--font-mono",
  display: "swap",
  fallback: ["ui-monospace", "SF Mono", "Menlo", "monospace"],
});

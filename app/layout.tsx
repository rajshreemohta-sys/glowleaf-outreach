import type { Metadata } from "next";
import { Big_Shoulders, Fraunces, Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";

const display = Big_Shoulders({ subsets: ["latin"], weight: ["800", "900"], variable: "--font-display", display: "swap" });
const accent = Fraunces({ subsets: ["latin"], style: ["italic"], weight: ["500", "600"], variable: "--font-accent", display: "swap" });
const sans = Plus_Jakarta_Sans({ subsets: ["latin"], style: ["normal", "italic"], weight: ["400", "500", "600", "700", "800"], variable: "--font-sans", display: "swap" });

export const metadata: Metadata = {
  title: "Glowleaf Outreach",
  description: "Upload a creator roster; Glowleaf emails, negotiates within limits, escalates, and reports back.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${accent.variable} ${sans.variable}`}>
      <body>{children}</body>
    </html>
  );
}

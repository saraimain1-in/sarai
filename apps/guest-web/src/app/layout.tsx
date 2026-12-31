import type { Metadata } from "next";
import { Noto_Sans_Devanagari, Plus_Jakarta_Sans } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "600", "700", "800"],
  variable: "--font-plus-jakarta-sans",
  display: "swap",
});

const notoSansDevanagari = Noto_Sans_Devanagari({
  subsets: ["devanagari"],
  weight: ["400", "600", "700", "800"],
  variable: "--font-noto-devanagari",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Sarai Desk — In-Room Guest Desk",
  description: "Instant room Wi-Fi, food ordering, and front-desk service. Zero app install.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      className={`${plusJakartaSans.variable} ${notoSansDevanagari.variable}`}
    >
      <body className="antialiased bg-[#F4F6F9] text-[#0F172A] selection:bg-[#007BFF] selection:text-white">
        {children}
      </body>
    </html>
  );
}

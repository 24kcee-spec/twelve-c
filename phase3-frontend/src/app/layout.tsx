import type { Metadata } from "next";
import Script from "next/script";
import { Fraunces, IBM_Plex_Sans, IBM_Plex_Mono } from "next/font/google";
import "./globals.css";
import { AuthProvider } from "@/lib/auth-context";
import { ThemeProvider } from "@/lib/theme-context";
import { AuthScript } from "@/components/AuthScript";
import { WalkthroughPromoPopup } from "@/components/WalkthroughPromoPopup";

const fraunces = Fraunces({
  subsets: ["latin"],
  variable: "--font-fraunces",
  axes: ["opsz", "SOFT", "WONK"],
  display: "swap",
});

const plexSans = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-plex-sans",
  display: "swap",
});

const plexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-plex-mono",
  display: "swap",
});

export const metadata: Metadata = {
  // Required for openGraph/twitter image and canonical URLs to resolve to
  // absolute addresses instead of Next.js warning and falling back to
  // localhost at build time. Set NEXT_PUBLIC_SITE_URL on Vercel; falls back
  // to the production domain so local builds don't warn either.
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || "https://twelve-c.vercel.app"),
  title: "Twelve C | ZIMRA provisional tax, calculated properly",
  description:
    "Prepare and review Zimbabwean Quarterly Payment Date provisional-tax estimates across USD and ZiG, record payments and produce working papers before completing the official ZIMRA process.",
  openGraph: {
    title: "Twelve C | ZIMRA provisional tax, calculated properly",
    description:
      "Prepare and review Zimbabwean Quarterly Payment Date provisional-tax estimates across USD and ZiG, record payments and produce working papers before completing the official ZIMRA process.",
    siteName: "Twelve C",
    locale: "en_ZW",
    type: "website",
  },
  twitter: {
    card: "summary",
    title: "Twelve C | ZIMRA provisional tax, calculated properly",
    description:
      "Prepare and review Zimbabwean Quarterly Payment Date provisional-tax estimates across USD and ZiG, record payments and produce working papers before completing the official ZIMRA process.",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${fraunces.variable} ${plexSans.variable} ${plexMono.variable}`}
    >
      <head>
        <Script id="theme-init" strategy="beforeInteractive">
          {`
            try {
              var theme = localStorage.getItem('twelve-c-theme') || 'system';
              var isDark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
              if (isDark) document.documentElement.classList.add('dark');
            } catch (e) {}
          `}
        </Script>
      </head>
      <body className="bg-paper font-body text-ink antialiased">
        <ThemeProvider>
          <AuthProvider>
            <AuthScript />
            {children}
            <WalkthroughPromoPopup />
          </AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { cookies } from "next/headers";
import { getLocale, getTranslations } from "next-intl/server";
import "./globals.css";
import { ThemeProvider } from "@/components/theme-provider";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";
import { ServerConnectionGuard } from "@/components/layout/server-connection-guard";
import { clientMessages } from "@/lib/i18n/catalog";
import { I18nProvider } from "@/components/i18n-provider";
import { MotionProvider } from "@/components/motion/motion-provider";
import { BrandProvider } from "@/components/brand/brand-provider";
import { getPublicBrand } from "@/lib/data/branding/store";

// Extension pages load the same files from public/extension-ui: a new font goes there too.
const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export async function generateMetadata(): Promise<Metadata> {
  const [t, brand] = await Promise.all([
    getTranslations("shell.nav.label"),
    getPublicBrand(),
  ]);
  return {
    title: {
      default: `${t("overview")} - ${brand.name}`,
      template: `%s - ${brand.name}`,
    },
    icons: brand.icon
      ? { icon: brand.icon, apple: brand.icon }
      : { icon: "/favicon.ico", apple: "/apple-icon.png" },
    appleWebApp: {
      capable: true,
      title: brand.name,
      statusBarStyle: "black",
    },
    robots: {
      index: false,
      follow: false,
      nocache: true,
      googleBot: {
        index: false,
        follow: false,
        noimageindex: true,
      },
    },
  };
}

// cover: the installed app draws to the screen edge, and the tab bar keeps clear of the home indicator.
export const viewport: Viewport = {
  viewportFit: "cover",
  themeColor: "#000000",
};

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  // No inline bootstrap script: React 19.2 refuses to run scripts rendered through React, so the theme rides this cookie.
  const stored = (await cookies()).get("theme")?.value;
  const theme = stored === "light" ? "light" : "dark";
  const [locale, brand] = await Promise.all([getLocale(), getPublicBrand()]);

  return (
    <html
      lang={locale}
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} h-full ${theme}`}
      style={{ colorScheme: theme }}
    >
      <body className="min-h-full bg-background text-foreground antialiased">
        <I18nProvider locale={locale} messages={clientMessages(locale)}>
          <BrandProvider brand={brand}>
            <ThemeProvider defaultTheme={theme}>
              <MotionProvider>
                <TooltipProvider delayDuration={200}>
                  {children}
                  <Toaster
                    position="bottom-right"
                    offset={{ bottom: "var(--toast-bottom, 24px)" }}
                    mobileOffset={{ bottom: "var(--toast-bottom, 16px)" }}
                  />
                  <ServerConnectionGuard />
                </TooltipProvider>
              </MotionProvider>
            </ThemeProvider>
          </BrandProvider>
        </I18nProvider>
      </body>
    </html>
  );
}

import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { ClerkProvider } from "@clerk/nextjs";
import { PlayKitAuthProvider } from "@/components/PlayKitAuthProvider";
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getMessages } from 'next-intl/server';
import Script from "next/script";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Mimo - Making freer, personalized game",
  description: "Making freer, personalized game.",
  metadataBase: new URL("https://mimo.play.ki"),
  icons: {
    icon: "/image/header_logo.png",
    shortcut: "/image/header_logo.png",
    apple: "/image/header_logo.png",
  },
  openGraph: {
    title: "Mimo",
    description: "Making freer, personalized game.",
    url: "https://mimo.play.ki",
    siteName: "Mimo",
    locale: "en_US",
    type: "website",
    images: [
      {
        url: "/OpenGraph.png",
        width: 1200,
        height: 630,
        alt: "Mimo - Making AI games with ease",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Mimo",
    description: "Making freer, personalized game.",
    images: ["/OpenGraph.png"],
  },
  robots: {
    index: true,
    follow: true,
  },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const locale = await getLocale();
  const messages = await getMessages();

  return (
    <ClerkProvider>
      <html lang={locale}>
        <body
          className={`${geistSans.variable} ${geistMono.variable} antialiased`}
        >
          <NextIntlClientProvider messages={messages}>
            <PlayKitAuthProvider>
              {children}
            </PlayKitAuthProvider>
          </NextIntlClientProvider>
          <Script
            defer
            src="https://cloud.umami.is/script.js"
            data-website-id="05ab6448-28bc-44cd-a846-221800d6ecf5"
          />
        </body>
      </html>
    </ClerkProvider>
  );
}

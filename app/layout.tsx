import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { ClerkProvider } from "@clerk/nextjs";
import { PlayKitAuthProvider } from "@/components/PlayKitAuthProvider";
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
    images: ["/image/mimo_logo.png"],
  },
  twitter: {
    card: "summary_large_image",
    title: "Mimo",
    description: "Making freer, personalized game.",
    images: ["/image/mimo_logo.png"],
  },
  robots: {
    index: true,
    follow: true,
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <ClerkProvider>
      <html lang="zh-CN">
        <body
          className={`${geistSans.variable} ${geistMono.variable} antialiased`}
        >
          <PlayKitAuthProvider>
            {children}
          </PlayKitAuthProvider>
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

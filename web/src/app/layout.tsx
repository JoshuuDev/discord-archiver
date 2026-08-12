import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Providers } from "@/components/Providers";
import { ToastProvider } from "@/components/Toast";
import { ClickTracker } from "@/components/ClickTracker";

export const metadata: Metadata = {
  title: "Discord Archiver",
  description:
    "Discord Archiver is a read-only archive of Discord server history. Browse chapters and sections, search every message, and relive the Discord Archiver campaign.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased min-h-screen min-h-dvh">
        <Providers>
          <ClickTracker />
          <ToastProvider>{children}</ToastProvider>
        </Providers>
      </body>
    </html>
  );
}

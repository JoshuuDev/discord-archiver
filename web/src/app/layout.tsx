import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Discord Archiver Viewer",
  description: "Read the archived Discord Archiver campaign",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased min-h-screen">{children}</body>
    </html>
  );
}

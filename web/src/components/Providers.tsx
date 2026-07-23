"use client";

import { SessionProvider } from "next-auth/react";
import { ThemeLayoutApplier } from "./ThemeLayoutApplier";

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <SessionProvider>
      <ThemeLayoutApplier />
      {children}
    </SessionProvider>
  );
}

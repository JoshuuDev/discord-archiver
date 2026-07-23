"use client";

import { SessionProvider } from "next-auth/react";
import { AUTH_BASE_PATH } from "@/lib/basePath";
import { ThemeLayoutApplier } from "./ThemeLayoutApplier";

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <SessionProvider basePath={AUTH_BASE_PATH}>
      <ThemeLayoutApplier />
      {children}
    </SessionProvider>
  );
}

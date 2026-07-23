"use client";

import { SessionProvider } from "next-auth/react";
import { BASE_PATH } from "@/lib/basePath";
import { ThemeLayoutApplier } from "./ThemeLayoutApplier";

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <SessionProvider basePath={`${BASE_PATH}/api/auth`}>
      <ThemeLayoutApplier />
      {children}
    </SessionProvider>
  );
}

import { prisma } from "@/lib/db";

/** Normalize a raw search query for analytics: trim, collapse whitespace, lowercase, cap. */
export function normalizeQuery(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").toLowerCase().slice(0, 200);
}

export interface SearchEventInput {
  query: string;
  sectionId: string | null;
  resultCount: number;
  /** Discord snowflake when signed in; null = anonymous visitor. */
  userId: string | null;
  referer: string | null;
}

/**
 * Record one search event. Failures are swallowed — analytics must never
 * break the public search path.
 */
export async function recordSearchEvent(input: SearchEventInput): Promise<void> {
  try {
    await prisma.searchEvent.create({
      data: {
        query: normalizeQuery(input.query),
        sectionId: input.sectionId || null,
        resultCount: input.resultCount,
        userId: input.userId || null,
        referer: input.referer || null,
      },
    });
  } catch {
    // Analytics is best-effort; never fail the search over a log write.
  }
}

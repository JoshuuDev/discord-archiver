import { z } from "zod";

/** Discord chat-input / context-menu command message types. */
export const MESSAGE_TYPE_CHAT_INPUT_COMMAND = 20;
export const MESSAGE_TYPE_CONTEXT_MENU_COMMAND = 23;

/** Loose shape of the interaction fields on a message `raw` JSON snapshot. */
const interactionInfoSchema = z
  .object({
    interaction: z
      .object({
        name: z.string().optional(),
        user: z
          .object({
            id: z.string().optional(),
            username: z.string().optional(),
            globalName: z.string().nullable().optional(),
          })
          .optional(),
      })
      .optional(),
    interactionMetadata: z
      .object({
        name: z.string().nullable().optional(),
        user: z
          .object({
            id: z.string().optional(),
            username: z.string().optional(),
            globalName: z.string().nullable().optional(),
          })
          .optional(),
      })
      .optional(),
  })
  .catch({});

export type ParsedInteraction = {
  userId: string | null;
  command: string;
  globalName: string | null;
  username: string | null;
};

/**
 * Pull the slash-command user + name out of a message `raw` snapshot.
 * Returns null when the message is not a command interaction.
 */
export function parseInteraction(raw: unknown): ParsedInteraction | null {
  const r = interactionInfoSchema.parse(raw);
  const name = r.interaction?.name || r.interactionMetadata?.name || null;
  const user = r.interaction?.user || r.interactionMetadata?.user;
  const userId = user?.id || null;
  const globalName = user?.globalName ?? null;
  const username = user?.username ?? null;
  if (!name && !userId && !globalName && !username) return null;
  return {
    userId,
    command: name ? (name.startsWith("/") ? name : `/${name}`) : "/command",
    globalName,
    username,
  };
}

/**
 * Display name for the user on a command-usage line.
 *
 * Preferred order: active character / speaker override at that message →
 * their archive display name in message history at that time → Discord
 * global name → username.
 */
export function resolveInteractionDisplayName(opts: {
  characterName?: string | null;
  historyDisplayName?: string | null;
  globalName?: string | null;
  username?: string | null;
}): string {
  return (
    opts.characterName ||
    opts.historyDisplayName ||
    opts.globalName ||
    opts.username ||
    "Someone"
  );
}

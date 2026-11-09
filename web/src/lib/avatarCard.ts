/**
 * The profile-card model for an avatar.
 *
 * Pure so the card's copy is testable without a browser: the components decide
 * layout, this decides what a given speaker is called.
 */

export type AvatarCardTag = "Reader" | "Custom character";

export interface AvatarCardInput {
  /** Speaker name — a character's name when a character is speaking. */
  name: string;
  /** True when a character split or a renaming override applies. */
  isCharacter: boolean;
  /** The person behind the character, when a character is speaking. */
  playedBy?: string | null;
  /** Note on the preset the character came from. */
  note?: string | null;
  /**
   * Developer options are off by default on the site, and the Reader /
   * Custom character tag is a developer-facing detail — it stays hidden
   * until the reader turns that setting on.
   */
  developerOptions?: boolean;
}

export interface AvatarCardModel {
  title: string;
  /** "played by player1" for a character; null for a reader. */
  subtitle: string | null;
  /** Only ever set when developer options are on. */
  tag: AvatarCardTag | null;
  note: string | null;
}

function trimmed(value: string | null | undefined): string | null {
  const v = (value ?? "").trim();
  return v || null;
}

export function buildAvatarCard(input: AvatarCardInput): AvatarCardModel {
  const playedBy = trimmed(input.playedBy);
  return {
    title: trimmed(input.name) ?? "Unknown",
    subtitle:
      input.isCharacter && playedBy ? `played by ${playedBy}` : null,
    tag: input.developerOptions
      ? input.isCharacter
        ? "Custom character"
        : "Reader"
      : null,
    note: trimmed(input.note),
  };
}

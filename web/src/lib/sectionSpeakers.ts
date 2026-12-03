import { prisma } from "@/lib/db";
import { getMinioUrl } from "@/lib/utils";
import { findSplitForMessage, loadOverlayForSection } from "@/lib/overlay";
import { loadAvatarCacheMap, loadOverrideLookup } from "@/lib/messages";
import { visibleMessageWhere } from "@/lib/messageVisibility";
import type { SessionRole } from "@/lib/roles";

/** One speaker as the reader shows them in this section. */
export interface SectionSpeaker {
  /** Same key the reader groups messages by (`user:<id>` or `split:<id>`). */
  key: string;
  name: string;
  avatar: string;
  /** The Discord member behind a character, when the speaker is one. */
  playedBy: string | null;
  messageCount: number;
  /** First message this speaker wrote in the section (jump target). */
  firstMessageId: string;
}

export interface SectionSpeakerSummary {
  speakers: SectionSpeaker[];
  firstAt: string | null;
  lastAt: string | null;
}

/**
 * Who speaks in a section, resolved the way the reader resolves each message:
 * a character split covering the message wins, then a speaker override, then
 * the author's own name. Kept in step with the identity block of
 * `buildMessageDtos` in messages.ts, but reads only the columns identity needs,
 * so a long section costs one narrow query instead of a full DTO build.
 */
export async function loadSectionSpeakers(
  sectionId: string,
  role: SessionRole
): Promise<SectionSpeakerSummary> {
  const rows = await prisma.message.findMany({
    where: { sectionId, ...visibleMessageWhere(role) },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      authorId: true,
      authorUsername: true,
      authorDisplayName: true,
      authorAvatarUrl: true,
      createdAt: true,
    },
  });
  if (rows.length === 0) return { speakers: [], firstAt: null, lastAt: null };

  const authorIds = [...new Set(rows.map((r) => r.authorId))];
  const [overrides, overlay, avatarCache] = await Promise.all([
    loadOverrideLookup(authorIds, [sectionId]),
    loadOverlayForSection(sectionId),
    loadAvatarCacheMap(authorIds),
  ]);
  const splits = overlay.characterSplits;

  const byKey = new Map<string, SectionSpeaker>();
  for (const m of rows) {
    const ov = overrides.for(sectionId, m.authorId);
    const split = findSplitForMessage(splits, m.authorId, m.id);
    const ownName = m.authorDisplayName || m.authorUsername;
    let key = `user:${m.authorId}`;
    let name = ov?.nickname || ownName;
    let avatar =
      getMinioUrl(ov?.avatarKey, "avatars") ||
      avatarCache.get(m.authorId) ||
      m.authorAvatarUrl ||
      `https://cdn.discordapp.com/embed/avatars/${Number(BigInt(m.authorId) % BigInt(5))}.png`;
    let isCharacter = Boolean(ov?.nickname);
    if (split) {
      key = `split:${split.id}`;
      name = split.nickname;
      avatar = split.avatarUrl || getMinioUrl(split.avatarKey, "avatars") || avatar;
      isCharacter = true;
    }
    const seen = byKey.get(key);
    if (seen) {
      seen.messageCount += 1;
    } else {
      byKey.set(key, {
        key,
        name,
        avatar,
        playedBy: isCharacter && name !== ownName ? ownName : null,
        messageCount: 1,
        firstMessageId: m.id,
      });
    }
  }

  // Most active first; ties keep the order they first spoke in.
  const speakers = [...byKey.values()].sort((a, b) => b.messageCount - a.messageCount);
  return {
    speakers,
    firstAt: rows[0].createdAt.toISOString(),
    lastAt: rows[rows.length - 1].createdAt.toISOString(),
  };
}

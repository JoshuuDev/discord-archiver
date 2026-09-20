"use client";

import { useState } from "react";
import { CombineForm } from "./CombineForm";
import { CombineHistory } from "./CombineHistory";

interface SectionOption {
  id: string;
  name: string;
  originChannelId: string;
  isCombined: boolean;
  guildId?: string | null;
  guildName?: string | null;
  _count: { messages: number };
}

interface ChannelOption {
  id: string;
  name: string;
  guildId?: string | null;
  guildName?: string | null;
  _count: { messages: number };
}

interface GuildOption {
  id: string;
  name: string;
}

/** Combine tool + its audit log, sharing a refresh counter. */
export function CombineAdmin({
  sections,
  channels,
  guilds = [],
}: {
  sections: SectionOption[];
  channels: ChannelOption[];
  guilds?: GuildOption[];
}) {
  const [version, setVersion] = useState(0);

  return (
    <>
      <CombineForm
        sections={sections}
        channels={channels}
        guilds={guilds}
        onDone={() => setVersion((v) => v + 1)}
      />
      <CombineHistory version={version} />
    </>
  );
}

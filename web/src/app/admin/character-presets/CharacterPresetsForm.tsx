"use client";

import { CharacterPresetsManager } from "@/components/CharacterPresetsManager";

export function CharacterPresetsForm() {
  return (
    <CharacterPresetsManager
      apiBase="/api/admin/character-presets"
      avatarUploadUrl="/api/admin/character-presets/avatar"
      notePlaceholder="Admin-only note"
      emptyHint="No presets yet. Create one above."
      catalogLabel="Global catalog"
      variant="global"
    />
  );
}

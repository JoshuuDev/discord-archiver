/** User-facing copy bank for Editor Mode + settings. */

export const COPY = {
  globalScope: "Applies to every section for this Discord user.",
  campaignScope:
    "Every section in this campaign. Other campaigns keep the original name.",
  sessionScope: "Only this section. Other sections keep the original name.",
  selectMode: "Click individual messages from the same user.",
  hoverMode:
    "Click the first message, then move to the last. Only that user’s messages are selected.",
  clearSelection: "Clear selection",
  shiftRange:
    "Hold Shift to drag out a range: click the first message, move to the last, then click it to finish. Another range adds to the selection.",
  shiftRangeActive:
    "Shift held — click the first message, move to the last, click to finish",
  multiRangeNote: (n: number) =>
    `Saved as ${n} separate characters — one per range, so messages in between keep their original speaker.`,
  conflict: "Someone else updated this item. Reloading the latest version…",
  settings: "Account and display settings",
  settingsPlaceholder: "More settings coming soon.",
  userPresetsHelp:
    "Personal presets only you can pick in Editor Mode. Archive edits made with them are still visible to everyone. Global presets are managed by admins.",
  editedIndicator: "This display was edited in Editor Mode",
  sameUserOnly:
    "Only messages from the same Discord user can be part of this character.",
  signInToast: (name: string) =>
    `You’re signed in as ${name}.`,
  coachmark: [
    "Hover any message → click the ⋯ button for actions.",
    "Edit Character changes the display name for this section, this campaign, or everywhere. Pick a character preset to fill name and picture.",
    "Separate Character splits one person’s messages into different characters.",
  ],
} as const;

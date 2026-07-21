/** User-facing copy bank for Editor Mode + settings. */

export const COPY = {
  globalScope: "Applies to every section for this Discord user.",
  sessionScope: "Only this section. Other sections keep the original name.",
  selectMode: "Click individual messages from the same user.",
  hoverMode:
    "Click the first message, then move to the last. Only that user’s messages are selected.",
  conflict: "Someone else updated this item. Reloading the latest version…",
  settings: "Account and display settings",
  settingsPlaceholder: "More settings coming soon.",
  editedIndicator: "This display was edited in Editor Mode",
  sameUserOnly:
    "Only messages from the same Discord user can be part of this character.",
  signInToast: (name: string) =>
    `You’re signed in as ${name}. Trusted users can open Editor Mode.`,
  coachmark: [
    "Hover any message → click the ⋯ button for actions.",
    "Edit Speaker changes the display name for this section or everywhere.",
    "Separate Character splits one person’s messages into different characters.",
  ],
} as const;

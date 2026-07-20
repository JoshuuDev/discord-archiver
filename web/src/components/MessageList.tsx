"use client";

import { formatDiscordTimestamp } from "@/lib/utils";

interface Attachment {
  id: string;
  url: string;
  filename: string;
  contentType: string | null;
  isImage: boolean;
  isSpoiler: boolean;
  width: number | null;
  height: number | null;
}

interface Message {
  id: string;
  content: string;
  createdAt: string;
  authorId: string;
  authorName: string;
  authorAvatar: string;
  attachments: Attachment[];
  raw: any;
}

interface Props {
  messages: Message[];
  sectionId: string;
}

function renderContent(content: string) {
  // Very basic Discord-ish rendering. Can be upgraded later with a proper markdown library.
  if (!content) return null;

  // Escape HTML then do simple replacements
  let html = content
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

  // Links
  html = html.replace(
    /(https?:\/\/[^\s<]+)/g,
    '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>'
  );

  // Discord channel links
  html = html.replace(
    /https:\/\/discord\.com\/channels\/(\d+)\/(\d+)(?:\/(\d+))?/g,
    (match, g, c, m) =>
      `<a href="${match}" target="_blank" rel="noopener noreferrer" class="text-[#00a8fc]">#channel-link</a>`
  );

  // Bold, italic, underline, strikethrough, code (very naive)
  html = html
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\*(.+?)\*/g, "<em>$1</em>")
    .replace(/__(.+?)__/g, "<u>$1</u>")
    .replace(/~~(.+?)~~/g, "<s>$1</s>")
    .replace(/`([^`]+)`/g, "<code>$1</code>");

  // Newlines
  html = html.replace(/\n/g, "<br/>");

  return <span className="discord-content" dangerouslySetInnerHTML={{ __html: html }} />;
}

export function MessageList({ messages }: Props) {
  if (messages.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center text-[var(--discord-muted)]">
        No messages in this section yet.
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto px-4 py-4">
      {messages.map((msg, idx) => {
        const prev = messages[idx - 1];
        const showHeader =
          !prev ||
          prev.authorId !== msg.authorId ||
          new Date(msg.createdAt).getTime() - new Date(prev.createdAt).getTime() > 7 * 60 * 1000;

        const stickers = (msg.raw?.stickers || []) as { id: string; name: string; url: string }[];

        return (
          <div
            key={msg.id}
            className={`group relative flex gap-4 py-0.5 px-2 -mx-2 rounded hover:bg-[var(--discord-message-hover)] ${
              showHeader ? "mt-4" : ""
            }`}
          >
            {showHeader ? (
              <img
                src={msg.authorAvatar}
                alt=""
                className="w-10 h-10 rounded-full flex-shrink-0 mt-0.5 object-cover"
              />
            ) : (
              <div className="w-10 flex-shrink-0 flex justify-center">
                <span className="text-[10px] text-[var(--discord-muted)] opacity-0 group-hover:opacity-100 leading-5">
                  {new Date(msg.createdAt).toLocaleTimeString(undefined, {
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                </span>
              </div>
            )}

            <div className="min-w-0 flex-1">
              {showHeader && (
                <div className="flex items-baseline gap-2 mb-0.5">
                  <span className="font-medium text-white hover:underline cursor-default">
                    {msg.authorName}
                  </span>
                  <span className="text-xs text-[var(--discord-muted)]">
                    {formatDiscordTimestamp(msg.createdAt)}
                  </span>
                </div>
              )}

              {msg.content && (
                <div className="text-[15px] leading-[1.375] text-[var(--discord-text)] break-words">
                  {renderContent(msg.content)}
                </div>
              )}

              {/* Attachments / images */}
              {msg.attachments.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-2">
                  {msg.attachments.map((att) =>
                    att.isImage ? (
                      <a
                        key={att.id}
                        href={att.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block max-w-md"
                      >
                        <img
                          src={att.url}
                          alt={att.filename}
                          className={`rounded max-h-80 object-contain ${
                            att.isSpoiler ? "blur-xl hover:blur-none transition" : ""
                          }`}
                          loading="lazy"
                        />
                      </a>
                    ) : (
                      <a
                        key={att.id}
                        href={att.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-2 bg-[#2b2d31] border border-[#1e1f22] rounded px-3 py-2 text-sm hover:bg-[#35373c]"
                      >
                        <span className="text-2xl">📄</span>
                        <div>
                          <div className="text-[#00a8fc] truncate max-w-[200px]">
                            {att.filename}
                          </div>
                          <div className="text-xs text-[var(--discord-muted)]">
                            {att.contentType || "file"}
                          </div>
                        </div>
                      </a>
                    )
                  )}
                </div>
              )}

              {/* Stickers treated as images */}
              {stickers.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-2">
                  {stickers.map((s) => (
                    <img
                      key={s.id}
                      src={s.url}
                      alt={s.name}
                      className="w-40 h-40 object-contain"
                      loading="lazy"
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

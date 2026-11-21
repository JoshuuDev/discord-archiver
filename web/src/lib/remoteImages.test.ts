/**
 * Linked-image copies: the URL a message only links to, resolved to the copy the
 * archive keeps. These assertions cover the lookup key (canonical URL), the URL
 * collection from embed payloads, and the swap the reader sees — including the
 * rule that a dead animated file yields to a still that *was* copied.
 * Run: `npm run test:remote-images` (env sourced, see web/AGENTS.md).
 */
import {
  canonicalImageUrl,
  collectEmbedImageUrls,
  rewriteEmbedImageUrls,
} from "./remoteImages";

let failures = 0;
let checks = 0;

function assertEqual<T>(actual: T, expected: T, label: string) {
  checks++;
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) {
    failures++;
    console.error(`FAIL ${label}\n  expected ${b}\n  actual   ${a}`);
  } else {
    console.log(`ok   ${label}`);
  }
}

// --- canonical URL: signature + resizing params are not part of the file -----
assertEqual(
  canonicalImageUrl(
    "https://media.discordapp.net/attachments/845000000000000001/848000000000000001/example-image.png?width=710&height=473&ex=6a61170b&is=6a5fc58b&hm=70d3e533ab"
  ),
  "https://media.discordapp.net/attachments/845000000000000001/848000000000000001/example-image.png",
  "Discord CDN expiry/size params are dropped"
);
assertEqual(
  canonicalImageUrl("https://cdn.discordapp.com/attachments/1/2/x.png?ex=1&is=2&hm=3&"),
  "https://cdn.discordapp.com/attachments/1/2/x.png",
  "a trailing empty query is dropped"
);
assertEqual(
  canonicalImageUrl("https://MEDIA.Tenor.co/images/abc/tenor.png"),
  "https://media.tenor.co/images/abc/tenor.png",
  "host is lowercased"
);
assertEqual(
  canonicalImageUrl("https://static.klipy.com/ii/4e7b/d0/wqGRelNUSQUPRG.webp?b=2&a=1"),
  "https://static.klipy.com/ii/4e7b/d0/wqGRelNUSQUPRG.webp?a=1&b=2",
  "kept params are sorted"
);
assertEqual(
  canonicalImageUrl("https://media.tenor.co/images/ABC/Tenor.png"),
  "https://media.tenor.co/images/ABC/Tenor.png",
  "path case is preserved"
);

// --- what gets looked up: the media a reader paints -------------------------
const EMBEDS = [
  {
    url: "https://tenor.com/view/x",
    type: "gifv",
    video: {
      url: "https://media.tenor.com/L9BDiF2J4EoAAAPo/tanjiro-sun-halo.mp4?ex=1&hm=2",
    },
    thumbnail: {
      url: "https://media.tenor.com/L9BDiF2J4EoAAAAe/tanjiro-sun-halo.png",
      proxy_url: "https://images-ext-1.discordapp.net/external/sig/https/media.tenor.com/x.png",
    },
    provider: { name: "Tenor", url: "https://tenor.co" },
  },
];
assertEqual(
  collectEmbedImageUrls({ embeds: EMBEDS }),
  [
    "https://media.tenor.com/L9BDiF2J4EoAAAAe/tanjiro-sun-halo.png",
    "https://images-ext-1.discordapp.net/external/sig/https/media.tenor.com/x.png",
    "https://media.tenor.com/L9BDiF2J4EoAAAPo/tanjiro-sun-halo.mp4",
  ],
  "collects the painted media URLs and their proxy forms, canonicalised"
);
assertEqual(
  collectEmbedImageUrls({ embeds: [{ description: "no media here" }] }),
  [],
  "an embed without media yields nothing"
);
assertEqual(collectEmbedImageUrls(null), [], "a missing raw is safe");

// --- the swap the reader sees ----------------------------------------------
const map = new Map([
  [
    "https://media.tenor.com/L9BDiF2J4EoAAAAe/tanjiro-sun-halo.png",
    "https://archive.example.com/files/attachments/remote/abc.png",
  ],
]);

const stillOnly = rewriteEmbedImageUrls(EMBEDS, map) as Record<string, unknown>[];
assertEqual(
  (stillOnly[0].thumbnail as { url: string }).url,
  "https://archive.example.com/files/attachments/remote/abc.png",
  "a copied still replaces the original URL"
);
assertEqual(
  "video" in stillOnly[0],
  false,
  "the dead animated file is dropped when only the still was copied"
);
assertEqual(
  EMBEDS[0].thumbnail.url,
  "https://media.tenor.com/L9BDiF2J4EoAAAAe/tanjiro-sun-halo.png",
  "the stored payload is not mutated"
);

const videoMap = new Map([
  [
    "https://media.tenor.com/L9BDiF2J4EoAAAPo/tanjiro-sun-halo.mp4",
    "https://archive.example.com/files/attachments/remote/loop.mp4",
  ],
]);
const videoCopy = rewriteEmbedImageUrls(EMBEDS, videoMap) as Record<string, unknown>[];
assertEqual(
  (videoCopy[0].video as { url: string }).url,
  "https://archive.example.com/files/attachments/remote/loop.mp4",
  "a copied loop replaces the original URL"
);
assertEqual(
  (videoCopy[0].thumbnail as { url: string }).url,
  "https://media.tenor.com/L9BDiF2J4EoAAAAe/tanjiro-sun-halo.png",
  "an uncopied still keeps its original URL"
);
assertEqual(
  rewriteEmbedImageUrls(EMBEDS, new Map()),
  EMBEDS,
  "an empty map leaves the payload alone"
);

// The proxy copy is the one that outlives the original host — the reader must
// fall back to it when the direct URL has no copy.
const proxyMap = new Map([
  [
    "https://images-ext-1.discordapp.net/external/sig/https/media.tenor.com/x.png",
    "https://archive.example.com/files/attachments/remote/via-proxy.webp",
  ],
]);
const viaProxy = rewriteEmbedImageUrls(EMBEDS, proxyMap) as Record<string, unknown>[];
assertEqual(
  (viaProxy[0].thumbnail as { url: string }).url,
  "https://archive.example.com/files/attachments/remote/via-proxy.webp",
  "a copy reachable only through the proxy form still replaces the still"
);
assertEqual(
  rewriteEmbedImageUrls([], map),
  [],
  "no embeds is safe"
);
assertEqual(
  rewriteEmbedImageUrls(EMBEDS, new Map([["https://elsewhere.example/x.png", "https://m/x.png"]])),
  EMBEDS,
  "an unrelated map entry changes nothing"
);

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures > 0) {
  console.error(`${failures} failing check(s)`);
  process.exit(1);
}

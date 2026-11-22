/**
 * Run: npm run test:avatar-format
 *
 * Uploaded avatars are typed from their bytes: raster formats map to their own
 * content type whatever the client claimed, and SVG (or anything else) is refused.
 */
import sharp from "sharp";
import { sniffAvatarContentType } from "./avatarFormat";

let passed = 0;
let failed = 0;

function assertEqual<T>(actual: T, expected: T, msg: string) {
  if (actual === expected) {
    passed++;
    console.log(`  ✓ ${msg}`);
  } else {
    failed++;
    console.error(`  ✗ ${msg}\n    expected ${String(expected)}, got ${String(actual)}`);
  }
}

async function raster(format: "png" | "jpeg" | "gif" | "webp" | "avif"): Promise<Buffer> {
  return sharp({
    create: { width: 4, height: 4, channels: 3, background: { r: 255, g: 0, b: 0 } },
  })
    .toFormat(format)
    .toBuffer();
}

const svg = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(document.cookie)</script><rect width="10" height="10"/></svg>'
);

async function main() {
  assertEqual(await sniffAvatarContentType(await raster("png")), "image/png", "PNG → image/png");
  assertEqual(await sniffAvatarContentType(await raster("jpeg")), "image/jpeg", "JPEG → image/jpeg");
  assertEqual(await sniffAvatarContentType(await raster("gif")), "image/gif", "GIF → image/gif");
  assertEqual(await sniffAvatarContentType(await raster("webp")), "image/webp", "WebP → image/webp");
  assertEqual(await sniffAvatarContentType(svg), null, "SVG with script is refused");
  assertEqual(await sniffAvatarContentType(await raster("avif")), null, "other image formats are refused");
  assertEqual(
    await sniffAvatarContentType(Buffer.from("<html><script>alert(1)</script></html>")),
    null,
    "HTML is refused"
  );
  assertEqual(await sniffAvatarContentType(Buffer.alloc(0)), null, "empty file is refused");

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main();

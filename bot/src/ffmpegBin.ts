/**
 * Resolves the ffmpeg binary for image/video derivative processes. Uses
 * FFMPEG_PATH when set, otherwise the `ffmpeg` on PATH (the bot image installs
 * it with apk).
 */
export function resolveFfmpegBin(): string {
  return process.env.FFMPEG_PATH || "ffmpeg";
}

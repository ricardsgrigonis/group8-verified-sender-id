import { mkdirSync, writeFileSync, rmSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import type { Page } from "@playwright/test";

export const output = resolve("presentation-artifacts");
const work = resolve("presentation-work");
const clips = resolve(work, "clips");
const delay = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

export function initialise() {
  // Both directories are generated output, never application data.
  rmSync(output, { recursive: true, force: true });
  rmSync(clips, { recursive: true, force: true });
  mkdirSync(output, { recursive: true });
  mkdirSync(clips, { recursive: true });
}

export async function screenshot(page: Page, name: string) {
  // No credential-entry or role-selection screens are captured.
  await page.screenshot({ path: resolve(output, name + ".png"), animations: "disabled" });
}

export async function hold(page: Page, ms = 3500) {
  await page.waitForTimeout(ms); // Intentional pacing, not a readiness assertion.
}

/**
 * Record actual Chromium frames, beginning only after authentication.
 * Capture from CDP rather than Playwright's context-lifetime video recorder:
 * role changes and token entry can be kept entirely outside the recording.
 * Preserve elapsed frame times; encode as a normal 1080p H.264 MP4.
 */
export async function clip(page: Page, name: string, run: () => Promise<void>, caption?: string) {
  const dir = resolve(clips, name);
  mkdirSync(dir, { recursive: true });
  const cdp = await page.context().newCDPSession(page);
  const frames: { file: string; time: number }[] = [];
  let running = true;
  const sample = async () => {
    const started = Date.now();
    const shot = await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 90, fromSurface: true });
    const file = String(frames.length).padStart(6, "0") + ".jpg";
    writeFileSync(resolve(dir, file), Buffer.from(shot.data, "base64"));
    frames.push({ file, time: started });
  };
  await sample();
  const loop = (async () => {
    while (running) {
      await delay(200);
      if (running) await sample();
    }
  })();
  // Attach a handler immediately; the error is propagated after the action.
  let captureError: unknown;
  const settled = loop.catch(e => { captureError = e; });
  try {
    await run();
  } finally {
    running = false;
    await settled;
    await cdp.detach();
  }
  if (captureError) throw captureError;
  if (frames.length < 2) throw Error("No usable browser frames captured: " + name);
  const manifest = frames.map((f, i) => {
    const duration = i + 1 < frames.length ? (frames[i + 1].time - f.time) / 1000 : 0.3;
    return "file '" + f.file + "'\nduration " + Math.max(0.04, duration).toFixed(3);
  }).join("\n") + "\nfile '" + frames.at(-1)!.file + "'\n";
  const list = resolve(dir, "frames.txt");
  writeFileSync(list, manifest);
  const filter = caption
    ? "fps=30,drawbox=x=0:y=1016:w=1920:h=64:color=0x102132@0.95:t=fill,drawtext=text='" + caption + "':fontcolor=white:fontsize=28:x=(w-tw)/2:y=1032,format=yuv420p"
    : "fps=30,format=yuv420p";
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "concat",
    "-safe", "0", "-i", list, "-vf", filter, "-c:v", "libx264", "-preset", "fast",
    "-crf", "20", "-movflags", "+faststart", resolve(output, name + ".mp4")], { stdio: "inherit" });
}

export function combine(names: string[]) {
  const list = resolve(output, "video-list.txt");
  const parts = names.map(name => name + ".mp4");
  writeFileSync(list, parts.map(file => "file '" + file + "'").join("\n") + "\n");
  const combined = resolve(work, "combined.mp4");
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "concat",
    "-safe", "0", "-i", list, "-c", "copy", combined], { stdio: "inherit" });
  const duration = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration",
    "-of", "default=noprint_wrappers=1:nokey=1", combined], { encoding: "utf8" }).trim());
  if (!Number.isFinite(duration) || duration <= 0) throw Error("Invalid demo video duration");
  const target = resolve(output, "slide-04-demo.mp4");
  // Preserve all checkpoints; if a slow runner takes longer, compress time
  // uniformly to fit the 100-second presentation allocation.
  const factor = Math.min(1, 99 / duration);
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", combined,
    "-vf", "setpts=" + factor + "*PTS,fps=30,format=yuv420p", "-c:v", "libx264",
    "-preset", "fast", "-crf", "20", "-movflags", "+faststart", target], { stdio: "inherit" });
  if (!statSync(target).size) throw Error("Empty demo video");
  rmSync(list);
  console.log("Slide 4 source duration: " + duration.toFixed(1) + "s; final target <=100s.");
}

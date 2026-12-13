import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";

// Render a clearly labelled extract of the real restart test output, not a
// fabricated screenshot of the Actions console. Only allowlisted lines.
const log = readFileSync(process.argv[2], "utf8");
const start = log.match(/^Restarting tsr-e2e with registered sender [A-Za-z0-9]+ and transaction 0x[a-fA-F0-9]{64}$/m)?.[0];
const pass = log.match(/^PASS: application, audit history, Besu receipt and all three operators' SMS decisions survived restart$/m)?.[0];
if (!start || !pass) throw Error("Missing verified restart evidence");
const output = resolve("presentation-artifacts");
const source = [process.env.GITHUB_SHA && "Revision: " + process.env.GITHUB_SHA,
  process.env.GITHUB_RUN_ID && "GitHub Actions run: " + process.env.GITHUB_RUN_ID].filter(Boolean).join("\n");
writeFileSync(resolve(output, "slide-06-restart-evidence.txt"), [start, pass, source].join("\n") + "\n");
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  await page.setContent('<html><body style="margin:0;background:#102132;color:white;font:36px Arial;padding:100px;box-sizing:border-box"><h1 style="font-size:64px;color:#4ad6cc">Full sandbox restart</h1><p style="color:#b4c6d6">Extract from actual automated test output</p><pre id="start" style="white-space:pre-wrap;overflow-wrap:anywhere;font-size:30px;background:#1a3043;padding:35px"></pre><p id="pass" style="font-size:44px;color:#4ad6cc;line-height:1.5"></p><pre id="source" style="font-size:25px;color:#b4c6d6"></pre></body></html>');
  await page.locator("#start").evaluate((el, value) => { el.textContent = value; }, start);
  await page.locator("#pass").evaluate((el, value) => { el.textContent = value; }, pass);
  await page.locator("#source").evaluate((el, value) => { el.textContent = value; }, source);
  await page.screenshot({ path: resolve(output, "slide-06-restart-evidence.png") });
} finally { await browser.close(); }

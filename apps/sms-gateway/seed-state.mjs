import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const fixtureFiles = ["fixture.json", "credentials.json", "secrets.json"];
const startMarker = "seed-started.json";

// Reserve this fixture directory before the first chain or database write.
// A crash leaves enough information to identify the attempt without seeding again.
export async function prepareSmsFixture(directory, deployment, senderId) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const entries = await readdir(directory);
  const present = fixtureFiles.filter(file => entries.includes(file));
  if (present.length === fixtureFiles.length) {
    const existing = JSON.parse(await readFile(join(directory, "fixture.json"), "utf8"));
    if (existing.chainId !== deployment.chainId ||
        existing.contractAddress.toLowerCase() !== deployment.contractAddress.toLowerCase()) {
      throw new Error("Existing fixture belongs to another chain/contract");
    }
    await Promise.all(["credentials.json", "secrets.json"].map(file => readFile(join(directory, file))));
    return existing;
  }
  if (present.length || entries.includes(startMarker)) {
    throw new Error("Incomplete SMS fixture. Inspect this lab's seed attempt and recover its matching files before retrying");
  }
  const attempt = { chainId: deployment.chainId, contractAddress: deployment.contractAddress, senderId };
  await writeFile(join(directory, startMarker), JSON.stringify(attempt) + "\n", { flag: "wx", mode: 0o600 });
  return null;
}

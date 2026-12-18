import { execFileSync } from "node:child_process";
for (const args of [
  ["compose", "version"],
  ["info", "--format", "{{.Architecture}}"],
  ["compose", "config", "--quiet"],
]) {
  try {
    console.log(execFileSync("docker", args, { encoding: "utf8" }).trim() || "Compose configuration OK");
  } catch {
    console.error("Install and start Docker with Compose v2 or newer.");
    process.exit(1);
  }
}
console.log("No host database, pnpm or provider key needed for Docker.");

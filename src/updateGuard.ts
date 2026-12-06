import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Only installed npm package entrypoints participate; source checkouts are unaffected. */
export function assertNoPackageUpdate(packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")): void {
  const parent = path.dirname(packageRoot);
  if (path.basename(packageRoot) !== "codexpro-full" || path.basename(parent) !== "node_modules") return;
  try {
    fs.lstatSync(path.join(parent, ".codexpro-full-update.lock"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return;
    throw error;
  }
  throw new Error("CodexPro package update lock is present; runtime startup is blocked until replacement settles.");
}

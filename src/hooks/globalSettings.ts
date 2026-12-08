import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { sameRegularFileSnapshot } from "../guard.js";

export interface GlobalHookSettings {
  version: 1;
  stagedCommitSafety: boolean;
  updatedAt?: string;
}

export function globalHookHome(): string {
  const custom = process.env.CODEXPRO_HOME?.trim();
  if (!custom) return path.join(os.homedir(), ".codexpro");
  if (custom === "~") return os.homedir();
  if (custom.startsWith("~/") || custom.startsWith("~\\")) return path.join(os.homedir(), custom.slice(2));
  return path.resolve(custom);
}

export function globalHookSettingsPath(homeDir = globalHookHome()): string {
  return path.join(homeDir, "hooks", "settings.json");
}

export function readGlobalHookSettings(homeDir = globalHookHome()): GlobalHookSettings {
  const filePath = globalHookSettingsPath(homeDir);
  let stat: fs.BigIntStats;
  try { stat = fs.lstatSync(filePath, { bigint: true }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, stagedCommitSafety: false }; throw error; }
  if (!stat.isFile() || stat.nlink !== 1n || stat.size > 4096n) throw new Error("Invalid CodexPro global hook settings file.");
  const descriptor = fs.openSync(filePath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  let raw: Record<string, unknown>;
  try {
    const opened = fs.fstatSync(descriptor, { bigint: true });
    if (!sameRegularFileSnapshot(stat, opened)) throw new Error("Global hook settings changed during open.");
    const storage = Buffer.alloc(4097);
    let total = 0;
    while (total < storage.length) {
      const count = fs.readSync(descriptor, storage, total, storage.length - total, total);
      if (!count) break;
      total += count;
    }
    const after = fs.fstatSync(descriptor, { bigint: true });
    const final = fs.lstatSync(filePath, { bigint: true });
    if (!sameRegularFileSnapshot(opened, after) || !sameRegularFileSnapshot(opened, final) || BigInt(total) !== opened.size)
      throw new Error("Global hook settings changed during read.");
    raw = JSON.parse(storage.subarray(0, total).toString("utf8")) as Record<string, unknown>;
  } finally { fs.closeSync(descriptor); }
  if (raw.version !== 1 || typeof raw.stagedCommitSafety !== "boolean") {
    throw new Error("Invalid CodexPro global hook settings file.");
  }
  return {
    version: 1,
    stagedCommitSafety: raw.stagedCommitSafety,
    ...(typeof raw.updatedAt === "string" ? { updatedAt: raw.updatedAt } : {})
  };
}

export function saveGlobalHookSettings(
  settings: Pick<GlobalHookSettings, "stagedCommitSafety">,
  homeDir = globalHookHome()
): string {
  const filePath = globalHookSettingsPath(homeDir);
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const payload: GlobalHookSettings = {
    version: 1,
    stagedCommitSafety: Boolean(settings.stagedCommitSafety),
    updatedAt: new Date().toISOString()
  };
  const temp = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600, flag: "wx" });
  fs.renameSync(temp, filePath);
  try { fs.chmodSync(filePath, 0o600); } catch { /* Windows ACLs remain authoritative. */ }
  return filePath;
}

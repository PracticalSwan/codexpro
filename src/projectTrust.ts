import os from "node:os";
import path from "node:path";
import fsp from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { readHookConfig } from "./hooks/store.js";
import { sameRegularFileSnapshot } from "./guard.js";

export interface ProjectTrustStatus {
  hookPresent: boolean;
  trusted: boolean;
  hookSha256?: string;
  trustedSha256?: string;
  changed: boolean;
}

interface TrustRecord {
  version: 1;
  canonicalRoot: string;
  hookSha256: string;
  trustedAt: string;
}

function defaultTrustDir(): string { return path.join(os.homedir(), ".codexpro", "trust"); }
function rootKey(root: string): string { return createHash("sha256").update(root).digest("hex").slice(0, 32); }
function recordPath(root: string, trustDir: string): string { return path.join(trustDir, `${rootKey(root)}.json`); }

async function readRecord(root: string, trustDir: string): Promise<TrustRecord | null> {
  try {
    const canonicalTrust = await fsp.realpath(trustDir);
    const relative = path.relative(root, canonicalTrust);
    if (relative === "" || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep))) return null;
    const target = recordPath(root, canonicalTrust);
    const info = await fsp.lstat(target, { bigint: true });
    if (!info.isFile() || info.size > 8192n || info.nlink !== 1n) return null;
    const handle = await fsp.open(target, "r");
    let parsed: any;
    try {
      const opened = await handle.stat({ bigint: true });
      if (!sameRegularFileSnapshot(info, opened) || opened.size > 8192n) return null;
      const buffer = Buffer.alloc(8193);
      let total = 0;
      while (total < buffer.length) {
        const part = await handle.read(buffer, total, buffer.length - total, total);
        if (!part.bytesRead) break;
        total += part.bytesRead;
      }
      const after = await handle.stat({ bigint: true });
      const final = await fsp.lstat(target, { bigint: true });
      if (!sameRegularFileSnapshot(opened, after) || !sameRegularFileSnapshot(opened, final) || BigInt(total) !== opened.size) return null;
      parsed = JSON.parse(buffer.subarray(0, total).toString("utf8"));
    } finally { await handle.close(); }
    if (parsed?.version !== 1 || parsed?.canonicalRoot !== root || !/^[a-f0-9]{64}$/.test(String(parsed?.hookSha256 ?? ""))) return null;
    return parsed as TrustRecord;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    return null;
  }
}

async function writeRecord(record: TrustRecord, trustDir: string): Promise<void> {
  await fsp.mkdir(trustDir, { recursive: true, mode: 0o700 });
  const target = recordPath(record.canonicalRoot, trustDir);
  const temp = `${target}.${process.pid}.${randomUUID()}.tmp`;
  await fsp.writeFile(temp, JSON.stringify(record, null, 2) + "\n", { encoding: "utf8", mode: 0o600, flag: "wx" });
  await fsp.rename(temp, target);
  try { await fsp.chmod(target, 0o600); } catch { /* Windows ACLs remain authoritative. */ }
}

export async function projectTrustStatus(root: string, hookBytes?: Buffer, trustDir = defaultTrustDir()): Promise<ProjectTrustStatus> {
  const canonicalRoot = await fsp.realpath(root);
  const loaded = hookBytes ? null : await readHookConfig(canonicalRoot);
  const bytes = hookBytes ?? loaded?.bytes;
  if (!bytes) return { hookPresent: false, trusted: false, changed: false };
  const hookSha256 = createHash("sha256").update(bytes).digest("hex");
  const record = await readRecord(canonicalRoot, trustDir);
  const trusted = record?.hookSha256 === hookSha256;
  return {
    hookPresent: true,
    trusted,
    hookSha256,
    ...(record ? { trustedSha256: record.hookSha256 } : {}),
    changed: Boolean(record && !trusted)
  };
}

export async function trustProjectHooks(root: string, trustDir = defaultTrustDir(), expectedSha256?: string): Promise<ProjectTrustStatus> {
  const canonicalRoot = await fsp.realpath(root);
  const loaded = await readHookConfig(canonicalRoot);
  if (!loaded) throw new Error("No .codexpro-hooks.json exists in the workspace root.");
  if (expectedSha256 !== undefined && loaded.sha256 !== expectedSha256) throw new Error("Hook fingerprint changed; review the exact configuration before enabling.");
  // Trust must remain external to the project, including canonical aliases.
  const requestedRelative = path.relative(canonicalRoot, path.resolve(trustDir));
  if (requestedRelative === "" || (!path.isAbsolute(requestedRelative) && requestedRelative !== ".." && !requestedRelative.startsWith(".." + path.sep)))
    throw new Error("Hook trust directory must be outside the workspace.");
  await fsp.mkdir(trustDir, { recursive: true, mode: 0o700 });
  const canonicalTrust = await fsp.realpath(trustDir);
  const relative = path.relative(canonicalRoot, canonicalTrust);
  if (relative === "" || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep)))
    throw new Error("Hook trust directory must be outside the workspace.");
  await writeRecord({ version: 1, canonicalRoot, hookSha256: loaded.sha256, trustedAt: new Date().toISOString() }, canonicalTrust);
  return projectTrustStatus(canonicalRoot, undefined, canonicalTrust);
}

export async function revokeProjectHooks(root: string, trustDir = defaultTrustDir()): Promise<void> {
  const canonicalRoot = await fsp.realpath(root);
  // A revocation can be performed even when the hook file is malformed.
  // Replace the derived record with a non-trusting value rather than
  // deleting a user-controlled path or leaving an older valid fingerprint.
  const target = recordPath(canonicalRoot, trustDir);
  let info;
  try { info = await fsp.lstat(target, { bigint: true }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; throw error; }
  if (!info.isFile() || info.nlink !== 1n || info.ino === 0n) throw new Error("Unverified hook trust record.");
  const canonicalTrust = await fsp.realpath(trustDir);
  const relative = path.relative(canonicalRoot, canonicalTrust);
  if (relative === "" || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep)))
    throw new Error("Hook trust directory must be outside the workspace.");
  await writeRecord({ version: 1, canonicalRoot, hookSha256: "", trustedAt: new Date().toISOString() }, canonicalTrust);
}

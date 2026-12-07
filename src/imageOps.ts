import fsp from "node:fs/promises";
import { createHash } from "node:crypto";
import type { CodexProConfig } from "./config.js";
import type { Workspace } from "./guard.js";
import { CodexProError, PathGuard } from "./guard.js";

export interface WorkspaceImage {
  path: string;
  mimeType: "image/png" | "image/jpeg" | "image/gif" | "image/webp";
  width?: number;
  height?: number;
  bytes: number;
  sha256: string;
  data: string;
}

function jpegDimensions(buffer: Buffer): { width?: number; height?: number } {
  let offset = 2;
  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buffer[offset + 1];
    offset += 2;
    if (marker === 0xd8 || marker === 0xd9) continue;
    if (offset + 2 > buffer.length) break;
    const length = buffer.readUInt16BE(offset);
    if (length < 2 || offset + length > buffer.length) break;
    if (
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf)
    ) {
      return { height: buffer.readUInt16BE(offset + 3), width: buffer.readUInt16BE(offset + 5) };
    }
    offset += length;
  }
  return {};
}

function identifyImage(buffer: Buffer): Pick<WorkspaceImage, "mimeType" | "width" | "height"> {
  if (buffer.length >= 24 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    const width = buffer.readUInt32BE(16), height = buffer.readUInt32BE(20);
    let offset = 8, hasData = false, ended = false;
    if (buffer.readUInt32BE(8) !== 13 || buffer.toString("ascii", 12, 16) !== "IHDR" || !width || !height)
      throw new CodexProError("Incomplete or malformed PNG image.");
    while (offset + 12 <= buffer.length) {
      const length = buffer.readUInt32BE(offset);
      const kind = buffer.toString("ascii", offset + 4, offset + 8);
      if (length > buffer.length - offset - 12) break;
      if (kind === "IDAT" && length) hasData = true;
      if (kind === "IEND" && length === 0) { ended = true; break; }
      offset += length + 12;
    }
    if (!hasData || !ended) throw new CodexProError("Incomplete or malformed PNG image.");
    return { mimeType: "image/png", width, height };
  }
  if (buffer.length >= 10 && (buffer.subarray(0, 6).toString("ascii") === "GIF87a" || buffer.subarray(0, 6).toString("ascii") === "GIF89a")) {
    const width = buffer.readUInt16LE(6), height = buffer.readUInt16LE(8);
    if (!width || !height || buffer.length < 14 || buffer[buffer.length - 1] !== 0x3b) throw new CodexProError("Incomplete or malformed GIF image.");
    return { mimeType: "image/gif", width, height };
  }
  if (buffer.length >= 4 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    const dimensions = jpegDimensions(buffer);
    if (!dimensions.width || !dimensions.height || buffer[buffer.length - 2] !== 0xff || buffer[buffer.length - 1] !== 0xd9)
      throw new CodexProError("Incomplete or malformed JPEG image.");
    return { mimeType: "image/jpeg", ...dimensions };
  }
  if (buffer.length >= 16 && buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP") {
    const declaredEnd = buffer.readUInt32LE(4) + 8;
    if (declaredEnd > buffer.length || declaredEnd < 20) throw new CodexProError("Incomplete or malformed WebP image.");
    let offset = 12, hasImage = false;
    while (offset + 8 <= declaredEnd) {
      const kind = buffer.toString("ascii", offset, offset + 4), length = buffer.readUInt32LE(offset + 4);
      if (length > declaredEnd - offset - 8) break;
      if (["VP8 ", "VP8L", "ANMF"].includes(kind) && length) hasImage = true;
      offset += 8 + length + (length % 2);
    }
    if (!hasImage || offset !== declaredEnd) throw new CodexProError("Incomplete or malformed WebP image.");
    if (buffer.subarray(12, 16).toString("ascii") === "VP8X" && buffer.length >= 30) {
      return {
        mimeType: "image/webp",
        width: 1 + buffer.readUIntLE(24, 3),
        height: 1 + buffer.readUIntLE(27, 3)
      };
    }
    return { mimeType: "image/webp" };
  }
  throw new CodexProError("Unsupported image format. Use PNG, JPEG, GIF, or WebP.");
}

export async function viewWorkspaceImage(
  config: CodexProConfig,
  guard: PathGuard,
  workspace: Workspace,
  filePath: string,
  maxBytes?: number
): Promise<WorkspaceImage> {
  const resolved = guard.resolve(workspace, filePath);
  const limit = Math.min(maxBytes === undefined ? 2_000_000 : 6_000_000, Math.max(4_096, maxBytes ?? Math.max(config.maxReadBytes, 1_000_000)));
  let handle;
  try { handle = await fsp.open(resolved.absPath, "r"); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new CodexProError("Image not found: " + resolved.relPath);
    throw error;
  }
  let buffer: Buffer;
  try {
    const stat = await handle.stat({ bigint: true });
    if (!stat.isFile()) throw new CodexProError("Not a file: " + resolved.relPath);
    if (stat.size > BigInt(limit)) throw new CodexProError("Image is too large (" + stat.size + " bytes). Limit: " + limit + " bytes; for screenshots, request max_bytes up to 6000000 or crop outside CodexPro.");
    const capacity = Number(stat.size) + 1;
    const storage = Buffer.alloc(capacity);
    let offset = 0;
    while (offset < capacity) {
      const { bytesRead } = await handle.read(storage, offset, capacity - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    const after = await handle.stat({ bigint: true });
    const current = await fsp.stat(guard.resolve(workspace, filePath).absPath, { bigint: true });
    if (offset !== Number(stat.size) || after.size !== stat.size || after.mtimeNs !== stat.mtimeNs || after.ctimeNs !== stat.ctimeNs || current.dev !== stat.dev || current.ino !== stat.ino || current.mtimeNs !== stat.mtimeNs || current.ctimeNs !== stat.ctimeNs || current.size !== stat.size)
      throw new CodexProError("Image changed during read; retry after the producer finishes writing.");
    buffer = storage.subarray(0, offset);
  } finally { await handle.close(); }
  const identified = identifyImage(buffer);
  return {
    path: resolved.relPath,
    ...identified,
    bytes: buffer.byteLength,
    sha256: createHash("sha256").update(buffer).digest("hex"),
    data: buffer.toString("base64")
  };
}

import fsp from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { z } from "zod";
import { CodexProError, type PathGuard, type Workspace } from "./guard.js";
import type { CodexProConfig } from "./config.js";
import { containsPrivateMetadataText, hasSecretValue } from "./redact.js";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Obj = Record<string, unknown>;
type Edge = "sample" | "min" | "max";
export interface ContractOperation { path: string; method: string; status: string; }
export interface ContractRequest { path: string; seed?: number; operation?: ContractOperation; }
export const contractRequestShape = {
  path: z.string().min(1).max(512).describe("Workspace-relative JSON Schema or OpenAPI JSON file."),
  seed: z.number().int().min(0).max(4294967295).optional(),
  operation: z.object({ path: z.string().min(1).max(512), method: z.enum(["get","post","put","patch","delete","head","options","trace"]), status: z.string().regex(/^2\d\d$/) }).optional().describe("Required for an OpenAPI JSON document: exact path, method and 2xx JSON response.")
};

const MAX_SCHEMA_BYTES = 65_536;
const MAX_FIXTURE_BYTES = 16_000;
const annotations = new Set(["title", "description", "examples", "example", "default", "$comment", "$schema"]);
function fail(message: string): never { throw new CodexProError("Contract Lab: " + message); }
function object(value: unknown): Obj {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("expected a JSON object.");
  return value as Obj;
}
function own(obj: Obj, key: string): unknown { return Object.hasOwn(obj, key) ? obj[key] : undefined; }
function number(value: unknown, fallback: number, min: number, max: number, integer = false): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) fail("unsupported or out-of-range numeric constraint.");
  return value;
}
function scalar(value: unknown): value is null | boolean | number | string {
  return value === null || typeof value === "boolean" || typeof value === "string" && value.length <= 128 || typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 1e9;
}
function matchesType(value: Json, type: unknown): boolean {
  if (type === undefined) return true;
  if (type === "null") return value === null;
  if (type === "integer") return typeof value === "number" && Number.isInteger(value);
  return ["string", "number", "boolean"].includes(String(type)) && typeof value === type;
}
// Resolve only document-local JSON pointers. No remote resolver, file lookup or network.
function resolveReference(value: unknown, document: Obj): Obj {
  let current = object(value);
  const seen = new Set<string>();
  while (Object.hasOwn(current, "$ref")) {
    if (Object.keys(current).some(key => key !== "$ref" && key !== "$defs" && key !== "definitions" && !annotations.has(key))) fail("reference siblings with assertions are not supported.");
    const ref = current.$ref;
    if (typeof ref !== "string" || !ref.startsWith("#/") || ref.length > 512 || seen.has(ref) || seen.size >= 8) fail("only bounded, non-cyclic document-local JSON pointers are supported.");
    seen.add(ref);
    let pointer: string;
    try { pointer = decodeURIComponent(ref.slice(2)); } catch { fail("invalid local JSON pointer."); }
    let target: unknown = document;
    for (const part of pointer.split("/")) {
      if (/~(?![01])/.test(part)) fail("invalid local JSON pointer escape.");
      const key = part.replace(/~1/g, "/").replace(/~0/g, "~");
      if (["__proto__", "prototype", "constructor"].includes(key) || target === null || typeof target !== "object" || !Object.hasOwn(target, key)) fail("local reference target was not found.");
      target = (target as Obj)[key];
    }
    current = object(target);
  }
  return current;
}
function privateStrings(value: unknown): boolean {
  if (typeof value === "string") return containsPrivateMetadataText(value);
  if (Array.isArray(value)) return value.some(privateStrings);
  return value !== null && typeof value === "object" && Object.entries(value).some(([key, item]) => containsPrivateMetadataText(key) || privateStrings(item));
}
function generator(document: Obj, seed: number, edge: Edge) {
  let state = seed >>> 0;
  let nodes = 0;
  const next = () => { state = (Math.imul(1664525, state) + 1013904223) >>> 0; return state / 4294967296; };
  const choose = (low: number, high: number) => edge === "min" ? low : edge === "max" ? high : low + Math.floor(next() * (high - low + 1));
  function make(input: unknown, depth = 0): Json {
    if (++nodes > 256 || depth > 4) fail("schema exceeds the supported depth or generated-node limit.");
    const schema = resolveReference(input, document);
    const dialect = own(schema, "$schema");
    if (dialect !== undefined && !["https://json-schema.org/draft/2020-12/schema", "http://json-schema.org/draft-07/schema#", "https://json-schema.org/draft-07/schema#"].includes(String(dialect))) fail("unsupported JSON Schema dialect.");
    const type = own(schema, "type");
    const typeKeys: Record<string, string[]> = {
      object: ["properties", "required", "additionalProperties"],
      array: ["items", "minItems", "maxItems"],
      string: ["minLength", "maxLength"],
      integer: ["minimum", "maximum"],
      number: ["minimum", "maximum"],
      boolean: [], null: []
    };
    const enumValues = own(schema, "enum");
    const constant = own(schema, "const");
    const restricted = enumValues !== undefined || Object.hasOwn(schema, "const");
    if (restricted && enumValues !== undefined && Object.hasOwn(schema, "const")) fail("combining enum and const is not supported.");
    if (!restricted && (typeof type !== "string" || !Object.hasOwn(typeKeys, type))) fail("provide one supported explicit type, scalar enum or scalar const.");
    const permitted = new Set([...annotations, "$defs", "definitions", "type", ...(restricted ? ["enum", "const"] : typeKeys[String(type)])]);
    if (Object.keys(schema).some(key => !permitted.has(key))) fail("unsupported schema constraint or reference; see the Testing Labs guide.");
    if (restricted) {
      const choices = enumValues !== undefined ? enumValues : [constant];
      if (!Array.isArray(choices) || choices.length < 1 || choices.length > 32 || !choices.every(v => scalar(v) && matchesType(v, type))) fail("enum/const must contain bounded scalar values matching its optional type.");
      return choices[choose(0, choices.length - 1)] as Json;
    }
    if (type === "null") return null;
    if (type === "boolean") return choose(0, 1) === 1;
    if (type === "string") {
      const low = number(own(schema, "minLength"), 0, 0, 128, true);
      const high = number(own(schema, "maxLength"), Math.max(low, 12), 0, 128, true);
      if (low > high) fail("string length bounds are inconsistent.");
      const n = choose(low, high);
      return Array.from({ length: n }, () => "abcdefghijklmnopqrstuvwxyz"[Math.floor(next() * 26)]).join("");
    }
    if (type === "integer" || type === "number") {
      const max = own(schema, "maximum");
      const low = number(own(schema, "minimum"), typeof max === "number" ? Math.max(-1e9, Math.min(0, max - 100)) : 0, -1e9, 1e9);
      const high = number(max, Math.min(1e9, Math.max(low, 100)), -1e9, 1e9);
      if (low > high) fail("numeric bounds are inconsistent.");
      if (type === "integer") {
        if (Math.ceil(low) > Math.floor(high)) fail("integer bounds contain no integer.");
        return choose(Math.ceil(low), Math.floor(high));
      }
      return edge === "min" ? low : edge === "max" ? high : low + (high - low) * next();
    }
    if (type === "array") {
      const low = number(own(schema, "minItems"), 0, 0, 8, true);
      const high = number(own(schema, "maxItems"), Math.max(low, 3), 0, 8, true);
      if (low > high || !Object.hasOwn(schema, "items")) fail("array requires a supported items schema and consistent bounds.");
      // Validate the item schema even when the generated array is empty.
      const count = choose(low, high);
      const first = make(schema.items, depth + 1);
      return count ? [first, ...Array.from({ length: count - 1 }, () => make(schema.items, depth + 1))] : [];
    }
    const properties = object(own(schema, "properties") ?? {});
    const keys = Object.keys(properties).sort();
    if (keys.length > 16 || keys.some(k => k.length > 80 || ["__proto__", "prototype", "constructor"].includes(k))) fail("object has unsupported property names or too many properties.");
    const required = own(schema, "required") ?? [];
    if (!Array.isArray(required) || !required.every(k => typeof k === "string" && Object.hasOwn(properties, k)) || new Set(required).size !== required.length) fail("required must name distinct declared properties.");
    const additional = own(schema, "additionalProperties");
    if (additional !== undefined && typeof additional !== "boolean") fail("additionalProperties schemas are not supported.");
    const entries: [string, Json][] = [];
    for (const key of keys) {
      const value = make(properties[key], depth + 1);
      if (edge !== "min" || required.includes(key)) entries.push([key, value]);
    }
    return Object.fromEntries(entries);
  }
  return make;
}

export async function simulateContract(config: CodexProConfig, guard: PathGuard, workspace: Workspace, request: ContractRequest) {
  if (path.extname(request.path).toLowerCase() !== ".json" || path.isAbsolute(request.path) || path.win32.isAbsolute(request.path) || request.path.includes(":") || request.path.replace(/\\/g, "/").split("/").includes("..")) fail("select a workspace-relative JSON Schema or OpenAPI JSON file.");
  const resolved = guard.resolve(workspace, request.path);
  const canonical = await fsp.realpath(resolved.absPath);
  const compare = (value: string) => process.platform === "win32" ? path.resolve(value).toLowerCase() : path.resolve(value);
  if (compare(canonical) !== compare(resolved.absPath)) fail("linked contract paths are not supported.");
  const max = Math.min(MAX_SCHEMA_BYTES, config.maxReadBytes);
  const handle = await fsp.open(resolved.absPath, "r");
  let bytes: Buffer;
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > max) fail("contract must be a regular file within the size limit.");
    const buffer = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== stat.size) fail("contract changed while being read; retry.");
    bytes = buffer.subarray(0, offset);
  } finally { await handle.close(); }
  let document: Obj;
  try { document = object(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))); } catch { fail("contract must contain a valid UTF-8 JSON object."); }
  let schema: unknown = document;
  let successStatus = 200;
  if (Object.hasOwn(document, "openapi")) {
    if (typeof document.openapi !== "string" || !/^3\.1\.\d+$/.test(document.openapi)) fail("only OpenAPI 3.1 JSON is supported.");
    if (Object.hasOwn(document, "jsonSchemaDialect") && document.jsonSchemaDialect !== "https://spec.openapis.org/oas/3.1/dialect/base") fail("unsupported OpenAPI schema dialect.");
    const operation = request.operation;
    if (!operation || !/^2\d\d$/.test(operation.status) || !["get","post","put","patch","delete","head","options","trace"].includes(operation.method.toLowerCase())) fail("select an explicit path, HTTP method and 2xx response status.");
    const item = object(own(object(document.paths), operation.path));
    const method = object(own(item, operation.method.toLowerCase()));
    if (operation.method.toLowerCase() === "head" || ["204", "205"].includes(operation.status)) fail("choose a response that permits a JSON body.");
    const response = resolveReference(own(object(method.responses), operation.status), document);
    schema = object(own(object(response.content), "application/json")).schema;
    successStatus = Number(operation.status);
  } else if (request.operation) fail("operation selection applies only to OpenAPI contracts.");
  const seed = request.seed ?? 1;
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff) fail("seed must be an unsigned 32-bit integer.");
  const sample = generator(document, seed, "sample")(schema);
  const minimum = generator(document, seed, "min")(schema);
  const maximum = generator(document, seed, "max")(schema);
  const scenarios = [
    { name: "success", status: successStatus, body: sample, expected: "valid_supported_schema" },
    { name: "boundary_min", status: successStatus, body: minimum, expected: "valid_supported_schema" },
    { name: "boundary_max", status: successStatus, body: maximum, expected: "valid_supported_schema" },
    { name: "empty", status: successStatus, raw_body: "", expected: "invalid_json" },
    { name: "malformed", status: successStatus, raw_body: "{\"fixture\":", expected: "invalid_json" },
    { name: "rate_limit", status: 429, body: { error: "rate_limited" }, expected: "http_error" },
    { name: "unavailable", status: 503, body: { error: "service_unavailable" }, expected: "http_error" }
  ];
  const encoded = JSON.stringify(scenarios);
  if (Buffer.byteLength(encoded) > Math.min(MAX_FIXTURE_BYTES, config.maxOutputBytes)) fail("generated fixtures exceed the output limit.");
  if (hasSecretValue(encoded) || privateStrings(scenarios)) fail("fixture contains private or credential-like metadata; use synthetic contract values.");
  return { path: resolved.relPath, schema_sha256: createHash("sha256").update(bytes).digest("hex"), seed, scenarios, network_requests: 0, scope: "supported_schema_subset", note: "Synthetic fixture manifest only; HTTP errors are not claims about the real provider." };
}

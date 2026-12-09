import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import path from "node:path";
import type { CodexProConfig } from "../config.js";
import type { AnalysisProvider, AnalysisSearchIntent, StructuredSearchMatch, StructuredSearchResult } from "./types.js";
import { resolveCommand } from "../searchBackends.js";
import { makeRestrictedBashEnv } from "../bashOps.js";
import { redactSensitiveText } from "../redact.js";

const execFileAsync = promisify(execFile);
const syncingRoots = new Set<string>();
function rootKey(root: string): string {
  const real = fs.realpathSync.native(root);
  return process.platform === "win32" ? real.toLowerCase() : real;
}

function resolveCodeGraphExecutable(config: CodexProConfig): string | null {
  const resolved = resolveCommand(config.codeGraphExecutable ?? "codegraph");
  if (!resolved || process.platform !== "win32") return resolved;
  if (/\.(?:exe|cmd|bat)$/i.test(resolved)) return resolved;
  for (const suffix of [".exe", ".cmd", ".bat"]) {
    const candidate = `${resolved}${suffix}`;
    try { if (fs.statSync(candidate).isFile()) return candidate; } catch {}
  }
  return resolved;
}

function codeGraphInvocation(executable: string, args: string[]): { command: string; args: string[] } {
  if (process.platform !== "win32" || !/\.(?:cmd|bat)$/i.test(executable)) return { command: executable, args };
  const npmShim = path.join(path.dirname(executable), "node_modules", "@colbymchenry", "codegraph", "npm-shim.js");
  try {
    if (fs.statSync(npmShim).isFile()) return { command: process.execPath, args: [npmShim, ...args] };
  } catch {}
  throw new Error("CodeGraph Windows npm shim could not be resolved safely.");
}

async function run(config:CodexProConfig, root:string, args:string[]): Promise<{stdout:string;stderr:string}> {
  const executable=resolveCodeGraphExecutable(config);
  if(!executable) throw new Error("CodeGraph executable is unavailable.");
  const invocation=codeGraphInvocation(executable,[...config.codeGraphArgs,...args]);
  try {
    const result = await execFileAsync(invocation.command, invocation.args, {cwd:root,encoding:"utf8",maxBuffer:Math.max(config.maxOutputBytes,1_000_000),windowsHide:true,timeout:args[0]==="sync"?120_000:5_000,env:makeRestrictedBashEnv(config),shell:false});
    return {stdout:result.stdout,stderr:redactSensitiveText(result.stderr)};
  } catch (error) {
    const failure = error as Error & { code?: string | number; killed?: boolean };
    if (failure.killed) throw new Error("CodeGraph operation exceeded its time or output limit.");
    throw new Error(redactSensitiveText(`CodeGraph ${args[0]} failed (${failure.code ?? "unknown error"}).`));
  }
}

function parseJson(text:string):any { try{return JSON.parse(text);}catch{throw new Error("CodeGraph did not return valid JSON.");} }
function statusIdentityProblem(value: any, root: string): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "CodeGraph returned an invalid status object.";
  if (value.initialized === false) return "CodeGraph is installed, but this workspace is not initialized.";
  if (value.initialized !== true) return "CodeGraph initialization status is unknown.";
  if (typeof value.projectPath !== "string" || !path.isAbsolute(value.projectPath)) return "CodeGraph workspace identity is unknown.";
  try {
    if (rootKey(value.projectPath) !== rootKey(root)) return "CodeGraph status belongs to a different workspace root.";
  } catch { return "CodeGraph workspace identity could not be verified."; }
  if (value.worktreeMismatch) return "CodeGraph reports a worktree mismatch.";
  if (value.rebuildInProgress === true) return "CodeGraph index rebuild is in progress.";
  return null;
}

async function readStatus(config: CodexProConfig, root: string): Promise<unknown> {
  return parseJson((await run(config, root, ["status", root, "--json"])).stdout);
}

function staleStatus(value: any, root: string, maxAgeMs: number): string | null {
  const problem = statusIdentityProblem(value, root);
  if (problem) return problem;
  if (value.stale === true || value.current === false) return "CodeGraph index is stale.";
  const analysis = String(value.analysis ?? value.status ?? "").toLowerCase();
  if (/stale|out.?of.?date|drift|needs?.?sync|dirty/.test(analysis)) return "CodeGraph index is stale.";
  const pending = value.pendingChanges ?? value.pending_changes ?? value.drift?.files;
  let pendingCount: number | undefined;
  if (pending !== undefined) {
    if (Array.isArray(pending)) pendingCount = pending.length;
    else if (typeof pending === "number" && Number.isSafeInteger(pending) && pending >= 0) pendingCount = pending;
    else if (pending && typeof pending === "object") {
      const counts = Object.values(pending);
      if (counts.length > 0 && counts.every(n => typeof n === "number" && Number.isSafeInteger(n) && n >= 0)) {
        pendingCount = counts.reduce<number>((sum, n) => sum + (n as number), 0);
      }
    }
    if (pendingCount === undefined) return "CodeGraph returned invalid pending-change counts.";
    if (pendingCount > 0) return "CodeGraph index has pending changes and is stale; sync the existing index.";
  }
  const indexState = String(value.index?.state ?? "").toLowerCase();
  if (value.index?.reindexRecommended === true || indexState === "stale") return "CodeGraph index needs a rebuild.";
  if (indexState && indexState !== "complete") return "CodeGraph index is not complete.";
  if (pendingCount === 0 || value.current === true) return null;
  const rawTime = value.lastIndexed ?? value.lastSyncAt ?? value.last_sync_at ?? value.lastSync ?? value.manifest?.lastSyncAt;
  const at = typeof rawTime === "number" ? rawTime : typeof rawTime === "string" ? Date.parse(rawTime) : NaN;
  if (!Number.isFinite(at) || at > Date.now()) return "CodeGraph index freshness is unknown.";
  if (Date.now() - at > maxAgeMs) return "CodeGraph index is older than the configured freshness window.";
  return null;
}

function extractMatches(value:any,limit:number):StructuredSearchMatch[]{
  const rows=Array.isArray(value)?value:Array.isArray(value?.results)?value.results:Array.isArray(value?.matches)?value.matches:Array.isArray(value?.items)?value.items:[];
  return rows.slice(0,limit).map((item:any)=>{
    const node=item?.node??item;
    const p=String(node?.path??node?.file??node?.filePath??node?.location?.path??"");
    if(!p) return null;
    const fallbackLine=node?.range?.start?.line !== undefined ? Number(node.range.start.line)+1 : 1;
    const line=Math.max(1,Number(node?.line??node?.startLine??node?.location?.line??fallbackLine)||1);
    const text=redactSensitiveText(String(node?.text??node?.signature??node?.name??node?.symbol??node?.preview??"CodeGraph match")).slice(0,400);
    return {path:p,line,text,group:"references" as const,score:175,reasons:["CodeGraph structural search"],confidence:"strong" as const,source:"codegraph"};
  }).filter((x:any):x is StructuredSearchMatch=>Boolean(x));
}

export class CodeGraphProvider implements AnalysisProvider {
  readonly id="codegraph";
  constructor(private readonly config:CodexProConfig){}
  async availability(workspace:{id:string;root:string}){
    if(!this.config.codeGraphEnabled) return {available:false,detail:"CodeGraph integration is disabled."};
    if(!resolveCodeGraphExecutable(this.config)) return {available:false,detail:"CodeGraph executable is unavailable; CodexPro will not install it automatically."};
    try {
      if (syncingRoots.has(rootKey(workspace.root))) return {available:false,detail:"CodeGraph index sync is in progress."};
      const status = await readStatus(this.config, workspace.root);
      const stale = staleStatus(status,workspace.root,this.config.codeGraphMaxStaleMs);
      return stale?{available:false,detail:stale}:{available:true,detail:"CodeGraph index is available and current."};
    }
    catch(error){return {available:false,detail:redactSensitiveText(error instanceof Error?error.message:String(error))};}
  }
  async search(request:{workspaceId:string;root:string;query:string;intent:AnalysisSearchIntent}):Promise<Partial<StructuredSearchResult>>{
    const availability=await this.availability({id:request.workspaceId,root:request.root}); if(!availability.available) throw new Error(availability.detail??"CodeGraph unavailable.");
    const result=parseJson((await run(this.config,request.root,["query",request.query,"--path",request.root,"--json","--limit",String(Math.min(this.config.maxSearchResults,100))])).stdout);
    const matches=extractMatches(result,Math.min(this.config.maxSearchResults,100));
    return {matches,warnings:[],groups:{definitions:[],references:matches,tests:[],configuration:[],documentation:[],other:[]}};
  }
}

export async function syncCodeGraph(config:CodexProConfig,workspace:{id:string;root:string}){
  if(!config.codeGraphEnabled) throw new Error("CodeGraph integration is disabled.");
  if(!resolveCodeGraphExecutable(config)) throw new Error("CodeGraph executable is unavailable; CodexPro will not install it automatically.");
  const key = rootKey(workspace.root);
  if (syncingRoots.has(key)) throw new Error("CodeGraph sync is already in progress for this workspace.");
  syncingRoots.add(key);
  try {
    // Never call a mutating sync on an unknown, mismatched, or uninitialized index.
    const problem = statusIdentityProblem(await readStatus(config, workspace.root), workspace.root);
    if (problem) throw new Error(problem);
    const result = await run(config,workspace.root,["sync",workspace.root]);
    const remaining = staleStatus(await readStatus(config, workspace.root), workspace.root, config.codeGraphMaxStaleMs);
    if (remaining) throw new Error(`CodeGraph sync command completed, but freshness was not verified: ${remaining}`);
    return {synced:true,output:redactSensitiveText(result.stdout).slice(0,config.maxOutputBytes)};
  } finally { syncingRoots.delete(key); }
}

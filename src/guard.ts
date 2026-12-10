import fs from "node:fs";
import { createHash } from "node:crypto";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Minimatch } from "minimatch";
import type { CodexProConfig } from "./config.js";
import { expandHome, hasExpandedNativeAccess, WORKSPACE_POLICY_FILE } from "./config.js";

export interface Workspace {
  id: string;
  root: string;
  openedAt: string;
}

export class WorkspaceRegistry {
  private readonly workspaces = new Map<string, Workspace>();

  findByRoot(root: string): Workspace | undefined {
    return [...this.workspaces.values()].find((workspace) => workspace.root === root);
  }

  get(id: string): Workspace | undefined {
    return this.workspaces.get(id);
  }

  register(workspace: Workspace): Workspace {
    const existing = this.workspaces.get(workspace.id);
    if (existing) return existing;
    this.workspaces.set(workspace.id, workspace);
    return workspace;
  }
}

export class CodexProError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CodexProError";
  }
}

export function isSubpath(child: string, parent: string): boolean {
  const relative = path.relative(parent, child);
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

// Keep native filesystem identities and timestamps exact, including NTFS IDs
// wider than JavaScript's 53-bit safe integer range.
export function sameRegularFileSnapshot(a: fs.BigIntStats, b: fs.BigIntStats): boolean {
  return a.isFile() && b.isFile() && a.ino !== 0n && a.dev === b.dev && a.ino === b.ino &&
    a.nlink === b.nlink && a.birthtimeNs === b.birthtimeNs && a.size === b.size &&
    a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}

// Windows device names, streams and trailing-dot/space aliases are not ordinary file paths.
export function unsafeWindowsPathComponent(name: string): boolean {
  return /[<>:"|?*\x00-\x1f]/.test(name) || /[. ]$/.test(name) ||
    /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name);
}

export function normalizeRelPath(relPath: string): string {
  const normalized = relPath.split(path.sep).join("/");
  if (normalized === "") return ".";
  return normalized;
}

export function displayPath(absPath: string, root: string): string {
  const rel = path.relative(root, absPath) || ".";
  return normalizeRelPath(rel);
}

function workspaceIdForRoot(realRoot: string): string {
  return `ws_${createHash("sha256").update(realRoot).digest("hex").slice(0, 24)}`;
}

function maybeRealpath(existingPath: string): string | undefined {
  try {
    return fs.realpathSync.native(existingPath);
  } catch {
    return undefined;
  }
}

function closestExistingParent(absPath: string): string {
  let current = path.resolve(absPath);
  for (;;) {
    try { fs.lstatSync(current); break; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return current;
}

function protectedRuntimePaths(config: CodexProConfig, ownGoalWorktree = false): string[] {
  // Capture the operator state home at launch; detached workers sanitize the environment.
  const home = config.stateHome ?? path.resolve(expandHome(process.env.CODEXPRO_HOME || path.join(os.homedir(), ".codexpro")));
  return [config.codexDir, config.operationDir, config.checkpointDir, config.activityDir,
    config.projectTrustDir, ...(ownGoalWorktree ? [] : [config.goalDir]), config.jobDir, config.batchDir,
    ...["profiles", "runtime", "secrets", "hooks", "bin", "user-preferences.json"].map(name => path.join(home, name))].map(dir => path.resolve(dir));
}

function isProtectedRuntimePath(config: CodexProConfig, target: string, canonical = false, ownGoalWorktree = false): boolean {
  return protectedRuntimePaths(config, ownGoalWorktree).some(dir => {
    if (isSubpath(target, dir)) return true;
    const real = canonical ? maybeRealpath(dir) : undefined;
    return real !== undefined && isSubpath(target, real);
  });
}

// Treat a policy-bearing directory as its own workspace boundary. Broad host
// scope never grants authority to discard a parent's policy by opening a child.
function crossesPolicyBoundary(root: string, target: string, includeRoot = false): boolean {
  let current = target;
  while (isSubpath(current, root) && (includeRoot || path.relative(current, root) !== "")) {
    try { fs.lstatSync(path.join(current, WORKSPACE_POLICY_FILE)); return true; }
    catch (error) {
      if (!["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return true;
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return false;
}

export class WorkspaceManager {
  private readonly workspaces = new Map<string, Workspace>();
  private selectedWorkspaceId?: string;

  constructor(
    private readonly config: CodexProConfig,
    private readonly registry = new WorkspaceRegistry(),
    private readonly onOpen?: (workspace: Workspace) => void
  ) {}

  defaultWorkspace(): Workspace {
    const existing = [...this.workspaces.values()].find((workspace) => workspace.root === this.config.defaultRoot);
    if (existing) {
      this.validateKnownWorkspace(existing);
      return existing;
    }
    return this.openWorkspace(this.config.defaultRoot, { select: false });
  }

  selectDefaultWorkspace(): Workspace {
    const workspace = this.defaultWorkspace();
    this.selectedWorkspaceId = workspace.id;
    return workspace;
  }

  private assertAllowedRoot(realRoot: string): void {
    const allowed = this.config.allowedRoots.some(allowedRoot => this.config.accessProfile === "full"
      ? path.relative(allowedRoot, realRoot) === ""
      : isSubpath(realRoot, allowedRoot));
    if (!allowed && this.config.accessProfile === "full") throw new CodexProError("Full access requires an explicitly configured workspace root. Read subdirectories through the existing workspace; additional projects must be authorized locally.");
    if (!allowed) throw new CodexProError(`Workspace root is outside allowed roots: ${realRoot}\nAllowed roots:\n${this.config.allowedRoots.map((r) => `- ${r}`).join("\n")}`);
    if (hasExpandedNativeAccess(this.config.accessProfile) && isProtectedRuntimePath(this.config, realRoot, true)) {
      throw new CodexProError("Protected runtime state cannot be selected as a workspace root.");
    }
    if (this.config.accessProfile === "unrestricted") {
      const volume = path.parse(realRoot).root;
      const scopeGuard = new PathGuard(this.config);
      if (scopeGuard.isBlockedRelativePath(displayPath(realRoot, volume)) ||
          this.config.allowedRoots.some(scope => isSubpath(realRoot, scope) && scopeGuard.isBlockedRelativePath(displayPath(realRoot, scope)))) {
        throw new CodexProError("Protected directory cannot be selected as a host workspace.");
      }
      if (path.relative(volume, realRoot) !== "" && crossesPolicyBoundary(volume, path.dirname(realRoot), true)) {
        throw new CodexProError("Select the governing policy workspace rather than a descendant.");
      }
    }
  }

  private validateKnownWorkspace(workspace: Workspace): void {
    this.assertAllowedRoot(workspace.root);
    if (hasExpandedNativeAccess(this.config.accessProfile)) {
      const real = maybeRealpath(workspace.root);
      if (!real || path.relative(real, workspace.root) !== "" || !fs.statSync(real).isDirectory()) {
        throw new CodexProError("Workspace root identity is no longer valid. Reopen an authorized workspace.");
      }
    }
  }

  openWorkspace(rootInput?: string, options: { select?: boolean } = {}): Workspace {
    const requested = rootInput?.trim() ? expandHome(rootInput.trim()) : this.config.defaultRoot;
    const resolved = path.resolve(requested);
    if (!fs.existsSync(resolved)) {
      throw new CodexProError(`Workspace root does not exist: ${resolved}`);
    }
    const stat = fs.statSync(resolved);
    if (!stat.isDirectory()) {
      throw new CodexProError(`Workspace root is not a directory: ${resolved}`);
    }
    const realRoot = fs.realpathSync.native(resolved);
    this.assertAllowedRoot(realRoot);

    const existing = this.registry.findByRoot(realRoot);
    if (existing) {
      this.onOpen?.(existing);
      this.workspaces.set(existing.id, existing);
      if (options.select !== false) this.selectedWorkspaceId = existing.id;
      return existing;
    }

    const id = workspaceIdForRoot(realRoot);
    const candidate = { id, root: realRoot, openedAt: new Date().toISOString() };
    this.onOpen?.(candidate);
    const workspace = this.registry.register(candidate);
    this.workspaces.set(id, workspace);
    if (options.select !== false) this.selectedWorkspaceId = id;
    return workspace;
  }

  getWorkspace(id?: string): Workspace {
    if (!id) {
      if (this.selectedWorkspaceId) {
        const selected = this.workspaces.get(this.selectedWorkspaceId);
        if (selected) {
          this.validateKnownWorkspace(selected);
          return selected;
        }
      }
      return this.selectDefaultWorkspace();
    }
    const workspace = this.workspaces.get(id) ?? this.registry.get(id);
    if (workspace) {
      this.validateKnownWorkspace(workspace);
      if (!this.workspaces.has(id)) this.onOpen?.(workspace);
      this.workspaces.set(id, workspace);
    }
    if (!workspace) {
      const configuredRoot = this.config.allowedRoots.find((allowedRoot) => workspaceIdForRoot(allowedRoot) === id);
      if (configuredRoot) return this.openWorkspace(configuredRoot, { select: false });
    }
    if (!workspace) {
      throw new CodexProError(`Unknown workspace_id: ${id}. Call open_workspace first.`);
    }
    return workspace;
  }

  listWorkspaces(): Workspace[] {
    return [...this.workspaces.values()];
  }

  currentWorkspaceId(): string {
    return this.getWorkspace().id;
  }
}

export class PathGuard {
  private blockedPatternKey = "";
  private blockedPatterns: Array<{ full: Minimatch; basename: Minimatch }> = [];
  constructor(
    private readonly config: CodexProConfig,
    private readonly configForWorkspace?: (workspace: Workspace) => CodexProConfig,
    // Only the internal detached Goal executor may supply its verified, exact worktree.
    private readonly ownedGoalIsolationRoot?: string
  ) {}

  private isProtectedRuntimePath(config: CodexProConfig, workspace: Workspace, target: string, canonical = false): boolean {
    const owned = this.ownedGoalIsolationRoot !== undefined && path.relative(workspace.root, this.ownedGoalIsolationRoot) === "" && isSubpath(target, this.ownedGoalIsolationRoot);
    return isProtectedRuntimePath(config, target, canonical, owned);
  }

  private effectiveConfig(workspace?: Workspace): CodexProConfig {
    return workspace && this.configForWorkspace ? this.configForWorkspace(workspace) : this.config;
  }

  isBlockedRelativePath(relPath: string, workspace?: Workspace): boolean {
    const rel = normalizeRelPath(relPath).replace(/^\.\//, "");
    if (!rel || rel === ".") return false;
    const nocase = process.platform === "win32";
    const effective = this.effectiveConfig(workspace);
    const relativeCandidates = [rel];
    if (workspace && effective.accessProfile === "unrestricted") {
      const target = path.resolve(workspace.root, rel);
      for (const scope of this.config.allowedRoots) {
        if (isSubpath(target, scope)) relativeCandidates.push(displayPath(target, scope));
      }
    }
    const matchPaths = [...new Set(nocase ? relativeCandidates.flatMap(candidate => [candidate, candidate.split("/").map(segment => segment.split(":", 1)[0]).join("/")]) : relativeCandidates)];
    if (workspace && hasExpandedNativeAccess(effective.accessProfile)) {
      const target = path.resolve(workspace.root, rel);
      // Custom runtime directories must not become readable just because Full exposes
      // the generated directory containing them. The canonical target is checked again
      // by resolve(), including for an in-workspace symlink alias.
      if (this.isProtectedRuntimePath(effective, workspace, target)) return true;
      if (effective.accessProfile === "unrestricted" && crossesPolicyBoundary(workspace.root,target)) return true;
    }
    const globs = effective.blockedGlobs;
    const key = JSON.stringify(globs);
    if (key !== this.blockedPatternKey) {
      this.blockedPatterns = globs.map(glob => ({
        full: new Minimatch(glob, { dot: true, nocase, matchBase: false }),
        basename: new Minimatch(glob, { dot: true, nocase, matchBase: true })
      }));
      this.blockedPatternKey = key;
    }
    // A blocked directory is blocked as a whole, including its descendants.
    return matchPaths.some(candidate => {
      const components = candidate.split("/");
      let prefix = "";
      for (const component of components) {
        prefix = prefix ? prefix + "/" + component : component;
        if (this.blockedPatterns.some(({ full, basename }) => full.match(prefix) || basename.match(component))) return true;
      }
      return false;
    });
  }

  assertNotBlocked(relPath: string, workspace?: Workspace): void {
    if (this.isBlockedRelativePath(relPath, workspace)) {
      throw new CodexProError(`Path is blocked by safety rules: ${relPath}`);
    }
  }

  // Preserve ordinary in-place edits only when every inode alias is accounted
  // for in the same canonical directory and passes the workspace policy.
  private assertVerifiedHardlinks(workspace: Workspace, absPath: string, inputPath: string): void {
    const denied = () => new CodexProError(`Refusing access through an unverified or blocked hardlink alias: ${inputPath}`);
    try {
      const target = fs.realpathSync.native(absPath);
      const initial = fs.lstatSync(target, { bigint: true });
      const parent = path.dirname(target);
      if (!initial.isFile() || initial.ino === 0n || !isSubpath(parent, workspace.root)) throw denied();
      const deadline = performance.now() + 1000;
      const dir = fs.opendirSync(parent);
      let seen = 0;
      let matched = 0n;
      try {
        for (let entry = dir.readSync(); entry; entry = dir.readSync()) {
          if (++seen > 4096 || performance.now() > deadline) throw denied();
          if (!entry.isFile()) continue;
          const alias = path.join(parent, entry.name);
          const info = fs.lstatSync(alias, { bigint: true });
          if (!info.isFile() || info.dev !== initial.dev || info.ino !== initial.ino || info.birthtimeNs !== initial.birthtimeNs) continue;
          if (info.nlink !== initial.nlink || this.isBlockedRelativePath(displayPath(alias, workspace.root), workspace) ||
              (process.platform === "win32" && unsafeWindowsPathComponent(entry.name))) throw denied();
          matched++;
          if (matched === initial.nlink) break;
        }
      } finally {
        dir.closeSync();
      }
      const final = fs.lstatSync(absPath, { bigint: true });
      if (matched !== initial.nlink || !final.isFile() || final.dev !== initial.dev ||
          final.ino !== initial.ino || final.birthtimeNs !== initial.birthtimeNs || final.nlink !== initial.nlink) throw denied();
    } catch {
      throw denied();
    }
  }

  resolve(workspace: Workspace, inputPath = ".", options: { forWrite?: boolean } = {}): { absPath: string; relPath: string } {
    const expanded = expandHome(inputPath || ".");
    const candidate = path.isAbsolute(expanded) ? expanded : path.join(workspace.root, expanded);
    let absPath = path.resolve(candidate);
    let relPath = displayPath(absPath, workspace.root);
    if (process.platform === "win32" && relPath.split("/").some(segment =>
      segment !== "." && segment !== ".." && unsafeWindowsPathComponent(segment))) {
      throw new CodexProError(`Path is blocked by safety rules (unsafe Windows path component or alias): ${inputPath}`);
    }
    const realTarget = maybeRealpath(absPath);

    if (!isSubpath(absPath, workspace.root)) {
      if (realTarget && isSubpath(realTarget, workspace.root)) {
        absPath = realTarget;
        relPath = displayPath(realTarget, workspace.root);
      } else if (options.forWrite) {
        const parent = closestExistingParent(path.dirname(absPath));
        const realParent = maybeRealpath(parent);
        if (!realParent || !isSubpath(realParent, workspace.root)) {
          throw new CodexProError(`Path escapes workspace root: ${inputPath}`);
        }
        absPath = path.resolve(realParent, path.relative(parent, absPath));
        relPath = displayPath(absPath, workspace.root);
      } else {
        throw new CodexProError(`Path escapes workspace root: ${inputPath}`);
      }
    }

    this.assertNotBlocked(relPath, workspace);
    const effective = this.effectiveConfig(workspace);
    if (hasExpandedNativeAccess(effective.accessProfile) && (this.isProtectedRuntimePath(effective, workspace, absPath, true) ||
      (realTarget && this.isProtectedRuntimePath(effective, workspace, realTarget, true)))) {
      throw new CodexProError(`Path is blocked by safety rules (protected runtime state): ${inputPath}`);
    }

    if (realTarget) {
      if (!isSubpath(realTarget, workspace.root)) {
        throw new CodexProError(`Path resolves outside workspace root through a symlink: ${inputPath}`);
      }
      const realRel = displayPath(realTarget, workspace.root);
      this.assertNotBlocked(realRel, workspace);
      if (!options.forWrite && hasExpandedNativeAccess(effective.accessProfile)) {
        const info = fs.lstatSync(realTarget);
        if (!info.isDirectory() && !info.isFile()) throw new CodexProError(`Refusing non-regular filesystem entry: ${inputPath}`);
        if (info.isFile() && info.nlink > 1) this.assertVerifiedHardlinks(workspace, realTarget, inputPath);
      }
    }

    if (options.forWrite) {
      try {
        const info = fs.lstatSync(absPath);
        if (info.isSymbolicLink()) {
          throw new CodexProError(`Refusing to write through a symlink: ${inputPath}`);
        }
        if (info.isFile() && info.nlink > 1) {
          this.assertVerifiedHardlinks(workspace, absPath, inputPath);
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      const parent = closestExistingParent(path.dirname(absPath));
      const realParent = maybeRealpath(parent);
      if (!realParent) throw new CodexProError(`Unable to verify write parent: ${inputPath}`);
      if (!isSubpath(realParent, workspace.root)) {
        throw new CodexProError(`Write path resolves through a parent outside the workspace: ${inputPath}`);
      }
      if (realParent) {
        const realParentRel = displayPath(realParent, workspace.root);
        this.assertNotBlocked(realParentRel, workspace);
        if (hasExpandedNativeAccess(effective.accessProfile) && this.isProtectedRuntimePath(effective, workspace, realParent, true)) {
          throw new CodexProError(`Write path resolves through protected runtime state: ${inputPath}`);
        }
      }
    }

    return { absPath, relPath };
  }

  async assertTextFile(absPath: string, maxBytes: number): Promise<void> {
    const stat = await fsp.stat(absPath);
    if (!stat.isFile()) {
      throw new CodexProError(`Not a file: ${absPath}`);
    }
    if (stat.size > maxBytes) {
      throw new CodexProError(`File is too large (${stat.size} bytes). Limit: ${maxBytes} bytes.`);
    }
    if (stat.size === 0) return;
    const handle = await fsp.open(absPath, "r");
    try {
      const sample = Buffer.alloc(Math.min(64 * 1024, stat.size));
      let offset = 0;
      while (offset < stat.size) {
        const { bytesRead } = await handle.read(sample, 0, sample.length, offset);
        if (bytesRead === 0) break;
        if (sample.subarray(0, bytesRead).includes(0)) {
          throw new CodexProError("Refusing to read binary file.");
        }
        offset += bytesRead;
      }
    } finally {
      await handle.close();
    }
  }
}

export function userHome(): string {
  return os.homedir();
}

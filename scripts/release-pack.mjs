import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { CODEXPRO_PACKAGE, assertCodexProReleaseEnvironment } from "./release-guard.mjs";

const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const npmCliCandidate = process.env.npm_execpath ||
  (process.platform === "win32" ? join(dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js") : undefined);
const npmCli = npmCliCandidate && existsSync(npmCliCandidate) ? npmCliCandidate : undefined;

function fail(message) {
  throw new Error(message);
}

try {
  const release = assertCodexProReleaseEnvironment();
  const metadata = spawnSync(process.execPath, [join(release.root, "scripts", "write-build-metadata.mjs")], {
    cwd: release.root,
    encoding: "utf8",
    env: { ...process.env, INIT_CWD: release.root }
  });
  if (metadata.error || metadata.status !== 0) fail(`Could not generate build metadata: ${(metadata.stderr || metadata.stdout || metadata.error?.message || "unknown error").trim()}`);
  const packArgs = ["pack", "--dry-run", "--ignore-scripts", "--json"];
  const packed = spawnSync(npmCli ? process.execPath : npm, npmCli ? [npmCli, ...packArgs] : packArgs, {
    cwd: release.root,
    encoding: "utf8",
    env: { ...process.env, INIT_CWD: release.root }
  });

  if (packed.error) fail(`npm pack could not start: ${packed.error.message}`);
  if (packed.status !== 0) fail(`npm pack failed: ${(packed.stderr || packed.stdout).trim()}`);

  let packages;
  try {
    packages = JSON.parse(packed.stdout);
  } catch {
    fail("npm pack did not return a JSON package manifest.");
  }
  const tarball = Array.isArray(packages) ? packages[0] : null;
  if (!tarball || tarball.name !== CODEXPRO_PACKAGE || tarball.version !== release.version) {
    fail(`Expected ${CODEXPRO_PACKAGE}@${release.version}; npm pack selected ${tarball?.name ?? "(missing)"}@${tarball?.version ?? "(missing)"}.`);
  }
  if (tarball.filename !== `${CODEXPRO_PACKAGE}-${release.version}.tgz`) {
    fail(`Unexpected tarball filename: ${tarball.filename ?? "(missing)"}.`);
  }
  const packedFiles = (tarball.files ?? []).map((entry) => String(entry.path ?? "").replaceAll("\\", "/"));
  const requiredRuntimeFiles = ["dist/stdio.js", "dist/http.js", "scripts/codexpro.mjs", "scripts/local-project-settings.mjs", "scripts/settings-storage.mjs", "README.md", "LICENSE",
    "docs/activity-log.md", "docs/checkpoints.md", "docs/goals.md", "docs/hooks.md", "docs/workspace-policy.md", "docs/testing-labs.md", "docs/usage-workflows.md"];
  const missingRuntimeFiles = requiredRuntimeFiles.filter((file) => !packedFiles.includes(file));
  if (missingRuntimeFiles.length) {
    fail(`Runtime files are missing from the tarball: ${missingRuntimeFiles.join(", ")}.`);
  }
  const forbiddenInternal = packedFiles.filter((file) => {
    const lower = file.toLowerCase();
    return (
      lower === "agents.md" ||
      lower.startsWith("docs/agentic/") ||
      lower.startsWith("docs/superpowers/") ||
      lower.startsWith(".ai-bridge/") ||
      lower === ".env" ||
      lower.startsWith(".env.") ||
      lower.includes("/.env") ||
      lower.startsWith("profiles/") ||
      lower.startsWith("runtime/")
    );
  });
  if (forbiddenInternal.length) {
    fail(`Private or planning files entered the public tarball: ${forbiddenInternal.join(", ")}.`);
  }

  console.log(JSON.stringify({
    name: tarball.name,
    version: tarball.version,
    filename: tarball.filename,
    size: tarball.size,
    unpackedSize: tarball.unpackedSize
  }, null, 2));
} catch (error) {
  console.error(`[release pack] ${error.message}`);
  process.exitCode = 1;
}

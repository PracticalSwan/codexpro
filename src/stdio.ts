#!/usr/bin/env node
import { createStdioTransportCompat } from "./mcpCompat.js";
import { loadConfig } from "./config.js";
import { createCodexProServer } from "./server.js";
import { CODEXPRO_VERSION } from "./packageIdentity.js";
import { assertNoPackageUpdate } from "./updateGuard.js";

function printHelp(): void {
  console.log(`CodexPro MCP stdio server

Usage:
  codexpro-mcp --root /path/to/repo [--allow-root /path]
  codexpro-mcp --version
  codexpro-mcp --help

Most users should run: codexpro start`);
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.includes("--version") || argv.includes("-v") || argv[0] === "version") {
    console.log(CODEXPRO_VERSION);
    return;
  }
  if (argv.includes("--help") || argv[0] === "help") {
    printHelp();
    return;
  }

  assertNoPackageUpdate();
  process.env.CODEXPRO_ALLOW_NO_HTTP_TOKEN ??= "1";
  const config = loadConfig();
  const server = createCodexProServer(config);
  const transport = createStdioTransportCompat();
  await server.connect(transport);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exit(1);
});

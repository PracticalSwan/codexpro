# Alternative HTTP transports

Use [OpenAI Secure MCP Tunnel](GETTING_STARTED.md) by default. It does not require a public URL or inbound networking. This reference covers alternatives for clients that need a Server URL, including local development and explicitly authorized public HTTPS connections. For the current public preview, the recommended qualified host connection is OpenAI Secure MCP Tunnel on Windows. The alternative public providers below have not undergone independent live ChatGPT onboarding and recovery qualification; they are documented compatibility options, not equally validated or recommended public deployment paths.

The local launcher normally binds to `127.0.0.1:8787`. A public tunnel forwards HTTPS to this local server; it does not move the workspace or execution to the provider. The MCP endpoint is `/mcp`, using [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports). Browser/status pages and `/healthz` are not MCP tool endpoints. Keep the local listener on loopback and use a distinct port for each authorized instance.

| Transport | Address | Provider setup | Recommended use |
| --- | --- | --- | --- |
| OpenAI | Tunnel ID; no public local URL | Workspace association, official client and runtime key | Private ChatGPT access (default) |
| ngrok | Assigned stable dev domain | ngrok account, installed authenticated agent | Personal stable HTTPS connection |
| Cloudflare quick | Temporary URL; changes on restart | cloudflared | Short-lived testing |
| Cloudflare named | Configured custom hostname | Account, DNS routing, tunnel credentials/config | Managed stable HTTPS connection |
| Tailscale Funnel | Configured public Funnel hostname | Tailnet, MagicDNS, HTTPS and Funnel authorization | Public HTTPS on an existing tailnet |
| Local-only | Loopback endpoint | Local MCP client | Development and inspection |

All public URL modes require a running local process and expose a network-reachable endpoint. Keep bearer auth enabled and grant only the necessary tools. A stable hostname is not a stable token, permission set or process.

## Authentication

Keep bearer authentication enabled. For a stable URL, create a strong token once and store it in a protected local file outside the workspace. On POSIX, for example:

```bash
mkdir -p ~/.codexpro
(umask 077; set -o noclobber; openssl rand -hex 32 > ~/.codexpro/http-token)
```

Do not overwrite an existing token. On Windows, protect the file with equivalent user-only permissions.

Use the printed Server URL in the client's connection settings. Prefer bearer-header authentication where supported:

| Client configuration | Value |
| --- | --- |
| Endpoint | `https://your-host.example.com/mcp` |
| Header | `Authorization: Bearer <local-token>` |
| Compatibility URL | `https://your-host.example.com/mcp?codexpro_token=<local-token>` |

The placeholders are illustrative; use the actual launcher output privately. The launcher generates a token when none is provided for tunnel mode. For a stable reconnectable URL use the same protected token file deliberately. CodexPro requires at least 24 UTF-8 bytes for a configured HTTP token.

If the personal custom-plugin UI does not support headers, the private query-token URL works with the client's None authentication selection because the server itself validates the query token. This is not an unauthenticated endpoint. Query tokens can leak through browser history, logs, screenshots or clipboard; use headers when possible and rotate if exposed. Do not use this compatibility mechanism for shared production access.

Set `CODEXPRO_MCP_ALLOW_QUERY_TOKEN=0` in the server environment when your MCP client supports bearer headers. The default is `1` (compatibility); only `0` or `1` is accepted. This disables both MCP query-token aliases, not the local setup/status/admin URL flow. Reconnect using the bearer header after the next server start.

MCP requests carrying an Origin header must match an exact allowed HTTP(S) origin. Local HTTP origins (`localhost`, `127.0.0.1`, `[::1]`) on the configured listener port are allowed automatically. For other trusted browser clients, set `CODEXPRO_MCP_ALLOWED_ORIGINS` to comma-separated canonical origins, such as `https://trusted.example`, without paths, credentials, wildcards, queries or fragments. Non-browser clients that omit Origin retain the normal authentication flow.

Keep provider credentials separate from the MCP bearer token. `--token-file` supplies the MCP token; a Cloudflare tunnel token or ngrok agent credential only authorizes that provider's connection. See [Security](SECURITY.md).

## ngrok

Install and authenticate ngrok using its [official setup guide](https://ngrok.com/docs/start). Choose a dev domain assigned to your account; see [ngrok domains](https://ngrok.com/docs/domains). Use the actual assigned hostname, not a made-up domain or another account's hostname.

From the project, launch:

```bash
codexpro ngrok --hostname your-domain.ngrok-free.dev --token-file ~/.codexpro/http-token
```

The launcher starts the ngrok HTTP agent against the local server with the requested public URL. If your executable is not on PATH, supply `--ngrok /path/to/ngrok`; use `--ngrok-config /path/to/ngrok.yml` for a specific agent configuration. If the provider refuses the domain, check its account ownership, authorization and active endpoint bindings. Do not expose a second instance using the same occupied endpoint.

## Cloudflare quick

```bash
codexpro install-cloudflared
codexpro start --tunnel cloudflare
```

Use the printed private connector URL after each restart. Quick tunnels are intended for development and have no permanent hostname or availability guarantee; consult the [Cloudflare Quick Tunnel guide](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/) for provider limits. If cloudflared already exists, use it through PATH or `--cloudflared /path/to/cloudflared`. The built-in installer verifies the selected binary checksum; do not substitute an unverified download.

## Cloudflare named

Add your domain to Cloudflare, preserve existing DNS/email records, and create a named tunnel and DNS route using the [Cloudflare guide](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/).

```bash
cloudflared tunnel login
cloudflared tunnel create codexpro-local
cloudflared tunnel route dns codexpro-local local.example.com
codexpro stable --hostname local.example.com --tunnel-name codexpro-local --token-file ~/.codexpro/http-token
```

Use the installed `cloudflared` executable or the verified binary under `~/.codexpro/bin`. The DNS route should point the chosen hostname to the intended tunnel, not directly to the developer machine. Preserve unrelated DNS records.

For a locally managed tunnel, the commands above use existing local tunnel credentials and forward to the selected local HTTP port. For an explicit ingress configuration, create the provider configuration outside the project with the appropriate tunnel UUID and credentials file:

```yaml
tunnel: YOUR_TUNNEL_UUID
credentials-file: /absolute/path/to/tunnel-credentials.json
ingress:
  - hostname: local.example.com
    service: http://127.0.0.1:8787
  - service: http_status:404
```

Replace the placeholders with provider-issued values. Start with `codexpro start --tunnel cloudflare-named --hostname local.example.com --tunnel-name codexpro-local --cloudflare-config /path/to/config.yml --token-file ~/.codexpro/http-token`. The ingress service must match the actual CodexPro host and port. See [locally managed tunnel configuration](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/local-management/configuration-file/).

For a dashboard-managed tunnel, configure the public hostname and origin service at the provider, save the provider tunnel token in a separate protected file, and use `--cloudflare-token-file /path/to/tunnel-token` rather than a raw token on the command line. The Cloudflare token authenticates the tunnel; the CodexPro bearer token protects the MCP endpoint. Verify the named tunnel is actually routed before changing a saved connection.

## Tailscale and local access

Install and sign in to Tailscale on the host, enable MagicDNS and HTTPS certificates, and confirm the tailnet policy permits Funnel for the device. Follow [Tailscale Funnel documentation](https://tailscale.com/docs/features/tailscale-funnel). Funnel is public HTTPS, unlike private tailnet-only Serve access. Use the actual Funnel hostname and supported HTTPS port, then run:

```bash
codexpro tailscale --hostname your-device.your-tailnet.ts.net --token-file ~/.codexpro/http-token
```

The launcher invokes the foreground Funnel process for the local origin; it checks the public health endpoint before printing connection details. If the hostname or HTTPS port is invalid, verify the provider's current configuration. Do not change tailnet access rules or disable other Funnel services merely to diagnose a failed launch.

For a local HTTP client, use `codexpro start --tunnel none`. Connect to `http://127.0.0.1:8787/mcp` with the configured bearer credential. This loopback URL is not reachable from a cloud-hosted ChatGPT client. Although local-only unauthenticated mode exists, keep authentication enabled for normal operation and never expose an unauthenticated endpoint publicly.

## Verify and troubleshoot

1. Run `codexpro doctor` before starting and `codexpro status` to confirm the intended runtime and port.
2. Confirm that the provider agent is running and the public hostname maps to that local origin. The launcher checks the authenticated public `/healthz` endpoint.
3. For a header-capable local MCP client, use the actual endpoint, bearer header and normal MCP initialization/tool discovery. [MCP Inspector](https://github.com/modelcontextprotocol/inspector) can be used in a trusted local environment to diagnose the protocol layer. Do not paste tokens into shared inspector links or public logs.
4. Use `codexpro connection-test --root /path/to/repo` for a separate read-only connection diagnostic when no conflicting runtime is running. Choose the intended transport explicitly or through the saved profile. No write or shell tools are exposed.
5. Verify `server_config` and a bounded workspace read from the connected client before enabling advanced capabilities.

| Symptom | Likely boundary to inspect |
| --- | --- |
| Local health fails | Local server not running, wrong port or missing/incorrect bearer token |
| Public hostname fails to resolve | DNS or provider routing/endpoint configuration |
| Public 502/503 | Tunnel or origin unavailable; inspect provider and local status |
| HTTP 401 | Missing or incorrect CodexPro bearer credential |
| HTTP 429 | Authentication rate limit or provider limit; stop repeated attempts and diagnose |
| 2xx health but MCP discovery fails | Wrong endpoint, client protocol/session handling or client configuration |
| Public URL worked before restart | Temporary hostname or generated token changed |
| Multiple instances conflict | Occupied local port, public hostname or tunnel identity |

For stable connections, save the intended provider options using `codexpro settings`; changes apply on the next manual start. On stop, use the verified workspace-owned runtime rather than terminating unrelated provider processes. Keep existing connection details private, and review the [security policy](SECURITY.md) before enabling any public mode.

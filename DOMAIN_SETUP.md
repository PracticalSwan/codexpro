# Alternative HTTP transports

Use [OpenAI Secure MCP Tunnel](GETTING_STARTED.md) by default. The following options are for clients that need a Server URL.

| Transport | Address |
| --- | --- |
| ngrok | Assigned stable dev domain |
| Cloudflare quick | Temporary URL; changes on restart |
| Cloudflare named | Configured custom hostname |
| Tailscale Funnel | Configured public Funnel hostname |
| Local-only | Local MCP client |

## Authentication

Keep bearer authentication enabled. For a stable URL, create a strong token once and store it in a protected local file outside the workspace. On POSIX, for example:

```bash
mkdir -p ~/.codexpro
(umask 077; set -o noclobber; openssl rand -hex 32 > ~/.codexpro/http-token)
```

Do not overwrite an existing token. On Windows, protect the file with equivalent user-only permissions.

Use the printed Server URL in the client's connection settings. Prefer bearer-header authentication where supported; the query-token compatibility URL is private and must never be shared. See [Security](SECURITY.md).

## ngrok

Install and authenticate ngrok using its [official setup guide](https://ngrok.com/docs/). Find your assigned hostname, then run from the project:

```bash
codexpro ngrok --hostname your-domain.ngrok-free.dev --token-file ~/.codexpro/http-token
```

## Cloudflare quick

```bash
codexpro install-cloudflared
codexpro start --tunnel cloudflare
```

Copy the new connector URL after each restart.

## Cloudflare named

Add your domain to Cloudflare, preserve existing DNS/email records, and create a named tunnel and DNS route using the [Cloudflare guide](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/).

```bash
cloudflared tunnel login
cloudflared tunnel create codexpro-local
cloudflared tunnel route dns codexpro-local local.example.com
codexpro stable --hostname local.example.com --tunnel-name codexpro-local --token-file ~/.codexpro/http-token
```

Use the installed `cloudflared` executable or the verified binary under `~/.codexpro/bin`. For a dashboard-managed tunnel, store its tunnel token in a separate protected file and pass `--cloudflare-token-file` instead of `--tunnel-name`. The Cloudflare token authenticates the tunnel; the CodexPro bearer token protects the MCP endpoint.

## Tailscale and local access

Configure [Tailscale Funnel](https://tailscale.com/kb/1223/funnel), then run:

```bash
codexpro tailscale --hostname your-device.your-tailnet.ts.net --token-file ~/.codexpro/http-token
```

For a local HTTP client, use `codexpro start --tunnel none`. Do not expose a local unauthenticated endpoint publicly.

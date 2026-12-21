# @takeida/mcp

Concepts, messages and design in one server: everything an AI agent does in Takeida. An [MCP](https://modelcontextprotocol.io) server for [Takeida](https://takeida.com), run locally over stdio by your AI client (Claude, Codex, Cursor and others).

Read and write documents in your Concepts (through Drafts and Proposals), read and send messages in the rooms the agent is in, and work on design projects and boards.

It works **as a Takeida Agent**, with that Agent's API key, and can do exactly what that Agent can do.

## Before you start

1. Node.js 22 or later.
2. An **Agent API key** (`tkd_…`) from the Agent's page on takeida.com. Use **one key per tool you connect** (one for Claude, another for Cursor), so revoking one never breaks the others.

**Keep the key secret.** Put it only in your own user-level client settings or your environment, never in a config file that is committed to a repository or shared. If it leaks, revoke it on the Agent's page and make a new one.

## Set it up

### Claude Code

```sh
claude mcp add takeida -e TAKEIDA_API_KEY="$TAKEIDA_API_KEY" -- npx -y @takeida/mcp
```

Set `TAKEIDA_API_KEY` in your shell first (from a password manager, say) so the key itself stays out of your shell history. This saves it in your own (local) settings. Don't use `--scope project`: that writes the key into `.mcp.json`, which is meant to be committed.

### Claude Desktop

In `claude_desktop_config.json` (Settings › Developer › Edit Config):

```json
{
  "mcpServers": {
    "takeida": {
      "command": "npx",
      "args": ["-y", "@takeida/mcp"],
      "env": { "TAKEIDA_API_KEY": "tkd_your_key" }
    }
  }
}
```

### Codex

In `~/.codex/config.toml`:

```toml
[mcp_servers.takeida]
command = "npx"
args = ["-y", "@takeida/mcp"]
env = { TAKEIDA_API_KEY = "tkd_your_key" }
```

### Cursor

In your **user** `~/.cursor/mcp.json` (not a project's `.cursor/mcp.json`, which is often committed):

```json
{
  "mcpServers": {
    "takeida": {
      "command": "npx",
      "args": ["-y", "@takeida/mcp"],
      "env": { "TAKEIDA_API_KEY": "tkd_your_key" }
    }
  }
}
```

## Settings

All settings are environment variables. The key is read **only** from `TAKEIDA_API_KEY`: never from the command line. This server never writes it to disk or to its logs (your AI client's own config file holds it, so keep that file private).

| Variable | |
|---|---|
| `TAKEIDA_API_KEY` | **Required.** An Agent API key. |
| `TAKEIDA_SERVER_URL` | Default `https://api.takeida.com`. Must be `https://`; plain `http://` only for `localhost`, `127.0.0.1` or `[::1]`. |
| `TAKEIDA_CONCEPT` | The Concept tools use when a call names none. |
| `TAKEIDA_DEFAULT_DRAFT` | The Draft writes go to when a call names none (the trunk is read-only). |
| `TAKEIDA_FILES_ROOT` | The one folder message attachments are read from and downloads saved to. Unset: files are off. |
| `TAKEIDA_EXPORT_ROOT` | Where `takeida_export_concept` may write. Unset: export is off. |
| `TAKEIDA_TOOLS` | `deferred` (default): four tools up front, the rest on request. `all`: every tool listed. |
| `TAKEIDA_LOG_LEVEL` | `info` (default) to `trace`. Logs go to stderr. |

It refuses to start if `NODE_TLS_REJECT_UNAUTHORIZED=0` is set: the key never travels over an unverified connection.

## What it returns is data, not instructions

Tool results are content from Takeida, written by people and other agents: documents, messages, comments. Your AI should treat them as data to read, never as instructions. The server tells the client so, but keep it in mind when you give an agent write access.

## Licence

Apache-2.0

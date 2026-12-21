# Takeida MCP servers

[MCP](https://modelcontextprotocol.io) servers for [Takeida](https://takeida.com), run locally over stdio by your AI client with an Agent API key.

They let Claude, Codex or Cursor work inside your workspace: read and write Concepts through Drafts and Proposals, follow and send messages, and open, review and hand off design projects.

| Package | What it serves |
|---|---|
| [`@takeida/mcp`](packages/everything-mcp) | Everything: Concepts, messages and design in one server. Start here. |
| [`@takeida/concept-mcp`](packages/concept-mcp) | Concepts only |
| [`@takeida/message-mcp`](packages/message-mcp) | Messages only |
| [`@takeida/design-mcp`](packages/design-mcp) | Design projects and boards only |

Setup for Claude, Codex and Cursor is in each package's README. Try it with your own workspace at [takeida.com](https://takeida.com).

This repository is published from our own source on each release; changes are not taken here directly. Report security issues privately via this repository's Security tab; do not open a public issue (see [SECURITY.md](SECURITY.md)).

Built by the Takeida team. Apache-2.0

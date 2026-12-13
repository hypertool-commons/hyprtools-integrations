# Hyprtools.app

<img src="plugins/hyprtools/assets/logo.png" alt="Hyprtools.app" width="84">

Connect your agent to your cloud Studio projects. Use it to inspect a canvas, build interactive visuals, review a recording or export an artifact. Studio can open the project in the cloud even when your editor is closed.

**MCP server:** `https://mcp.hypertool.app/mcp` (Streamable HTTP with OAuth). The service and account screens use the Hypertool domain. [Setup guide](https://hypertool.app/integrations/mcp) · [Privacy](https://hypertool.app/privacy) · [Report an integration issue](https://github.com/hypertool-commons/hyprtools-integrations/issues)

## ChatGPT and Claude Desktop

In ChatGPT, use **Add custom MCP server** if your workspace permits developer-mode connectors. In Claude, use **Add custom connector**. Use `Hyprtools.app` as the display name and the MCP URL above. Complete OAuth in the account that owns the projects. These are manual installation steps, not a claim of listing in a curated store.

## Claude Code

```sh
claude plugin marketplace add hypertool-commons/hyprtools-integrations
claude plugin install hyprtools@hyprtools
```

Alternatively, add just the server: `claude mcp add --transport http hyprtools https://mcp.hypertool.app/mcp`. Use `/mcp` to authorize it.

## Codex CLI and desktop

```sh
codex plugin marketplace add hypertool-commons/hyprtools-integrations
codex plugin add hyprtools@hyprtools
```

Alternatively, add the server directly:

```sh
codex mcp add hyprtools --url https://mcp.hypertool.app/mcp
codex mcp login hyprtools
```

## Pi

```sh
pi install git:github.com/hypertool-commons/hyprtools-integrations
```

Use `/skill:hyprtools` in a new Pi session. The skill uses existing MCP tools or runs MCPorter through the shell with Node.js and npm. It does not install a background service.

## Other MCP clients

Merge the relevant entry into your existing configuration rather than replacing it: [Cursor](clients/cursor.json), [VS Code](clients/vscode.json), [Gemini CLI](clients/gemini.json), [OpenCode](clients/opencode.json). For other clients, choose remote HTTP and use the MCP URL above. If your client only supports bearer credentials, use a project-scoped token from Agent access in Studio, stored in your client’s secret manager. Do not paste tokens into chat or commit them.

## Check the connection

Ask: “List my Studio projects without changing them.” The server should return the projects your account can access, or an empty list for a new account. Use `studio_list_projects` to diagnose tool discovery. Choose a project before asking for changes. If your workspace only grants read access, editing requires a separate grant.

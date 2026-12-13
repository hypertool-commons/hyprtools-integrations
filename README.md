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

## Native Stage for Codex desktop

The optional native adapter adds `cua.getApp` access to an installed Computer Use plugin. It is not required for remote MCP. It does not install a custom sandbox, change trust roots or grant access to other apps.

1. Install [Bun](https://bun.sh/) and enable Computer Use in the ChatGPT desktop app. Clone this repository. Review the scripts under `native/` before installing them. The installer writes versioned files and updates the Computer Use plugin configuration under `CODEX_HOME` (default `~/.codex`).
2. For an existing local Stage broker run `bun native/install-codex-plugin.ts`. For cloud projects create a scoped token in Studio's Agent access panel, then use this Bash command from the repository root:

```bash
read -rs -p 'Studio token: ' grant; echo
printf '%s' "$grant" | bun native/install-codex-plugin.ts --cloud
unset grant
```

3. Restart Computer Use. In Codex, ask it to run `await cua.listApps()` and pick the `hypertool-stage:` ID of the project. Use the same handle for local and cloud work. If both paths list one project, the attached local Stage takes precedence. If ownership changes, obtain the handle again. The first cloud call can take several minutes to wake the project.

The cloud option verifies the token against `https://mcp.hypertool.app/mcp` and stores it in a user-only file, `hyprtools-cloud-token`, in `CODEX_HOME`. It does not place the token in plugin configuration or expose it to the model. Use `bun native/install-codex-plugin.ts --disconnect-cloud` to remove the saved credential and revoke it in Studio. Reinstall the adapter after an upstream Computer Use plugin update if needed.

## Pi

```sh
pi install git:github.com/hypertool-commons/hyprtools-integrations
```

Use `/skill:hyprtools` in a new Pi session. The skill uses existing MCP tools or runs MCPorter through the shell with Node.js and npm. It does not install a background service.

## Other MCP clients

Merge the relevant entry into your existing configuration rather than replacing it: [Cursor](clients/cursor.json), [VS Code](clients/vscode.json), [Gemini CLI](clients/gemini.json), [OpenCode](clients/opencode.json). For other clients, choose remote HTTP and use the MCP URL above. If your client only supports bearer credentials, use a project-scoped token from Agent access in Studio, stored in your client’s secret manager. Do not paste tokens into chat or commit them.

## Check the connection

Ask: “List my Studio projects without changing them.” The server should return the projects your account can access, or an empty list for a new account. Use `studio_list_projects` to diagnose tool discovery. Choose a project before asking for changes. If your workspace only grants read access, editing requires a separate grant.

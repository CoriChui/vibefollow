# MCP stdio MVP — Manual Smoke Test Runbook

This document describes how to manually verify the MCP stdio integration end-to-end after building
`services/mcp` and running the development API.

## Prerequisites

- Node 20+, pnpm 9+
- `just dev` running (API on `:54676`, Web on `:50220`)
- Claude Desktop installed and accessible

---

## Step 1 — Build the MCP service

```bash
pnpm --filter ./services/mcp build
```

Verify that `services/mcp/dist/cli.js` exists:

```bash
ls services/mcp/dist/cli.js
```

---

## Step 2 — Create a project and issue an MCP key

1. Open `http://localhost:50220` in your browser.
2. Log in and create a project (or select an existing one).
3. Navigate to **Settings** (`/projects/settings`).
4. Scroll to the **MCP keys (Claude Desktop)** section.
5. Click **Issue MCP key**, enter a name (e.g. "Claude Desktop"), leave default scopes, and click **Issue key**.
6. Copy the displayed plaintext key (it begins with `AF_MCP_` and will not be shown again).

---

## Step 3 — Configure Claude Desktop

Open your Claude Desktop configuration file:

- **macOS:** `~/Library/Application Support/Claude/claude_desktop_config.json`
- **Windows:** `%APPDATA%\Claude\claude_desktop_config.json`

Add (or merge) the following block, replacing `<YOUR_KEY>` and the `command` path:

```json
{
  "mcpServers": {
    "ai-followups": {
      "command": "node",
      "args": ["/absolute/path/to/services/mcp/dist/cli.js"],
      "env": {
        "AF_MCP_KEY": "<YOUR_KEY>",
        "AF_API_BASE_URL": "http://localhost:54676/api"
      }
    }
  }
}
```

> Replace `/absolute/path/to/services/mcp/dist/cli.js` with the real absolute path on your machine.
> Example: `/Users/yourname/Desktop/web/.ai-followups-worktrees/04-mcp-stdio-mvp/services/mcp/dist/cli.js`

---

## Step 4 — Restart Claude Desktop and verify server registration

1. Quit and reopen Claude Desktop.
2. Click the hammer/tools icon in the chat input area.
3. You should see **ai-followups** listed as an active MCP server.
4. Expand it and verify the following are registered:
   - **4 tools:** `af_list_users`, `af_get_draft`, `af_send_draft`, `af_get_metrics` (exact names may vary — check `services/mcp/src/` for the current set)
   - **6 resources:** project resources exposed by the MCP server
   - **2 prompts:** prompt templates registered by the server

If the server does not appear or shows an error, check Claude Desktop's developer console or the
Node process output for connection errors.

---

## Step 5 — Invoke a tool and verify masked data

In a new Claude Desktop conversation, ask:

> "List my users"

Expected behaviour:
- Claude calls the `af_list_users` tool via the MCP server.
- The tool returns a list of users with emails **masked** (e.g. `j***@example.com`) unless the
  MCP key has the `users:read:pii` scope.
- Claude presents the user list in the conversation.

Verify the response contains masked email addresses (not raw emails) if `users:read:pii` was NOT
included in the scopes when you issued the key.

---

## Step 6 — Inspect the Claude activity timeline

1. Return to the Settings page in the web app (`/projects/settings`).
2. Scroll to the **Claude activity timeline** section.
3. Within approximately 5 seconds (the timeline polls every 30 s, but the row is created
   synchronously by the API when the tool is called), you should see a new row:
   - **Tool:** the tool name that Claude invoked (e.g. `af_list_users`)
   - **Key:** the MCP key name you issued (e.g. "Claude Desktop")
   - **Status:** `executed`
   - **IP:** the loopback IP from which the request came (`127.0.0.1` for local dev)
   - **Time:** a relative timestamp (e.g. "just now" / "a few seconds ago")

If the row does not appear, check that the API received the request by tailing the API logs:

```bash
just logs
# or
docker compose logs api --tail 50
```

---

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Server does not appear in Claude Desktop | Wrong path in `args`, or build failed | Rebuild with `pnpm --filter ./services/mcp build`; verify absolute path |
| `401 Unauthorized` in API logs | Key revoked or wrong `AF_MCP_KEY` value | Re-issue the key and update `claude_desktop_config.json` |
| Tool returns 403 | Project ID mismatch | The key is scoped to a specific project; ensure the API base URL points to the correct project |
| Activity row not appearing | API not running | Confirm `just dev` is running and API is healthy at `http://localhost:54676/api/health` |
| Emails not masked | Key has `users:read:pii` scope | Revoke and re-issue without the PII scope |

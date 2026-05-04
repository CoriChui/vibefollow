# @ai-followups/mcp

Model Context Protocol (MCP) stdio server for AI Followups. Connects Claude Desktop
(or any MCP-compatible client) to your AI Followups project, exposing tools, resources,
and prompts that let an LLM read user data, metrics, and knowledge base content.

## Installation

The server is distributed as a standalone CLI binary. You can run it directly with npx:

```bash
npx @ai-followups/mcp --api-key AF_MCP_your_key_here
```

Or install globally:

```bash
npm install -g @ai-followups/mcp
ai-followups-mcp --api-key AF_MCP_your_key_here
```

## Claude Desktop Configuration

Add the following block to your Claude Desktop config (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "ai-followups": {
      "command": "npx",
      "args": ["-y", "@ai-followups/mcp"],
      "env": {
        "AF_MCP_KEY": "AF_MCP_your_key_here"
      }
    }
  }
}
```

Replace `AF_MCP_your_key_here` with the MCP API key generated from your AI Followups
dashboard (Settings → API Keys → Create MCP Key).

### Pointing at a self-hosted instance

```json
{
  "mcpServers": {
    "ai-followups": {
      "command": "npx",
      "args": ["-y", "@ai-followups/mcp"],
      "env": {
        "AF_MCP_KEY": "AF_MCP_your_key_here",
        "AF_API_BASE_URL": "https://your-instance.example.com/api"
      }
    }
  }
}
```

## Environment Variables

| Variable          | Required | Default                              | Description                         |
| ----------------- | -------- | ------------------------------------ | ----------------------------------- |
| `AF_MCP_KEY`      | Yes      | —                                    | MCP API key (must start `AF_MCP_`)  |
| `AF_API_BASE_URL` | No       | `https://app.aifollowups.com/api`    | Base URL of the AI Followups API    |

The key can also be passed via `--api-key AF_MCP_...` CLI flag.

## Available Tools

| Tool                  | Description                                              |
| --------------------- | -------------------------------------------------------- |
| `af_list_users`       | List tracked users with optional search/lifecycle filter |
| `af_get_user_profile` | Get detailed profile and recent events for a user        |
| `af_get_metrics`      | Email delivery, draft, and reply metrics over a date range |
| `af_search_kb`        | Semantic search over the project knowledge base          |

## Available Resources

| URI Pattern                           | Description                                       |
| ------------------------------------- | ------------------------------------------------- |
| `af://projects`                       | The project associated with this MCP key          |
| `af://project/{id}`                   | Full project detail                               |
| `af://project/{id}/drafts`            | Pending and recent drafts                         |
| `af://draft/{id}`                     | Single draft detail                               |
| `af://user/{id}/profile`              | Tracked user profile (PII masked by default)      |
| `af://project/{id}/metrics/weekly`    | Last 7 days of email, draft, and reply metrics    |

## Available Prompts

| Prompt                      | Required Args              | Description                                        |
| --------------------------- | -------------------------- | -------------------------------------------------- |
| `af_summarize_my_week`      | `projectId`, `weeks?`      | Summarize weekly metrics for a project             |
| `af_audit_user_lifecycle`   | `projectId`, `userId`      | Audit lifecycle stage and trigger eligibility      |

## Troubleshooting

### `Missing or invalid AF_MCP_KEY`

The server requires a key that starts with `AF_MCP_`. Check that:
- The `AF_MCP_KEY` environment variable is set in your Claude Desktop config.
- The key was not accidentally trimmed or prefixed with extra whitespace.
- The key type is **MCP** (not a regular API key).

### `403 Forbidden` / `forbidden_key_type`

The key presented is a valid AI Followups key but it is not an MCP key.
Create a new key from the dashboard with the **MCP** type.

### Connection refused / `ECONNREFUSED`

The server cannot reach the AI Followups API at `AF_API_BASE_URL`. Verify:
- You have network access to `app.aifollowups.com` (or your self-hosted URL).
- The API service is running (`just dev` for local development).
- The `AF_API_BASE_URL` does not have a trailing slash and includes `/api`.

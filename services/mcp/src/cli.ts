#!/usr/bin/env node
import { startMcpServer } from './mcp-server.bootstrap.js';

function extractFromArgv(flag: string): string | undefined {
  const idx = process.argv.findIndex((a) => a === flag || a.startsWith(`${flag}=`));
  if (idx === -1) return undefined;
  const arg = process.argv[idx];
  if (arg.includes('=')) return arg.split('=')[1];
  return process.argv[idx + 1];
}

const apiKey = process.env['AF_MCP_KEY'] ?? extractFromArgv('--api-key');
if (!apiKey || !apiKey.startsWith('AF_MCP_')) {
  console.error('Missing or invalid AF_MCP_KEY (must start with AF_MCP_)');
  process.exit(1);
}

const apiBaseUrl = process.env['AF_API_BASE_URL'] ?? 'https://app.aifollowups.com/api';

await startMcpServer({ apiKey, apiBaseUrl });

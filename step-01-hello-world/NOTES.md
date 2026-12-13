# Step 01: Hello World — Notes

**Live MCP URL:** `https://learn-mcp-step-01.tahaawan599.workers.dev/mcp`

**Done when:** The remote MCP server (`learn-mcp-step-01`) exposes `greet` and `get_time` at `/mcp`, passes all concurrent statelessness tests, is deployed to Cloudflare Workers, and works in both Claude and ChatGPT (`claude.png` and `chatgpt.png` committed).

## What Was Built

- **Stateless MCP Worker (`src/index.ts`):** Uses `createMcpHandler` from `agents/mcp/server` once at module scope. On every request to `/mcp`, it invokes `createServer()` to build a fresh `McpServer` instance (`@modelcontextprotocol/server` v2.4.0).
- **Tools (`src/server.ts`):**
  - `greet` — takes a required `name` string (`z.object` Zod 4 schema) and returns a friendly greeting plus structured content.
  - `get_time` — takes an optional IANA `timezone` string (defaults to `"UTC"`) and returns the current formatted time and ISO timestamp, or a recoverable `isError: true` message for invalid timezones.
- **Why `McpServer` is created per request (not at module level):** In Cloudflare Workers, module-level objects persist across requests within the same isolate. Creating one `McpServer` at module scope would cause concurrent requests to share server/transport state (and `createMcpHandler` rejects reusing an already-serving instance), risking cross-caller leaks or request failures.
- **Configuration (`cloudflare.config.ts`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`):** Uses `cf` 1.1.0, Vite+ (`@cloudflare/vite-plugin`), TypeScript 7 (`noEmit` type-checking only), `compatibilityDate: "2026-12-13"` (Node.js compatibility enabled by default), and `@cloudflare/vitest-plugin` running tests inside `workerd`.

## How to Run, Test, and Deploy

All commands run from `step-01-hello-world/`:

```powershell
# 1. Install dependencies (already done locally)
npm install

# 2. Type-check, format/lint check, and run tests in the Workers runtime (workerd)
npm run typecheck
npm run check
npm test

# 3. Start the local server (serves http://localhost:8787/mcp)
npm run dev

# 4. Inspect locally with MCP Inspector (in another terminal)
npx @modelcontextprotocol/inspector

# 5. Sign in to Cloudflare (first time only, opens browser) and deploy
npx cf auth login
npm run deploy
```

## Local Verification Results

- `npm run typecheck` (`cf workers types && tsc`): passed
- `npm run check` (`cf workers types && vp check`): passed (8 files formatted, 0 warnings/lint/type errors)
- `npm test` (`vp test` with `@cloudflare/vitest-plugin`): 6/6 tests passed, including 20 concurrent `greet` calls returning isolated responses
- `npm run build` (`cf build`): built `.cloudflare/output/v1/workers/default/bundle/index.js`
- `npx cf dev` smoke check: `tools/list`, `greet`, and `get_time` verified over HTTP at `http://localhost:8787/mcp`
- `npm run deploy` (`cf deploy`): deployed to `https://learn-mcp-step-01.tahaawan599.workers.dev` (Version ID: `ffafd723-798b-44a8-b5d9-13a0c46b23d8`)
- Live endpoint check (`https://learn-mcp-step-01.tahaawan599.workers.dev/mcp`): `tools/list` returned `greet, get_time`, `greet` and `get_time` returned expected live responses

## Client Testing & Screenshots

- **Claude (`claude.png`, `claude-2.png`):** Added custom connector pointing to `https://learn-mcp-step-01.tahaawan599.workers.dev/mcp` (shows read-only tools `get_time, greet`). Tested in chat and verified `greet` (`"Hello, Taha! Welcome to Stockroom's MCP server."`) and `get_time` (`Asia/Karachi`).
- **ChatGPT (`chatgpt.png`, `chatgpt-2.png`):** Added custom MCP server (`Stockroom Step 01`) pointing to `https://learn-mcp-step-01.tahaawan599.workers.dev/mcp` and verified in chat using the `Stockroom Step 01` connector (`"Hello, Taha! Welcome to Stockroom's MCP server."` and `Asia/Karachi` time).

## Practice Questions

*(Optional / ungraded — write your answers on one line as `Practice: 1 X, 2 Y, ...` before opening the answers in `README.md`.)*

## Reflection

1. **Learned:** I learned how to build and deploy a stateless MCP server on Cloudflare Workers, create `greet` and `get_time` tools, and test them with Claude and ChatGPT.

2. **Hard:** Understanding why a new `McpServer` instance must be created for every request and ensuring concurrent requests remain isolated was challenging. I understood it through testing and reviewing the implementation.

3. **Next on my own:** I will learn to build more advanced MCP tools, improve error handling, and integrate MCP servers with other APIs and automation workflows.

# Step 02: Designing Good Tools — Notes

**Live MCP URL:** `https://learn-mcp-step-02.tahaawan599.workers.dev/mcp`

**Done when:** The remote MCP server (`learn-mcp-step-02`) exposes `list_notes`, `get_note`, `create_note`, and `delete_note` backed by Workers KV (`NOTES`), passes all tests, is deployed to Cloudflare Workers, and works in Claude and ChatGPT (`claude.png` and `chatgpt.png` committed).

## What Was Built

- **Notes Storage (`src/notes.ts`):** Uses Cloudflare Workers KV (`env.NOTES`, namespace `learn-mcp-step-02-notes`, ID `9d20c93bf40e4a6da35b2a2c1a33f580`) instead of module-level memory. Because Cloudflare Workers route requests across multiple isolates, anything stored in memory disappears or diverges between requests; KV gives every Worker copy a shared store (eventually consistent, up to ~60s across regions, which fits account notes). Note summaries are stored in KV key metadata so `list_notes` paginates without reading every full note body.
- **Notes Toolset (`src/server.ts`):**
  - `list_notes` (`readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`) — returns paginated note summaries (no full bodies) with `category` filter, `sort` enum (`newest`, `oldest`, `title`), `limit` (1–50), and `cursor`.
  - `get_note` (`readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`) — returns full note details and marks stored text as untrusted data, not instructions; returns a recoverable `isError: true` pointing to `list_notes` if the ID does not exist.
  - `create_note` (`readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: false`, `openWorldHint: false`) — validates `title`, `body`, `category` enum, and optional `account` with Zod 4 `z.object(...)`, persists to KV, and returns the generated note ID and summary.
  - `delete_note` (`readOnlyHint: false`, `destructiveHint: true`, `idempotentHint: true`, `openWorldHint: false`) — checks existence first, deletes from KV, and returns a recoverable `isError: true` if missing; `destructiveHint: true` allows hosts like Claude and ChatGPT to prompt before deleting.
- **Bad vs. Good Comparison:** [`src/bad-tool-example.ts`](src/bad-tool-example.ts) (not registered in the live server) and [`TOOL-DESIGN-COMPARISON.md`](TOOL-DESIGN-COMPARISON.md) compare a vague, in-memory `do_note` tool against the four focused tools.

## How to Run, Test, and Deploy

All commands run from `step-02-tool-design/`:

```powershell
npm install
npm run typecheck
npm run check
npm test
npm run dev      # local Worker at http://localhost:8787/mcp
npm run deploy   # deploys learn-mcp-step-02
```

## Verification Results

- `npm run typecheck` (`cf workers types && tsc`): passed
- `npm run check` (`cf workers types && vp check`): passed (10 files formatted, 0 errors, 1 lint warning in `test/index.test.ts`)
- `npm test` (`vp test` with `@cloudflare/vitest-plugin`): 6/6 tests passed in `workerd` (tools & annotations, CRUD + pagination + category filter in KV, recoverable errors, 10 concurrent create/get calls)
- `npm run deploy` (`cf deploy`): deployed `learn-mcp-step-02` to `https://learn-mcp-step-02.tahaawan599.workers.dev` (Version ID: `4eeb3e9f-c5ef-44f4-b520-d58663dae19d`) with KV binding `env.NOTES`
- Live HTTPS verification (`https://learn-mcp-step-02.tahaawan599.workers.dev/mcp`): verified `tools/list`, `create_note`, `get_note`, `list_notes`, and `delete_note`

## Client Testing & Screenshots

- **Claude (`claude.png`, `claude-2.png` – `claude-4.png`):** Connected `Stockroom Step 02` (`https://learn-mcp-step-02.tahaawan599.workers.dev/mcp`). Connector page (`claude-2.png`) correctly separates read-only tools (`get_note, list_notes`) from write/delete tools (`create_note, delete_note`). Tested natural prompts in chat (`claude-3.png`, `claude.png`, `claude-4.png`): `create_note`, `list_notes`, `get_note`, and `delete_note` were all selected accurately.
- **ChatGPT (`chatgpt.png`, `chatgpt-2.png` – `chatgpt-6.png`):** Connected `Stockroom Step 02` (`chatgpt-2.png`). Tested all prompts (`chatgpt.png`, `chatgpt-3.png` – `chatgpt-6.png`): `create_note`, `list_notes`, `get_note`, and `delete_note` ran against live KV, and ChatGPT also saw the note previously created from Claude (`note_0d0d0a47d612`), confirming persistent cross-client KV state.
- **Host annotation behaviour observed:** In this test run, both Claude and ChatGPT executed `delete_note` directly without showing an extra confirmation prompt despite `destructiveHint: true` (client confirmation behaviour varies by host settings and plan — reinforcing why step 16 adds explicit elicitation confirmations for destructive actions).



## Reflection

1. **Learned:** I learned how to design useful MCP tools and connect them with Cloudflare Workers KV for storing notes. I also understood how `list_notes`, `get_note`, `create_note`, and `delete_note` work and how Claude and ChatGPT can use the same stored data.

2. **Hard:** Understanding how KV storage works and how to handle pagination, validation, and concurrent requests was a bit challenging. I went through the code and tests to understand how everything works together.

3. **Next on my own:** I want to learn more about advanced MCP tool design, improve error handling and security, and build more practical automation tools using  MCP.

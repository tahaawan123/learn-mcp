# Step 03: Resources and Prompts — Notes

**Live MCP URL:** `https://learn-mcp-step-03.tahaawan599.workers.dev/mcp`

**Done when:** The remote MCP server (`learn-mcp-step-03`) keeps all four notes tools in Workers KV (`NOTES`), publishes each note as a `note://{id}` resource (`resources/list`, `resources/templates/list`, `resources/read`), exposes the `summarize_notes` prompt (`prompts/list`, `prompts/get`), passes all tests, is deployed to Cloudflare Workers, and is tested in Claude, ChatGPT, and/or MCP Inspector (`claude.png` and `chatgpt.png` committed).

## What Was Built

- **KV Namespace (`learn-mcp-step-03-notes`, ID `21fe1a08070a4322bcefd59002c4de47`):** Bound as `env.NOTES` in `cloudflare.config.ts` so step 03 does not share data with step 02.
- **Notes Tools (`src/server.ts`, `src/notes.ts`):** Kept `list_notes` (added optional `tag` filter), `get_note`, `create_note` (added optional `tags` array and returns `resourceUri`), and `delete_note`.
- **Notes as Resources (`note://{id}`):** Registered via `ResourceTemplate("note://{id}", { list, complete })` in `server.registerResource("account_note", ...)`. `resources/list` returns every note's URI (`note://<id>`), title, category/account/tags summary, and `text/plain` MIME type. `resources/read` returns the note text with an untrusted-data notice, or throws `ResourceNotFoundError` (`-32602` with `data.uri`) when absent.
- **List-Changed Notification (`src/index.ts`):** `create_note` and `delete_note` invoke `handler.notify.resourcesChanged()`. `createMcpHandler` defaults to `InMemoryServerEventBus`, so notifications reach only clients listening on `subscriptions/listen` on the same handler instance/isolate (and Cloudflare `workerd` restricts cross-request I/O on open response streams across separate requests—acceptable for step 03, whereas durable cross-instance messaging comes in steps 12–15).
- **Prompt (`summarize_notes`):** Registered via `server.registerPrompt` with an optional `tag` argument. `prompts/get` returns a user message instructing the model to inspect attached `note://{id}` resources and call `list_notes` / `get_note`, treating note text strictly as data.

## The Three Primitives & Server Review (Tool, Resource, or Prompt?)

| Feature | Primitive | Who Controls It | Why It Belongs Here |
| --- | --- | --- | --- |
| `list_notes`, `get_note` | **Tool** | Model | The model needs to search/filter by `category`/`tag` or look up details dynamically mid-conversation; keeps a universal path even on clients that hide resources. |
| `create_note`, `delete_note` | **Tool** | Model | Both mutate state (and `delete_note` is destructive with `destructiveHint: true`), which resources and prompts must never do. |
| `note://{id}` | **Resource & Template** | Host App / User | Read-only account notes at stable URIs that a sales rep or host app can attach intentionally as conversation context without waiting for the model to call a tool. |
| `summarize_notes` | **Prompt** | User | A repeatable canned workflow ("summarize this week's/tag's notes") triggered explicitly by the user with an optional `tag` argument. |

### Why Prompts Are Rarely Used Today vs. Skills over MCP (Step 10)

- **Prompts** are user-triggered slash/menu templates: the person must know the prompt exists, pick it manually, and supply arguments up front, and client UI support for MCP prompts varies across hosts.
- **Skills over MCP (step 10)** are served as `skill://` resources (`resources/read`) and loaded **by the model on demand** whenever a task needs that procedure—requiring no manual menu pick and working consistently across agentic clients.

## Watching `subscriptions/listen` Locally (`npm run dev`)

```powershell
# Terminal 1: hold a subscriptions/listen SSE stream open
curl.exe -N -X POST http://localhost:8787/mcp `
  -H "Content-Type: application/json" `
  -H "Accept: application/json, text/event-stream" `
  -H "MCP-Protocol-Version: 2026-07-28" `
  -H "Mcp-Method: subscriptions/listen" `
  -d '{"jsonrpc":"2.0","id":1,"method":"subscriptions/listen","params":{"notifications":{"resourcesListChanged":true},"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}}}'

# Terminal 2: create a note while Terminal 1 is open
curl.exe -X POST http://localhost:8787/mcp `
  -H "Content-Type: application/json" `
  -H "Accept: application/json, text/event-stream" `
  -H "MCP-Protocol-Version: 2026-07-28" `
  -H "Mcp-Method: tools/call" `
  -H "Mcp-Name: create_note" `
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"create_note","arguments":{"title":"Watch test","body":"Testing listChanged","category":"general"},"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}}}'
```

*(Note: in `workerd`, cross-request stream writes from a second request can be blocked by Workers isolate I/O isolation; `subscriptions/listen` acknowledgment and `onNotesChanged` hooks are both verified in `npm test`.)*

## Verification Results

- `npm run check` (`cf workers types && vp check`): passed (9 files formatted, 0 warnings/lint/type errors)
- `npm test` (`vp test` in `workerd`): 5/5 tests passed (`server/discover` capabilities, `resources/templates/list` + `resources/list` + `resources/read` + missing resource error, `prompts/list` + `prompts/get`, `subscriptions/listen` ack + `onNotesChanged` hook, tag filtering + 10 concurrent create/read calls)
- `npm run deploy` (`cf deploy`): deployed `learn-mcp-step-03` to `https://learn-mcp-step-03.tahaawan599.workers.dev` (Version ID: `ca6d4ed8-9530-4aaf-b8b3-4ad01d801de7`) with KV binding `env.NOTES`
- Live HTTPS verification (`https://learn-mcp-step-03.tahaawan599.workers.dev/mcp`): verified `tools/list`, `create_note`, `resources/templates/list`, `resources/list`, `resources/read`, `prompts/list`, `prompts/get`, and `delete_note`

## Client Testing & Screenshots

- **Claude (`claude.png`, `claude-2.png`, `claude-3.png`):** Connected `Stockroom Step 03` (`claude-2.png`), saved `note_0b36925f58b7` tagged `pricing` (`claude-3.png`), and ran the `summarize_notes` prompt in Claude Desktop (`claude.png`, showing the attached `summarize_notes_text` prompt and structured 3-section summary).
- **ChatGPT (`chatgpt.png`, `chatgpt-2.png`, `chatgpt-3.png`):** Connected `Stockroom Step 03` (`chatgpt-2.png`) and verified in ChatGPT web (`chatgpt.png`, `chatgpt-3.png`) that the model read the KV note (`note_0b36925f58b7`) via tools and summarized it. As of December 2026, ChatGPT's custom MCP UI exposes the server's tools rather than separate resource-attach or prompt-picker menus, so keeping `list_notes` and `get_note` alongside `note://{id}` and `summarize_notes` keeps the workflow portable across both clients.

## Practice Questions

*(Optional / ungraded — write your answers on one line as `Practice: 1 X, 2 Y, ...` before opening the answers in `README.md`.)*

## Reflection

1. **Learned:** I learned how MCP tools, resources, and prompts work together. Tools perform actions, resources provide saved information, and prompts help the AI follow predefined instructions. I also learned how to connect and test an MCP server with Claude and ChatGPT.

2. **Hard:** Understanding how resources and prompts work in different AI clients was a little challenging. Some options were not directly visible, but testing the tools helped me understand the workflow.

3. **Next on my own:** I want to learn more about MCP authentication, database integration, and how to build more advanced MCP servers. I will also explore how AI agents can use resources and tools more effectively.
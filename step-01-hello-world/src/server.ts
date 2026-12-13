import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

const GreetInputSchema = z.object({
	name: z
		.string()
		.trim()
		.min(1, "Name must not be empty.")
		.max(100, "Name must be 100 characters or fewer.")
		.describe("The name of the person to greet."),
});

const GreetOutputSchema = z.object({
	greeting: z.string(),
	name: z.string(),
});

const GetTimeInputSchema = z.object({
	timezone: z
		.string()
		.trim()
		.min(1, "Timezone must not be empty when provided.")
		.max(100, "Timezone must be 100 characters or fewer.")
		.optional()
		.describe(
			"Optional IANA timezone identifier (for example, 'UTC', 'Asia/Karachi', or 'America/New_York'). Defaults to 'UTC'.",
		),
});

const GetTimeOutputSchema = z.object({
	timezone: z.string(),
	iso: z.string(),
	formatted: z.string(),
});

function formatTimeInTimezone(now: Date, timezone: string): string {
	return new Intl.DateTimeFormat("en-US", {
		timeZone: timezone,
		dateStyle: "full",
		timeStyle: "long",
	}).format(now);
}

/**
 * Builds a fresh McpServer instance for a single request.
 * Keeping server construction per-request ensures no request state leaks across callers.
 */
export function createServer(): McpServer {
	const server = new McpServer({
		name: "learn-mcp-step-01",
		version: "1.0.0",
	});

	server.registerTool(
		"greet",
		{
			title: "Greet Person",
			description:
				"Return a friendly greeting for a person by name. Use when asked to greet or welcome someone; do not use for time queries (use get_time instead).",
			inputSchema: GreetInputSchema,
			outputSchema: GreetOutputSchema,
			annotations: {
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ name }) => {
			const greeting = `Hello, ${name}! Welcome to Stockroom's MCP server.`;
			const structured = { greeting, name };
			return {
				content: [{ type: "text", text: greeting }],
				structuredContent: structured,
			};
		},
	);

	server.registerTool(
		"get_time",
		{
			title: "Get Current Time",
			description:
				"Return the current date and time, optionally formatted in an IANA timezone such as 'Asia/Karachi', 'UTC', or 'America/New_York'. Defaults to 'UTC'. Do not use for greetings (use greet instead).",
			inputSchema: GetTimeInputSchema,
			outputSchema: GetTimeOutputSchema,
			annotations: {
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ timezone }) => {
			const targetTimezone = timezone ?? "UTC";
			const now = new Date();

			try {
				const formatted = formatTimeInTimezone(now, targetTimezone);
				const structured = {
					timezone: targetTimezone,
					iso: now.toISOString(),
					formatted,
				};
				return {
					content: [
						{
							type: "text",
							text: `Current time in ${targetTimezone}: ${formatted} (${structured.iso})`,
						},
					],
					structuredContent: structured,
				};
			} catch {
				return {
					isError: true,
					content: [
						{
							type: "text",
							text: `Invalid IANA timezone '${targetTimezone}'. Pass a valid IANA timezone like 'UTC', 'Asia/Karachi', or 'America/New_York', or omit timezone to default to 'UTC'.`,
						},
					],
				};
			}
		},
	);

	return server;
}

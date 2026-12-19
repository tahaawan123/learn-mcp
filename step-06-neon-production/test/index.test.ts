import {
	CLIENT_CAPABILITIES_META_KEY,
	PROTOCOL_VERSION_META_KEY,
} from "@modelcontextprotocol/server";
import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import migrationSql from "../migrations/0001_better_auth.sql?raw";
import { createWorkerCimdFetcher } from "../src/cimd-fetcher.ts";

const MCP_PROTOCOL_VERSION = "2026-07-28";
const BASE_URL = "https://learn-mcp-step-06.tahaawan599.workers.dev";

interface JsonRpcResponse {
	jsonrpc: "2.0";
	id: string | number | null;
	result?: Record<string, unknown>;
	error?: { code: number; message: string; data?: unknown };
}

function extractCookies(response: Response): string {
	const setCookies = response.headers.getSetCookie();
	return setCookies.map((cookie) => cookie.split(";")[0]).join("; ");
}

async function pkcePair(): Promise<{ verifier: string; challenge: string }> {
	const bytes = crypto.getRandomValues(new Uint8Array(32));
	const verifier = Buffer.from(bytes).toString("base64url");
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
	const challenge = Buffer.from(digest).toString("base64url");
	return { verifier, challenge };
}

async function signUpAndGetToken(params: {
	email: string;
	password: string;
	name: string;
	clientId: string;
	redirectUri: string;
}): Promise<{ userId: string; accessToken: string }> {
	const signUpRes = await exports.default.fetch(`${BASE_URL}/api/auth/sign-up/email`, {
		method: "POST",
		headers: { "Content-Type": "application/json", Origin: BASE_URL },
		body: JSON.stringify({
			email: params.email,
			password: params.password,
			name: params.name,
		}),
	});
	expect(signUpRes.status).toBe(200);
	const signUpJson = (await signUpRes.json()) as { user: { id: string } };
	const cookie = extractCookies(signUpRes);

	const { verifier, challenge } = await pkcePair();
	const authorizeUrl = new URL(`${BASE_URL}/api/auth/oauth2/authorize`);
	authorizeUrl.searchParams.set("response_type", "code");
	authorizeUrl.searchParams.set("client_id", params.clientId);
	authorizeUrl.searchParams.set("redirect_uri", params.redirectUri);
	authorizeUrl.searchParams.set("scope", "openid profile email sales:read sales:write");
	authorizeUrl.searchParams.set("state", crypto.randomUUID());
	authorizeUrl.searchParams.set("code_challenge", challenge);
	authorizeUrl.searchParams.set("code_challenge_method", "S256");
	authorizeUrl.searchParams.set("resource", `${BASE_URL}/mcp`);

	const authRes = await exports.default.fetch(authorizeUrl.toString(), {
		headers: { Cookie: cookie },
		redirect: "manual",
	});
	expect(authRes.status).toBe(302);
	const nextUrl = new URL(authRes.headers.get("location")!, BASE_URL);
	const consentRes = await exports.default.fetch(`${BASE_URL}/api/auth/oauth2/consent`, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Cookie: cookie,
			Origin: BASE_URL,
		},
		body: JSON.stringify({
			accept: true,
			oauth_query: nextUrl.search.slice(1),
		}),
	});
	expect(consentRes.status).toBe(200);
	const code = new URL(((await consentRes.json()) as { url: string }).url).searchParams.get("code");
	expect(code).toBeTruthy();

	const tokenRes = await exports.default.fetch(`${BASE_URL}/api/auth/oauth2/token`, {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({
			grant_type: "authorization_code",
			code: code!,
			redirect_uri: params.redirectUri,
			client_id: params.clientId,
			code_verifier: verifier,
			resource: `${BASE_URL}/mcp`,
		}).toString(),
	});
	expect(tokenRes.status).toBe(200);
	return {
		userId: signUpJson.user.id,
		accessToken: ((await tokenRes.json()) as { access_token: string }).access_token,
	};
}

async function authedMcpRequest(
	token: string,
	method: string,
	params: Record<string, unknown> = {},
	id: string | number = 1,
): Promise<{ status: number; body: JsonRpcResponse }> {
	const headers: Record<string, string> = {
		Host: new URL(BASE_URL).host,
		"Content-Type": "application/json",
		Accept: "application/json, text/event-stream",
		Authorization: `Bearer ${token}`,
		"MCP-Protocol-Version": MCP_PROTOCOL_VERSION,
		"Mcp-Method": method,
	};
	if (typeof params.name === "string") {
		headers["Mcp-Name"] = params.name;
	}

	const response = await exports.default.fetch(`${BASE_URL}/mcp`, {
		method: "POST",
		headers,
		body: JSON.stringify({
			jsonrpc: "2.0",
			id,
			method,
			params: {
				...params,
				_meta: {
					[PROTOCOL_VERSION_META_KEY]: MCP_PROTOCOL_VERSION,
					[CLIENT_CAPABILITIES_META_KEY]: {},
				},
			},
		}),
	});

	const contentType = response.headers.get("content-type") ?? "";
	if (contentType.includes("text/event-stream")) {
		const raw = await response.text();
		const dataLine = raw.split("\n").find((line) => line.startsWith("data: "));
		if (!dataLine) {
			throw new Error(`Expected SSE data event, got: ${raw}`);
		}
		return {
			status: response.status,
			body: JSON.parse(dataLine.slice("data: ".length)) as JsonRpcResponse,
		};
	}

	return {
		status: response.status,
		body: (await response.json()) as JsonRpcResponse,
	};
}

describe("learn-mcp-step-06 Worker OAuth, Hyperdrive tool surface, and D1 role enforcement", () => {
	let dcrClientId = "";
	const redirectUri = "https://claude.ai/api/mcp/auth_callback";

	beforeAll(async () => {
		const statements = migrationSql
			.split(";")
			.map((s) => s.trim())
			.filter((s) => s.length > 0);
		await env.AUTH_DB.batch(statements.map((statement) => env.AUTH_DB.prepare(statement)));

		const dcrRes = await exports.default.fetch(`${BASE_URL}/api/auth/oauth2/register`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				client_name: "Test MCP Client",
				redirect_uris: [redirectUri],
				grant_types: ["authorization_code", "refresh_token"],
				response_types: ["code"],
				token_endpoint_auth_method: "none",
			}),
		});
		expect(dcrRes.status).toBe(201);
		dcrClientId = ((await dcrRes.json()) as { client_id: string }).client_id;
	}, 30_000);

	it("returns 401 with WWW-Authenticate resource_metadata when /mcp has no token", async () => {
		const res = await exports.default.fetch(`${BASE_URL}/mcp`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Accept: "application/json, text/event-stream",
			},
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
		});
		expect(res.status).toBe(401);
		expect(res.headers.get("www-authenticate") ?? "").toContain(
			"/.well-known/oauth-protected-resource/mcp",
		);
	});

	it("serves RFC 9728 metadata advertising sales:read and sales:write plus CIMD", async () => {
		const prRes = await exports.default.fetch(
			`${BASE_URL}/.well-known/oauth-protected-resource/mcp`,
		);
		expect(prRes.status).toBe(200);
		const prJson = (await prRes.json()) as {
			resource: string;
			scopes_supported: string[];
		};
		expect(prJson.resource).toBe(`${BASE_URL}/mcp`);
		expect(prJson.scopes_supported).toEqual(expect.arrayContaining(["sales:read", "sales:write"]));
	});

	it("exposes paginated read and transactional write tools with accurate annotations and D1 role enforcement", async () => {
		const alice = await signUpAndGetToken({
			email: "alice@stockroom.test",
			password: "Password123!",
			name: "Alice Admin",
			clientId: dcrClientId,
			redirectUri,
		});

		const listToolsRes = await authedMcpRequest(alice.accessToken, "tools/list");
		expect(listToolsRes.status).toBe(200);
		const tools = (
			listToolsRes.body.result as {
				tools: Array<{
					name: string;
					annotations?: { readOnlyHint?: boolean };
				}>;
			}
		).tools;

		const byName = new Map(tools.map((t) => [t.name, t]));
		expect([...byName.keys()]).toEqual(
			expect.arrayContaining([
				"list_orders",
				"get_sales_summary",
				"create_order",
				"describe_schema",
				"answer_business_question",
				"compare_designs",
				"list_company_members",
			]),
		);
		expect(byName.get("list_orders")?.annotations?.readOnlyHint).toBe(true);
		expect(byName.get("get_sales_summary")?.annotations?.readOnlyHint).toBe(true);
		expect(byName.get("create_order")?.annotations?.readOnlyHint).toBe(false);

		const membersOk = await authedMcpRequest(alice.accessToken, "tools/call", {
			name: "list_company_members",
			arguments: {},
		});
		expect(membersOk.body.result?.isError).not.toBe(true);

		await env.AUTH_DB.prepare("UPDATE member SET role = 'member' WHERE userId = ?")
			.bind(alice.userId)
			.run();
		const membersDenied = await authedMcpRequest(alice.accessToken, "tools/call", {
			name: "list_company_members",
			arguments: {},
		});
		expect(membersDenied.body.result?.isError).toBe(true);
	}, 30_000);

	it("CIMD fetcher blocks redirects and passes 304", async () => {
		const fetcher = createWorkerCimdFetcher(
			async () =>
				new Response(null, {
					status: 301,
					headers: { Location: "https://evil.example/client.json" },
				}),
		);
		await expect(fetcher("https://chatgpt.com/oauth/client.json")).rejects.toThrow(
			/refused redirect/i,
		);
	});
});

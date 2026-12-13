import {
	CLIENT_CAPABILITIES_META_KEY,
	PROTOCOL_VERSION_META_KEY,
} from "@modelcontextprotocol/server";
import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import migrationSql from "../migrations/0001_better_auth.sql?raw";
import { createWorkerCimdFetcher } from "../src/cimd-fetcher.ts";

const MCP_PROTOCOL_VERSION = "2026-07-28";
const BASE_URL = "https://learn-mcp-step-04.tahaawan599.workers.dev";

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

async function getOAuthTokenForCookie(params: {
	cookie: string;
	clientId: string;
	redirectUri: string;
	scope?: string;
}): Promise<string> {
	const { verifier, challenge } = await pkcePair();
	const state = crypto.randomUUID();
	const authorizeUrl = new URL(`${BASE_URL}/api/auth/oauth2/authorize`);
	authorizeUrl.searchParams.set("response_type", "code");
	authorizeUrl.searchParams.set("client_id", params.clientId);
	authorizeUrl.searchParams.set("redirect_uri", params.redirectUri);
	authorizeUrl.searchParams.set(
		"scope",
		params.scope ?? "openid profile email notes:read notes:write",
	);
	authorizeUrl.searchParams.set("state", state);
	authorizeUrl.searchParams.set("code_challenge", challenge);
	authorizeUrl.searchParams.set("code_challenge_method", "S256");
	authorizeUrl.searchParams.set("resource", `${BASE_URL}/mcp`);

	const authRes = await exports.default.fetch(authorizeUrl.toString(), {
		headers: { Cookie: params.cookie },
		redirect: "manual",
	});
	expect(authRes.status).toBe(302);
	const location = authRes.headers.get("location");
	expect(location).toBeTruthy();

	const nextUrl = new URL(location!, BASE_URL);
	let code = nextUrl.searchParams.get("code");

	if (!code && nextUrl.pathname === "/consent") {
		const consentRes = await exports.default.fetch(`${BASE_URL}/api/auth/oauth2/consent`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Cookie: params.cookie,
				Origin: BASE_URL,
			},
			body: JSON.stringify({
				accept: true,
				oauth_query: nextUrl.search.slice(1),
			}),
		});
		expect(consentRes.status).toBe(200);
		const consentJson = (await consentRes.json()) as {
			redirect: boolean;
			url: string;
		};
		code = new URL(consentJson.url).searchParams.get("code");
	}
	expect(code).toBeTruthy();

	const tokenBody = new URLSearchParams({
		grant_type: "authorization_code",
		code: code!,
		redirect_uri: params.redirectUri,
		client_id: params.clientId,
		code_verifier: verifier,
		resource: `${BASE_URL}/mcp`,
	});

	const tokenRes = await exports.default.fetch(`${BASE_URL}/api/auth/oauth2/token`, {
		method: "POST",
		headers: {
			"Content-Type": "application/x-www-form-urlencoded",
		},
		body: tokenBody.toString(),
	});
	expect(tokenRes.status).toBe(200);
	const tokenJson = (await tokenRes.json()) as { access_token: string };
	expect(tokenJson.access_token).toBeTruthy();
	return tokenJson.access_token;
}

async function signUpAndGetToken(params: {
	email: string;
	password: string;
	name: string;
	clientId: string;
	redirectUri: string;
}): Promise<{ userId: string; accessToken: string; cookie: string }> {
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
	const accessToken = await getOAuthTokenForCookie({
		cookie,
		clientId: params.clientId,
		redirectUri: params.redirectUri,
	});

	return {
		userId: signUpJson.user.id,
		accessToken,
		cookie,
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
	} else if (typeof params.uri === "string") {
		headers["Mcp-Name"] = params.uri;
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

describe("learn-mcp-step-04 OAuth, D1, and tenant isolation", () => {
	let dcrClientId = "";
	const redirectUri = "https://claude.ai/api/mcp/auth_callback";

	beforeAll(async () => {
		// Apply D1 schema statements to the test runtime database in a single batch.
		const statements = migrationSql
			.split(";")
			.map((s) => s.trim())
			.filter((s) => s.length > 0);
		await env.AUTH_DB.batch(statements.map((statement) => env.AUTH_DB.prepare(statement)));

		// Register a test OAuth public client via DCR fallback.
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
		const dcrJson = (await dcrRes.json()) as { client_id: string };
		dcrClientId = dcrJson.client_id;
	}, 30_000);

	it("returns 401 with WWW-Authenticate resource_metadata when /mcp has no token", async () => {
		const res = await exports.default.fetch(`${BASE_URL}/mcp`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
		});
		expect(res.status).toBe(401);
		const wwwAuth = res.headers.get("www-authenticate") ?? "";
		expect(wwwAuth).toContain("Bearer");
		expect(wwwAuth).toContain("resource_metadata=");
		expect(wwwAuth).toContain("/.well-known/oauth-protected-resource/mcp");
	});

	it("serves RFC 9728 protected-resource and OAuth AS metadata advertising CIMD and DCR", async () => {
		const prRes = await exports.default.fetch(
			`${BASE_URL}/.well-known/oauth-protected-resource/mcp`,
		);
		expect(prRes.status).toBe(200);
		const prJson = (await prRes.json()) as {
			resource: string;
			authorization_servers: string[];
		};
		expect(prJson.resource).toBe(`${BASE_URL}/mcp`);
		expect(prJson.authorization_servers).toContain(`${BASE_URL}/api/auth`);

		const asRes = await exports.default.fetch(`${BASE_URL}/.well-known/oauth-authorization-server`);
		expect(asRes.status).toBe(200);
		const asJson = (await asRes.json()) as {
			issuer: string;
			authorization_endpoint: string;
			token_endpoint: string;
			registration_endpoint?: string;
			client_id_metadata_document_supported?: boolean;
		};
		expect(asJson.issuer).toBe(`${BASE_URL}/api/auth`);
		expect(asJson.client_id_metadata_document_supported).toBe(true);
		expect(asJson.registration_endpoint).toContain("/oauth2/register");
	});

	it("isolates notes per company+user and enforces live D1 roles on list_company_members", async () => {
		const alice = await signUpAndGetToken({
			email: "alice@stockroom.test",
			password: "Password123!",
			name: "Alice Admin",
			clientId: dcrClientId,
			redirectUri,
		});

		const bob = await signUpAndGetToken({
			email: "bob@othercompany.test",
			password: "Password123!",
			name: "Bob Other",
			clientId: dcrClientId,
			redirectUri,
		});

		// Alice creates a private note in her personal company.
		const createRes = await authedMcpRequest(alice.accessToken, "tools/call", {
			name: "create_note",
			arguments: {
				title: "Alice VIP Account",
				body: "Confidential pricing for Karachi Foods.",
				category: "customer",
				account: "Karachi Foods",
			},
		});
		expect(createRes.status, JSON.stringify(createRes.body)).toBe(200);
		const aliceNoteId = (
			createRes.body.result as {
				structuredContent: { note: { id: string } };
			}
		).structuredContent.note.id;

		// Alice can list and read her own note.
		const aliceList = await authedMcpRequest(alice.accessToken, "tools/call", {
			name: "list_notes",
			arguments: {},
		});
		const aliceNotes = (
			aliceList.body.result as {
				structuredContent: { notes: Array<{ id: string }> };
			}
		).structuredContent.notes;
		expect(aliceNotes.map((n) => n.id)).toContain(aliceNoteId);

		// Bob (different user & company) cannot see, read, or delete Alice's note.
		const bobList = await authedMcpRequest(bob.accessToken, "tools/call", {
			name: "list_notes",
			arguments: {},
		});
		expect(
			(
				bobList.body.result as {
					structuredContent: { totalMatching: number };
				}
			).structuredContent.totalMatching,
		).toBe(0);

		const bobGet = await authedMcpRequest(bob.accessToken, "tools/call", {
			name: "get_note",
			arguments: { id: aliceNoteId },
		});
		expect(bobGet.body.result?.isError).toBe(true);

		const bobResource = await authedMcpRequest(bob.accessToken, "resources/read", {
			uri: `note://${aliceNoteId}`,
		});
		expect(bobResource.body.error?.code).toBe(-32602);

		// Add Charlie as a "member" of Alice's company and mint Charlie's token scoped to Alice's org.
		const aliceMemberRow = await env.AUTH_DB.prepare(
			"SELECT organizationId FROM member WHERE userId = ? LIMIT 1",
		)
			.bind(alice.userId)
			.first<{ organizationId: string }>();
		const aliceOrgId = aliceMemberRow!.organizationId;

		const charlieInAliceOrg = await signUpAndGetToken({
			email: "charlie2@stockroom.test",
			password: "Password123!",
			name: "Charlie Two",
			clientId: dcrClientId,
			redirectUri,
		});
		await env.AUTH_DB.prepare(
			"UPDATE member SET organizationId = ?, role = 'member' WHERE userId = ?",
		)
			.bind(aliceOrgId, charlieInAliceOrg.userId)
			.run();

		// Re-authorize charlieInAliceOrg to get a token carrying aliceOrgId.
		const charlieToken = await getOAuthTokenForCookie({
			cookie: charlieInAliceOrg.cookie,
			clientId: dcrClientId,
			redirectUri,
			scope: "openid profile email notes:read",
		});

		// Even inside the same company, Charlie cannot read Alice's personal note.
		const charlieGetAliceNote = await authedMcpRequest(charlieToken, "tools/call", {
			name: "get_note",
			arguments: { id: aliceNoteId },
		});
		expect(charlieGetAliceNote.body.result?.isError).toBe(true);

		// Alice (admin) can call list_company_members; Charlie (member) gets 403-style error.
		const adminMembersRes = await authedMcpRequest(alice.accessToken, "tools/call", {
			name: "list_company_members",
			arguments: {},
		});
		expect(adminMembersRes.body.result?.isError).not.toBe(true);
		const membersPayload = adminMembersRes.body.result?.structuredContent as {
			members: Array<{ email: string; role: string }>;
		};
		expect(membersPayload.members.some((m) => m.email === "alice@stockroom.test")).toBe(true);
		expect(membersPayload.members.some((m) => m.email === "charlie2@stockroom.test")).toBe(true);

		const memberDeniedRes = await authedMcpRequest(charlieToken, "tools/call", {
			name: "list_company_members",
			arguments: {},
		});
		expect(memberDeniedRes.body.result?.isError).toBe(true);
		const deniedContent = memberDeniedRes.body.result?.content as
			| Array<{ text: string }>
			| undefined;
		expect(deniedContent?.[0]?.text).toContain("403 Forbidden");

		// Live role re-check: demote Alice in D1 and verify her EXISTING token is immediately blocked.
		await env.AUTH_DB.prepare("UPDATE member SET role = 'member' WHERE userId = ?")
			.bind(alice.userId)
			.run();

		const aliceDemotedRes = await authedMcpRequest(alice.accessToken, "tools/call", {
			name: "list_company_members",
			arguments: {},
		});
		expect(aliceDemotedRes.body.result?.isError).toBe(true);
	}, 30_000);

	it("rejects invalid bearer tokens with 401 and WWW-Authenticate", async () => {
		const res = await exports.default.fetch(`${BASE_URL}/mcp`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Accept: "application/json, text/event-stream",
				Authorization: "Bearer invalid.jwt.token",
			},
			body: JSON.stringify({
				jsonrpc: "2.0",
				id: 99,
				method: "tools/list",
			}),
		});
		expect(res.status).toBe(401);
		expect(res.headers.get("WWW-Authenticate")).toContain("Bearer");
	});

	it("CIMD fetcher refuses 301/302/303/307/308 redirects and allows 304 Not Modified", async () => {
		for (const redirectCode of [301, 302, 303, 307, 308]) {
			const fetcher = createWorkerCimdFetcher(
				async () =>
					new Response(null, {
						status: redirectCode,
						headers: { Location: "https://evil.example/client.json" },
					}),
			);
			await expect(fetcher("https://chatgpt.com/oauth/client.json")).rejects.toThrow(
				/refused redirect/i,
			);
		}

		const notModifiedFetcher = createWorkerCimdFetcher(
			async () =>
				new Response(null, {
					status: 304,
					headers: { ETag: '"abc123"' },
				}),
		);
		const res304 = await notModifiedFetcher("https://chatgpt.com/oauth/client.json", {
			headers: { "If-None-Match": '"abc123"' },
		});
		expect(res304.status).toBe(304);

		// Rejects non-HTTPS and private IP literals.
		const okFetcher = createWorkerCimdFetcher(async () => new Response("{}"));
		await expect(okFetcher("http://chatgpt.com/oauth/client.json")).rejects.toThrow(/HTTPS/i);
		await expect(okFetcher("https://127.0.0.1/oauth/client.json")).rejects.toThrow(
			/public-routable/i,
		);
	});
});

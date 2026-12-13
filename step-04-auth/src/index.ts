import { requireMcpAuth } from "@better-auth/mcp";
import {
	oauthProviderAuthServerMetadata,
	oauthProviderOpenIdConfigMetadata,
} from "@better-auth/oauth-provider";
import { createMcpHandler } from "agents/mcp/server";
import { createAuth, resolveBaseUrl, type AuthEnv } from "./auth.ts";
import { createServer } from "./server.ts";
import { ensurePersonalOrganization, resolveTenantContext } from "./tenant.ts";
import { renderConsentPage, renderHomePage, renderLoginPage } from "./ui.ts";

interface WorkerEnv extends AuthEnv {
	NOTES: KVNamespace;
}

const OAUTH_CORS_HEADERS: Record<string, string> = {
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Allow-Methods": "GET, POST, OPTIONS",
	"Access-Control-Allow-Headers":
		"Content-Type, Accept, Authorization, mcp-session-id, MCP-Protocol-Version, Mcp-Method, Mcp-Name",
	"Access-Control-Max-Age": "86400",
};

function withCors(response: Response): Response {
	const headers = new Headers(response.headers);
	for (const [key, value] of Object.entries(OAUTH_CORS_HEADERS)) {
		if (!headers.has(key)) {
			headers.set(key, value);
		}
	}
	return new Response(response.body, {
		status: response.status,
		statusText: response.statusText,
		headers,
	});
}

export default {
	async fetch(request: Request, env: WorkerEnv, ctx: ExecutionContext): Promise<Response> {
		const url = new URL(request.url);
		const pathname = url.pathname;
		const baseURL = resolveBaseUrl(env, request);
		const resource = `${baseURL}/mcp`;

		if (request.method === "OPTIONS") {
			return new Response(null, { status: 204, headers: OAUTH_CORS_HEADERS });
		}

		const auth = createAuth(env, request, ctx);

		if (
			pathname === "/.well-known/oauth-protected-resource" ||
			pathname === "/.well-known/oauth-protected-resource/mcp"
		) {
			return withCors(await auth.handler(request));
		}

		if (pathname.startsWith("/.well-known/oauth-authorization-server")) {
			return withCors(await oauthProviderAuthServerMetadata(auth)(request));
		}

		if (pathname.startsWith("/.well-known/openid-configuration")) {
			return withCors(await oauthProviderOpenIdConfigMetadata(auth)(request));
		}

		if (pathname.startsWith("/api/auth/")) {
			return withCors(await auth.handler(request));
		}

		if (pathname === "/login") {
			return renderLoginPage();
		}

		if (pathname === "/consent") {
			const sessionResult = await auth.api.getSession({
				headers: request.headers,
			});
			if (!sessionResult?.user) {
				const loginUrl = new URL("/login", baseURL);
				loginUrl.search = url.search;
				return Response.redirect(loginUrl.toString(), 302);
			}

			const personal = await ensurePersonalOrganization(env.AUTH_DB, {
				id: sessionResult.user.id,
				name: sessionResult.user.name,
				email: sessionResult.user.email,
			});

			const orgRow = await env.AUTH_DB.prepare("SELECT name FROM organization WHERE id = ? LIMIT 1")
				.bind(personal.orgId)
				.first<{ name: string }>();

			const clientId = url.searchParams.get("client_id") ?? "";
			const scopeRaw = url.searchParams.get("scope") ?? "";
			const scopes = scopeRaw
				.split(/\s+/)
				.map((s) => s.trim())
				.filter(Boolean);

			return renderConsentPage({
				userEmail: sessionResult.user.email,
				userName: sessionResult.user.name,
				orgName: orgRow?.name ?? "Personal Workspace",
				role: personal.role,
				clientId,
				scopes,
			});
		}

		if (pathname === "/") {
			return renderHomePage(baseURL);
		}

		if (pathname === "/mcp") {
			const protectedHandler = requireMcpAuth(
				auth,
				async (authedRequest, accessTokenClaims) => {
					const tenant = await resolveTenantContext(env.AUTH_DB, accessTokenClaims);
					if (!tenant) {
						return withCors(
							Response.json(
								{
									jsonrpc: "2.0",
									error: {
										code: -32001,
										message: "Forbidden: active company membership could not be verified.",
									},
									id: null,
								},
								{ status: 403 },
							),
						);
					}

					const mcpHandler = createMcpHandler(() =>
						createServer(tenant, {
							onNotesChanged: () => mcpHandler.notify.resourcesChanged(),
						}),
					);
					return mcpHandler(authedRequest, env, ctx);
				},
				{ resource },
			);

			return withCors(await protectedHandler(request));
		}

		return new Response("Not Found", { status: 404 });
	},
} satisfies ExportedHandler<WorkerEnv>;

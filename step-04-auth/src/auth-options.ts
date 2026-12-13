import { cimd } from "@better-auth/cimd";
import { mcp } from "@better-auth/mcp";
import type { BetterAuthOptions } from "better-auth";
import { jwt, organization } from "better-auth/plugins";
import { fetchClientMetadataResource } from "./cimd-fetcher.ts";

export interface BuildAuthOptionsInput {
	database: BetterAuthOptions["database"];
	secret: string;
	baseURL: string;
	waitUntil?: (promise: Promise<unknown>) => void;
	customAccessTokenClaims?: NonNullable<Parameters<typeof mcp>[0]["customAccessTokenClaims"]>;
	afterUserCreate?: (user: { id: string; email: string; name: string }) => Promise<void>;
}

export const MCP_SCOPES = [
	"openid",
	"profile",
	"email",
	"offline_access",
	"notes:read",
	"notes:write",
] as const;

export function buildAuthOptions(input: BuildAuthOptionsInput) {
	const resource = `${input.baseURL.replace(/\/$/, "")}/mcp`;

	return {
		database: input.database,
		secret: input.secret,
		baseURL: input.baseURL,
		emailAndPassword: {
			enabled: true,
		},
		advanced: {
			ipAddress: {
				ipAddressHeaders: ["cf-connecting-ip"],
			},
			...(input.waitUntil && {
				backgroundTasks: {
					handler: input.waitUntil,
				},
			}),
		},
		...(input.afterUserCreate && {
			databaseHooks: {
				user: {
					create: {
						after: async (user: { id: string; email: string; name: string }) => {
							await input.afterUserCreate?.({
								id: user.id,
								email: user.email,
								name: user.name,
							});
						},
					},
				},
			},
		}),
		plugins: [
			jwt(),
			organization(),
			mcp({
				loginPage: "/login",
				consentPage: "/consent",
				resource,
				scopes: [...MCP_SCOPES],
				allowDynamicClientRegistration: true,
				allowUnauthenticatedClientRegistration: true,
				...(input.customAccessTokenClaims && {
					customAccessTokenClaims: input.customAccessTokenClaims,
				}),
			}),
			cimd({
				fetchClientMetadataResource,
				metadataProfile: "mcp-2026-07-28",
			}),
		],
	} satisfies BetterAuthOptions;
}

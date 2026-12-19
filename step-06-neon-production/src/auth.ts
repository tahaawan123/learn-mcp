import { betterAuth } from "better-auth";
import { buildAuthOptions } from "./auth-options.ts";
import { ensurePersonalOrganization } from "./tenant.ts";

export interface AuthEnv {
	AUTH_DB: D1Database;
	BETTER_AUTH_SECRET: string;
	BETTER_AUTH_URL?: string;
}

export function resolveBaseUrl(env: AuthEnv, request: Request): string {
	const configured = env.BETTER_AUTH_URL?.trim();
	if (configured) {
		return configured.replace(/\/$/, "");
	}
	return new URL(request.url).origin;
}

/**
 * Instantiates Better Auth per request using the request-scoped D1 binding
 * and Workers background waitUntil hook.
 */
export function createAuth(env: AuthEnv, request: Request, ctx?: ExecutionContext) {
	const baseURL = resolveBaseUrl(env, request);

	return betterAuth(
		buildAuthOptions({
			database: env.AUTH_DB,
			secret: env.BETTER_AUTH_SECRET,
			baseURL,
			...(ctx && {
				waitUntil: (promise: Promise<unknown>) => ctx.waitUntil(promise),
			}),
			afterUserCreate: async (user) => {
				await ensurePersonalOrganization(env.AUTH_DB, user);
			},
			customAccessTokenClaims: async ({ user, referenceId }) => {
				if (!user) {
					return {};
				}

				if (referenceId) {
					const membership = await env.AUTH_DB.prepare(
						"SELECT organizationId FROM member WHERE organizationId = ? AND userId = ? LIMIT 1",
					)
						.bind(referenceId, user.id)
						.first<{ organizationId: string }>();

					if (membership) {
						return { orgId: membership.organizationId };
					}
				}

				const personal = await ensurePersonalOrganization(env.AUTH_DB, {
					id: user.id,
					name: user.name,
					email: user.email,
				});
				return { orgId: personal.orgId };
			},
		}),
	);
}

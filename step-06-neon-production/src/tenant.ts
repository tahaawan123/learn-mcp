import type { JWTPayload } from "jose";

export interface TenantContext {
	orgId: string;
	orgName: string;
	userId: string;
	userEmail: string;
	userName: string;
	role: string;
}

export interface CompanyMember {
	id: string;
	userId: string;
	name: string;
	email: string;
	role: string;
	createdAt: string;
}

export function isAdminRole(role: string): boolean {
	return role === "admin" || role === "owner";
}

/**
 * Ensures a newly created or signing-in user belongs to at least one personal company
 * with the "admin" role. Idempotent across concurrent or repeated sign-ins.
 */
export async function ensurePersonalOrganization(
	db: D1Database,
	user: { id: string; name?: string | null; email: string },
): Promise<{ orgId: string; role: string }> {
	const existing = await db
		.prepare(
			"SELECT organizationId, role FROM member WHERE userId = ? ORDER BY createdAt ASC LIMIT 1",
		)
		.bind(user.id)
		.first<{ organizationId: string; role: string }>();

	if (existing) {
		return { orgId: existing.organizationId, role: existing.role };
	}

	const orgId = crypto.randomUUID();
	const memberId = crypto.randomUUID();
	const displayName = user.name?.trim() || user.email.split("@")[0] || "User";
	const orgName = `${displayName}'s Workspace`;
	const slug = `personal-${user.id.slice(0, 8)}-${crypto.randomUUID().slice(0, 4)}`;
	const now = new Date().toISOString();

	await db.batch([
		db
			.prepare("INSERT INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)")
			.bind(orgId, orgName, slug, now),
		db
			.prepare(
				"INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)",
			)
			.bind(memberId, orgId, user.id, "admin", now),
	]);

	return { orgId, role: "admin" };
}

/**
 * Resolves the caller's userId and orgId strictly from the verified JWT claims,
 * then re-checks current membership and role in D1 on every request.
 */
export async function resolveTenantContext(
	db: D1Database,
	claims: JWTPayload,
): Promise<TenantContext | null> {
	const userId = typeof claims.sub === "string" ? claims.sub.trim() : "";
	const orgId = typeof claims.orgId === "string" ? claims.orgId.trim() : "";

	if (!userId || !orgId) {
		return null;
	}

	const row = await db
		.prepare(
			`SELECT m.role AS role,
			        o.name AS orgName,
			        u.email AS email,
			        u.name AS userName
			 FROM member m
			 INNER JOIN organization o ON o.id = m.organizationId
			 INNER JOIN user u ON u.id = m.userId
			 WHERE m.organizationId = ? AND m.userId = ?
			 LIMIT 1`,
		)
		.bind(orgId, userId)
		.first<{
			role: string;
			orgName: string;
			email: string;
			userName: string;
		}>();

	if (!row) {
		return null;
	}

	return {
		orgId,
		orgName: row.orgName,
		userId,
		userEmail: row.email,
		userName: row.userName,
		role: row.role,
	};
}

export async function listCompanyMembers(db: D1Database, orgId: string): Promise<CompanyMember[]> {
	const result = await db
		.prepare(
			`SELECT m.id AS id,
			        m.userId AS userId,
			        u.name AS name,
			        u.email AS email,
			        m.role AS role,
			        m.createdAt AS createdAt
			 FROM member m
			 INNER JOIN user u ON u.id = m.userId
			 WHERE m.organizationId = ?
			 ORDER BY m.createdAt ASC`,
		)
		.bind(orgId)
		.all<CompanyMember>();

	return result.results;
}

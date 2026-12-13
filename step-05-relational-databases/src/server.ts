import { env } from "cloudflare:workers";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { withPgClient } from "./db/client.ts";
import {
	BusinessQuestionSchema,
	DesignTopicSchema,
	SchemaScopeSchema,
	answerBusinessQuestion,
	compareDesigns,
	describeSalesSchema,
} from "./sales-queries.ts";
import { type TenantContext, isAdminRole, listCompanyMembers } from "./tenant.ts";

const DescribeSchemaInputSchema = z.object({
	scope: SchemaScopeSchema.describe(
		"Which schema to inspect: 'all' (default), 'normalized' (3NF sales tables in public), or 'staging' (flat spreadsheet table).",
	),
});

const AnswerBusinessQuestionInputSchema = z.object({
	question: BusinessQuestionSchema.describe(
		"Named fixed analytics query to run for the signed-in company. Never pass raw SQL.",
	),
	limit: z
		.number()
		.int()
		.min(1)
		.max(50)
		.default(12)
		.describe("Maximum number of result rows to return (1 to 50, default 12)."),
});

const CompareDesignsInputSchema = z.object({
	topic: DesignTopicSchema.describe(
		"Which flat-vs-3NF anomaly comparison to run: 'customer_city_drift', 'product_rename_anomaly', 'multi_product_cells', or 'monthly_revenue_accuracy'.",
	),
});

const EmptyInputSchema = z.object({});

const DescribeSchemaOutputSchema = z.object({
	tables: z.array(
		z.object({
			schema: z.string(),
			table: z.string(),
			purpose: z.string(),
			columns: z.array(
				z.object({
					name: z.string(),
					type: z.string(),
					nullable: z.boolean(),
					isPrimaryKey: z.boolean(),
					references: z.string().optional(),
				}),
			),
		}),
	),
	designNotes: z.array(z.string()),
});

const AnswerBusinessQuestionOutputSchema = z.object({
	organizationId: z.string(),
	organizationName: z.string(),
	question: BusinessQuestionSchema,
	description: z.string(),
	rows: z.array(z.record(z.string(), z.unknown())),
});

const CompareDesignsOutputSchema = z.object({
	organizationId: z.string(),
	organizationName: z.string(),
	topic: DesignTopicSchema,
	flatDesignResult: z.array(z.record(z.string(), z.unknown())),
	normalizedDesignResult: z.array(z.record(z.string(), z.unknown())),
	anomalyExplanation: z.string(),
});

const ListCompanyMembersOutputSchema = z.object({
	organizationId: z.string(),
	organizationName: z.string(),
	members: z.array(
		z.object({
			id: z.string(),
			userId: z.string(),
			name: z.string(),
			email: z.string(),
			role: z.string(),
			createdAt: z.string(),
		}),
	),
});

function createErrorToolResult(message: string) {
	return {
		isError: true,
		content: [{ type: "text" as const, text: message }],
	};
}

export function createServer(tenant: TenantContext, databaseUrl?: string): McpServer {
	const server = new McpServer(
		{
			name: "learn-mcp-step-05",
			version: "0.5.0",
		},
		{
			capabilities: {
				tools: {},
			},
		},
	);

	function requireDatabaseUrl(): string {
		const url = databaseUrl?.trim();
		if (!url) {
			throw new Error("DATABASE_URL secret is not configured on this Worker.");
		}
		return url;
	}

	server.registerTool(
		"describe_schema",
		{
			title: "Describe sales database schema",
			description:
				"Inspects the Postgres sales database structure (tables, column types, primary keys, and foreign keys) without returning sample rows. Use this when explaining 1NF, 2NF, 3NF, composite multi-tenant keys (org_id), or why staging.flat_sales differs from the normalized tables.",
			inputSchema: DescribeSchemaInputSchema,
			outputSchema: DescribeSchemaOutputSchema,
			annotations: {
				readOnlyHint: true,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ scope }) => {
			try {
				const result = await withPgClient(requireDatabaseUrl(), (db) =>
					describeSalesSchema(db, scope),
				);
				const summaryLines = result.tables.map((t) => {
					const cols = t.columns
						.map((c) => {
							const badges = [
								c.isPrimaryKey ? "PK" : "",
								c.references ? `FK->${c.references}` : "",
								c.nullable ? "NULL" : "NOT NULL",
							]
								.filter(Boolean)
								.join(", ");
							return `${c.name}: ${c.type} (${badges})`;
						})
						.join("; ");
					return `- ${t.schema}.${t.table} — ${t.purpose}\n  Columns: ${cols}`;
				});
				return {
					content: [
						{
							type: "text",
							text: [
								`Described ${result.tables.length} tables (scope '${scope}'):`,
								...summaryLines,
								"Design notes:",
								...result.designNotes.map((n) => `- ${n}`),
							].join("\n"),
						},
					],
					structuredContent: result,
				};
			} catch (err) {
				return createErrorToolResult(
					err instanceof Error ? err.message : "Failed to inspect Postgres schema.",
				);
			}
		},
	);

	server.registerTool(
		"answer_business_question",
		{
			title: "Answer Stockroom sales question",
			description:
				"Runs one of ten fixed, parameterized SQL analytics queries scoped strictly to the signed-in user's company (org_id). Use this for revenue, top products, best customers, category breakdowns, city summaries, recent orders, price variance history, AOV, repeat buyers, or order status counts.",
			inputSchema: AnswerBusinessQuestionInputSchema,
			outputSchema: AnswerBusinessQuestionOutputSchema,
			annotations: {
				readOnlyHint: true,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ question, limit }) => {
			try {
				const result = await withPgClient(requireDatabaseUrl(), (db) =>
					answerBusinessQuestion(db, tenant.orgId, question, limit),
				);
				const body =
					result.rows.length === 0
						? `No rows found for company '${tenant.orgId}'. Run 'npm run db:seed ${tenant.orgId}' to load sample Stockroom sales for this workspace.`
						: JSON.stringify(result.rows, null, 2);
				return {
					content: [
						{
							type: "text",
							text: `${result.description} (${result.rows.length} row(s) for ${tenant.orgName}):\n${body}`,
						},
					],
					structuredContent: {
						organizationId: tenant.orgId,
						organizationName: tenant.orgName,
						...result,
					},
				};
			} catch (err) {
				return createErrorToolResult(
					err instanceof Error ? err.message : "Failed to execute business query.",
				);
			}
		},
	);

	server.registerTool(
		"compare_designs",
		{
			title: "Compare flat spreadsheet vs 3NF schema",
			description:
				"Runs side-by-side fixed queries against staging.flat_sales and the normalized 3NF tables for the signed-in company to demonstrate real update anomalies, customer city drift, product rename splits, and 1NF multi-product cell violations.",
			inputSchema: CompareDesignsInputSchema,
			outputSchema: CompareDesignsOutputSchema,
			annotations: {
				readOnlyHint: true,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ topic }) => {
			try {
				const result = await withPgClient(requireDatabaseUrl(), (db) =>
					compareDesigns(db, tenant.orgId, topic),
				);
				return {
					content: [
						{
							type: "text",
							text: [
								`Comparison for '${topic}' (${tenant.orgName}):`,
								result.anomalyExplanation,
								`Flat design (staging.flat_sales): ${JSON.stringify(result.flatDesignResult, null, 2)}`,
								`Normalized 3NF design: ${JSON.stringify(result.normalizedDesignResult, null, 2)}`,
							].join("\n\n"),
						},
					],
					structuredContent: {
						organizationId: tenant.orgId,
						organizationName: tenant.orgName,
						...result,
					},
				};
			} catch (err) {
				return createErrorToolResult(
					err instanceof Error ? err.message : "Failed to compare flat vs 3NF designs.",
				);
			}
		},
	);

	server.registerTool(
		"list_company_members",
		{
			title: "List company members",
			description:
				"Lists members and roles in the signed-in caller's company from D1. Restricted to users whose live D1 role is admin or owner.",
			inputSchema: EmptyInputSchema,
			outputSchema: ListCompanyMembersOutputSchema,
			annotations: {
				readOnlyHint: true,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async () => {
			if (!isAdminRole(tenant.role)) {
				return createErrorToolResult(
					`403 Forbidden: role '${tenant.role}' cannot list company members. Only company admins can call this tool.`,
				);
			}

			const members = await listCompanyMembers(env.AUTH_DB, tenant.orgId);
			return {
				content: [
					{
						type: "text",
						text: `${tenant.orgName} (orgId: ${tenant.orgId}) has ${members.length} member(s):\n${JSON.stringify(members, null, 2)}`,
					},
				],
				structuredContent: {
					organizationId: tenant.orgId,
					organizationName: tenant.orgName,
					members,
				},
			};
		},
	);

	return server;
}

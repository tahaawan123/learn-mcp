import { env } from "cloudflare:workers";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { withPgClient } from "./db/client.ts";
import { SafeToolError, forTenant } from "./db/tenant-db.ts";
import {
	BusinessQuestionSchema,
	CreateOrderInputSchema,
	DesignTopicSchema,
	ListOrdersFilterSchema,
	SalesSummaryGroupSchema,
	GetSalesSummaryInputSchema,
	SchemaScopeSchema,
	answerBusinessQuestion,
	compareDesigns,
	createOrder,
	describeSalesSchema,
	getSalesSummary,
	listOrders,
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

const ListOrdersOutputSchema = z.object({
	organizationId: z.string(),
	organizationName: z.string(),
	orders: z.array(
		z.object({
			orderId: z.string(),
			orderDate: z.string(),
			status: z.string(),
			customerId: z.string(),
			customerName: z.string(),
			city: z.string(),
			itemCount: z.number().int(),
			orderTotal: z.number(),
			itemsSummary: z.string(),
		}),
	),
	totalMatching: z.number().int(),
	hasMore: z.boolean(),
	nextCursor: z.string().optional(),
});

const GetSalesSummaryOutputSchema = z.object({
	organizationId: z.string(),
	organizationName: z.string(),
	groupBy: SalesSummaryGroupSchema,
	totalOrders: z.number().int(),
	totalRevenue: z.number(),
	rows: z.array(z.record(z.string(), z.unknown())),
});

const CreateOrderOutputSchema = z.object({
	organizationId: z.string(),
	organizationName: z.string(),
	orderId: z.string(),
	orderDate: z.string(),
	status: z.string(),
	customerId: z.string(),
	customerName: z.string(),
	lineCount: z.number().int(),
	orderTotal: z.number(),
	items: z.array(
		z.object({
			lineNo: z.number().int(),
			productId: z.string(),
			productName: z.string(),
			quantity: z.number().int(),
			unitPrice: z.number(),
		}),
	),
});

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

function toSafeToolError(err: unknown, fallbackMessage: string) {
	if (err instanceof SafeToolError) {
		return createErrorToolResult(err.message);
	}
	// Never log row values or tenant credentials; log only the safe error class/message.
	console.error("[mcp-tool] error:", err instanceof Error ? err.name : "UnknownError");
	return createErrorToolResult(fallbackMessage);
}

export function createServer(
	tenant: TenantContext,
	hyperdriveConnectionString?: string,
): McpServer {
	const server = new McpServer(
		{
			name: "learn-mcp-step-06",
			version: "0.6.0",
		},
		{
			capabilities: {
				tools: {},
			},
		},
	);

	function runForTenant<T>(fn: Parameters<typeof forTenant<T>>[2]): Promise<T> {
		const conn = hyperdriveConnectionString?.trim();
		if (!conn) {
			throw new SafeToolError("Hyperdrive DB binding is not configured.");
		}
		return withPgClient(conn, (db) => forTenant(db, tenant.orgId, fn));
	}

	server.registerTool(
		"list_orders",
		{
			title: "List company orders (paginated)",
			description:
				"Pages through Stockroom orders for the signed-in company with optional filters (customerId, productId, status, fromDate, toDate) and keyset cursor pagination. Enforced by Hyperdrive + PostgreSQL row-level security.",
			inputSchema: ListOrdersFilterSchema,
			outputSchema: ListOrdersOutputSchema,
			annotations: {
				readOnlyHint: true,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async (filters) => {
			try {
				const page = await runForTenant((tx) => listOrders(tx, tenant.orgId, filters));
				const text =
					page.orders.length === 0
						? `No matching orders found for ${tenant.orgName} (totalMatching: 0).`
						: [
								`Showing ${page.orders.length} of ${page.totalMatching} order(s) for ${tenant.orgName}${page.hasMore ? ` (nextCursor: ${page.nextCursor})` : ""}:`,
								JSON.stringify(page.orders, null, 2),
							].join("\n");
				return {
					content: [{ type: "text", text }],
					structuredContent: {
						organizationId: tenant.orgId,
						organizationName: tenant.orgName,
						...page,
					},
				};
			} catch (err) {
				return toSafeToolError(err, "Could not list company orders.");
			}
		},
	);

	server.registerTool(
		"get_sales_summary",
		{
			title: "Get company sales summary",
			description:
				"Returns compact aggregated sales totals grouped by 'month', 'product', or 'customer' (with optional date range and status filters) for the signed-in company. Also exposes customer_id and product_id values needed by create_order.",
			inputSchema: GetSalesSummaryInputSchema,
			outputSchema: GetSalesSummaryOutputSchema,
			annotations: {
				readOnlyHint: true,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async (input) => {
			try {
				const summary = await runForTenant((tx) => getSalesSummary(tx, tenant.orgId, input));
				return {
					content: [
						{
							type: "text",
							text: [
								`Sales summary by ${summary.groupBy} for ${tenant.orgName} (${summary.totalOrders} orders, total revenue ${summary.totalRevenue}):`,
								JSON.stringify(summary.rows, null, 2),
							].join("\n"),
						},
					],
					structuredContent: {
						organizationId: tenant.orgId,
						organizationName: tenant.orgName,
						...summary,
					},
				};
			} catch (err) {
				return toSafeToolError(err, "Could not compute sales summary.");
			}
		},
	);

	server.registerTool(
		"create_order",
		{
			title: "Create a new order",
			description:
				"Creates a new order and its line items atomically in one transaction for the signed-in company, copying each product's current catalog_price into order_items.unit_price.",
			inputSchema: CreateOrderInputSchema,
			outputSchema: CreateOrderOutputSchema,
			annotations: {
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: false,
				openWorldHint: false,
			},
		},
		async (input) => {
			try {
				const created = await runForTenant((tx) => createOrder(tx, tenant.orgId, input));
				return {
					content: [
						{
							type: "text",
							text: [
								`Created order ${created.orderId} for ${created.customerName} (${created.orderDate}, status: ${created.status}, total: ${created.orderTotal}):`,
								JSON.stringify(created.items, null, 2),
							].join("\n"),
						},
					],
					structuredContent: {
						organizationId: tenant.orgId,
						organizationName: tenant.orgName,
						...created,
					},
				};
			} catch (err) {
				return toSafeToolError(err, "Could not create order due to a database constraint.");
			}
		},
	);

	server.registerTool(
		"describe_schema",
		{
			title: "Describe sales database schema",
			description:
				"Inspects the Postgres sales database structure (tables, column types, primary keys, and foreign keys) without returning sample rows.",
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
				const result = await runForTenant((tx) => describeSalesSchema(tx, scope));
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
				return toSafeToolError(err, "Failed to inspect Postgres schema.");
			}
		},
	);

	server.registerTool(
		"answer_business_question",
		{
			title: "Answer Stockroom sales question",
			description:
				"Runs one of ten fixed, parameterized SQL analytics queries scoped strictly to the signed-in user's company (org_id) under row-level security.",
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
				const result = await runForTenant((tx) =>
					answerBusinessQuestion(tx, tenant.orgId, question, limit),
				);
				const body =
					result.rows.length === 0
						? `No rows found for company '${tenant.orgId}'.`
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
				return toSafeToolError(err, "Failed to execute business query.");
			}
		},
	);

	server.registerTool(
		"compare_designs",
		{
			title: "Compare flat spreadsheet vs 3NF schema",
			description:
				"Runs side-by-side fixed queries against staging.flat_sales and the normalized 3NF tables for the signed-in company.",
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
				const result = await runForTenant((tx) => compareDesigns(tx, tenant.orgId, topic));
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
				return toSafeToolError(err, "Failed to compare flat vs 3NF designs.");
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

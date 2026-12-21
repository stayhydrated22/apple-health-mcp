import { createMcpHandler } from "mcp-handler";
import { z } from "zod";
import { isAuthorized } from "@/lib/auth";
import { baseUrl } from "@/lib/oauth";
import { getDb } from "@/lib/db";
import { listMetrics } from "@/lib/tools/list-metrics";
import { queryMetric } from "@/lib/tools/query-metric";
import { listWorkouts } from "@/lib/tools/list-workouts";
import { queryEvents } from "@/lib/tools/query-events";
import { latestSnapshot } from "@/lib/tools/latest-snapshot";
import { healthSql } from "@/lib/tools/health-sql";
import { clockifyTime } from "@/lib/tools/clockify";
import { bankBalances, bankTransactions } from "@/lib/tools/bank";
import { stockQuotes } from "@/lib/tools/quote";
import { bolRevenue, bolRequest } from "@/lib/tools/bol";
// hey test
export const maxDuration = 60;

// Wrap each tool's JSON result in the MCP text-content envelope.
const ok = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] });
const fail = (msg: string) => ({ content: [{ type: "text" as const, text: `Error: ${msg}` }], isError: true });

const handler = createMcpHandler((server) => {
  server.registerTool("list_metrics",
    { title: "List metrics", description: "List available Apple Health metric types with units, sample counts, and date ranges.", inputSchema: {} },
    async () => ok(await listMetrics(getDb())));

  server.registerTool("query_metric",
    { title: "Query a metric", description: "Query a metric over a date range. aggregation: raw|hourly|daily|avg|sum|min|max.",
      inputSchema: { name: z.string(), start: z.string(), end: z.string(),
        aggregation: z.enum(["raw", "hourly", "daily", "avg", "sum", "min", "max"]).default("daily") } },
    async (a) => ok(await queryMetric(getDb(), a)));

  server.registerTool("list_workouts",
    { title: "List workouts", description: "List workouts in a date range, optionally filtered by type.",
      inputSchema: { start: z.string(), end: z.string(), type: z.string().optional() } },
    async (a) => ok(await listWorkouts(getDb(), a)));

  server.registerTool("query_events",
    { title: "Query health events", description: "Query long-tail data: ecg, stateOfMind, symptoms, medications, cycleTracking, heartRateNotifications.",
      inputSchema: { eventType: z.enum(["ecg", "stateOfMind", "symptoms", "medications", "cycleTracking", "heartRateNotifications"]),
        start: z.string(), end: z.string() } },
    async (a) => ok(await queryEvents(getDb(), a)));

  server.registerTool("latest_snapshot",
    { title: "Latest snapshot", description: "Most recent value for every metric — a quick current-status overview.", inputSchema: {} },
    async () => ok(await latestSnapshot(getDb())));

  server.registerTool("health_sql",
    { title: "Read-only SQL", description: "Run a single read-only SELECT/WITH query over tables: metric_samples, workouts, health_events.",
      inputSchema: { query: z.string() } },
    async ({ query }) => {
      try { return ok(await healthSql(getDb(), query)); }
      catch (e) { return fail(e instanceof Error ? e.message : "query failed"); }
    });

  server.registerTool(
    "clockify_time",
    {
      title: "Clockify time entries",
      description:
        "Your Clockify time entries between start and end (ISO dates), one row per entry: date (Amsterdam), project, task, description, hours, running.",
      inputSchema: { start: z.string(), end: z.string() },
    },
    async ({ start, end }) => {
      try {
        return ok(await clockifyTime(start, end));
      } catch (e) {
        return fail(e instanceof Error ? e.message : String(e));
      }
    }
  );
    server.registerTool(
    "bank_balances",
    { title: "Bank balances", description: "Current balances of my linked Revolut account(s).", inputSchema: {} },
    async () => {
      try { return ok(await bankBalances()); }
      catch (e) { return fail(e instanceof Error ? e.message : String(e)); }
    }
  );

  server.registerTool(
    "bank_transactions",
    {
      title: "Bank transactions",
      description: "Transactions of my linked Revolut account(s) from date_from (YYYY-MM-DD) to optional date_to. Negative amount = money out.",
      inputSchema: { date_from: z.string(), date_to: z.string().optional() },
    },
    async ({ date_from, date_to }) => {
      try { return ok(await bankTransactions(date_from, date_to)); }
      catch (e) { return fail(e instanceof Error ? e.message : String(e)); }
    }
  );
  
    server.registerTool(
    "stock_quotes",
    {
      title: "Stock quotes",
      description: "Current price of stocks (comma-separated tickers, e.g. MSTR) in USD and EUR, with today's change.",
      inputSchema: { symbols: z.string() },
    },
    async ({ symbols }) => {
      try { return ok(await stockQuotes(symbols)); }
      catch (e) { return fail(e instanceof Error ? e.message : String(e)); }
    }
  );
    server.registerTool(
    "bol_revenue",
    { title: "bol.com revenue", description: "My bol.com revenue per day (incl. VAT, cancelled items left out) for the last N days, max 90.",
      inputSchema: { days: z.number().default(60) } },
    async ({ days }) => {
      try { return ok(await bolRevenue(days)); }
      catch (e) { return fail(e instanceof Error ? e.message : String(e)); }
    }
  );

  server.registerTool(
    "bol_get",
    { title: "bol.com read", description: "Read-only GET on my bol.com Retailer API, e.g. /orders, /orders/{id}, /returns?handled=false, /shipments, /inventory, /invoices?period-start-date=YYYY-MM-DD&period-end-date=YYYY-MM-DD, /commission/{ean}?unit-price=150, /insights/..., /offers/{offerId}, /process-status/{id}. version = API version (10, or 11 for offers). csv = true for CSV exports.",
      inputSchema: { path: z.string(), version: z.number().default(10), csv: z.boolean().default(false) } },
    async ({ path, version, csv }) => {
      try { return ok(await bolRequest("GET", path, { version, csv })); }
      catch (e) { return fail(e instanceof Error ? e.message : String(e)); }
    }
  );

  server.registerTool(
    "bol_write",
    { title: "bol.com change", description: "CHANGES my bol.com shop (POST/PUT/DELETE on the Retailer API), e.g. PUT /offers/{offerId}/price, PUT /offers/{offerId}/stock, PUT /returns/{rmaId}, POST /shipments, POST /offers/export. Only call after I have approved the exact change.",
      inputSchema: { method: z.enum(["POST", "PUT", "DELETE"]), path: z.string(), body: z.any().optional(), version: z.number().default(10) } },
    async ({ method, path, body, version }) => {
      try { return ok(await bolRequest(method, path, { version, body })); }
      catch (e) { return fail(e instanceof Error ? e.message : String(e)); }
    }
  );
}, undefined, {
  // basePath MUST match where the [transport] segment is mounted, else the handler
  // 404s every request. Our route lives at app/api/[transport]/route.ts → "/api".
  basePath: "/api",
  maxDuration: 60,
});

// Gate the MCP endpoint. Accept the static secret (Claude Code / ?key) OR a valid
// OAuth access token (claude.ai web/mobile). On rejection, return a 401 with a
// WWW-Authenticate challenge pointing at our protected-resource metadata, which is
// what makes claude.ai start the OAuth flow.
async function authed(req: Request): Promise<Response> {
  if (!isAuthorized(req)) {
    return new Response(JSON.stringify({ error: "unauthorized" }), {
      status: 401,
      headers: {
        "content-type": "application/json",
        "WWW-Authenticate": `Bearer resource_metadata="${baseUrl(req)}/.well-known/oauth-protected-resource"`,
      },
    });
  }
  return handler(req);
}

export { authed as GET, authed as POST };

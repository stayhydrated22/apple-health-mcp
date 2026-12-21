import { neon } from "@neondatabase/serverless";

const API = "https://api.bol.com/retailer";
const sqlc = () => neon(process.env.DATABASE_URL!);

// ---------- Login (token is reused until shortly before it expires) ----------
let cached: { token: string; until: number } | null = null;

async function token(): Promise<string> {
  if (cached && Date.now() < cached.until) return cached.token;
  const id = process.env.BOL_CLIENT_ID, secret = process.env.BOL_CLIENT_SECRET;
  if (!id || !secret) throw new Error("BOL_CLIENT_ID / BOL_CLIENT_SECRET are not set in Vercel");
  const r = await fetch("https://login.bol.com/token?grant_type=client_credentials", {
    method: "POST",
    headers: { Authorization: "Basic " + Buffer.from(`${id}:${secret}`).toString("base64"), Accept: "application/json" },
    cache: "no-store",
  });
  if (!r.ok) throw new Error(`bol login failed: ${r.status} ${await r.text()}`);
  const j = await r.json();
  cached = { token: j.access_token, until: Date.now() + (Number(j.expires_in ?? 299) - 30) * 1000 };
  return cached.token;
}

// ---------- General request (used by bol_get and bol_write) ----------
class RateLimited extends Error {}

function checkPath(path: string) {
  if (!path.startsWith("/") || path.includes("://") || path.includes("..")) throw new Error("path must start with / (e.g. /orders)");
}

export async function bolRequest(method: string, path: string, opts: { version?: number; body?: unknown; csv?: boolean } = {}) {
  checkPath(path);
  const v = opts.version ?? 10;
  const type = `application/vnd.retailer.v${v}+${opts.csv ? "csv" : "json"}`;
  const headers: Record<string, string> = { Authorization: `Bearer ${await token()}`, Accept: type };
  if (opts.body !== undefined) headers["Content-Type"] = `application/vnd.retailer.v${v}+json`;
  const r = await fetch(API + path, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    cache: "no-store",
  });
  if (r.status === 429) throw new RateLimited(`bol rate limit reached, retry after ${r.headers.get("retry-after") ?? "?"} s`);
  if (r.status === 401) cached = null; // token expired: log in again next time instead of resending it
  const text = await r.text();
  if (!r.ok) throw new Error(`bol ${method} ${path} (v${v}): ${r.status} ${text.slice(0, 800)}`);
  if (!text) return { status: r.status };
  try { return JSON.parse(text); } catch { return { status: r.status, text }; }
}

const get = (path: string) =>
  bolRequest("GET", path).catch((e) => {
    if (String(e).includes(" 404 ")) return null;
    throw e;
  });

// ---------- Local storage of order items (no customer personal data) ----------
async function ensureTables() {
  const q = sqlc();
  await q`CREATE TABLE IF NOT EXISTS bol_order_items (
    order_item_id text PRIMARY KEY,
    order_id text NOT NULL,
    placed timestamptz NOT NULL,
    ean text,
    title text,
    quantity int NOT NULL,
    cancelled int NOT NULL DEFAULT 0,
    unit_price numeric NOT NULL DEFAULT 0,
    updated_at timestamptz NOT NULL DEFAULT now()
  )`;
  await q`CREATE TABLE IF NOT EXISTS bol_sync_days (day date PRIMARY KEY, synced_at timestamptz NOT NULL DEFAULT now())`;
  await q`CREATE TABLE IF NOT EXISTS bol_sync_meta (id int PRIMARY KEY, last_run timestamptz)`;
}

const ams = (d: Date) => d.toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" });

// Sync orders day by day (bol's latest-change-date = one exact day).
// Runs at most once every 15 minutes; stops at bol's rate limit or after ~40 s and continues on the next call.
// Past days are synced once; the last 2 days are re-checked each run.
async function syncOrders(days: number): Promise<string> {
  const q = sqlc();
  const last = await q`SELECT last_run FROM bol_sync_meta WHERE id = 1`;
  if (last.length && Date.now() - new Date(last[0].last_run).getTime() < 15 * 60000) {
    return "skipped (synced less than 15 min ago)";
  }
  await q`INSERT INTO bol_sync_meta (id, last_run) VALUES (1, now()) ON CONFLICT (id) DO UPDATE SET last_run = now()`;

  const started = Date.now();
  const done = new Set((await q`SELECT to_char(day, 'YYYY-MM-DD') AS day FROM bol_sync_days`).map((r: any) => r.day));
  const today = new Date();

  try {
    for (let i = 0; i < days; i++) {
      const day = ams(new Date(today.getTime() - i * 86400000));
      const recent = i < 2;
      if (done.has(day) && !recent) continue;
      if (Date.now() - started > 40000) return "partial (time limit, continues next load)";

      for (let page = 1; page <= 50; page++) {
        const list = await get(`/orders?status=ALL&fulfilment-method=ALL&page=${page}&latest-change-date=${day}`);
        const orders = list?.orders ?? [];

        for (const o of orders) {
          const known = await q`SELECT 1 FROM bol_order_items WHERE order_id = ${o.orderId} LIMIT 1`;
          const changed = (o.orderItems ?? []).some(
            (it: any) => Number(it.quantityCancelled ?? 0) > 0 || it.cancellationRequest
          );
          if (known.length && !changed) continue;

          const d = await get(`/orders/${o.orderId}`);
          for (const it of d?.orderItems ?? []) {
            await q`INSERT INTO bol_order_items
                (order_item_id, order_id, placed, ean, title, quantity, cancelled, unit_price, updated_at)
              VALUES (${it.orderItemId}, ${o.orderId}, ${o.orderPlacedDateTime},
                      ${it.product?.ean ?? it.ean ?? null}, ${it.product?.title ?? null},
                      ${Number(it.quantity ?? 0)}, ${Number(it.quantityCancelled ?? 0)}, ${Number(it.unitPrice ?? 0)}, now())
              ON CONFLICT (order_item_id) DO UPDATE SET
                quantity = EXCLUDED.quantity,
                cancelled = EXCLUDED.cancelled,
                unit_price = EXCLUDED.unit_price,
                title = COALESCE(EXCLUDED.title, bol_order_items.title),
                updated_at = now()`;
          }
        }
        if (orders.length < 50) break;
      }

      if (!recent) {
        await q`INSERT INTO bol_sync_days (day) VALUES (${day}) ON CONFLICT (day) DO UPDATE SET synced_at = now()`;
      }
    }
  } catch (e) {
    if (e instanceof RateLimited) return "partial (" + e.message + ", continues next load)";
    throw e;
  }
  return "complete";
}

// ---------- Revenue per day (used by bol_revenue and the dashboard) ----------
// Amsterdam date of the order, incl. VAT, cancelled items left out, last N days (max 90).
export async function bolRevenue(days = 60) {
  const n = Math.min(Math.max(days, 1), 90);
  await ensureTables();
  const sync = await syncOrders(n);
  const q = sqlc();
  const daily = await q`
    SELECT to_char((placed AT TIME ZONE 'Europe/Amsterdam')::date, 'YYYY-MM-DD') AS day,
      round(sum(unit_price * greatest(quantity - cancelled, 0))::numeric, 2)::float8 AS revenue,
      count(DISTINCT order_id) FILTER (WHERE quantity - cancelled > 0)::int AS orders,
      sum(greatest(quantity - cancelled, 0))::int AS items
    FROM bol_order_items
    WHERE placed >= now() - make_interval(days => ${n})
    GROUP BY 1
    ORDER BY 1`;
  return { days: n, sync, daily };
}

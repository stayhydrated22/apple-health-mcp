const API = "https://api.bol.com/retailer";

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

function checkPath(path: string) {
  if (!path.startsWith("/") || path.includes("://") || path.includes("..")) throw new Error("path must start with / (e.g. /orders)");
}

export async function bolRequest(method: string, path: string, opts: { version?: number; body?: unknown; csv?: boolean } = {}) {
  checkPath(path);
  const v = opts.version ?? 10;
  const type = `application/vnd.retailer.v${v}+${opts.csv ? "csv" : "json"}`;
  const headers: Record<string, string> = { Authorization: `Bearer ${await token()}`, Accept: type };
  if (opts.body !== undefined) headers["Content-Type"] = `application/vnd.retailer.v${v}+json`;
  const r = await fetch(API + path, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body), cache: "no-store" });
  const text = await r.text();
  if (!r.ok) throw new Error(`bol ${method} ${path} (v${v}): ${r.status} ${text.slice(0, 800)}`);
  if (!text) return { status: r.status };
  try { return JSON.parse(text); } catch { return { status: r.status, text }; }
}

const get = (path: string) => bolRequest("GET", path).catch((e) => { if (String(e).includes(" 404 ")) return null; throw e; });

export async function bolRevenue(days = 60) {
  const since = new Date(Date.now() - Math.min(days, 90) * 86400000).toISOString().slice(0, 10);
  const items: any[] = [];
  for (let page = 1; page <= 20; page++) {
    const list = await get(`/orders?status=ALL&fulfilment-method=ALL&page=${page}&latest-change-date=${since}`);
    const orders = list?.orders ?? [];
    if (!orders.length) break;
    for (const o of orders) {
      const d = await get(`/orders/${o.orderId}`);
      for (const it of d?.orderItems ?? []) {
        const qty = Number(it.quantity ?? 0) - Number(it.quantityCancelled ?? 0);
        if (qty <= 0) continue;
        const day = new Date(o.orderPlacedDateTime).toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" });
        items.push({ day, order_id: o.orderId, ean: it.product?.ean ?? it.ean, title: it.product?.title ?? null, quantity: qty, revenue: Number(it.unitPrice ?? 0) * qty });
      }
    }
  }
  const byDay: Record<string, { day: string; revenue: number; orders: Set<string>; items: number }> = {};
  for (const i of items) {
    const b = (byDay[i.day] ??= { day: i.day, revenue: 0, orders: new Set(), items: 0 });
    b.revenue += i.revenue; b.orders.add(i.order_id); b.items += i.quantity;
  }
  const daily = Object.values(byDay)
    .map((b) => ({ day: b.day, revenue: Math.round(b.revenue * 100) / 100, orders: b.orders.size, items: b.items }))
    .sort((a, b) => a.day.localeCompare(b.day));
  return { since, daily, items };
}

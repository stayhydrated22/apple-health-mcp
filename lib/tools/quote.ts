import { z } from "zod";

async function eurPerUsd(): Promise<number | null> {
  for (const base of ["https://api.frankfurter.dev/v1", "https://api.frankfurter.app"]) {
    try {
      const r = await fetch(`${base}/latest?from=USD&to=EUR`, { cache: "no-store" });
      if (r.ok) { const j = await r.json(); if (j?.rates?.EUR) return Number(j.rates.EUR); }
    } catch {}
  }
  return null;
}

export function registerQuoteTools(server: any) {
  server.tool(
    "stock_quote",
    "Current stock price from Finnhub (USD), plus the USD→EUR rate.",
    { symbol: z.string().default("MSTR") },
    async ({ symbol }: { symbol: string }) => {
      const key = process.env.FINNHUB_API_KEY;
      if (!key) return { content: [{ type: "text", text: JSON.stringify({ error: "FINNHUB_API_KEY is not set" }) }] };
      const r = await fetch(`https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(symbol)}&token=${key}`, { cache: "no-store" });
      const q = await r.json();
      const fx = await eurPerUsd();
      const out = {
        symbol,
        usd: q?.c ?? null,
        prev_close_usd: q?.pc ?? null,
        change_pct: q?.dp ?? null,
        eur_per_usd: fx,
        eur: q?.c && fx ? Math.round(q.c * fx * 100) / 100 : null,
        time: q?.t ? new Date(q.t * 1000).toISOString() : null,
      };
      return { content: [{ type: "text", text: JSON.stringify(out) }] };
    }
  );
}

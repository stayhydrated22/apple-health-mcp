import "server-only";

async function eurPerUsd(): Promise<number | null> {
  for (const base of ["https://api.frankfurter.dev/v1", "https://api.frankfurter.app"]) {
    try {
      const r = await fetch(`${base}/latest?from=USD&to=EUR`, { cache: "no-store" });
      if (r.ok) {
        const j = await r.json();
        if (j?.rates?.EUR) return Number(j.rates.EUR);
      }
    } catch {}
  }
  return null;
}

export async function stockQuotes(symbols: string) {
  const key = process.env.FINNHUB_API_KEY;
  if (!key) throw new Error("FINNHUB_API_KEY is not set in Vercel");
  const list = symbols.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
  const fx = await eurPerUsd();
  const quotes = [];
  for (const symbol of list) {
    const r = await fetch(
      `https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(symbol)}&token=${key}`,
      { cache: "no-store" }
    );
    if (!r.ok) throw new Error(`Finnhub answered ${r.status} for ${symbol}`);
    const q = await r.json();
    quotes.push({
      symbol,
      price_usd: q?.c ?? null,
      price_eur: q?.c && fx ? Math.round(q.c * fx * 100) / 100 : null,
      change_pct: q?.dp ?? null,
      prev_close_usd: q?.pc ?? null,
      time: q?.t ? new Date(q.t * 1000).toISOString() : null,
    });
  }
  return { eur_per_usd: fx, quotes };
}

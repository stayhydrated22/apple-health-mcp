export async function stockQuotes(symbols: string) {
  const key = process.env.FINNHUB_API_KEY;
  if (!key) throw new Error("FINNHUB_API_KEY is not set in Vercel");
  const list = symbols.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);

  const fxRes = await fetch("https://api.frankfurter.app/latest?from=USD&to=EUR");
  if (!fxRes.ok) throw new Error(`FX ${fxRes.status}`);
  const fx = await fxRes.json();
  const usdToEur = Number(fx.rates?.EUR);

  const out = [];
  for (const symbol of list) {
    const res = await fetch(`https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(symbol)}&token=${key}`);
    if (!res.ok) throw new Error(`Finnhub ${res.status}: ${await res.text()}`);
    const q = await res.json();
    out.push({
      symbol,
      price_usd: Number(q.c),
      prev_close_usd: Number(q.pc),
      change_pct: Number(q.dp),
      price_eur: Math.round(Number(q.c) * usdToEur * 100) / 100,
      usd_to_eur: usdToEur,
      time: q.t ? new Date(q.t * 1000).toISOString() : null,
    });
  }
  return out;
}

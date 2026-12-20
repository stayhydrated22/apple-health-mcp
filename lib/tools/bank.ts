import { createSign, randomUUID } from "crypto";

const API = "https://api.enablebanking.com";
const b64url = (s: string | Buffer) => Buffer.from(s).toString("base64url");

function normalizePem(raw?: string) {
  if (!raw) return undefined;
  let s = raw.replace(/\\n/g, "\n").trim();
  const m = s.match(/-----BEGIN ([A-Z ]+)-----([\s\S]*?)-----END \1-----/);
  const label = m ? m[1] : "PRIVATE KEY";
  const body = (m ? m[2] : s).replace(/[^A-Za-z0-9+/=]/g, "");
  const lines = body.match(/.{1,64}/g) || [];
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----\n`;
}

function jwt() {
  const appId = process.env.EB_APP_ID;
  const key = normalizePem(process.env.EB_PRIVATE_KEY);
  if (!appId || !key) throw new Error("EB_APP_ID or EB_PRIVATE_KEY is not set in Vercel");
  const iat = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ typ: "JWT", alg: "RS256", kid: appId }));
  const body = b64url(JSON.stringify({ iss: "enablebanking.com", aud: "api.enablebanking.com", iat, exp: iat + 3600 }));
  const signer = createSign("RSA-SHA256");
  signer.update(`${head}.${body}`);
  return `${head}.${body}.${signer.sign(key).toString("base64url")}`;
}

async function eb(path: string, init: RequestInit = {}) {
  const res = await fetch(API + path, {
    ...init,
    headers: { Authorization: `Bearer ${jwt()}`, "Content-Type": "application/json", ...(init.headers || {}) },
  });
  if (!res.ok) throw new Error(`Enable Banking ${res.status}: ${await res.text()}`);
  return res.json();
}

export async function startAuth(redirectUrl: string) {
  const validUntil = new Date(Date.now() + 90 * 24 * 3600 * 1000).toISOString();
  return eb("/auth", {
    method: "POST",
    body: JSON.stringify({
      access: { valid_until: validUntil },
      aspsp: { name: "Revolut", country: "NL" },
      state: randomUUID(),
      redirect_url: redirectUrl,
      psu_type: "personal",
    }),
  });
}

export async function createSession(code: string) {
  return eb("/sessions", { method: "POST", body: JSON.stringify({ code }) });
}

const accountUids = () =>
  (process.env.EB_ACCOUNT_UIDS || "").split(",").map((s) => s.trim()).filter(Boolean);

export async function bankBalances() {
  const uids = accountUids();
  if (!uids.length) throw new Error("No bank account connected yet (EB_ACCOUNT_UIDS is empty)");
  const out = [];
  for (const uid of uids) {
    const data = await eb(`/accounts/${uid}/balances`);
    for (const b of data.balances || []) {
      out.push({
        account: uid,
        type: b.balance_type,
        name: b.name ?? null,
        amount: Number(b.balance_amount?.amount),
        currency: b.balance_amount?.currency,
        date: b.reference_date ?? null,
      });
    }
  }
  return out;
}

export async function bankTransactions(dateFrom: string, dateTo?: string) {
  const uids = accountUids();
  if (!uids.length) throw new Error("No bank account connected yet (EB_ACCOUNT_UIDS is empty)");
  const rows = [];
  for (const uid of uids) {
    let cont: string | undefined;
    for (let page = 0; page < 20; page++) {
      const q = new URLSearchParams({ date_from: dateFrom });
      if (dateTo) q.set("date_to", dateTo);
      if (cont) q.set("continuation_key", cont);
      const data = await eb(`/accounts/${uid}/transactions?${q}`);
      for (const t of data.transactions || []) {
        const amt = Number(t.transaction_amount?.amount);
        const out = t.credit_debit_indicator === "DBIT";
        rows.push({
          date: t.booking_date ?? t.value_date ?? t.transaction_date ?? null,
          amount: out ? -Math.abs(amt) : Math.abs(amt),
          currency: t.transaction_amount?.currency,
          counterparty: (out ? t.creditor?.name : t.debtor?.name) ?? null,
          description: Array.isArray(t.remittance_information) ? t.remittance_information.join(" ") : (t.remittance_information ?? ""),
          status: t.status ?? null,
        });
      }
      cont = data.continuation_key;
      if (!cont) break;
    }
  }
  return rows.sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

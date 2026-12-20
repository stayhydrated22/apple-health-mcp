import { createSession } from "@/lib/tools/bank";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const code = new URL(req.url).searchParams.get("code");
  if (!code) return new Response("No code in the URL. Start again from /api/bank/start.", { status: 400 });
  try {
    const s = await createSession(code);
    const uids = (s.accounts || []).map((a: { uid: string }) => a.uid).join(",");
    const html = `<html><body style="font-family:sans-serif;max-width:640px;margin:40px auto">
      <h2>Bank connected ✓</h2>
      <p>Add this in Vercel → Settings → Environment Variables, then redeploy:</p>
      <p><b>Key:</b> EB_ACCOUNT_UIDS<br><b>Value:</b> <code>${uids}</code></p>
      <p>Access valid until: ${s.access?.valid_until ?? "about 90 days"}</p>
    </body></html>`;
    return new Response(html, { headers: { "content-type": "text/html" } });
  } catch (e) {
    return new Response(`Error: ${e instanceof Error ? e.message : String(e)}`, { status: 500 });
  }
}

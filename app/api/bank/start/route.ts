import { isAuthorized } from "@/lib/auth";
import { startAuth } from "@/lib/tools/bank";

export const runtime = "nodejs";

export async function GET(req: Request) {
  if (!isAuthorized(req)) return new Response("Unauthorized: check the key in the link", { status: 401 });
  try {
    const origin = new URL(req.url).origin;
    const auth = await startAuth(`${origin}/api/bank/callback`);
    if (!auth?.url) return new Response("No Revolut link returned: " + JSON.stringify(auth), { status: 500 });
    return Response.redirect(auth.url, 302);
  } catch (e) {
    return new Response("Error: " + (e instanceof Error ? e.message : String(e)), { status: 500 });
  }
}

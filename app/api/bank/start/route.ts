import { isAuthorized } from "@/lib/auth";
import { startAuth } from "@/lib/tools/bank";

export const runtime = "nodejs";

export async function GET(req: Request) {
  if (!isAuthorized(req)) return new Response("Unauthorized", { status: 401 });
  const origin = new URL(req.url).origin;
  const auth = await startAuth(`${origin}/api/bank/callback`);
  return Response.redirect(auth.url, 302);
}

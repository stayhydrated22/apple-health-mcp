const API = "https://api.clockify.me/api/v1";

async function get(path: string) {
  const key = process.env.CLOCKIFY_API_KEY;
  if (!key) throw new Error("CLOCKIFY_API_KEY is not set in Vercel");
  const res = await fetch(API + path, { headers: { "X-Api-Key": key } });
  if (!res.ok) throw new Error(`Clockify ${res.status}: ${await res.text()}`);
  return res.json();
}

const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");
const localDay = (d: Date) =>
  d.toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" });

export async function clockifyTime(start: string, end: string) {
  const user = await get("/user");
  const ws = user.activeWorkspace ?? user.defaultWorkspace;
  const from = iso(new Date(start));
  const to = iso(new Date(end));
  const rows: Array<{
    date: string; project: string; task: string | null;
    description: string; hours: number; running: boolean;
  }> = [];
  for (let page = 1; page <= 20; page++) {
    const batch = await get(
      `/workspaces/${ws}/user/${user.id}/time-entries?start=${from}&end=${to}&hydrated=true&page=${page}&page-size=500`
    );
    for (const e of batch) {
      const s = new Date(e.timeInterval.start);
      const en = e.timeInterval.end ? new Date(e.timeInterval.end) : new Date();
      rows.push({
        date: localDay(s),
        project: e.project?.name ?? "No project",
        task: e.task?.name ?? null,
        description: e.description ?? "",
        hours: Math.round(((en.getTime() - s.getTime()) / 3600000) * 100) / 100,
        running: !e.timeInterval.end,
      });
    }
    if (batch.length < 500) break;
  }
  return rows;
}

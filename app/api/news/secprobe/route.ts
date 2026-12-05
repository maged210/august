// TEMPORARY (P20 preview check): what SEC answers this deployment. Removed before go-live.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(): Promise<Response> {
  const out: Record<string, unknown> = {};
  const urls = {
    atom: "https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=NVDA&type=&dateb=&owner=include&count=40&output=atom",
    tickers: "https://www.sec.gov/files/company_tickers.json",
    subs: "https://data.sec.gov/submissions/CIK0001045810.json",
  };
  for (const [k, u] of Object.entries(urls)) {
    const t = Date.now();
    try {
      const r = await fetch(u, { headers: { "User-Agent": "AUGUST news reader (august-wiiz.vercel.app)" }, cache: "no-store", signal: AbortSignal.timeout(9000) });
      const body = await r.text();
      out[k] = { status: r.status, ms: Date.now() - t, len: body.length, head: body.slice(0, 600) };
    } catch (e) {
      out[k] = { error: String(e), ms: Date.now() - t };
    }
  }
  return Response.json(out);
}

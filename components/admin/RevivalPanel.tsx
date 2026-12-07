"use client";

// REVIVAL P0 — health, ticker audit and stale book in one owner-only panel.
// Every button here READS, except "Apply", which is the owner's own tap on
// one proposed retirement and writes to production through the existing
// PATCH /api/admin/ideas/[id]. Nothing is applied in bulk or automatically.

import { useState } from "react";
import { FEEDBACK_FEATURES, FEEDBACK_PRICES, type FeedbackTally } from "@/lib/feedback";

type HealthRow = { name: string; state: string; cause: string; ms: number };
type AuditRow = { id: string; status: string; instrument: string; resolvedName: string; verdict: string; detail: string };
type RetireRow = {
  id: string;
  instrument: string;
  status: string;
  ageDays: number;
  state: string;
  reason: string;
  action: string;
  patch: Record<string, string>;
};

type IngestRunRow = {
  at: number;
  ran: boolean;
  reason?: string;
  usedToday: number;
  budget: number;
  videos: { videoId: string; title: string; outcome: string; drafts: number; detail?: string }[];
};

type AiRunRow = {
  at: number;
  ran: boolean;
  reason?: string;
  drafts: { id: string; symbol: string }[];
  rejected: { symbol: string; why: string }[];
};

type Load<T> = { state: "idle" | "loading" | "error" | "done"; data?: T; error?: string };

async function getJson<T>(url: string, headers: Record<string, string>): Promise<T> {
  const res = await fetch(url, { headers, cache: "no-store" });
  const j = await res.json().catch(() => null);
  if (!res.ok || !j?.ok) throw new Error(j?.error ?? `HTTP ${res.status}`);
  return j as T;
}

export default function RevivalPanel({ authHeaders }: { authHeaders: () => Record<string, string> }) {
  const [health, setHealth] = useState<Load<{ summary: { line: string }; rows: HealthRow[] }>>({ state: "idle" });
  const [audit, setAudit] = useState<Load<{ checked: number; flagged: number; rows: AuditRow[] }>>({ state: "idle" });
  const [stale, setStale] = useState<Load<{ rows: RetireRow[] }>>({ state: "idle" });
  const [ingest, setIngest] = useState<Load<{ channels: string[]; budget: number; writes: string; runs: IngestRunRow[] }>>({ state: "idle" });
  const [ai, setAi] = useState<Load<{ keySet: boolean; budget: number; writes: string; runs: AiRunRow[] }>>({ state: "idle" });
  const [fb, setFb] = useState<Load<{ tally: FeedbackTally }>>({ state: "idle" });
  const [applied, setApplied] = useState<Record<string, "busy" | "done" | string>>({});

  function run<T>(url: string, set: (l: Load<T>) => void) {
    set({ state: "loading" });
    getJson<T>(url, authHeaders())
      .then((data) => set({ state: "done", data }))
      .catch((e: Error) => set({ state: "error", error: e.message }));
  }

  async function apply(row: RetireRow) {
    setApplied((a) => ({ ...a, [row.id]: "busy" }));
    try {
      const res = await fetch(`/api/admin/ideas/${encodeURIComponent(row.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify(row.patch),
      });
      const j = await res.json().catch(() => null);
      setApplied((a) => ({ ...a, [row.id]: res.ok && j?.ok ? "done" : (j?.error ?? `HTTP ${res.status}`) }));
    } catch {
      setApplied((a) => ({ ...a, [row.id]: "network error" }));
    }
  }

  const status = (l: Load<unknown>) =>
    l.state === "loading" ? <p className="adm-empty">Checking…</p> : l.state === "error" ? <p className="adm-err">Could not load: {l.error}</p> : null;

  return (
    <section className="adm-panel rev-panel">
      <div className="adm-panel-h">
        <span className="adm-panel-t">REVIVAL CHECKS</span>
        <span className="adm-panel-sub">owner only · reads unless you tap Apply</span>
      </div>

      <div className="rev-block">
        <div className="rev-row">
          <strong>Health</strong>
          <button type="button" className="adm-btn" onClick={() => run("/api/admin/health", setHealth)}>Run</button>
        </div>
        {status(health)}
        {health.data ? (
          <>
            <p className="adm-hint">{health.data.summary.line}</p>
            <table className="rev-table">
              <tbody>
                {health.data.rows.map((r) => (
                  <tr key={r.name}>
                    <td>{r.name}</td>
                    <td className={`rev-state rev-${r.state.toLowerCase()}`}>{r.state.replace("_", " ")}</td>
                    <td>{r.cause}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        ) : null}
      </div>

      <div className="rev-block">
        <div className="rev-row">
          <strong>Ticker audit</strong>
          <button type="button" className="adm-btn" onClick={() => run("/api/admin/ticker-audit", setAudit)}>Run</button>
        </div>
        {status(audit)}
        {audit.data ? (
          <>
            <p className="adm-hint">{audit.data.flagged} of {audit.data.checked} live and review ideas need a look.</p>
            <table className="rev-table">
              <tbody>
                {audit.data.rows.filter((r) => r.verdict !== "ok").map((r) => (
                  <tr key={r.id}>
                    <td>{r.instrument}</td>
                    <td className="rev-state rev-unavailable">{r.verdict.replace("_", " ")}</td>
                    <td>{r.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        ) : null}
      </div>

      <div className="rev-block">
        <div className="rev-row">
          <strong>Stale book</strong>
          <button type="button" className="adm-btn" onClick={() => run("/api/admin/stale-book", setStale)}>Propose</button>
        </div>
        {status(stale)}
        {stale.data ? (
          stale.data.rows.length === 0 ? (
            <p className="adm-empty">Nothing to retire.</p>
          ) : (
            <>
              <p className="adm-hint">Apply writes to the live database. Closed ideas are kept, not deleted.</p>
              <table className="rev-table">
                <tbody>
                  {stale.data.rows.map((r) => {
                    const a = applied[r.id];
                    return (
                      <tr key={r.id}>
                        <td>{r.instrument}</td>
                        <td>{r.reason}</td>
                        <td>{r.action === "close" ? "close" : "deny as stale"}</td>
                        <td>
                          {a === "done" ? (
                            "applied"
                          ) : (
                            <button type="button" className="adm-btn adm-btn-warn" disabled={a === "busy"} onClick={() => apply(r)}>
                              {a && a !== "busy" ? `Retry (${a})` : "Apply"}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </>
          )
        ) : null}
      </div>
      <div className="rev-block">
        <div className="rev-row">
          <strong>Ingest log</strong>
          <button type="button" className="adm-btn" onClick={() => run("/api/admin/ingest", setIngest)}>Show</button>
        </div>
        {status(ingest)}
        {ingest.data ? (
          <>
            <p className="adm-hint">
              {ingest.data.channels.length
                ? `${ingest.data.channels.length} channel(s) · ${ingest.data.budget} videos a day · drafts only, you approve each one.`
                : "Off. INGEST_CHANNELS is set to off or holds no valid channel ids."}
              {ingest.data.writes !== "on" ? ` This deployment can't run it: ${ingest.data.writes}.` : ""}
            </p>
            {ingest.data.runs.length === 0 ? (
              <p className="adm-empty">No runs yet. It runs once a day after the close.</p>
            ) : (
              <table className="rev-table">
                <tbody>
                  {ingest.data.runs.map((r) => (
                    <tr key={r.at}>
                      <td>{new Date(r.at).toLocaleString()}</td>
                      <td>{r.videos.length ? `${r.videos.length} video(s), ${r.videos.reduce((n, v) => n + v.drafts, 0)} draft(s)` : "no videos"}</td>
                      <td>{r.reason ?? r.videos.map((v) => `${v.title || v.videoId}: ${v.outcome.replace("_", " ")}`).join(" · ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        ) : null}
      </div>
      <div className="rev-block">
        <div className="rev-row">
          <strong>August's own ideas</strong>
          <button type="button" className="adm-btn" onClick={() => run("/api/admin/ai-ideas", setAi)}>Show</button>
        </div>
        {status(ai)}
        {ai.data ? (
          <>
            <p className="adm-hint">
              {ai.data.keySet
                ? `Up to ${ai.data.budget} drafts a day after the close · drafts only, you approve each one.`
                : "Waiting on the Anthropic key. Add ANTHROPIC_API_KEY in Vercel to turn it on."}
              {ai.data.writes !== "on" ? ` This deployment can't run it: ${ai.data.writes}.` : ""}
            </p>
            {ai.data.runs.length === 0 ? (
              <p className="adm-empty">No runs yet. It runs once a day after the close.</p>
            ) : (
              <table className="rev-table">
                <tbody>
                  {ai.data.runs.map((r) => (
                    <tr key={r.at}>
                      <td>{new Date(r.at).toLocaleString()}</td>
                      <td>{r.drafts.length ? `${r.drafts.length} draft(s): ${r.drafts.map((d) => d.symbol).join(", ")}` : "no drafts"}</td>
                      <td>{r.reason ?? (r.rejected.length ? `${r.rejected.length} turned down` : "")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        ) : null}
      </div>
      <div className="rev-block">
        <div className="rev-row">
          <strong>Tester answers</strong>
          <button type="button" className="adm-btn" onClick={() => run("/api/feedback?tally=1", setFb)}>Show</button>
        </div>
        {status(fb)}
        {fb.data ? (
          fb.data.tally.answers === 0 ? (
            <p className="adm-empty">No answers yet. The card sits on Today, under Time Machine.</p>
          ) : (
            <>
              <p className="adm-hint">
                {fb.data.tally.answers} answer(s) · {fb.data.tally.wouldPay} would pay something.
              </p>
              <table className="rev-table">
                <tbody>
                  {FEEDBACK_PRICES.map((p) => (
                    <tr key={p.id}>
                      <td>{p.label}</td>
                      <td>{fb.data!.tally.prices[p.id]}</td>
                    </tr>
                  ))}
                  {[...FEEDBACK_FEATURES]
                    .sort((a, b) => fb.data!.tally.features[b.id] - fb.data!.tally.features[a.id])
                    .map((f) => (
                      <tr key={f.id}>
                        <td>{f.label}</td>
                        <td>{fb.data!.tally.features[f.id]}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
              {fb.data.tally.notes.length ? (
                <ul className="adm-hint">
                  {fb.data.tally.notes.map((n) => (
                    <li key={n.at}>{n.note}</li>
                  ))}
                </ul>
              ) : null}
            </>
          )
        ) : null}
      </div>
    </section>
  );
}

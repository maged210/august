"use client";

// REVIVAL P19 — CALL IT on the Today tab. A big name reports soon; its options
// price in a move of about X% either way. Bigger or smaller? One tap. After
// the report August grades the call, keeps a streak on this device and, in the
// live app, pushes the result. A game about size, never direction or advice.

import { useCallback, useEffect, useState } from "react";
import {
  CALLIT_LOCAL_KEY,
  CALLIT_RULES,
  crowdSplit,
  gradeCall,
  nextScore,
  parseLocal,
  shareQuery,
  type CallCard,
  type CallResult,
  type CallPick,
  type CallScore,
  type LocalCalls,
} from "@/lib/callit";

type Body = {
  ok: boolean;
  writable?: boolean;
  cards?: CallCard[];
  next?: { symbol: string; earningsAt: number } | null;
  leaders?: Array<{ name: string; rank: number; right: number; best: number; you: boolean }>;
  me?: { rank: number; of: number; right: number; total: number } | null;
  results?: CallResult[];
  error?: string;
};

const ET = "America/New_York";
const ymd = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { timeZone: ET });

function whenText(at: number, session: CallCard["session"]): string {
  const day = ymd(at);
  const label =
    day === ymd(Date.now())
      ? "today"
      : day === ymd(Date.now() + 864e5)
        ? "tomorrow"
        : new Date(at).toLocaleDateString("en-US", { timeZone: ET, weekday: "short", month: "short", day: "numeric" });
  return `Reports ${label}${session ? ` ${session}` : ""}`;
}

/** one money style for a price range: cents only when both ends are under $100 */
const usdRange = (lo: number, hi: number) => {
  const d = Math.max(lo, hi) >= 100 ? 0 : 2;
  const f = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
  return `${f(lo)} to ${f(hi)}`;
};
/** the crowd split only means something once a few people have picked */
const CROWD_MIN = 5;
const crowdOf = (c: { bigger: number; smaller: number } | null | undefined) =>
  c && c.bigger + c.smaller >= CROWD_MIN ? crowdSplit(c) : null;

function readLocal(): LocalCalls {
  try {
    return parseLocal(window.localStorage.getItem(CALLIT_LOCAL_KEY));
  } catch {
    return parseLocal(null);
  }
}
function writeLocal(l: LocalCalls) {
  try {
    window.localStorage.setItem(CALLIT_LOCAL_KEY, JSON.stringify(l));
  } catch {
    /* private mode: picks last for this page */
  }
}

const sessionCode = (s: CallCard["session"]) => (s === "before the open" ? "open" : s === "after the close" ? "close" : "");

export default function CallItCard() {
  const [body, setBody] = useState<Body | null>(null);
  const [local, setLocal] = useState<LocalCalls | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [showRules, setShowRules] = useState(false);
  const [shared, setShared] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/callit", { cache: "no-store" });
      setBody((await r.json()) as Body);
    } catch {
      setBody({ ok: false, error: "Couldn't load the cards just now." });
    }
  }, []);

  // grade this device's past picks whose report is out
  const grade = useCallback(async (l: LocalCalls): Promise<LocalCalls> => {
    const today = ymd(Date.now());
    const due = Object.entries(l.picks).filter(([, p]) => p.right == null && p.reportDay <= today);
    if (!due.length) return l;
    const q = due.map(([, p]) => `${p.symbol}:${p.reportDay}:${sessionCode(p.session)}`).join(",");
    try {
      const r = await fetch(`/api/callit?check=${encodeURIComponent(q)}`, { cache: "no-store" });
      const b = (await r.json()) as { results?: Record<string, { actualPct: number } | null> };
      let next: LocalCalls = { picks: { ...l.picks }, score: { ...l.score } };
      for (const [id, p] of due.sort((a, c) => a[1].reportDay.localeCompare(c[1].reportDay))) {
        const res = b.results?.[id];
        if (!res) continue;
        const right = gradeCall(p.pick, p.movePct, res.actualPct);
        next = { picks: { ...next.picks, [id]: { ...p, actualPct: res.actualPct, right } }, score: nextScore(next.score, right) };
      }
      writeLocal(next);
      return next;
    } catch {
      return l;
    }
  }, []);

  useEffect(() => {
    const l = readLocal();
    setLocal(l);
    void grade(l).then(setLocal);
    void load();
    if (window.location.hash === "#callit") {
      window.setTimeout(() => document.getElementById("callit")?.scrollIntoView({ behavior: "smooth", block: "start" }), 400);
    }
  }, [grade, load]);

  const pick = async (c: CallCard, p: CallPick) => {
    if (!local || local.picks[c.id] || c.mine) return;
    const next: LocalCalls = {
      picks: { ...local.picks, [c.id]: { pick: p, symbol: c.symbol, reportDay: c.reportDay, session: c.session, movePct: c.movePct, at: Date.now() } },
      score: local.score,
    };
    setLocal(next);
    writeLocal(next);
    if (!body?.writable) return;
    setBusy(c.id);
    try {
      const r = await fetch("/api/callit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: c.id, pick: p }),
      });
      const b = (await r.json().catch(() => ({}))) as { ok?: boolean; crowd?: { bigger: number; smaller: number } };
      if (b.ok && b.crowd) {
        const crowd = b.crowd;
        setBody((old) => (old ? { ...old, cards: (old.cards ?? []).map((x) => (x.id === c.id ? { ...x, crowd, mine: p } : x)) } : old));
      }
    } catch {
      /* the pick still counts on this device */
    } finally {
      setBusy(null);
    }
  };

  const share = async (id: string) => {
    const p = local?.picks[id];
    if (!p || p.right == null) return;
    const url = `${window.location.origin}/callit/r?${shareQuery(p)}`;
    const text = p.right
      ? `I called ${p.symbol}'s earnings move on August: ${p.pick} than the ${p.movePct.toFixed(1)}% priced in.`
      : `${p.symbol} fooled me on August. Can you call the next one?`;
    try {
      if (navigator.share) {
        await navigator.share({ title: "Call It on August", text, url });
        return;
      }
      await navigator.clipboard.writeText(`${text} ${url}`);
      setShared("Link copied. Paste it anywhere.");
    } catch {
      /* closed the share sheet */
    }
  };

  const score: CallScore = local?.score ?? { streak: 0, best: 0, right: 0, total: 0 };
  const cards = body?.cards ?? [];
  const results = body?.results ?? [];
  const inBoard = new Set(results.map((r) => r.id));
  const graded = Object.entries(local?.picks ?? {})
    .filter(([id, p]) => p.right != null && !inBoard.has(id))
    .sort((a, c) => c[1].reportDay.localeCompare(a[1].reportDay))
    .slice(0, 3);
  const pending = Object.values(local?.picks ?? {}).filter((p) => p.right == null).length;

  return (
    <section className="ci" id="callit" aria-label="Call It">
      <header className="ci-head">
        <div>
          <h2 className="ci-title">Call It</h2>
          <p className="ci-sub">Will the earnings move be bigger or smaller than the options price in?</p>
        </div>
        <div className="ci-score" aria-label={`Streak ${score.streak}, ${score.right} of ${score.total} right`}>
          <b>{score.streak}</b>
          <span>streak</span>
        </div>
      </header>

      {body === null ? (
        <p className="ci-note">Loading the next reports</p>
      ) : !body.ok ? (
        <p className="ci-note">{body.error ?? "Couldn't load the cards just now."}</p>
      ) : !cards.length ? (
        <p className="ci-note">
          No big names report in the next two weeks.
          {body.next ? ` Next up: ${body.next.symbol}, ${new Date(body.next.earningsAt).toLocaleDateString("en-US", { timeZone: ET, month: "short", day: "numeric" })}.` : ""}
        </p>
      ) : (
        <ul className="ci-rail">
          {cards.map((c) => {
            const mine = local?.picks[c.id]?.pick ?? c.mine;
            const split = crowdOf(c.crowd);
            return (
              <li key={c.id} className={`ci-card${mine ? " is-picked" : ""}`}>
                <div className="ci-top">
                  <a href={`/t/${encodeURIComponent(c.symbol)}`} className="ci-sym">
                    {c.symbol}
                  </a>
                  <span className="ci-name">{c.name}</span>
                </div>
                <p className="ci-when">
                  {whenText(c.earningsAt, c.session)}
                  {c.estimated ? " (date estimated)" : ""}
                </p>
                <div className="ci-move">
                  <b>±{c.movePct.toFixed(1)}%</b>
                  <span>
                    priced in · {usdRange(c.low, c.high)}
                  </span>
                </div>
                <div className="ci-btns">
                  {(["bigger", "smaller"] as const).map((p) => (
                    <button
                      key={p}
                      type="button"
                      className={`ci-btn ci-${p}${mine === p ? " is-mine" : ""}`}
                      disabled={!!mine || busy === c.id}
                      onClick={() => void pick(c, p)}
                    >
                      {p === "bigger" ? "Bigger" : "Smaller"}
                    </button>
                  ))}
                </div>
                {mine ? (
                  <p className="ci-locked">
                    You said {mine}. {split ? `${split[mine]}% of players agree.` : "Graded after the report."}
                  </p>
                ) : split ? (
                  <p className="ci-locked">
                    {split.bigger}% say bigger, {split.smaller}% smaller
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {results.length || graded.length ? (
        <div className="ci-board">
          <h3>Results</h3>
          <ul className="ci-results">
            {results.map((r) => {
              const mine = local?.picks[r.id];
              return (
                <li key={r.id} className={mine?.right == null ? "is-neutral" : mine.right ? "is-right" : "is-wrong"}>
                  <div className="ci-res-top">
                    <b>{r.symbol}</b>
                    <span className={`ci-won ci-won-${r.won}`}>{r.won === "bigger" ? "Bigger won" : "Smaller won"}</span>
                  </div>
                  <p>
                    Moved {r.actualPct >= 0 ? "up" : "down"} {Math.abs(r.actualPct).toFixed(1)}% vs {r.movePct.toFixed(1)}% priced in.
                    {r.rightPct != null ? ` ${r.rightPct}% of ${r.players} ${r.players === 1 ? "player" : "players"} got it right.` : ""}
                  </p>
                  {mine?.right != null ? (
                    <p className="ci-res-you">
                      You said {mine.pick}: {mine.right ? "you called it ✓" : "not this time ✕"}
                      <button type="button" className="ci-share" onClick={() => void share(r.id)}>
                        Share
                      </button>
                    </p>
                  ) : null}
                </li>
              );
            })}
            {graded.map(([id, p]) => (
              <li key={id} className={p.right ? "is-right" : "is-wrong"}>
                <div className="ci-res-top">
                  <b>{p.symbol}</b>
                  <span className={`ci-won ci-won-${Math.abs(p.actualPct ?? 0) > p.movePct ? "bigger" : "smaller"}`}>
                    {Math.abs(p.actualPct ?? 0) > p.movePct ? "Bigger won" : "Smaller won"}
                  </span>
                </div>
                <p>
                  Moved {(p.actualPct ?? 0) >= 0 ? "up" : "down"} {Math.abs(p.actualPct ?? 0).toFixed(1)}% vs {p.movePct.toFixed(1)}% priced in.
                </p>
                <p className="ci-res-you">
                  You said {p.pick}: {p.right ? "you called it ✓" : "not this time ✕"}
                  <button type="button" className="ci-share" onClick={() => void share(id)}>
                    Share
                  </button>
                </p>
              </li>
            ))}
          </ul>
          {shared ? <p className="ci-note">{shared}</p> : null}
        </div>
      ) : body?.ok ? (
        <p className="ci-wait">
          {pending
            ? `You have ${pending} ${pending === 1 ? "call" : "calls"} waiting. Results land the evening after each report, with an alert in the live app.`
            : "Results land the evening after each report. Make a call above to get on the board."}
        </p>
      ) : null}

      <div className="ci-leaders">
        <h3>Top 10 callers</h3>
        {body?.leaders && body.leaders.length ? (
          <ol>
            {body.leaders.map((l, i) => (
              <li key={i} className={l.you ? "is-you" : ""}>
                <span className="ci-rank">{l.rank}</span>
                <span className="ci-who">{l.you ? `${l.name} (you)` : l.name}</span>
                <b>{l.right} right</b>
              </li>
            ))}
          </ol>
        ) : (
          <p className="ci-note-in">The board fills up as the first reports are graded.</p>
        )}
        {body?.me && !body.leaders?.some((l) => l.you) ? (
          <p className="ci-me">
            You&apos;re #{body.me.rank} of {body.me.of} with {body.me.right} right.
          </p>
        ) : null}
      </div>

      <p className="ci-foot">
        {score.total ? `${score.right} of ${score.total} right · best streak ${score.best}. ` : ""}
        {body && body.writable === false ? "Picks stay on this device in this preview. " : ""}
        <button type="button" className="ci-rules-btn" onClick={() => setShowRules((v) => !v)}>
          {showRules ? "Hide the rules" : "How it's scored"}
        </button>
      </p>
      {showRules ? <p className="ci-rules">{CALLIT_RULES}</p> : null}
    </section>
  );
}

"use client";

// THE MORNING CONTROL ROOM (ADMIN-1) — the desk's backstage, in the desk's
// own design language. Driving metric: transcript paste → reviewed →
// approved → clean public board in under two minutes, fully doable on a phone.
//
// Anatomy:
//   STATUS STRIP  live · inbox · tape · last ingest age
//   LEFT column   intake (transcript drag-drop) · ingest log · new idea ·
//                 tape quick-add (sentiment inferred from the note)
//   RIGHT column  THE DESK INBOX (feature/desk-inbox — the one queue: PENDING
//                 approve/deny, NEEDS LEVEL set-level, REVIEW keep/flip side,
//                 two-tap deny w/ reason chips, denied ledger) · LIVE BOOK
//                 MANAGER (inline side/entry/target/stop/risk, close/
//                 invalidate/re-arm/demote/delete, STALE surfacing) · tape
//                 drafts · live tape (undo on remove)
//
// Credentials unchanged (CORE V2): owner session cookie or ADMIN_TOKEN kept
// tab-scoped in sessionStorage. House rules: real states only, no mock rows.

import RevivalPanel from "./RevivalPanel";
import { useCallback, useEffect, useRef, useState } from "react";
import WidgetState from "@/components/WidgetState";
import DeskInbox from "@/components/admin/DeskInbox";
import {
  IDEA_RISKS,
  IDEA_SIDES,
  inboxCount,
  relativeTime,
  suggestSide,
  type Idea,
  type IdeaRiskLevel,
  type IdeaSide,
  type IdeaStatus,
} from "@/lib/ideas";
import {
  TAPE_KINDS,
  TAPE_SENTIMENTS,
  type TapeEntry,
  type TapeKind,
  type TapeSentiment,
} from "@/lib/tape";
// type-only: lib/transcripts is server code (Anthropic/Redis) — the type erases
import type { TranscriptRecord } from "@/lib/transcripts";
import { markRepeats } from "@/lib/transcript-repeats";
// type-only for the same reason (lib/call-push is the server-side sender)
import type { CallPushLogEntry } from "@/lib/call-push";
import Disclaimer from "@/components/Disclaimer";

const TOKEN_KEY = "aug-admin-token";
const STALE_DAYS_KEY = "aug-admin-stale-days";
const STALE_DAYS_DEFAULT = 3;
const TAPE_UNDO_MS = 6000;

type GateState = "checking" | "locked" | "open" | "unconfigured";

function readToken(): string {
  try {
    return window.sessionStorage.getItem(TOKEN_KEY) ?? "";
  } catch {
    return "";
  }
}

function authHeaders(): Record<string, string> {
  const t = readToken();
  return t ? { Authorization: `Bearer ${t}` } : {};
}

type Draft = {
  instrument: string;
  thesis: string;
  entry: string;
  target: string;
  riskLevel: IdeaRiskLevel;
};

const EMPTY_DRAFT: Draft = { instrument: "", thesis: "", entry: "", target: "", riskLevel: "medium" };

type TapeDraft = {
  symbol: string;
  note: string;
  expiry: string;
  premium: string;
  kind: TapeKind;
  sentiment: TapeSentiment;
};

// kind/sentiment deliberately survive a save — consecutive callouts usually
// share them; only the text fields clear (the keyboard-fast contract)
const EMPTY_TAPE: TapeDraft = {
  symbol: "",
  note: "",
  expiry: "",
  premium: "",
  kind: "note",
  sentiment: "neutral",
};

// AD-E — sentiment inferred from the note text, as an EDITABLE default.
function suggestTapeSentiment(note: string): TapeSentiment | null {
  const bull = /\b(buy|bought|calls?|long|bid)\b/i.test(note);
  const bear = /\b(sell|sold|puts?|short)\b/i.test(note);
  if (bull === bear) return null;
  return bull ? "bull" : "bear";
}

const STATUS_LABEL: Record<IdeaStatus, string> = {
  draft: "DRAFT",
  review: "REVIEW", // INTEGRITY-1 — side/entry-language conflict awaiting a human
  live: "LIVE",
  closed: "CLOSED",
  invalidated: "INVALID",
  denied: "DENIED", // DESK-INBOX — human-declined, terminal, reason chip attached
};

export default function AdminConsole() {
  const [gate, setGate] = useState<GateState>("checking");
  const [ideas, setIdeas] = useState<Idea[] | null>(null);
  const [tokenDraft, setTokenDraft] = useState("");
  const [gateError, setGateError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null); // idea id or "create"
  const [actionError, setActionError] = useState("");
  // DESK-INBOX — the panel's augmented count (incl. live-detected quote
  // suspects), so the strip chip never disagrees with the header below it
  const [inboxLive, setInboxLive] = useState<number | null>(null);
  // PWA-PUSH — the daily-call wire: delivery log + the owner test send
  const [pushLog, setPushLog] = useState<CallPushLogEntry[]>([]);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMsg, setPushMsg] = useState("");
  // COMMAND-BAR — today's ask lane: asks · cache hits · top identities.
  // null = still loading; "unconfigured" = no Redis; "error" = Redis is
  // configured but unreachable — each STATED, never zeros posing as quiet.
  const [askStats, setAskStats] = useState<
    { asks: number; cacheHits: number; top: Array<{ cid: string; asks: number }> } | "unconfigured" | "error" | null
  >(null);
  const [form, setForm] = useState<Draft>(EMPTY_DRAFT);
  // transcript intake (P4 + AD-D)
  const [trText, setTrText] = useState("");
  const [trSource, setTrSource] = useState("");
  const [trBusy, setTrBusy] = useState(false);
  const [trResult, setTrResult] = useState("");
  // feature/ingest-transcripts — link → transcript, an ADDITIONAL input beside
  // the paste box. The fetch only fills the box; PROCESS is still the one door
  // into extraction.
  const [trUrl, setTrUrl] = useState("");
  const [fetchBusy, setFetchBusy] = useState(false);
  /** the fetch's own state line — never a spinner that resolves to silence */
  const [fetchState, setFetchState] = useState<
    | { kind: "idle" }
    | { kind: "fetching" }
    | { kind: "ok"; text: string }
    | { kind: "warn"; text: string }
    | { kind: "error"; text: string }
  >({ kind: "idle" });
  const [fetchMeta, setFetchMeta] = useState<{
    title: string;
    channel: string;
    publishedAt: string | null;
    durationSeconds: number | null;
  } | null>(null);
  /** set when the guard reports a prior intake — the button re-arms as "FETCH
   *  ANYWAY" for that exact URL, and nothing is spent until it's pressed */
  const [dupUrl, setDupUrl] = useState<string | null>(null);
  /** the video the current box text came from, threaded into PROCESS so the
   *  duplicate check can see this intake next time */
  const [trVideoId, setTrVideoId] = useState("");
  const [transcripts, setTranscripts] = useState<TranscriptRecord[]>([]);
  const [openIngest, setOpenIngest] = useState<string | null>(null);
  // desk tape (G3 r4 + AD-E)
  const [tape, setTape] = useState<TapeEntry[]>([]);
  const [tapeForm, setTapeForm] = useState<TapeDraft>(EMPTY_TAPE);
  const [tapeBusy, setTapeBusy] = useState<string | null>(null); // entry id or "create"
  const sentimentTouched = useRef(false);
  // AD-E — undo window on live-tape removal (a public-facing deletion)
  const [pendingRemove, setPendingRemove] = useState<Record<string, number>>({});
  const removeTimers = useRef<Map<string, number>>(new Map());
  // AD-B — STALE threshold (days), persisted locally
  const [staleDays, setStaleDays] = useState(STALE_DAYS_DEFAULT);
  // ADMIN-1 delta — the idea currently held as the MERGE keeper
  const [mergeKeep, setMergeKeep] = useState<Idea | null>(null);

  useEffect(() => {
    try {
      const v = Number(window.localStorage.getItem(STALE_DAYS_KEY));
      if (Number.isFinite(v) && v >= 1 && v <= 60) setStaleDays(Math.floor(v));
    } catch {
      /* private mode */
    }
  }, []);
  const applyStaleDays = (v: number) => {
    const n = Math.min(60, Math.max(1, Math.floor(v) || STALE_DAYS_DEFAULT));
    setStaleDays(n);
    try {
      window.localStorage.setItem(STALE_DAYS_KEY, String(n));
    } catch {
      /* private mode */
    }
  };

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/ideas", {
        cache: "no-store",
        headers: authHeaders(),
      });
      if (res.status === 401 || res.status === 403) {
        setGate("locked");
        setIdeas(null);
        return;
      }
      if (res.status === 501) {
        setGate("unconfigured");
        setIdeas(null);
        return;
      }
      if (!res.ok) throw new Error(String(res.status));
      const j = (await res.json()) as { ideas?: Idea[] };
      setIdeas(Array.isArray(j.ideas) ? j.ideas : []);
      setGate("open");
      setGateError("");
    } catch {
      // network/server trouble with a credential that may be fine — show the
      // board's error state rather than bouncing to the lock screen
      setGate((g) => (g === "checking" ? "locked" : g));
      setIdeas((prev) => (prev === null ? [] : prev));
      setActionError("Couldn't reach the admin API just now.");
    }
  }, []);

  const loadTranscripts = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/transcripts", {
        cache: "no-store",
        headers: authHeaders(),
      });
      if (!res.ok) return; // gate/storage states already surfaced by the board
      const j = (await res.json()) as { transcripts?: TranscriptRecord[] };
      setTranscripts(Array.isArray(j.transcripts) ? j.transcripts : []);
    } catch {
      /* intake log is a nicety — the board's states carry the errors */
    }
  }, []);

  const loadTape = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/tape", { cache: "no-store", headers: authHeaders() });
      if (!res.ok) return; // gate/storage states already surfaced by the board
      const j = (await res.json()) as { entries?: TapeEntry[] };
      setTape(Array.isArray(j.entries) ? j.entries : []);
    } catch {
      /* the board's states carry the errors */
    }
  }, []);

  const loadPushLog = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/push", { cache: "no-store", headers: authHeaders() });
      if (!res.ok) return;
      const j = (await res.json()) as { log?: CallPushLogEntry[] };
      setPushLog(Array.isArray(j.log) ? j.log : []);
    } catch {
      /* the wire panel simply stays quiet */
    }
  }, []);

  const loadAskStats = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/asks", { cache: "no-store", headers: authHeaders() });
      if (res.status === 502) {
        setAskStats("error"); // configured Redis, no answer — say so
        return;
      }
      if (!res.ok) return; // gate/rate states — the shell surfaces those
      const j = (await res.json()) as {
        configured?: boolean;
        stats?: { asks: number; cacheHits: number; top: Array<{ cid: string; asks: number }> };
      };
      if (j.configured === false) setAskStats("unconfigured");
      else if (j.stats) setAskStats(j.stats);
    } catch {
      setAskStats("error");
    }
  }, []);

  const sendTestPush = useCallback(async () => {
    setPushBusy(true);
    setPushMsg("");
    try {
      const res = await fetch("/api/admin/push", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ action: "test" }),
      });
      const j = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        result?: { devices: number; sent: number; pruned: number; failed: number };
      };
      if (j.ok && j.result) {
        setPushMsg(`sent ${j.result.sent}/${j.result.devices} to your devices${j.result.failed ? ` · ${j.result.failed} failed` : ""}`);
      } else {
        setPushMsg(
          j.error === "no_owner_subscriptions"
            ? "no devices subscribed — tap the bell on the floor first"
            : j.error === "push_not_configured"
              ? "push isn't configured (VAPID keys missing)"
              : `test failed: ${j.error ?? res.status}`,
        );
      }
      await loadPushLog();
    } catch {
      setPushMsg("couldn't reach the push API");
    } finally {
      setPushBusy(false);
    }
  }, [loadPushLog]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (gate === "open") {
      void loadTranscripts();
      void loadTape();
      void loadPushLog();
      void loadAskStats();
    }
  }, [gate, loadTranscripts, loadTape, loadPushLog, loadAskStats]);

  // clear any pending-remove timers on unmount
  useEffect(() => {
    const timers = removeTimers.current;
    return () => {
      for (const t of timers.values()) window.clearTimeout(t);
    };
  }, []);

  // Quick-add (keyboard-fast): Enter anywhere in the row submits; saves
  // straight to LIVE (the owner typing IS the approval), source "desk".
  const tapeQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (tapeBusy || !tapeForm.symbol.trim() || !tapeForm.note.trim()) return;
    setTapeBusy("create");
    setActionError("");
    try {
      const res = await fetch("/api/admin/tape", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ ...tapeForm, status: "live", source: "desk" }),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(j.error ?? String(res.status));
      }
      // keep kind/sentiment for the next callout; clear only the text fields
      setTapeForm((f) => ({ ...f, symbol: "", note: "", expiry: "", premium: "" }));
      sentimentTouched.current = false;
      await loadTape();
    } catch (err) {
      setActionError(`Tape add failed: ${(err as Error).message}`);
    } finally {
      setTapeBusy(null);
    }
  };

  const tapeMutate = async (id: string, patch: Record<string, unknown>) => {
    setTapeBusy(id);
    setActionError("");
    try {
      const res = await fetch(`/api/admin/tape/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify(patch),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(j.error ?? String(res.status));
      }
      await loadTape();
    } catch (e) {
      setActionError(`Tape change failed: ${(e as Error).message}`);
    } finally {
      setTapeBusy(null);
    }
  };

  const tapeDelete = async (id: string) => {
    setTapeBusy(id);
    setActionError("");
    try {
      const res = await fetch(`/api/admin/tape/${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers: authHeaders(),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(j.error ?? String(res.status));
      }
      await loadTape();
    } catch (e) {
      setActionError(`Tape delete failed: ${(e as Error).message}`);
    } finally {
      setTapeBusy(null);
    }
  };

  // AD-E — REMOVE on live tape gets an undo window: the delete fires only
  // after the grace period; UNDO cancels it. Draft rejects delete immediately
  // (they were never public).
  const tapeRemoveWithUndo = (t: TapeEntry) => {
    if (t.status !== "live") {
      void tapeDelete(t.id);
      return;
    }
    const timer = window.setTimeout(() => {
      removeTimers.current.delete(t.id);
      setPendingRemove((m) => {
        const { [t.id]: _gone, ...rest } = m;
        return rest;
      });
      void tapeDelete(t.id);
    }, TAPE_UNDO_MS);
    removeTimers.current.set(t.id, timer);
    setPendingRemove((m) => ({ ...m, [t.id]: Date.now() + TAPE_UNDO_MS }));
  };
  const tapeUndoRemove = (id: string) => {
    const timer = removeTimers.current.get(id);
    if (timer) window.clearTimeout(timer);
    removeTimers.current.delete(id);
    setPendingRemove((m) => {
      const { [id]: _gone, ...rest } = m;
      return rest;
    });
  };

  // fix/failure-visibility — RE-RUN a failed extraction from the raw text
  // already in the store. No second transcript-provider fetch (that costs
  // credits for a video already bought), no second row: the same record is
  // updated in place. Only failed rows offer it.
  const [rerunId, setRerunId] = useState<string | null>(null);
  const rerun = async (id: string) => {
    setRerunId(id);
    setActionError("");
    setTrResult("");
    try {
      const res = await fetch("/api/admin/transcripts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ id }),
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; drafts?: number; error?: string };
      if (!res.ok || !j.ok) throw new Error(j.error ?? String(res.status));
      setTrResult(
        j.drafts === 0
          ? "Re-ran — no trade ideas or tape callouts found in that transcript."
          : `Re-ran — ${j.drafts} draft${j.drafts === 1 ? "" : "s"} created, review on the right.`,
      );
      await Promise.all([load(), loadTranscripts(), loadTape()]);
    } catch (err) {
      // L11 — the real reason, on the row, never a category word
      setActionError(`Re-run failed: ${(err as Error).message}`);
    } finally {
      setRerunId(null);
    }
  };

  // feature/ingest-transcripts — resolve a YouTube link to transcript text and
  // drop it in the SAME box the manual paste fills. Nothing is stored or
  // extracted here. `force` is only ever true when the owner has already been
  // shown a duplicate warning for this exact URL and pressed again.
  const fetchTranscriptFromUrl = async (force: boolean) => {
    const url = trUrl.trim();
    if (!url || fetchBusy) return;
    setFetchBusy(true);
    setFetchState({ kind: "fetching" });
    setActionError("");
    if (!force) {
      setFetchMeta(null);
      setDupUrl(null);
    }
    try {
      const res = await fetch("/api/admin/transcript-fetch", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ url, force }),
      });
      const j = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        kind?: string;
        message?: string;
        text?: string;
        chars?: number;
        overCap?: boolean;
        credits?: number;
        lang?: string | null;
        videoId?: string;
        meta?: { title: string; channel: string; publishedAt: string | null; durationSeconds: number | null } | null;
        metaNote?: string | null;
      };

      if (j.kind === "duplicate") {
        setDupUrl(url);
        setFetchState({ kind: "warn", text: j.message ?? "This video has been ingested before." });
        return;
      }
      if (!res.ok || !j.ok) {
        // every failure carries the provider's specific reason, plus what the
        // attempt cost when it cost anything
        const spent = j.credits ? ` · ${j.credits} credit${j.credits === 1 ? "" : "s"} spent` : "";
        setFetchState({ kind: "error", text: `${j.message ?? `Fetch failed (${res.status}).`}${spent}` });
        return;
      }

      setTrText(j.text ?? "");
      setTrVideoId(j.videoId ?? "");
      setFetchMeta(j.meta ?? null);
      setDupUrl(null);
      // auto-title the source box from the real metadata, without clobbering a
      // label the owner already typed
      if (!trSource.trim()) {
        const title = j.meta?.title?.trim();
        setTrSource((title || j.videoId || "").slice(0, 80));
      }
      const chars = j.chars ?? 0;
      const cost = `${j.credits ?? 0} credit${(j.credits ?? 0) === 1 ? "" : "s"}`;
      // Resolved language sits next to chars/credits so a wrong caption track
      // (e.g. an auto-translated one Supadata substituted) is visible before
      // PROCESS, not after — see lib/transcript-fetch.ts LANGUAGE PINNING.
      const langNote = j.lang ? ` · ${j.lang}` : "";
      const line = `Fetched ${(chars / 1000).toFixed(1)}k chars${langNote} · ${cost}${j.metaNote ? ` · ${j.metaNote}` : ""}`;
      setFetchState(
        j.overCap
          ? { kind: "warn", text: `${line} — over the 120k intake cap; trim it before PROCESS.` }
          : { kind: "ok", text: line },
      );
    } catch (err) {
      setFetchState({ kind: "error", text: `Fetch failed: ${(err as Error).message}` });
    } finally {
      setFetchBusy(false);
    }
  };

  const processTranscript = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = trText.trim();
    if (!text || trBusy) return;
    setTrBusy(true);
    setTrResult("");
    setActionError("");
    // AD-D — auto-title: the source label, or the transcript's first line
    const source =
      trSource.trim() || text.split("\n").find((l) => l.trim())?.trim().slice(0, 80) || "";
    try {
      const res = await fetch("/api/admin/transcripts", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        // videoId is provenance for the duplicate check and is "" for a
        // hand-pasted transcript (feature/ingest-transcripts)
        body: JSON.stringify({ text, source, videoId: trVideoId }),
      });
      const j = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        drafts?: number;
        dropped?: Array<{ instrument: string; entry: string }>;
        symbolDrops?: Array<{ instrument: string; company: string; reason: string; detail: string; lane?: string }>;
        symbolFlags?: Array<{ instrument: string; company: string; detail: string; lane?: string }>;
        error?: string;
      };
      if (!res.ok || !j.ok) {
        throw new Error(
          j.error === "ai_not_configured"
            ? "ANTHROPIC_API_KEY missing — extraction can't run"
            : (j.error ?? String(res.status)),
        );
      }
      setTrText("");
      setTrSource("");
      setTrUrl("");
      setTrVideoId("");
      setFetchMeta(null);
      setDupUrl(null);
      setFetchState({ kind: "idle" });
      // The floor's drops are named, not just counted — the owner has to be
      // able to see whether it cut something real.
      const cut = j.dropped ?? [];
      const cutNote = cut.length
        ? ` ${cut.length} dropped as commentary (no level, no trigger): ${cut.map((d) => d.instrument).join(", ")}.`
        : "";
      // fix/ticker-validation — a refused symbol is named WITH its reason.
      // A wrong ticker is the failure that publishes a call on the wrong
      // security, so it is never summarised down to a count.
      const symCut = j.symbolDrops ?? [];
      const symNote = symCut.length
        ? ` ${symCut.length} symbol${symCut.length === 1 ? "" : "s"} refused: ${symCut
            .map(
              (d) =>
                `${d.instrument || d.company || "?"}${d.lane === "tape" ? " (tape)" : ""} — ${d.detail}`,
            )
            .join("; ")}.`
        : "";
      // Flagged rows are IN the queue, not deleted — say so plainly, so this
      // never reads like a second list of things that were thrown away.
      const flags = j.symbolFlags ?? [];
      const unverNote = flags.length
        ? ` ${flags.length} symbol${flags.length === 1 ? "" : "s"} queued UNCONFIRMED for you to decide: ${flags
            .map((f) => `${f.instrument}${f.lane === "tape" ? " (tape)" : ""} — ${f.detail}`)
            .join("; ")}.`
        : "";
      setTrResult(
        j.drafts === 0
          ? `Processed — no trade ideas or tape callouts found in that transcript.${cutNote}${symNote}${unverNote}`
          : `Processed — ${j.drafts} draft${j.drafts === 1 ? "" : "s"} created, review on the right.${cutNote}${symNote}${unverNote}`,
      );
      await Promise.all([load(), loadTranscripts(), loadTape()]);
    } catch (err) {
      setActionError(`Transcript failed: ${(err as Error).message}`);
    } finally {
      setTrBusy(false);
    }
  };

  // AD-D — drag-drop a .txt transcript straight onto the intake box
  const onDropTranscript = async (e: React.DragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    if (!/\.txt$|^text\//i.test(file.name) && !file.type.startsWith("text/")) {
      setActionError("Drop a plain-text (.txt) transcript.");
      return;
    }
    try {
      const text = await file.text();
      setTrText(text.slice(0, 120_000));
      if (!trSource.trim()) setTrSource(file.name.replace(/\.txt$/i, "").slice(0, 80));
    } catch {
      setActionError("Couldn't read that file.");
    }
  };

  const mutate = async (id: string, patch: Record<string, unknown>) => {
    setBusyId(id);
    setActionError("");
    try {
      const res = await fetch(`/api/admin/ideas/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify(patch),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(j.error ?? String(res.status));
      }
      await load();
    } catch (e) {
      setActionError(`Change failed: ${(e as Error).message}`);
    } finally {
      setBusyId(null);
    }
  };

  // AD-B — hard delete, confirmed in the UI
  const removeIdea = async (idea: Idea) => {
    if (!window.confirm(`Delete ${idea.instrument} (${STATUS_LABEL[idea.status]}) permanently?`)) {
      return;
    }
    setBusyId(idea.id);
    setActionError("");
    try {
      const res = await fetch(`/api/admin/ideas/${encodeURIComponent(idea.id)}`, {
        method: "DELETE",
        headers: authHeaders(),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(j.error ?? String(res.status));
      }
      await load();
    } catch (e) {
      setActionError(`Delete failed: ${(e as Error).message}`);
    } finally {
      setBusyId(null);
    }
  };

  // ADMIN-1 delta — MERGE: pick a keeper, absorb a same-ticker twin into it.
  const doMerge = async (keep: Idea, absorb: Idea) => {
    setBusyId(absorb.id);
    setActionError("");
    try {
      const res = await fetch("/api/admin/ideas/merge", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ keepId: keep.id, absorbId: absorb.id }),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(j.error ?? String(res.status));
      }
      setMergeKeep(null);
      await load();
    } catch (e) {
      setActionError(`Merge failed: ${(e as Error).message}`);
    } finally {
      setBusyId(null);
    }
  };

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyId("create");
    setActionError("");
    try {
      const res = await fetch("/api/admin/ideas", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify(form),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(j.error ?? String(res.status));
      }
      setForm(EMPTY_DRAFT);
      await load();
    } catch (e) {
      setActionError(`Create failed: ${(e as Error).message}`);
    } finally {
      setBusyId(null);
    }
  };

  // F6 — DEMOTE TO TAPE (kept from the ux-2 fix round)
  const demoteToTape = async (idea: Idea) => {
    setBusyId(idea.id);
    setActionError("");
    try {
      const res = await fetch("/api/admin/tape", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({
          symbol: idea.instrument,
          note: idea.thesis.slice(0, 200),
          kind: "note",
          sentiment: idea.side === "long" ? "bull" : idea.side === "short" ? "bear" : "neutral",
          status: idea.status === "live" ? "live" : "draft",
          source: "desk",
        }),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(j.error ?? String(res.status));
      }
      const patch = await fetch(`/api/admin/ideas/${encodeURIComponent(idea.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ status: "closed" }),
      });
      if (!patch.ok) {
        const j = (await patch.json().catch(() => ({}))) as { error?: string };
        throw new Error(`note created but the idea stayed on the book: ${j.error ?? patch.status}`);
      }
      await Promise.all([load(), loadTape()]);
    } catch (e) {
      setActionError(`Demote failed: ${(e as Error).message}`);
    } finally {
      setBusyId(null);
    }
  };

  // AD-C — approve a draft: any inline edits + the (possibly suggested) side
  // ride the SAME PATCH that flips it live. A ticker matching a LIVE idea
  // REFRESHES that idea instead (levels updated, thesis archived into its
  // history, age reset) and the draft is consumed (closed) — no duplicates.
  const approveDraft = async (draft: Idea, edits: DraftEdits) => {
    // INTEGRITY-1 — the twin match includes REVIEW rows: a fresh clean
    // statement refreshes (and thereby resolves) a conflicted twin instead of
    // opening a parallel row on the same instrument
    const live = (ideas ?? []).find(
      (i) =>
        (i.status === "live" || i.status === "review") &&
        i.instrument.trim().toUpperCase() === draft.instrument.trim().toUpperCase(),
    );
    const side = edits.side ?? draft.side ?? suggestSide(edits.entry ?? draft.entry) ?? null;
    const fields = {
      thesis: (edits.thesis ?? draft.thesis).trim(),
      entry: (edits.entry ?? draft.entry).trim(),
      target: (edits.target ?? draft.target).trim(),
      stop: (edits.stop ?? draft.stop ?? "").trim(),
      riskLevel: edits.riskLevel ?? draft.riskLevel,
      ...(side ? { side } : {}),
    };
    setBusyId(draft.id);
    setActionError("");
    try {
      if (live) {
        // UPDATE to <ticker> — refresh the existing public idea
        const res = await fetch(`/api/admin/ideas/${encodeURIComponent(live.id)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: JSON.stringify({ ...fields, archiveThesis: true, status: "live" }),
        });
        if (!res.ok) {
          const j = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(j.error ?? String(res.status));
        }
        const consume = await fetch(`/api/admin/ideas/${encodeURIComponent(draft.id)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: JSON.stringify({ status: "closed" }),
        });
        if (!consume.ok) throw new Error("updated, but the draft didn't close");
      } else {
        const res = await fetch(`/api/admin/ideas/${encodeURIComponent(draft.id)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: JSON.stringify({ ...fields, status: "live" }),
        });
        if (!res.ok) {
          const j = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(j.error ?? String(res.status));
        }
      }
      await load();
    } catch (e) {
      setActionError(`Approve failed: ${(e as Error).message}`);
    } finally {
      setBusyId(null);
    }
  };

  // ---- render ----------------------------------------------------------------

  if (gate === "checking") {
    return (
      <main className="admin-page">
        <div className="adm-shell">
          <AdminStrip ideas={null} tape={[]} transcripts={[]} />
          <WidgetState state="loading" rows={5} />
        </div>
      </main>
    );
  }

  if (gate === "locked") {
    return (
      <main className="admin-page">
        <div className="adm-shell adm-lock">
          <AdminStrip ideas={null} tape={[]} transcripts={[]} />
          <form
            className="adm-lockform"
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                window.sessionStorage.setItem(TOKEN_KEY, tokenDraft.trim());
              } catch {
                /* tab-scoped best effort */
              }
              setGate("checking");
              const res = await fetch("/api/admin/ideas", {
                cache: "no-store",
                headers: authHeaders(),
              });
              if (res.ok) {
                const j = (await res.json()) as { ideas?: Idea[] };
                setIdeas(Array.isArray(j.ideas) ? j.ideas : []);
                setGate("open");
                setGateError("");
              } else if (res.status === 501) {
                setGate("unconfigured");
              } else {
                try {
                  window.sessionStorage.removeItem(TOKEN_KEY);
                } catch {
                  /* no-op */
                }
                setGate("locked");
                setGateError("That token was refused.");
              }
            }}
          >
            <label className="adm-label" htmlFor="adm-token">
              ADMIN TOKEN
            </label>
            <input
              id="adm-token"
              className="adm-input"
              type="password"
              value={tokenDraft}
              onChange={(e) => setTokenDraft(e.target.value)}
              placeholder="paste ADMIN_TOKEN"
              autoComplete="off"
              spellCheck={false}
            />
            <button type="submit" className="adm-btn adm-btn-acc" disabled={!tokenDraft.trim()}>
              UNLOCK
            </button>
            {gateError ? <p className="adm-err">{gateError}</p> : null}
            <p className="adm-hint">
              Signed-in owner sessions pass without a token. The token lives in this tab only.
            </p>
          </form>
        </div>
      </main>
    );
  }

  if (gate === "unconfigured") {
    return (
      <main className="admin-page">
        <div className="adm-shell">
          <AdminStrip ideas={null} tape={[]} transcripts={[]} />
          <p className="adm-err">
            Upstash is not configured — UPSTASH_REDIS_REST_URL/TOKEN needed before ideas can be
            stored.
          </p>
        </div>
      </main>
    );
  }

  const rows = ideas ?? [];
  // denied rows LEAVE the book (and the rail) — they live only in the inbox's
  // denied ledger below the queue
  const book = rows.filter((i) => i.status !== "draft" && i.status !== "denied");
  const liveIdeas = rows.filter((i) => i.status === "live");
  const tapeDrafts = tape.filter((t) => t.status === "draft");
  const tapeLive = tape.filter((t) => t.status === "live");

  // AD-B — STALE = live, past the threshold with no touch; stale floats first
  const staleMs = staleDays * 86_400_000;
  const isStale = (i: Idea) => i.status === "live" && Date.now() - i.updatedAt > staleMs;
  const bookSorted = [...book].sort((a, b) => {
    const sa = isStale(a) ? 0 : 1;
    const sb = isStale(b) ? 0 : 1;
    if (sa !== sb) return sa - sb;
    // review sorts ahead of live — a conflicted row needs the human first
    const order: Record<IdeaStatus, number> = { review: 0, live: 1, invalidated: 2, closed: 3, draft: 4, denied: 5 };
    if (order[a.status] !== order[b.status]) return order[a.status] - order[b.status];
    return b.updatedAt - a.updatedAt;
  });

  const tapeRow = (t: TapeEntry) => {
    const pendingUntil = pendingRemove[t.id];
    return (
      <li key={t.id} id={`adm-tape-${t.id}`} className={`adm-taperow adm-tape-${t.sentiment}`}>
        <span className="adm-tape-sym">{t.symbol}</span>
        <span className="adm-tape-note">{t.note}</span>
        {t.expiry ? <span className="adm-tape-x">{t.expiry}</span> : null}
        {t.premium ? <span className="adm-tape-x">{t.premium}</span> : null}
        <span className={`adm-tape-kind adm-tk-${t.kind}`}>{t.kind.toUpperCase()}</span>
        {/* fix/ticker-validation — the dock lane's symbol flag. Without this
            a flagged tape row showed APPROVE with no indication the symbol
            was never confirmed, which is the same silent publish the gate
            exists to prevent. */}
        {t.symbolNote ? (
          <span className="adm-review-chip" title={t.symbolNote}>
            SYMBOL?
          </span>
        ) : null}
        <span className="adm-src">{t.source.toUpperCase()}</span>
        <span className="adm-when">{relativeTime(t.ts)}</span>
        <span className="adm-tape-acts">
          {pendingUntil ? (
            <button
              type="button"
              className="adm-btn adm-btn-acc"
              onClick={() => tapeUndoRemove(t.id)}
            >
              UNDO
            </button>
          ) : t.status === "draft" ? (
            <>
              <button
                type="button"
                className="adm-btn adm-btn-acc"
                disabled={tapeBusy === t.id}
                onClick={() => tapeMutate(t.id, { status: "live" })}
              >
                APPROVE
              </button>
              <button
                type="button"
                className="adm-btn adm-btn-warn"
                disabled={tapeBusy === t.id}
                onClick={() => tapeDelete(t.id)}
              >
                REJECT
              </button>
            </>
          ) : (
            <button
              type="button"
              className="adm-btn adm-btn-warn"
              disabled={tapeBusy === t.id}
              onClick={() => tapeRemoveWithUndo(t)}
              title="removes from the public tape after a short undo window"
            >
              REMOVE
            </button>
          )}
        </span>
      </li>
    );
  };

  return (
    <main className="admin-page">
      <div className="adm-shell">
        <AdminStrip ideas={rows} tape={tapeLive} transcripts={transcripts} inboxLive={inboxLive} />
        <RevivalPanel authHeaders={authHeaders} />
        {actionError ? (
          <p className="adm-err" role="alert">
            {actionError}
          </p>
        ) : null}

        <div className="adm-cols">
          {/* ── LEFT — intake + create ─────────────────────────────────── */}
          <div className="adm-col">
            <section className="adm-panel">
              <div className="adm-panel-h">
                <span className="adm-panel-t">TRANSCRIPT INTAKE</span>
                <span className="adm-panel-sub">fetch a link, or paste / drop a .txt</span>
              </div>
              {/* feature/ingest-transcripts — link → transcript. Fills the same
                  box the manual paste fills; PROCESS below is unchanged and is
                  still the only path into extraction. */}
              <div className="adm-fetchrow">
                <input
                  className="adm-input"
                  value={trUrl}
                  onChange={(e) => {
                    setTrUrl(e.target.value);
                    if (dupUrl && e.target.value.trim() !== dupUrl) {
                      setDupUrl(null);
                      setFetchState({ kind: "idle" });
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void fetchTranscriptFromUrl(dupUrl === trUrl.trim());
                    }
                  }}
                  aria-label="YouTube link or video ID"
                  placeholder="https://youtube.com/watch?v=… or an 11-char video ID"
                  spellCheck={false}
                  autoComplete="off"
                />
                <button
                  type="button"
                  className="adm-btn"
                  disabled={fetchBusy || !trUrl.trim()}
                  aria-busy={fetchBusy}
                  onClick={() => void fetchTranscriptFromUrl(dupUrl === trUrl.trim())}
                >
                  {fetchBusy ? "FETCHING…" : dupUrl === trUrl.trim() ? "FETCH ANYWAY" : "FETCH"}
                </button>
              </div>
              {fetchState.kind !== "idle" ? (
                <p
                  className={
                    fetchState.kind === "error"
                      ? "adm-err"
                      : fetchState.kind === "warn"
                        ? "adm-warn"
                        : "adm-ok"
                  }
                  role={fetchState.kind === "error" ? "alert" : "status"}
                >
                  {fetchState.kind === "fetching" ? "Fetching transcript…" : fetchState.text}
                </p>
              ) : null}
              {fetchMeta ? (
                <p className="adm-fetchmeta">
                  {fetchMeta.title || "(untitled)"}
                  {fetchMeta.channel ? ` · ${fetchMeta.channel}` : ""}
                  {fetchMeta.publishedAt ? ` · ${fetchMeta.publishedAt.slice(0, 10)}` : ""}
                  {fetchMeta.durationSeconds != null
                    ? ` · ${Math.floor(fetchMeta.durationSeconds / 60)}m${String(fetchMeta.durationSeconds % 60).padStart(2, "0")}s`
                    : ""}
                </p>
              ) : null}
              <form className="adm-form" onSubmit={processTranscript}>
                <input
                  className="adm-input"
                  value={trSource}
                  onChange={(e) => setTrSource(e.target.value)}
                  aria-label="Transcript source"
                  placeholder="source label (optional) — auto-titled from the first line"
                  spellCheck={false}
                />
                <textarea
                  className="adm-input adm-textarea adm-transcript"
                  value={trText}
                  onChange={(e) => {
                    setTrText(e.target.value);
                    // hand-editing the box breaks the link to the fetched
                    // video — don't tag the record with a video this text may
                    // no longer be (feature/ingest-transcripts)
                    if (trVideoId) {
                      setTrVideoId("");
                      setFetchMeta(null);
                      setFetchState({ kind: "idle" });
                    }
                  }}
                  onDrop={onDropTranscript}
                  onDragOver={(e) => e.preventDefault()}
                  aria-label="Transcript text"
                  placeholder="paste the transcript (or drag a .txt here) — ideas + tape callouts extract into the queues"
                  rows={7}
                />
                <div className="adm-actions">
                  <button
                    type="submit"
                    className="adm-btn adm-btn-acc"
                    disabled={trBusy || !trText.trim()}
                  >
                    {trBusy ? "EXTRACTING…" : "PROCESS"}
                  </button>
                  <span className="adm-charcount">
                    {trText.length > 0 ? `${(trText.length / 1000).toFixed(1)}k chars` : ""}
                  </span>
                  {trResult ? <span className="adm-ok">{trResult}</span> : null}
                </div>
              </form>
              {transcripts.length > 0 ? (
                <ul className="adm-trlog">
                  {/* THE REPEAT RULE — eight rows for two videos read as two
                      intakes with their history. Older attempts on the same
                      video collapse under the newest one and are listed inside
                      it; nothing is hidden, and nothing is counted twice. */}
                  {markRepeats(transcripts).map((t, _i, all) => {
                    if (t.repeatOf) return null;
                    const repeats = all.filter((r) => r.repeatOf === t.id);
                    const open = openIngest === t.id;
                    const linked = [
                      ...t.ideaIds.map((id) => ({ id, kind: "idea" as const })),
                      ...(t.tapeIds ?? []).map((id) => ({ id, kind: "tape" as const })),
                    ];
                    return (
                      <li key={t.id} className="adm-trrow-wrap">
                        <button
                          type="button"
                          className="adm-trrow"
                          aria-expanded={open}
                          onClick={() => setOpenIngest(open ? null : t.id)}
                        >
                          <span className={`adm-trstatus${t.status === "failed" ? " bad" : ""}`}>
                            {t.status === "failed" ? "FAILED" : "OK"}
                          </span>
                          <span className="adm-trmeta">
                            {t.source || t.id} · {(t.chars / 1000).toFixed(1)}k ·{" "}
                            {relativeTime(t.receivedAt)}
                            {t.status === "processed"
                              ? ` · ${t.ideaIds.length} idea${t.ideaIds.length === 1 ? "" : "s"} · ${t.tapeIds?.length ?? 0} tape`
                              : ""}
                            {repeats.length > 0
                              ? ` · ${t.attempts} attempts on this video`
                              : ""}
                          </span>
                          <span className="adm-trcaret" aria-hidden="true">
                            {open ? "▾" : "▸"}
                          </span>
                          {/* L11 — the cause, in full, on its own line. Never
                              appended to the clipped meta line. */}
                          {t.status === "failed" && t.error && t.error !== "pending" ? (
                            <span className="adm-trerr">{t.error}</span>
                          ) : null}
                        </button>
                        {open ? (
                          <div className="adm-trdetail">
                            {t.status === "failed" ? (
                              <div className="adm-trrerun">
                                <button
                                  type="button"
                                  className="adm-btn"
                                  disabled={rerunId !== null}
                                  onClick={() => rerun(t.id)}
                                >
                                  {rerunId === t.id ? "RE-RUNNING…" : "RE-RUN EXTRACTION"}
                                </button>
                                <span className="adm-hint">
                                  re-reads the stored transcript — no new fetch, no new row
                                </span>
                              </div>
                            ) : null}
                            {repeats.length > 0 ? (
                              <ul className="adm-trrepeats">
                                {repeats.map((r) => (
                                  <li key={r.id}>
                                    {relativeTime(r.receivedAt)} ·{" "}
                                    {r.status === "failed" ? "FAILED" : "OK"}
                                    {r.error && r.error !== "pending" ? ` · ${r.error}` : ""}
                                  </li>
                                ))}
                              </ul>
                            ) : null}
                            {linked.length === 0 ? (
                              t.status === "failed" ? null : (
                                <span className="adm-empty">nothing extracted from this one</span>
                              )
                            ) : (
                              linked.map((l) => {
                                const idea = l.kind === "idea" ? rows.find((i) => i.id === l.id) : null;
                                const te = l.kind === "tape" ? tape.find((x) => x.id === l.id) : null;
                                const label =
                                  l.kind === "idea"
                                    ? idea
                                      ? `${idea.instrument} · ${STATUS_LABEL[idea.status]}`
                                      : `${l.id} · deleted`
                                    : te
                                      ? `${te.symbol} · TAPE ${te.status.toUpperCase()}`
                                      : `${l.id} · removed`;
                                const target = l.kind === "idea" ? `adm-idea-${l.id}` : `adm-tape-${l.id}`;
                                const exists = l.kind === "idea" ? !!idea : !!te;
                                return (
                                  <button
                                    key={l.id}
                                    type="button"
                                    className="adm-trlink"
                                    disabled={!exists}
                                    onClick={() =>
                                      document
                                        .getElementById(target)
                                        ?.scrollIntoView({ behavior: "smooth", block: "center" })
                                    }
                                  >
                                    {label}
                                  </button>
                                );
                              })
                            )}
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </section>

            <section className="adm-panel">
              <div className="adm-panel-h">
                <span className="adm-panel-t">NEW IDEA</span>
              </div>
              <form className="adm-form" onSubmit={create}>
                <div className="adm-form-row">
                  <input
                    className="adm-input"
                    value={form.instrument}
                    onChange={(e) => setForm({ ...form, instrument: e.target.value })}
                    aria-label="Instrument"
                    placeholder="instrument — NQ, NVDA, BTC…"
                  />
                  <RiskSelect
                    value={form.riskLevel}
                    onChange={(riskLevel) => setForm({ ...form, riskLevel })}
                  />
                </div>
                <textarea
                  className="adm-input adm-textarea"
                  value={form.thesis}
                  onChange={(e) => setForm({ ...form, thesis: e.target.value })}
                  aria-label="Thesis"
                  placeholder="the why — one tight paragraph"
                  rows={3}
                />
                <div className="adm-form-row">
                  <input
                    className="adm-input"
                    value={form.entry}
                    onChange={(e) => setForm({ ...form, entry: e.target.value })}
                    aria-label="Entry"
                    placeholder="entry (optional)"
                  />
                  <input
                    className="adm-input"
                    value={form.target}
                    onChange={(e) => setForm({ ...form, target: e.target.value })}
                    aria-label="Target"
                    placeholder="target (optional)"
                  />
                </div>
                <div className="adm-actions">
                  <button
                    type="submit"
                    className="adm-btn adm-btn-acc"
                    disabled={busyId === "create" || !form.instrument.trim() || !form.thesis.trim()}
                  >
                    {busyId === "create" ? "SAVING…" : "SAVE DRAFT"}
                  </button>
                </div>
              </form>
            </section>

            <section className="adm-panel">
              <div className="adm-panel-h">
                <span className="adm-panel-t">DESK TAPE — QUICK ADD</span>
                <span className="adm-panel-sub">Enter saves straight to the public tape</span>
              </div>
              <form className="adm-form" onSubmit={tapeQuickAdd}>
                <div className="adm-form-row adm-tape-add">
                  <input
                    className="adm-input adm-tape-in-sym"
                    value={tapeForm.symbol}
                    onChange={(e) => setTapeForm({ ...tapeForm, symbol: e.target.value })}
                    aria-label="Tape symbol"
                    placeholder="SPX"
                    spellCheck={false}
                    autoComplete="off"
                  />
                  <input
                    className="adm-input"
                    value={tapeForm.note}
                    onChange={(e) => {
                      const note = e.target.value;
                      // AD-E — sentiment inferred as an editable default (only
                      // until the select is touched by hand)
                      setTapeForm((f) => ({
                        ...f,
                        note,
                        sentiment: sentimentTouched.current
                          ? f.sentiment
                          : (suggestTapeSentiment(note) ?? f.sentiment),
                      }));
                    }}
                    aria-label="Tape note"
                    placeholder="Buy 7600 SPX Put"
                    spellCheck={false}
                    autoComplete="off"
                  />
                </div>
                <div className="adm-form-row adm-tape-add">
                  <input
                    className="adm-input adm-tape-in-x"
                    value={tapeForm.expiry}
                    onChange={(e) => setTapeForm({ ...tapeForm, expiry: e.target.value })}
                    aria-label="Expiry"
                    placeholder="expiry?"
                    spellCheck={false}
                    autoComplete="off"
                  />
                  <input
                    className="adm-input adm-tape-in-x"
                    value={tapeForm.premium}
                    onChange={(e) => setTapeForm({ ...tapeForm, premium: e.target.value })}
                    aria-label="Premium"
                    placeholder="premium?"
                    spellCheck={false}
                    autoComplete="off"
                  />
                  <select
                    className="adm-input adm-select"
                    value={tapeForm.kind}
                    onChange={(e) => setTapeForm({ ...tapeForm, kind: e.target.value as TapeKind })}
                    aria-label="Kind"
                  >
                    {TAPE_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {k.toUpperCase()}
                      </option>
                    ))}
                  </select>
                  <select
                    className="adm-input adm-select"
                    value={tapeForm.sentiment}
                    onChange={(e) => {
                      sentimentTouched.current = true;
                      setTapeForm({ ...tapeForm, sentiment: e.target.value as TapeSentiment });
                    }}
                    aria-label="Sentiment"
                  >
                    {TAPE_SENTIMENTS.map((s) => (
                      <option key={s} value={s}>
                        {s.toUpperCase()}
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    className="adm-btn adm-btn-acc"
                    disabled={
                      tapeBusy === "create" || !tapeForm.symbol.trim() || !tapeForm.note.trim()
                    }
                  >
                    {tapeBusy === "create" ? "SAVING…" : "ADD LIVE"}
                  </button>
                </div>
              </form>
            </section>

            {/* PUSH (feature/pwa-push) — the daily-call wire: SEND TEST hits
                the OWNER's own devices only; the log is the last 14 sends. */}
            <section className="adm-panel">
              <div className="adm-panel-h">
                <span className="adm-panel-t">PUSH</span>
                <span className="adm-panel-acts">
                  <button
                    type="button"
                    className="adm-btn adm-btn-acc"
                    disabled={pushBusy}
                    onClick={() => void sendTestPush()}
                  >
                    {pushBusy ? "SENDING…" : "SEND TEST"}
                  </button>
                </span>
              </div>
              {pushMsg ? <p className="adm-hint" role="status">{pushMsg}</p> : null}
              {pushLog.length > 0 ? (
                <ul className="adm-pushlog">
                  {pushLog.map((l, i) => (
                    <li key={`${l.day}-${l.at}-${i}`} className="adm-pushlog-row">
                      <span className="adm-pushlog-day">{l.day}</span>
                      {l.test ? <span className="adm-reason-chip">TEST</span> : null}
                      <span className="adm-pushlog-n">
                        {l.recipients} recipient{l.recipients === 1 ? "" : "s"} · {l.sent} sent
                        {l.pruned ? ` · ${l.pruned} pruned` : ""}
                        {l.failed ? ` · ${l.failed} FAILED` : ""}
                      </span>
                      <span className="adm-when">{relativeTime(l.at)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="adm-empty">no sends yet — the wire is quiet</p>
              )}
            </section>

            {/* ASKS (feature/command-bar) — today's ask lane: model spends +
                free cache hits, and the top identities. Read-only; the caps
                themselves live in the chat route (ASK_CAP_ANON/ASK_CAP_USER). */}
            <section className="adm-panel">
              <div className="adm-panel-h">
                <span className="adm-panel-t">ASKS · TODAY</span>
              </div>
              {askStats === null ? (
                <p className="adm-empty">reading the day's counters…</p>
              ) : askStats === "unconfigured" ? (
                <p className="adm-empty">no Redis on this deploy — ask stats aren't collected</p>
              ) : askStats === "error" ? (
                <p className="adm-empty">counters unreachable — not a quiet day, a blind one</p>
              ) : (
                <>
                  {/* model calls = dispatches (recorded at spend time), so
                      superseded/errored streams still count — spend-honest */}
                  <p className="adm-hint" role="status">
                    {askStats.asks} ask{askStats.asks === 1 ? "" : "s"} · {askStats.cacheHits} cache hit
                    {askStats.cacheHits === 1 ? "" : "s"} ·{" "}
                    {askStats.asks - askStats.cacheHits} model call
                    {askStats.asks - askStats.cacheHits === 1 ? "" : "s"}
                  </p>
                  {askStats.top.length > 0 ? (
                    <ul className="adm-pushlog">
                      {askStats.top.map((t) => (
                        <li key={t.cid} className="adm-pushlog-row">
                          <span className="adm-pushlog-n" title={t.cid}>
                            {t.cid.startsWith("u:") ? t.cid.slice(2) : t.cid}
                          </span>
                          <span className="adm-when">
                            {t.asks} ask{t.asks === 1 ? "" : "s"}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="adm-empty">no asks yet today</p>
                  )}
                </>
              )}
            </section>
          </div>

          {/* ── RIGHT — the inbox + the live book ──────────────────────── */}
          <div className="adm-col">
            {/* DESK-INBOX — the one queue (PENDING · NEEDS LEVEL · REVIEW);
                replaces the old draft-review column: the inbox is the only
                path into the lifecycle for anything the extractor can't
                fully parse. */}
            <DeskInbox
              ideas={rows}
              transcripts={transcripts}
              busyId={busyId}
              onApprove={(d) => approveDraft(d, {})}
              onPatch={mutate}
              onCount={setInboxLive}
            />

            <section className="adm-panel">
              <div className="adm-panel-h">
                <span className="adm-panel-t">
                  LIVE BOOK MANAGER{book.length ? ` · ${book.length}` : ""}
                </span>
                <span className="adm-panel-acts adm-stale-ctl">
                  <label htmlFor="adm-stale">STALE AFTER</label>
                  <input
                    id="adm-stale"
                    className="adm-input adm-stale-in"
                    type="number"
                    min={1}
                    max={60}
                    value={staleDays}
                    onChange={(e) => applyStaleDays(Number(e.target.value))}
                  />
                  <span>D</span>
                </span>
              </div>
              {mergeKeep ? (
                <p className="adm-merge-banner" role="status">
                  MERGE — keeping <b>{mergeKeep.instrument}</b> ({mergeKeep.entry} → {mergeKeep.target}).
                  {" "}Hit ABSORB on the twin; its thesis folds into history.
                  <button type="button" className="adm-btn" onClick={() => setMergeKeep(null)}>CANCEL</button>
                </p>
              ) : null}
              {bookSorted.length ? (
                <div className="adm-book">
                  {bookSorted.map((i) => (
                    <BookRow
                      key={i.id}
                      idea={i}
                      stale={isStale(i)}
                      busy={busyId === i.id}
                      mergeState={
                        !mergeKeep ? "idle"
                        : mergeKeep.id === i.id ? "keeper"
                        : mergeKeep.instrument.trim().toUpperCase() === i.instrument.trim().toUpperCase() ? "twin"
                        : "other"
                      }
                      onPatch={(patch) => mutate(i.id, patch)}
                      onDemote={() => demoteToTape(i)}
                      onDelete={() => removeIdea(i)}
                      onMergeStart={() => setMergeKeep(i)}
                      onMergeAbsorb={() => mergeKeep && doMerge(mergeKeep, i)}
                    />
                  ))}
                </div>
              ) : (
                <p className="adm-empty">nothing on the book yet</p>
              )}
            </section>

            <section className="adm-panel">
              <div className="adm-panel-h">
                <span className="adm-panel-t">
                  TAPE DRAFTS{tapeDrafts.length ? ` · ${tapeDrafts.length}` : ""}
                </span>
              </div>
              {tapeDrafts.length ? (
                <ul className="adm-tapelist">{tapeDrafts.map(tapeRow)}</ul>
              ) : (
                <p className="adm-empty">no extracted tape waiting</p>
              )}
            </section>

            <section className="adm-panel">
              <div className="adm-panel-h">
                <span className="adm-panel-t">
                  TAPE LIVE{tapeLive.length ? ` · ${tapeLive.length}` : ""}
                </span>
              </div>
              {tapeLive.length ? (
                <ul className="adm-tapelist">{tapeLive.map(tapeRow)}</ul>
              ) : (
                <p className="adm-empty">nothing on the public tape</p>
              )}
            </section>
          </div>
        </div>
      </div>
      {/* the owner console edits SIDE / ENTRY / TARGET / STOP and flips rows
          live. Owner-only, but it is the surface where the calls are authored. */}
      <Disclaimer />
    </main>
  );
}

// ── AD-A · the status strip ──────────────────────────────────────────────────

function AdminStrip({
  ideas,
  tape,
  transcripts,
  inboxLive = null,
}: {
  ideas: Idea[] | null;
  tape: TapeEntry[];
  transcripts: TranscriptRecord[];
  /** the panel's augmented count (live-detected suspects included) */
  inboxLive?: number | null;
}) {
  const live = ideas?.filter((i) => i.status === "live").length ?? null;
  // DESK-INBOX — the header count that matters: everything awaiting a human
  // tap (pending + needs-level + review), replacing the old DRAFTS chip. The
  // panel's augmented count wins when it has reported (it can see the
  // live-quote suspect detection; the pure inboxCount cannot).
  const inbox = inboxLive ?? (ideas !== null ? inboxCount(ideas) : null);
  const last = transcripts.length > 0 ? transcripts[0] : null;
  const chip = (k: string, v: React.ReactNode) => (
    <span className="adm-strip-chip">
      <span className="adm-strip-k">{k}</span> {v}
    </span>
  );
  return (
    <header className="adm-strip">
      <span className="adm-brand">
        <span className="adm-brand-dot" aria-hidden />
        AUGUST · CONTROL ROOM
      </span>
      <span className="adm-strip-mid">
        {live !== null ? chip("LIVE", live) : null}
        {inbox !== null ? chip("INBOX", inbox) : null}
        {ideas !== null ? chip("TAPE", tape.length) : null}
        {last ? chip("LAST INGEST", relativeTime(last.receivedAt)) : null}
      </span>
      <a className="adm-back" href="/">
        ← AUGUST
      </a>
    </header>
  );
}

// ── AD-C · draft review v2 ───────────────────────────────────────────────────

type DraftEdits = {
  thesis?: string;
  entry?: string;
  target?: string;
  stop?: string;
  riskLevel?: IdeaRiskLevel;
  side?: IdeaSide;
};


// ── AD-B · the live book manager row ────────────────────────────────────────

function BookRow({
  idea,
  stale,
  busy,
  mergeState,
  onPatch,
  onDemote,
  onDelete,
  onMergeStart,
  onMergeAbsorb,
}: {
  idea: Idea;
  stale: boolean;
  busy: boolean;
  /** ADMIN-1 delta — MERGE flow role: idle | keeper | twin (absorbable) | other */
  mergeState: "idle" | "keeper" | "twin" | "other";
  onPatch: (patch: Record<string, unknown>) => void;
  onDemote: () => void;
  onDelete: () => void;
  onMergeStart: () => void;
  onMergeAbsorb: () => void;
}) {
  return (
    <div
      id={`adm-idea-${idea.id}`}
      className={`adm-bookrow adm-st-${idea.status}${stale ? " stale" : ""}`}
    >
      <div className="adm-book-head">
        <span className="adm-sym">{idea.instrument}</span>
        <span
          className={`adm-status adm-status-${idea.status}`}
          title={idea.status === "review" ? idea.reviewReason ?? "side/entry conflict" : undefined}
        >
          {STATUS_LABEL[idea.status]}
        </span>
        {stale ? (
          <span className="adm-stale-chip" title={`no touch in over the stale window — refresh or close`}>
            STALE
          </span>
        ) : null}
        <span className="adm-when" title="last touched">
          {relativeTime(idea.updatedAt)}
        </span>
      </div>
      <p className="adm-thesis">{idea.thesis}</p>
      {idea.thesisHistory?.length ? (
        <p className="adm-hist" title={idea.thesisHistory.join("\n\n")}>
          {idea.thesisHistory.length} prior thesis{idea.thesisHistory.length === 1 ? "" : "es"} in history
        </p>
      ) : null}
      <div className="adm-form-row adm-levels-row">
        <InlineField label="ENTRY" value={idea.entry} busy={busy} onSave={(entry) => onPatch({ entry })} />
        <InlineField label="TARGET" value={idea.target} busy={busy} onSave={(target) => onPatch({ target })} />
        <InlineField label="STOP" value={idea.stop ?? ""} busy={busy} onSave={(stop) => onPatch({ stop })} />
        <RiskSelect value={idea.riskLevel} onChange={(riskLevel) => onPatch({ riskLevel })} />
      </div>
      <div className="adm-sides" role="group" aria-label="Side">
        <span className="adm-k adm-sides-k">SIDE</span>
        {IDEA_SIDES.map((s) => (
          <button
            key={s}
            type="button"
            className={`adm-side adm-side-${s}${idea.side === s ? " on" : ""}`}
            disabled={busy}
            aria-pressed={idea.side === s}
            title={idea.side === s ? "click again to clear the side" : `set ${s}`}
            onClick={() => onPatch({ side: idea.side === s ? null : s })}
          >
            {s === "long" ? "▲ LONG" : s === "short" ? "▼ SHORT" : "◆ WATCH"}
          </button>
        ))}
      </div>
      <div className="adm-actions">
        {stale ? (
          <button
            type="button"
            className="adm-btn adm-btn-acc"
            disabled={busy}
            title="reset the age — the call stands"
            onClick={() => onPatch({ status: "live" })}
          >
            REFRESH
          </button>
        ) : null}
        {/* INTEGRITY-1 — review rows get direct CLOSE/INVALIDATE too: retiring
            a conflicted call must never require transiently publishing it.
            RE-ARM on a review row without fixing side/entry just re-demotes on
            the next pass — resolve the direction first (the chip's tooltip
            carries the conflict). */}
        {idea.status === "live" || idea.status === "review" ? (
          <>
            <button type="button" className="adm-btn adm-btn-warn" disabled={busy} onClick={() => onPatch({ status: "closed" })}>
              CLOSE
            </button>
            <button type="button" className="adm-btn adm-btn-warn" disabled={busy} onClick={() => onPatch({ status: "invalidated" })}>
              INVALIDATE
            </button>
            {idea.status === "review" ? (
              <button
                type="button"
                className="adm-btn"
                disabled={busy}
                title="publish as live — unresolved side/entry conflicts re-demote on the next pass"
                onClick={() => onPatch({ status: "live" })}
              >
                RE-ARM
              </button>
            ) : null}
          </>
        ) : (
          <button type="button" className="adm-btn" disabled={busy} onClick={() => onPatch({ status: "live" })}>
            RE-ARM
          </button>
        )}
        <button type="button" className="adm-btn" disabled={busy} title="thesis → tape note, idea leaves the book" onClick={onDemote}>
          DEMOTE → TAPE
        </button>
        {mergeState === "idle" ? (
          <button type="button" className="adm-btn" disabled={busy}
            title="keep THIS idea's levels; pick a same-ticker twin to fold into it"
            onClick={onMergeStart}>
            MERGE…
          </button>
        ) : mergeState === "twin" ? (
          <button type="button" className="adm-btn adm-btn-acc" disabled={busy}
            title="fold this twin into the keeper — its thesis joins the history, the twin is deleted"
            onClick={onMergeAbsorb}>
            ABSORB → KEEPER
          </button>
        ) : mergeState === "keeper" ? (
          <span className="adm-merge-keep">KEEPER</span>
        ) : null}
        <button type="button" className="adm-btn adm-btn-danger" disabled={busy} onClick={onDelete}>
          DELETE
        </button>
      </div>
    </div>
  );
}

// small inline level editor — Enter or SET applies, blur discards nothing
function InlineField({
  label,
  value,
  busy,
  onSave,
}: {
  label: string;
  value: string;
  busy: boolean;
  onSave: (v: string) => void;
}) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const dirty = v.trim() !== value.trim();
  return (
    <form
      className="adm-inline"
      onSubmit={(e) => {
        e.preventDefault();
        if (dirty && !busy) onSave(v.trim());
      }}
    >
      <span className="adm-k">{label}</span>
      <input
        className="adm-input adm-input-inline"
        value={v}
        onChange={(e) => setV(e.target.value)}
        aria-label={label}
        placeholder="·"
        disabled={busy}
        spellCheck={false}
      />
      {dirty ? (
        <button type="submit" className="adm-btn adm-btn-acc adm-btn-set" disabled={busy}>
          SET
        </button>
      ) : null}
    </form>
  );
}

function RiskSelect({
  value,
  onChange,
}: {
  value: IdeaRiskLevel;
  onChange: (v: IdeaRiskLevel) => void;
}) {
  return (
    <select
      className="adm-input adm-select"
      value={value}
      onChange={(e) => onChange(e.target.value as IdeaRiskLevel)}
      aria-label="Risk level"
    >
      {IDEA_RISKS.map((r) => (
        <option key={r} value={r}>
          {r.toUpperCase()} RISK
        </option>
      ))}
    </select>
  );
}

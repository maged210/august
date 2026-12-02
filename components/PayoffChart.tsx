// PAYOFF CHART — profit or loss at expiry across prices, for one position.
// Green above zero, red below, a dashed line at today's price, a blue mark at
// each breakeven and an amber mark at the target. Plain SVG, no library, the
// house paper colours. Every number on it is CALCULATED (lib/payoff).

import { useId } from "react";
import { chartRange, payoffPath, payoffStats, type Position } from "@/lib/payoff";

export type PayoffChartProps = {
  pos: Position;
  /** today's price (dashed line) */
  price: number | null;
  /** the idea's or the reader's target (amber line) */
  target?: number | null;
  /** extra prices the window must include, e.g. a stop */
  include?: Array<number | null | undefined>;
  /** accessible summary, e.g. "NVDA 190/200 call spread" */
  label: string;
  height?: number;
};

const W = 320;

function money(n: number): string {
  const a = Math.abs(n);
  const s = a >= 10_000 ? `$${Math.round(a / 1000)}k` : a >= 1000 ? `$${(a / 1000).toFixed(1)}k` : `$${Math.round(a)}`;
  return n < 0 ? `−${s}` : n > 0 ? `+${s}` : "$0";
}

function px(n: number): string {
  return n >= 1000 ? `$${Math.round(n).toLocaleString("en-US")}` : n >= 100 ? `$${Math.round(n)}` : `$${Number(n.toFixed(2))}`;
}

export default function PayoffChart({ pos, price, target = null, include = [], label, height = 132 }: PayoffChartProps) {
  const id = `pf${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const H = height;
  const pad = { l: 6, r: 6, t: 14, b: 18 };
  const stats = payoffStats(pos);
  const strikes = pos.legs.map((l) => l.strike);
  const [lo, hi] = chartRange([price, target, ...strikes, ...stats.breakevens, ...include]);
  const pts = payoffPath(pos, lo, hi);
  const ys = pts.map((p) => p.y);
  const yMax = Math.max(0, ...ys);
  const yMin = Math.min(0, ...ys);
  const span = yMax - yMin || 1;
  const x = (v: number) => pad.l + ((v - lo) / (hi - lo || 1)) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + ((yMax - v) / span) * (H - pad.t - pad.b);
  const zero = y(0);
  const line = pts.map((p, i) => `${i ? "L" : "M"}${x(p.x).toFixed(1)},${y(p.y).toFixed(1)}`).join(" ");
  const area = `${line} L${x(hi).toFixed(1)},${zero.toFixed(1)} L${x(lo).toFixed(1)},${zero.toFixed(1)} Z`;
  const mark = (v: number | null | undefined) => (v != null && v > lo && v < hi ? x(v) : null);
  const xPrice = mark(price);
  const xTarget = mark(target);
  const beXs = stats.breakevens.map(mark).filter((v): v is number => v != null);

  const summary = `${label}: at expiry, best ${stats.maxGain == null ? "unlimited" : money(stats.maxGain)}, worst ${
    stats.maxLoss == null ? "unlimited" : money(-stats.maxLoss)
  }${stats.breakevens.length ? `, breakeven ${stats.breakevens.map(px).join(" and ")}` : ""}.`;

  return (
    <figure className="pf">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={summary}>
        <defs>
          <clipPath id={`${id}u`}>
            <rect x="0" y="0" width={W} height={Math.max(0, zero)} />
          </clipPath>
          <clipPath id={`${id}d`}>
            <rect x="0" y={zero} width={W} height={Math.max(0, H - zero)} />
          </clipPath>
        </defs>
        <path d={area} className="pf-gain" clipPath={`url(#${id}u)`} />
        <path d={area} className="pf-loss" clipPath={`url(#${id}d)`} />
        <line x1={pad.l} x2={W - pad.r} y1={zero} y2={zero} className="pf-zero" />
        <path d={line} className="pf-line-up" clipPath={`url(#${id}u)`} />
        <path d={line} className="pf-line-down" clipPath={`url(#${id}d)`} />
        {beXs.map((bx, i) => (
          <line key={i} x1={bx} x2={bx} y1={pad.t - 4} y2={H - pad.b} className="pf-be" />
        ))}
        {xTarget != null ? <line x1={xTarget} x2={xTarget} y1={pad.t - 4} y2={H - pad.b} className="pf-target" /> : null}
        {xPrice != null ? <line x1={xPrice} x2={xPrice} y1={pad.t - 4} y2={H - pad.b} className="pf-now" /> : null}
        <text x={pad.l} y={10} className="pf-ylab">
          {money(yMax)}
        </text>
        <text x={pad.l} y={H - pad.b - 3} className="pf-ylab">
          {money(yMin)}
        </text>
        <text x={pad.l} y={H - 4} className="pf-xlab">
          {px(lo)}
        </text>
        <text x={W - pad.r} y={H - 4} className="pf-xlab" textAnchor="end">
          {px(hi)}
        </text>
      </svg>
      <figcaption className="pf-key">
        {price != null ? (
          <span>
            <i className="pf-k-now" /> now {px(price)}
          </span>
        ) : null}
        {stats.breakevens.length ? (
          <span>
            <i className="pf-k-be" /> breakeven {stats.breakevens.map(px).join(" · ")}
          </span>
        ) : null}
        {target != null ? (
          <span>
            <i className="pf-k-target" /> target {px(target)}
          </span>
        ) : null}
      </figcaption>
    </figure>
  );
}

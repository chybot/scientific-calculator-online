import { useState, useMemo, useRef } from 'react';
import { trackOnce } from '../analytics/track';

interface Equation {
  id: string;
  label: string;
  expr: string;
  color: string;
  enabled: boolean;
}

interface WindowBounds {
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
}

// Safe recursive-descent math expression evaluator (no eval/Function)
export function compileExpr(raw: string): ((x: number) => number) | null {
  const s = raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/−/g, '-')
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/π/g, 'pi');
  if (!s) return null;

  // Tokenize
  type Tok =
    | { t: 'num'; v: number }
    | { t: 'id'; v: string }
    | { t: 'op'; v: string };
  const tokens: Tok[] = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < s.length && /[0-9.]/.test(s[j])) j++;
      const v = Number(s.slice(i, j));
      if (!Number.isFinite(v)) return null;
      tokens.push({ t: 'num', v });
      i = j;
    } else if (/[a-z]/.test(ch)) {
      let j = i;
      while (j < s.length && /[a-z]/.test(s[j])) j++;
      tokens.push({ t: 'id', v: s.slice(i, j) });
      i = j;
    } else if ('+-*/^()'.includes(ch)) {
      tokens.push({ t: 'op', v: ch });
      i++;
    } else {
      return null;
    }
  }

  // Insert implicit multiplication: 2x -> 2*x, 2(x) -> 2*(x), x(x+1) -> x*(x+1), )x -> )*x, )( -> )*(
  const FUNCS = new Set(['sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'sqrt', 'abs', 'ln', 'log', 'exp', 'floor', 'ceil']);
  const expanded: Tok[] = [];
  for (let k = 0; k < tokens.length; k++) {
    const cur = tokens[k];
    const prev = expanded[expanded.length - 1];
    if (prev) {
      const prevIsVal =
        prev.t === 'num' ||
        (prev.t === 'id' && !FUNCS.has(prev.v)) ||
        (prev.t === 'op' && prev.v === ')');
      const curStartsVal =
        cur.t === 'num' || cur.t === 'id' || (cur.t === 'op' && cur.v === '(');
      if (prevIsVal && curStartsVal) {
        expanded.push({ t: 'op', v: '*' });
      }
    }
    expanded.push(cur);
  }

  let pos = 0;
  const peek = () => expanded[pos];
  const consume = () => expanded[pos++];

  function parseAdd(): ((x: number) => number) | null {
    let left = parseMul();
    if (!left) return null;
    while (peek()?.t === 'op' && (peek()!.v === '+' || peek()!.v === '-')) {
      const op = consume().v;
      const right = parseMul();
      if (!right) return null;
      const l = left;
      const r = right;
      left = op === '+' ? (x) => l(x) + r(x) : (x) => l(x) - r(x);
    }
    return left;
  }

  function parseMul(): ((x: number) => number) | null {
    let left = parseUnary();
    if (!left) return null;
    while (peek()?.t === 'op' && (peek()!.v === '*' || peek()!.v === '/')) {
      const op = consume().v;
      const right = parseUnary();
      if (!right) return null;
      const l = left;
      const r = right;
      left = op === '*' ? (x) => l(x) * r(x) : (x) => l(x) / r(x);
    }
    return left;
  }

  // Unary minus binds looser than ^ on the base (-x^2 === -(x^2)) while allowing unary sign in exponents (2^-x)
  function parseUnary(): ((x: number) => number) | null {
    if (peek()?.t === 'op' && peek()!.v === '-') {
      consume();
      const inner = parseUnary();
      if (!inner) return null;
      return (x) => -inner(x);
    }
    if (peek()?.t === 'op' && peek()!.v === '+') {
      consume();
      return parseUnary();
    }
    return parsePow();
  }

  function parsePow(): ((x: number) => number) | null {
    const base = parsePrimary();
    if (!base) return null;
    if (peek()?.t === 'op' && peek()!.v === '^') {
      consume();
      const exp = parseUnary();
      if (!exp) return null;
      return (x) => Math.pow(base(x), exp(x));
    }
    return base;
  }

  function parsePrimary(): ((x: number) => number) | null {
    const tok = peek();
    if (!tok) return null;
    if (tok.t === 'num') {
      consume();
      return () => tok.v;
    }
    if (tok.t === 'id') {
      consume();
      if (tok.v === 'x') return (x) => x;
      if (tok.v === 'pi') return () => Math.PI;
      if (tok.v === 'e') return () => Math.E;
      if (FUNCS.has(tok.v) && peek()?.t === 'op' && peek()!.v === '(') {
        consume();
        const arg = parseAdd();
        if (!arg || peek()?.t !== 'op' || peek()!.v !== ')') return null;
        consume();
        switch (tok.v) {
          case 'sin': return (x) => Math.sin(arg(x));
          case 'cos': return (x) => Math.cos(arg(x));
          case 'tan': return (x) => Math.tan(arg(x));
          case 'asin': return (x) => Math.asin(arg(x));
          case 'acos': return (x) => Math.acos(arg(x));
          case 'atan': return (x) => Math.atan(arg(x));
          case 'sqrt': return (x) => Math.sqrt(arg(x));
          case 'abs': return (x) => Math.abs(arg(x));
          case 'ln': return (x) => Math.log(arg(x));
          case 'log': return (x) => Math.log10(arg(x));
          case 'exp': return (x) => Math.exp(arg(x));
          case 'floor': return (x) => Math.floor(arg(x));
          case 'ceil': return (x) => Math.ceil(arg(x));
        }
      }
      return null;
    }
    if (tok.t === 'op' && tok.v === '(') {
      consume();
      const inner = parseAdd();
      if (!inner || peek()?.t !== 'op' || peek()!.v !== ')') return null;
      consume();
      return inner;
    }
    return null;
  }

  const fn = parseAdd();
  if (!fn || pos !== expanded.length) return null;
  return fn;
}

const PRESETS: { name: string; eqs: [string, string, string]; win: WindowBounds }[] = [
  { name: 'Quadratic & Line', eqs: ['x^2 - 4', '2x + 1', ''], win: { xMin: -10, xMax: 10, yMin: -10, yMax: 10 } },
  { name: 'Trig (sin / cos)', eqs: ['sin(x)', 'cos(x)', ''], win: { xMin: -6.5, xMax: 6.5, yMin: -2.5, yMax: 2.5 } },
  { name: 'Exp & Log', eqs: ['2^x', 'log(x)', ''], win: { xMin: -4, xMax: 10, yMin: -4, yMax: 10 } },
  { name: 'Cubic & Abs', eqs: ['0.2x^3 - 2x', 'abs(x) - 3', ''], win: { xMin: -8, xMax: 8, yMin: -8, yMax: 8 } },
];

const W = 560;
const H = 340;

export interface GraphingPanelProps {
  heading?: string;
  subheading?: string;
  ariaLabel?: string;
  traceHint?: string;
}

export default function GraphingPanel({
  heading = 'Y= Interactive Function Grapher',
  subheading = 'Plot up to 3 equations in real time — hover or drag on the graph to read approximate (x, y) coordinates.',
  ariaLabel = 'Y= Function Graphing Plotter',
  traceHint = 'Move cursor over the graph to read approximate (x, y) coordinates. Supported: sin, cos, tan, sqrt, abs, ln, log, exp, pi, e, ^.',
}: GraphingPanelProps = {}) {
  const [equations, setEquations] = useState<Equation[]>([
    { id: 'y1', label: 'Y₁', expr: 'x^2 - 4', color: '#38bdf8', enabled: true },
    { id: 'y2', label: 'Y₂', expr: '2x + 1', color: '#f97316', enabled: true },
    { id: 'y3', label: 'Y₃', expr: '', color: '#34d399', enabled: true },
  ]);
  const [win, setWin] = useState<WindowBounds>({ xMin: -10, xMax: 10, yMin: -10, yMax: 10 });
  const [traceX, setTraceX] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const safeWin = useMemo(() => {
    const xMin = Number.isFinite(win.xMin) ? win.xMin : -10;
    const xMax = Number.isFinite(win.xMax) && win.xMax > xMin ? win.xMax : xMin + 20;
    const yMin = Number.isFinite(win.yMin) ? win.yMin : -10;
    const yMax = Number.isFinite(win.yMax) && win.yMax > yMin ? win.yMax : yMin + 20;
    return { xMin, xMax, yMin, yMax };
  }, [win]);

  const toSvgX = (x: number) => ((x - safeWin.xMin) / (safeWin.xMax - safeWin.xMin)) * W;
  const toSvgY = (y: number) => H - ((y - safeWin.yMin) / (safeWin.yMax - safeWin.yMin)) * H;

  const compiled = useMemo(
    () =>
      equations.map((eq) => ({
        ...eq,
        fn: eq.enabled && eq.expr.trim() ? compileExpr(eq.expr) : null,
        invalid: eq.enabled && eq.expr.trim().length > 0 && !compileExpr(eq.expr),
      })),
    [equations],
  );

  const paths = useMemo(() => {
    const samples = 420;
    const dx = (safeWin.xMax - safeWin.xMin) / samples;
    const ySpan = safeWin.yMax - safeWin.yMin;
    return compiled.map((eq) => {
      if (!eq.fn) return { id: eq.id, color: eq.color, d: '' };
      const segs: string[] = [];
      let penDown = false;
      let prevY = 0;
      for (let i = 0; i <= samples; i++) {
        const x = safeWin.xMin + i * dx;
        let y: number;
        try {
          y = eq.fn(x);
        } catch {
          penDown = false;
          continue;
        }
        if (!Number.isFinite(y) || Math.abs(y) > Math.max(Math.abs(safeWin.yMin), Math.abs(safeWin.yMax)) * 10 + 1000) {
          penDown = false;
          continue;
        }
        // Break vertical asymptotes (e.g., tan(x), 1/x)
        if (penDown && Math.abs(y - prevY) > ySpan * 2.5) {
          penDown = false;
        }
        const sx = toSvgX(x).toFixed(2);
        const sy = toSvgY(y).toFixed(2);
        segs.push(`${penDown ? 'L' : 'M'}${sx},${sy}`);
        penDown = true;
        prevY = y;
      }
      return { id: eq.id, color: eq.color, d: segs.join(' ') };
    });
  }, [compiled, safeWin]);

  const gridLines = useMemo(() => {
    const step = (span: number) => {
      const raw = span / 8;
      const mag = Math.pow(10, Math.floor(Math.log10(raw)));
      const norm = raw / mag;
      return (norm < 1.5 ? 1 : norm < 3.5 ? 2 : norm < 7.5 ? 5 : 10) * mag;
    };
    const xStep = step(safeWin.xMax - safeWin.xMin);
    const yStep = step(safeWin.yMax - safeWin.yMin);
    const xs: number[] = [];
    for (let x = Math.ceil(safeWin.xMin / xStep) * xStep; x <= safeWin.xMax; x += xStep) {
      xs.push(Number(x.toFixed(6)));
    }
    const ys: number[] = [];
    for (let y = Math.ceil(safeWin.yMin / yStep) * yStep; y <= safeWin.yMax; y += yStep) {
      ys.push(Number(y.toFixed(6)));
    }
    return { xs, ys };
  }, [safeWin]);

  const zoom = (factor: number) => {
    trackOnce('ti84_graph_zoom', `zoom:${factor}`, { factor });
    const cx = (safeWin.xMin + safeWin.xMax) / 2;
    const cy = (safeWin.yMin + safeWin.yMax) / 2;
    const hx = ((safeWin.xMax - safeWin.xMin) / 2) * factor;
    const hy = ((safeWin.yMax - safeWin.yMin) / 2) * factor;
    setWin({
      xMin: Number((cx - hx).toFixed(3)),
      xMax: Number((cx + hx).toFixed(3)),
      yMin: Number((cy - hy).toFixed(3)),
      yMax: Number((cy + hy).toFixed(3)),
    });
  };

  const handlePointer = (clientX: number) => {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    setTraceX(safeWin.xMin + ratio * (safeWin.xMax - safeWin.xMin));
  };

  const applyPreset = (p: (typeof PRESETS)[number]) => {
    trackOnce('ti84_graph_preset', `preset:${p.name}`, { preset: p.name });
    setEquations((prev) => prev.map((eq, idx) => ({ ...eq, expr: p.eqs[idx], enabled: true })));
    setWin(p.win);
  };

  const zeroX = toSvgX(0);
  const zeroY = toSvgY(0);

  return (
    <section
      id="ti84-graph"
      data-clarity-mask="true"
      aria-label={ariaLabel}
      className="w-full max-w-2xl mx-auto mt-8 scroll-mt-24 bg-bg-card rounded-2xl border border-border p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <div>
          <h2 className="text-lg font-bold text-text">{heading}</h2>
          <p className="text-xs text-text-muted">
            {subheading}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => zoom(0.65)}
            className="px-2.5 py-1 text-xs rounded-md bg-bg border border-border text-text hover:border-primary/60"
          >
            Zoom +
          </button>
          <button
            type="button"
            onClick={() => zoom(1.5)}
            className="px-2.5 py-1 text-xs rounded-md bg-bg border border-border text-text hover:border-primary/60"
          >
            Zoom −
          </button>
          <button
            type="button"
            onClick={() => setWin({ xMin: -10, xMax: 10, yMin: -10, yMax: 10 })}
            className="px-2.5 py-1 text-xs rounded-md bg-bg border border-border text-text hover:border-primary/60"
          >
            ZStandard
          </button>
        </div>
      </div>

      {/* Y= Equation Inputs */}
      <div className="space-y-2 mb-4">
        {compiled.map((eq, idx) => (
          <div key={eq.id} className="flex items-center gap-2">
            <input
              type="checkbox"
              aria-label={`Toggle ${eq.label}`}
              checked={eq.enabled}
              onChange={(e) => {
                const checked = e.target.checked;
                setEquations((prev) => prev.map((it, i) => (i === idx ? { ...it, enabled: checked } : it)));
              }}
              className="accent-primary"
            />
            <span className="font-mono text-sm font-bold w-8" style={{ color: eq.color }}>
              {eq.label}=
            </span>
            <input
              type="text"
              value={eq.expr}
              onChange={(e) => {
                trackOnce('ti84_graph_edit', `slot:${eq.id}`, { slot: eq.id });
                const val = e.target.value;
                setEquations((prev) => prev.map((it, i) => (i === idx ? { ...it, expr: val } : it)));
              }}
              placeholder="e.g. x^2 - 4, sin(x), 2x + 1, sqrt(x)"
              className={`flex-1 bg-bg border rounded-lg px-3 py-1.5 text-sm font-mono text-text focus:outline-none focus:border-primary ${
                eq.invalid ? 'border-red-500' : 'border-border'
              }`}
            />
            {eq.invalid && <span className="text-[11px] text-red-400">Syntax</span>}
          </div>
        ))}
      </div>

      {/* Quick Presets */}
      <div className="flex flex-wrap gap-1.5 mb-4">
        {PRESETS.map((p) => (
          <button
            key={p.name}
            type="button"
            onClick={() => applyPreset(p)}
            className="text-[11px] px-2.5 py-1 rounded-full bg-bg border border-border text-text-muted hover:text-text hover:border-primary/50"
          >
            {p.name}
          </button>
        ))}
      </div>

      {/* SVG Graph Canvas */}
      <div className="rounded-xl overflow-hidden border border-border bg-[#0b1220] select-none">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          className="w-full h-auto block cursor-crosshair touch-pan-y"
          onMouseMove={(e) => handlePointer(e.clientX)}
          onMouseLeave={() => setTraceX(null)}
          onTouchMove={(e) => e.touches[0] && handlePointer(e.touches[0].clientX)}
        >
          {/* Grid */}
          {gridLines.xs.map((x) => {
            const sx = toSvgX(x);
            return (
              <g key={`gx-${x}`}>
                <line x1={sx} y1={0} x2={sx} y2={H} stroke="#1e293b" strokeWidth="1" />
                {x !== 0 && (
                  <text x={sx + 2} y={Math.min(H - 4, Math.max(12, zeroY + 12))} fill="#64748b" fontSize="9">
                    {x}
                  </text>
                )}
              </g>
            );
          })}
          {gridLines.ys.map((y) => {
            const sy = toSvgY(y);
            return (
              <g key={`gy-${y}`}>
                <line x1={0} y1={sy} x2={W} y2={sy} stroke="#1e293b" strokeWidth="1" />
                {y !== 0 && (
                  <text x={Math.min(W - 24, Math.max(4, zeroX + 4))} y={sy - 2} fill="#64748b" fontSize="9">
                    {y}
                  </text>
                )}
              </g>
            );
          })}

          {/* X and Y Axes */}
          {zeroY >= 0 && zeroY <= H && <line x1={0} y1={zeroY} x2={W} y2={zeroY} stroke="#64748b" strokeWidth="1.5" />}
          {zeroX >= 0 && zeroX <= W && <line x1={zeroX} y1={0} x2={zeroX} y2={H} stroke="#64748b" strokeWidth="1.5" />}

          {/* Curves */}
          {paths.map(
            (p) =>
              p.d && (
                <path
                  key={p.id}
                  d={p.d}
                  fill="none"
                  stroke={p.color}
                  strokeWidth="2.2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              ),
          )}

          {/* Trace crosshair + points */}
          {traceX !== null && (
            <g>
              <line x1={toSvgX(traceX)} y1={0} x2={toSvgX(traceX)} y2={H} stroke="#94a3b8" strokeDasharray="3 3" strokeWidth="1" />
              {compiled.map((eq) => {
                if (!eq.fn) return null;
                const y = eq.fn(traceX);
                if (!Number.isFinite(y)) return null;
                const sy = toSvgY(y);
                if (sy < -10 || sy > H + 10) return null;
                return <circle key={`pt-${eq.id}`} cx={toSvgX(traceX)} cy={sy} r="4" fill={eq.color} stroke="#0b1220" strokeWidth="1.5" />;
              })}
            </g>
          )}
        </svg>
      </div>

      {/* Live TRACE Readout */}
      <div className="mt-2.5 min-h-[36px] sm:min-h-[22px] flex flex-wrap items-center gap-3 text-xs font-mono text-text-muted">
        {traceX !== null ? (
          <>
            <span className="text-text font-semibold">TRACE x = {traceX.toFixed(2)}</span>
            {compiled.map((eq) => {
              if (!eq.fn) return null;
              const y = eq.fn(traceX);
              return (
                <span key={`tr-${eq.id}`} style={{ color: eq.color }}>
                  {eq.label} = {Number.isFinite(y) ? y.toFixed(3) : 'undef'}
                </span>
              );
            })}
          </>
        ) : (
          <span>{traceHint}</span>
        )}
      </div>

      {/* WINDOW Bounds */}
      <div className="mt-3 pt-3 border-t border-border grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
        {(['xMin', 'xMax', 'yMin', 'yMax'] as const).map((key) => (
          <label key={key} className="flex items-center gap-1.5 text-text-muted">
            <span className="font-mono uppercase">{key}:</span>
            <input
              type="number"
              step="any"
              value={win[key]}
              onChange={(e) => setWin((prev) => ({ ...prev, [key]: parseFloat(e.target.value) }))}
              className="w-full bg-bg border border-border rounded px-2 py-1 font-mono text-text"
            />
          </label>
        ))}
      </div>
    </section>
  );
}

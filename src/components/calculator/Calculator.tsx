import { useState, useCallback, useEffect, useRef } from 'react';
import {
  createInitialState, applyKeyAction, toFraction,
  calcStats1Var, calcStats2Var, generateTable, parseMathPrint,
  type CalcState, type CalcMode, type StatRow, type MathPrintToken,
} from './engine';
import type { CalculatorModel } from '../../calculators/types';
import { ti30xs as defaultModel } from '../../calculators/ti-30xs';
import { acceptsCalculatorKey } from './keyboard';
import { track, trackOnce } from '../analytics/track';

// ─── MathPrint Display Renderer ───
type HitBox = { rect: DOMRect; start: number; end: number };

// Measure in viewport coordinates on each click, including after reflow or zoom.
function digitBoxes(node: HTMLElement, start: number): HitBox[] {
  const boxes: HitBox[] = [];
  const range = document.createRange();
  let offset = start;
  for (const child of node.childNodes) {
    if (!(child instanceof Text)) continue;
    for (let i = 0; i < child.length; i++) {
      range.setStart(child, i);
      range.setEnd(child, i + 1);
      boxes.push({ rect: range.getBoundingClientRect(), start: offset, end: ++offset });
    }
  }
  if (boxes.some(box => box.rect.width)) return boxes;

  const rect = node.getBoundingClientRect();
  const count = node.textContent?.length ?? 0;
  if (!count) return [{ rect, start, end: start }];
  const width = rect.width / count;
  return Array.from({ length: count }, (_, i) => ({
    rect: new DOMRect(rect.left + i * width, rect.top, width, rect.height),
    start: start + i, end: start + i + 1,
  }));
}

function verticalDistance(rect: Pick<DOMRect, 'top' | 'bottom'>, y: number) {
  return Math.max(0, rect.top - y, y - rect.bottom);
}

function nearestBox(boxes: HitBox[], x: number, y: number) {
  // A fraction can be taller than the digits beside it. Pick a visual line
  // before comparing x, so its extra height cannot steal blank-space clicks.
  const lines: { top: number; bottom: number; boxes: HitBox[] }[] = [];
  for (const box of boxes) {
    const { rect } = box;
    if (!rect.height || !rect.width) continue;
    const line = lines.at(-1);
    if (!line || rect.top >= line.bottom || rect.bottom <= line.top) {
      lines.push({ top: rect.top, bottom: rect.bottom, boxes: [box] });
    } else {
      line.top = Math.min(line.top, rect.top);
      line.bottom = Math.max(line.bottom, rect.bottom);
      line.boxes.push(box);
    }
  }
  const line = lines.sort((a, b) => verticalDistance(a, y) - verticalDistance(b, y))[0];
  let best: HitBox | undefined;
  let dx = Infinity;
  for (const box of line?.boxes ?? []) {
    const distance = Math.max(0, box.rect.left - x, x - box.rect.right);
    if (distance < dx) {
      best = box;
      dx = distance;
    }
  }
  return best;
}

function hitTest(line: HTMLElement, tokens: MathPrintToken[], x: number, y: number) {
  const boxes: HitBox[] = [];
  const fractions = new Map<number, HTMLElement>();
  for (const node of line.querySelectorAll<HTMLElement>('[data-token]')) {
    const token = tokens[Number(node.dataset.token)];
    if (token.type === 'number') {
      boxes.push(...digitBoxes(node, token.start));
    } else {
      if (token.type === 'frac') fractions.set(token.start, node);
      for (const rect of node.getClientRects()) {
        boxes.push({ rect, start: token.start, end: token.end });
      }
    }
  }
  let hit = nearestBox(boxes, x, y);
  if (!hit) return;
  const fraction = fractions.get(hit.start);
  if (fraction && x >= hit.rect.left && x <= hit.rect.right) {
    const rows = Array.from(fraction.querySelectorAll<HTMLElement>('[data-digits]'));
    const row = rows.sort((a, b) =>
      verticalDistance(a.getBoundingClientRect(), y) - verticalDistance(b.getBoundingClientRect(), y))[0];
    if (!row || !row.getBoundingClientRect().height) return;
    hit = nearestBox(digitBoxes(row, Number(row.dataset.digits)), x, y);
    if (!hit) return;
  }
  return x < hit.rect.left + hit.rect.width / 2 ? hit.start : hit.end;
}

function MathPrintExpr({ tokens, cursorPos, onSelectPos }: {
  tokens: MathPrintToken[];
  cursorPos?: number;
  onSelectPos?: (pos: number) => void;
}) {
  const pointer = useRef<{ x: number; y: number; cancelled: boolean } | null>(null);
  const caret = <span data-calc-caret="true" className="animate-pulse w-0.5 h-5 bg-current inline-block opacity-80 align-middle" />;
  // Assign shared boundaries once, preferring the fraction's own row.
  let owner = tokens.findIndex(t => t.type === 'frac' && cursorPos !== undefined &&
    t.start <= cursorPos && cursorPos <= t.end);
  if (owner < 0 && cursorPos !== undefined) owner = tokens.findIndex(t => cursorPos <= t.end);

  function digits(value: string, start: number, index: number) {
    if (owner !== index || cursorPos === undefined || cursorPos < start || cursorPos > start + value.length) return value;
    const cut = cursorPos - start;
    return <>{value.slice(0, cut)}{caret}{value.slice(cut)}</>;
  }

  return (
    <span className={onSelectPos ? 'block w-full min-h-8 leading-8 break-all cursor-text' : undefined}
      onPointerDown={e => { pointer.current = { x: e.clientX, y: e.clientY, cancelled: false }; }}
      onPointerMove={e => {
        const p = pointer.current;
        if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 6) p.cancelled = true;
      }}
      onPointerCancel={() => { if (pointer.current) pointer.current.cancelled = true; }}
      onClick={e => {
        if (!onSelectPos || pointer.current?.cancelled) return;
        const selection = window.getSelection();
        if (selection && !selection.isCollapsed) return;
        const pos = hitTest(e.currentTarget, tokens, e.clientX, e.clientY);
        if (pos !== undefined) onSelectPos(pos);
      }}>
      {!tokens.length && <><span className="opacity-35">0</span>{cursorPos === 0 && caret}</>}
      {tokens.map((tok, i) => {
        if (tok.type === 'frac') {
          return (
            <span key={i} data-token={i} className="inline-flex flex-col items-center align-middle mx-0.5 text-[10px] leading-tight max-w-full">
              <span data-digits={tok.numStart} className="border-b border-current px-0.5 max-w-full">{digits(tok.numerator, tok.numStart, i)}</span>
              <span data-digits={tok.denStart} className="px-0.5 min-h-[1em] max-w-full">{digits(tok.denominator, tok.denStart, i)}</span>
            </span>
          );
        }
        if (tok.type === 'number') {
          return <span key={i} data-token={i}>{digits(tok.value, tok.start, i)}</span>;
        }
        const style = tok.type === 'func' ? 'text-[11px] opacity-80'
          : tok.type === 'op' ? 'mx-0.5 opacity-70' : tok.type === 'paren' ? 'opacity-60' : '';
        return (
          <span key={i} className="whitespace-nowrap">
            {owner === i && cursorPos === tok.start && caret}
            <span data-token={i} className={style}>
              {tok.type === 'sup' ? <sup className="text-[9px]">{tok.value}</sup> : tok.value}
            </span>
            {owner === i && cursorPos === tok.end && caret}
          </span>
        );
      })}
    </span>
  );
}

function ResultDisplay({ value, state }: { value: string; state: CalcState }) {
  if (!value || state.displayMode !== 'MATHPRINT') return <span>{value}</span>;

  // Try to show fraction form
  const numVal = parseFloat(value);
  if (!isNaN(numVal) && !Number.isInteger(numVal)) {
    const frac = toFraction(numVal);
    if (frac && frac.den !== 1) {
      return (
        <span className="inline-flex items-center gap-1">
          <span>{value}</span>
          <span className="text-xs opacity-50 ml-2">
            <span className="inline-flex flex-col items-center text-[10px] leading-tight">
              <span className="border-b border-current px-0.5">{Math.abs(frac.num)}</span>
              <span className="px-0.5">{frac.den}</span>
            </span>
            {frac.num < 0 && <span className="mr-0.5">−</span>}
          </span>
        </span>
      );
    }
  }
  return <span>{value}</span>;
}

// ─── Key Definitions ───

const KEY_COLORS: Record<string, string> = {
  num: 'bg-[#3d4a6b] hover:bg-[#4d5a7b] active:bg-[#2d3a5b] text-white',
  op: 'bg-[#c0792a] hover:bg-[#d0893a] active:bg-[#a0691a] text-white font-bold',
  func: 'bg-[#2a6a9e] hover:bg-[#3a7aae] active:bg-[#1a5a8e] text-white text-[12px] sm:text-[14px]',
  func2: 'bg-[#1a8a6a] hover:bg-[#2a9a7a] active:bg-[#0a7a5a] text-white text-[13px] sm:text-[14px] font-bold',
  enter: 'bg-[#2a8a4a] hover:bg-[#3a9a5a] active:bg-[#1a7a3a] text-white font-bold',
  special: 'bg-[#c04040] hover:bg-[#d05050] active:bg-[#a03030] text-white text-[12px] sm:text-[14px] font-bold',
  nav: 'bg-[#4a4a6a] hover:bg-[#5a5a7a] active:bg-[#3a3a5a] text-white',
};

// ─── Statistics Panel ───
function StatPanel({ state, onUpdate, supports2Var = true }: {
  state: CalcState;
  onUpdate: (s: Partial<CalcState>) => void;
  supports2Var?: boolean;
}) {
  const [statType, setStatType] = useState<'1var' | '2var'>('1var');
  const [xyRows, setXyRows] = useState<Array<{ x: number; y: number }>>([
    { x: 1, y: 2 },
    { x: 2, y: 4 },
  ]);

  const effectiveType = supports2Var ? statType : '1var';

  const addRow = () => {
    if (effectiveType === '2var') {
      setXyRows(prev => [...prev, { x: 0, y: 0 }]);
    } else {
      onUpdate({ statData: [...state.statData, { value: 0, freq: 1 }] });
    }
  };
  const removeRow = (idx: number) => {
    if (effectiveType === '2var') {
      setXyRows(prev => {
        const d = prev.filter((_, i) => i !== idx);
        return d.length >= 2 ? d : [{ x: 0, y: 0 }, { x: 1, y: 1 }];
      });
    } else {
      const d = state.statData.filter((_, i) => i !== idx);
      onUpdate({ statData: d.length ? d : [{ value: 0, freq: 1 }] });
    }
  };
  const updateRow = (idx: number, field: keyof StatRow, val: string) => {
    const d = [...state.statData];
    d[idx] = { ...d[idx], [field]: parseFloat(val) || 0 };
    onUpdate({ statData: d });
  };
  const updateXyRow = (idx: number, field: 'x' | 'y', val: string) => {
    setXyRows(prev => {
      const d = [...prev];
      d[idx] = { ...d[idx], [field]: parseFloat(val) || 0 };
      return d;
    });
  };
  const calculate = () => {
    if (effectiveType === '2var') {
      const results = calcStats2Var(
        xyRows.map(r => r.x),
        xyRows.map(r => r.y)
      );
      onUpdate({ statResults: results });
    } else {
      const results = calcStats1Var(state.statData);
      onUpdate({ statResults: results });
    }
  };

  return (
    <div className="bg-[#1e293b] rounded-xl border border-[#334155] p-4 w-full">
      <div className="flex justify-between items-center mb-3">
        <div className="flex items-center gap-2">
          <h3 className="font-semibold text-sm">
            {effectiveType === '2var' ? '2-Var Statistics (y = a + bx)' : '1-Var Statistics'}
          </h3>
          {supports2Var && (
            <div className="inline-flex rounded bg-[#0f172a] border border-[#334155] p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => { setStatType('1var'); onUpdate({ statResults: null }); }}
                className={`px-2 py-0.5 rounded ${effectiveType === '1var' ? 'bg-[#2a6a9e] text-white' : 'text-gray-400 hover:text-white'}`}
              >1-Var</button>
              <button
                type="button"
                onClick={() => { setStatType('2var'); onUpdate({ statResults: null }); }}
                className={`px-2 py-0.5 rounded ${effectiveType === '2var' ? 'bg-[#2a6a9e] text-white' : 'text-gray-400 hover:text-white'}`}
              >2-Var</button>
            </div>
          )}
        </div>
        <button onClick={() => onUpdate({ calcMode: 'normal' })}
          className="text-xs text-gray-400 hover:text-white">✕ Close</button>
      </div>

      {/* Data entry */}
      {effectiveType === '2var' ? (
        <div className="space-y-1 mb-3">
          <div className="grid grid-cols-[1fr_1fr_auto] gap-2 text-[10px] text-gray-400 px-1">
            <span>X Value</span><span>Y Value</span><span></span>
          </div>
          {xyRows.map((row, i) => (
            <div key={i} className="grid grid-cols-[1fr_1fr_auto] gap-2">
              <input type="number" value={row.x ?? ''} onChange={e => updateXyRow(i, 'x', e.target.value)}
                className="bg-[#0f172a] border border-[#334155] rounded px-2 py-1 text-sm text-white w-full"
                placeholder="0" />
              <input type="number" value={row.y ?? ''} onChange={e => updateXyRow(i, 'y', e.target.value)}
                className="bg-[#0f172a] border border-[#334155] rounded px-2 py-1 text-sm text-white w-full"
                placeholder="0" />
              <button onClick={() => removeRow(i)} className="text-red-400 hover:text-red-300 text-xs px-1">✕</button>
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-1 mb-3">
          <div className="grid grid-cols-[2fr_1fr_auto] gap-2 text-[10px] text-gray-400 px-1">
            <span>Value</span><span>Freq</span><span></span>
          </div>
          {state.statData.map((row, i) => (
            <div key={i} className="grid grid-cols-[2fr_1fr_auto] gap-2">
              <input type="number" value={row.value || ''} onChange={e => updateRow(i, 'value', e.target.value)}
                className="bg-[#0f172a] border border-[#334155] rounded px-2 py-1 text-sm text-white w-full"
                placeholder="0" />
              <input type="number" value={row.freq || ''} onChange={e => updateRow(i, 'freq', e.target.value)}
                className="bg-[#0f172a] border border-[#334155] rounded px-2 py-1 text-sm text-white w-full"
                placeholder="1" min="1" />
              <button onClick={() => removeRow(i)} className="text-red-400 hover:text-red-300 text-xs px-1">✕</button>
            </div>
          ))}
        </div>
      )}

      <div className="flex gap-2 mb-3">
        <button onClick={addRow}
          className="text-xs bg-[#2a6a9e] hover:bg-[#3a7aae] text-white px-3 py-1 rounded">+ Add Row</button>
        <button onClick={calculate}
          className="text-xs bg-[#2a8a4a] hover:bg-[#3a9a5a] text-white px-3 py-1 rounded">Calculate</button>
      </div>

      {/* Results */}
      {state.statResults && Object.keys(state.statResults).length > 0 && (
        <div className="border-t border-[#334155] pt-3">
          <div className="grid grid-cols-3 gap-x-4 gap-y-1 text-sm">
            {Object.entries(state.statResults).map(([key, val]) => (
              <div key={key} className="flex justify-between">
                <span className="text-gray-400">{key}:</span>
                <span className="font-mono">
                  {typeof val === 'number'
                    ? (!Number.isFinite(val) ? 'Undefined' : parseFloat(val.toPrecision(8)).toString())
                    : val}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Table Panel ───
function TablePanel({ state, onUpdate }: {
  state: CalcState;
  onUpdate: (s: Partial<CalcState>) => void;
}) {
  const generate = () => {
    if (!state.tableFunc.trim()) return;
    const rows = generateTable(state.tableFunc, state.tableStart, state.tableStep, 10, state);
    onUpdate({ tableRows: rows });
  };

  return (
    <div className="bg-[#1e293b] rounded-xl border border-[#334155] p-4 w-full">
      <div className="flex justify-between items-center mb-3">
        <h3 className="font-semibold text-sm">Table Mode</h3>
        <button onClick={() => onUpdate({ calcMode: 'normal' })}
          className="text-xs text-gray-400 hover:text-white">✕ Close</button>
      </div>

      <div className="space-y-2 mb-3">
        <div>
          <label className="text-[10px] text-gray-400 block mb-1">f(x) =</label>
          <input type="text" value={state.tableFunc}
            onChange={e => onUpdate({ tableFunc: e.target.value })}
            className="bg-[#0f172a] border border-[#334155] rounded px-2 py-1.5 text-sm text-white w-full font-mono"
            placeholder="x²+2x+1" />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-[10px] text-gray-400 block mb-1">Start</label>
            <input type="number" value={state.tableStart}
              onChange={e => onUpdate({ tableStart: parseFloat(e.target.value) || 0 })}
              className="bg-[#0f172a] border border-[#334155] rounded px-2 py-1.5 text-sm text-white w-full" />
          </div>
          <div>
            <label className="text-[10px] text-gray-400 block mb-1">Step</label>
            <input type="number" value={state.tableStep}
              onChange={e => onUpdate({ tableStep: parseFloat(e.target.value) || 1 })}
              className="bg-[#0f172a] border border-[#334155] rounded px-2 py-1.5 text-sm text-white w-full" />
          </div>
        </div>
        <button onClick={generate}
          className="text-xs bg-[#2a8a4a] hover:bg-[#3a9a5a] text-white px-3 py-1 rounded w-full">
          Generate Table
        </button>
      </div>

      {state.tableRows.length > 0 && (
        <div className="border-t border-[#334155] pt-3">
          <div className="grid grid-cols-2 gap-x-4 text-sm">
            <div className="text-gray-400 font-semibold text-xs border-b border-[#334155] pb-1">x</div>
            <div className="text-gray-400 font-semibold text-xs border-b border-[#334155] pb-1 text-right">f(x)</div>
            {state.tableRows.map((row, i) => (
              <div key={i} className="contents">
                <div className="py-0.5 font-mono text-xs">{row.x}</div>
                <div className="py-0.5 font-mono text-xs text-right">{row.y}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Main Calculator ───
interface CalculatorProps {
  model?: CalculatorModel;
}

function classifyKeyGroup(action: string): 'digit' | 'operator' | 'function' | 'control' {
  if (/^[0-9.]$/.test(action)) return 'digit';
  if (['+', '−', '×', '÷', '^', '!', '%', 'neg', '(', ')', ','].includes(action)) return 'operator';
  if (['enter', 'clear', 'del', 'left', 'right', '2nd', 'mode', 'data'].includes(action)) return 'control';
  return 'function';
}

export default function Calculator({ model }: CalculatorProps) {
  const activeModel = model ?? defaultModel;
  const keys = activeModel.keyLayout;
  const [state, setState] = useState<CalcState>(createInitialState);
  const [showHistory, setShowHistory] = useState(false);

  const updateState = useCallback((partial: Partial<CalcState>) => {
    setState(prev => ({ ...prev, ...partial }));
  }, []);

  const handleKey = useCallback((action: string) => {
    const keyGroup = classifyKeyGroup(action);
    trackOnce('calc_keypress', `${activeModel.id}:first`, { model: activeModel.id, key_group: keyGroup });
    track('calc_keypress', { model: activeModel.id, key_group: keyGroup });
    setState(prev => applyKeyAction(prev, action, activeModel.id));
  }, [activeModel.id]);

  const previousAngle = useRef(state.angleMode);
  useEffect(() => {
    if (previousAngle.current !== state.angleMode) {
      previousAngle.current = state.angleMode;
      track('mode_change', { angle_mode: state.angleMode, model: activeModel.id });
    }
  }, [state.angleMode, activeModel.id]);

  // Keyboard
  useEffect(() => {
    const map: Record<string, string> = {
      '0': '0', '1': '1', '2': '2', '3': '3', '4': '4',
      '5': '5', '6': '6', '7': '7', '8': '8', '9': '9',
      '.': '.', '+': '+', '-': '−', '*': '×', '/': '÷',
      '^': '^', '%': '%', '(': '(', ')': ')', '!': '!',
      'Enter': 'enter', 'Backspace': 'del', 'Escape': 'clear',
      'Delete': 'clear', 'ArrowLeft': 'left', 'ArrowRight': 'right',
      's': 'sin', 'c': 'cos', 't': 'tan', 'l': 'log', 'n': 'ln',
      'q': '√', 'p': 'π',
    };
    const handler = (e: KeyboardEvent) => {
      if (!acceptsCalculatorKey(e)) return;
      const a = map[e.key];
      if (a) { e.preventDefault(); handleKey(a); }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [handleKey]);

  const mathTokens = parseMathPrint(state.expression);

  return (
    <div data-clarity-mask="true" className="flex flex-col items-center gap-4 w-full max-w-md sm:max-w-[500px] lg:max-w-[540px] mx-auto">
      {/* Calculator Body */}
      <div className="w-full rounded-2xl shadow-2xl overflow-hidden border border-[#2a2a4e]"
        style={{ background: activeModel.bodyGradient || 'linear-gradient(145deg, #1a1a2e 0%, #16213e 100%)' }}>

        {/* Display */}
        <div className="p-3.5 sm:p-4 pb-1.5">
          {/* Mode bar */}
          <div className="flex justify-between items-center text-[11px] sm:text-xs px-2 mb-1.5">
            <span className={`transition-colors font-semibold ${state.secondActive ? 'text-amber-300 font-bold' : 'text-gray-400'}`}>2nd</span>
            <span className="text-gray-200 font-bold tracking-wide">{state.angleMode}</span>
            <span className="text-gray-400 font-medium">
              {state.calcMode === 'stat' ? 'STAT' : state.calcMode === 'table' ? 'TABLE' : ''}
            </span>
            {state.storingVar && <span className="text-amber-300 font-bold animate-pulse">STO→ 1-7</span>}
            {state.recallingVar && <span className="text-amber-300 font-bold animate-pulse">RCL 1-7</span>}
          </div>

          {/* 4-line LCD */}
          <div className="rounded-xl p-3.5 sm:p-4 font-mono min-h-[148px] sm:min-h-[164px] flex flex-col justify-end relative"
            style={{ background: 'linear-gradient(180deg, #b8c8a0 0%, #c8d8b0 30%, #c0d0a8 100%)', color: '#1a2a1a' }}>

            {/* Scanline overlay for LCD effect */}
            <div className="absolute inset-0 rounded-xl pointer-events-none opacity-10"
              style={{ backgroundImage: 'repeating-linear-gradient(0deg, transparent, transparent 2px, rgba(0,0,0,0.03) 2px, rgba(0,0,0,0.03) 4px)' }} />

            {/* History lines */}
            {state.display.slice(0, 2).map((line, i) => (
              <div key={i} className="text-xs opacity-50 truncate h-5 leading-5">{line}</div>
            ))}

            {/* Current expression with MathPrint */}
            <div className="text-base sm:text-lg min-h-8 flex items-center relative">
              <MathPrintExpr tokens={mathTokens} cursorPos={state.cursorPos}
                onSelectPos={state.expression ? cursorPos => updateState({
                  cursorPos, error: null, message: null, justEvaluated: false,
                }) : undefined} />
            </div>

            {/* Result line */}
            <div className="text-right text-2xl sm:text-3xl font-bold min-h-9 leading-9 flex items-center justify-end gap-2">
              {state.error ? (
                <span className="text-red-800 text-lg sm:text-xl">{state.error}</span>
              ) : state.message ? (
                <span className="text-sm leading-snug break-all">{state.message}</span>
              ) : (
                <>
                  <ResultDisplay value={state.result} state={state} />
                  {state.result && (
                    <button
                      onClick={() => {
                        const p = navigator.clipboard?.writeText(state.result);
                        if (p) p.then(() => track('result_copy', { model: activeModel.id }), () => {});
                      }}
                      aria-label="Copy result"
                      className="text-xs opacity-60 hover:opacity-100 px-1.5 py-0.5 rounded border border-current"
                      title="Copy result"
                    >📋</button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>

        {/* Mode tabs (below display) */}
        <div className="flex gap-1.5 px-3.5 sm:px-4 pb-1.5">
          {(['normal', 'stat', 'table'] as CalcMode[]).map(mode => (
            <button key={mode} onClick={() => { track('mode_change', { calc_mode: mode, model: activeModel.id }); updateState({ calcMode: mode }); }}
              className={`text-[11px] sm:text-xs font-semibold px-3 py-1 rounded-t transition-colors ${
                state.calcMode === mode
                  ? 'bg-[#2a6a9e] text-white'
                  : 'bg-transparent text-gray-400 hover:text-gray-200'
              }`}>
              {mode === 'normal' ? 'CALC' : mode.toUpperCase()}
            </button>
          ))}
        </div>

        {/* Keypad */}
        <div className="p-3 sm:p-4 pt-1.5">
          {keys.map((row, ri) => (
            <div key={ri} className="grid grid-cols-5 gap-1.5 sm:gap-2 mb-1.5 sm:mb-2">
              {row.map((key, ki) => (
                <button key={ki} data-calc-key={key.action} onClick={() => handleKey(key.action)}
                  className={`relative min-h-[48px] sm:min-h-[54px] rounded-lg pt-4 sm:pt-5 pb-1.5 sm:pb-2 px-1 text-[14px] sm:text-[16px] font-semibold select-none
                    transition-all duration-75 shadow-sm active:shadow-none active:translate-y-px
                    focus:outline-none focus:ring-2 focus:ring-amber-300/70
                    ${KEY_COLORS[key.style]}`}
                  aria-label={key.secondLabel ? `${key.label}, second: ${key.secondLabel}` : key.label}>
                  {key.secondLabel && (
                    <span className={`absolute top-[4px] sm:top-[5px] left-1/2 -translate-x-1/2 text-[10px] sm:text-[11px] font-semibold leading-none tracking-tight whitespace-nowrap
                      ${state.secondActive ? 'text-yellow-200 font-bold' : 'text-amber-300'}`}>
                      {key.secondLabel}
                    </span>
                  )}
                  <span className="block">{key.label}</span>
                </button>
              ))}
            </div>
          ))}
        </div>
      </div>

      {/* Stat/Table Panel (below calculator) */}
      {state.calcMode === 'stat' && <StatPanel state={state} onUpdate={updateState} supports2Var={activeModel.id !== 'ti-30xa'} />}
      {state.calcMode === 'table' && <TablePanel state={state} onUpdate={updateState} />}

      {/* History */}
      <div className="w-full">
        <button onClick={() => setShowHistory(!showHistory)}
          className="text-xs text-gray-500 hover:text-gray-300 transition-colors">
          {showHistory ? '▾ Hide' : '▸ History'} ({state.history.length})
        </button>
        {showHistory && state.history.length > 0 && (
          <div className="mt-2 rounded-lg bg-[#1e293b] border border-[#334155] p-3 max-h-48 overflow-y-auto">
            {state.history.map((h, i) => (
              <button key={i} onClick={() => updateState({ expression: h.expr, cursorPos: h.expr.length, error: null, message: null, justEvaluated: false })}
                className="w-full text-left text-sm py-1.5 border-b border-[#334155]/50 last:border-0 hover:bg-[#334155]/30 rounded px-1 transition-colors">
                <div className="text-gray-400 text-xs font-mono">
                  <MathPrintExpr tokens={parseMathPrint(h.expr)} />
                </div>
                <div className="text-white font-mono text-right">{h.result}</div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

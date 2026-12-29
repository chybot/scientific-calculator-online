/**
 * Scientific Calculator Engine — independently developed simulator
 * Functional simulation — no TI ROM or firmware used.
 */

export type AngleMode = 'DEG' | 'RAD' | 'GRAD';
export type DisplayMode = 'MATHPRINT' | 'CLASSIC';
export type NotationMode = 'NORM' | 'SCI' | 'ENG';
export type CalcMode = 'normal' | 'stat' | 'table';

export interface CalcState {
  expression: string;
  display: string[];          // 4-line display
  result: string;
  angleMode: AngleMode;
  displayMode: DisplayMode;
  notationMode: NotationMode;
  fixedDecimals: number;      // -1 = float, 0-9 = fixed
  memory: Record<string, number>;
  ans: number;
  history: HistoryEntry[];
  error: string | null;
  secondActive: boolean;
  cursorPos: number;
  message: string | null;
  justEvaluated: boolean;
  // Modes
  calcMode: CalcMode;
  // Stats
  statData: StatRow[];
  statResults: Record<string, number> | null;
  // Table
  tableFunc: string;
  tableStart: number;
  tableStep: number;
  tableRows: TableRow[];
  // Memory store / recall pending
  storingVar: boolean;
  recallingVar?: boolean;
}

export interface HistoryEntry { expr: string; result: string }
export interface StatRow { value: number; freq: number }
export interface TableRow { x: number; y: string }

export function createInitialState(): CalcState {
  return {
    expression: '',
    display: ['', '', '', ''],
    result: '',
    angleMode: 'DEG',
    displayMode: 'MATHPRINT',
    notationMode: 'NORM',
    fixedDecimals: -1,
    memory: { x: 0, y: 0, z: 0, t: 0, a: 0, b: 0, c: 0 },
    ans: 0,
    history: [],
    error: null,
    secondActive: false,
    cursorPos: 0,
    message: null,
    justEvaluated: false,
    calcMode: 'normal',
    statData: [{ value: 0, freq: 1 }],
    statResults: null,
    tableFunc: '',
    tableStart: 0,
    tableStep: 1,
    tableRows: [],
    storingVar: false,
    recallingVar: false,
  };
}

// ─── Angle helpers ───
function toRadians(value: number, mode: AngleMode): number {
  if (mode === 'DEG') return (value * Math.PI) / 180;
  if (mode === 'GRAD') return (value * Math.PI) / 200;
  return value;
}

function fromRadians(value: number, mode: AngleMode): number {
  if (mode === 'DEG') return (value * 180) / Math.PI;
  if (mode === 'GRAD') return (value * 200) / Math.PI;
  return value;
}

// ─── Tokenizer ───
type TokenType = 'NUMBER' | 'OP' | 'FUNC' | 'POSTFIX' | 'LPAREN' | 'RPAREN' | 'COMMA';
interface Token { type: TokenType; value: string }

const POSTFIX_OPS = ['²', '³', '⁻¹', '!'];
const PREFIX_FUNCS: [string, string][] = [
  ['sinh⁻¹', 'sinh⁻¹'], ['cosh⁻¹', 'cosh⁻¹'], ['tanh⁻¹', 'tanh⁻¹'],
  ['sin⁻¹', 'sin⁻¹'], ['cos⁻¹', 'cos⁻¹'], ['tan⁻¹', 'tan⁻¹'],
  ['asin', 'sin⁻¹'], ['acos', 'cos⁻¹'], ['atan', 'tan⁻¹'],
  ['sinh', 'sinh'], ['cosh', 'cosh'], ['tanh', 'tanh'],
  ['sqrt', '√'], ['sin', 'sin'], ['cos', 'cos'], ['tan', 'tan'],
  ['abs', 'abs'], ['exp', 'e^'], ['log', 'log'], ['ln', 'ln'],
  ['10^', '10^'], ['e^', 'e^'], ['³√', '³√'], ['√', '√'],
];
const BINARY_FUNCS = ['nPr', 'nCr'];

function tokenize(expr: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const len = expr.length;

  while (i < len) {
    const ch = expr[i];
    if (ch === ' ') { i++; continue; }

    // Prefix cube root '³√' must be checked before postfix '³'
    if (expr.slice(i, i + 2) === '³√') {
      tokens.push({ type: 'FUNC', value: '³√' }); i += 2; continue;
    }

    // Postfix operators: ², ³, ⁻¹, !
    if (ch === '²' || ch === '³' || ch === '!') {
      tokens.push({ type: 'POSTFIX', value: ch }); i++; continue;
    }
    if (expr.slice(i, i + 2) === '⁻¹') {
      tokens.push({ type: 'POSTFIX', value: '⁻¹' }); i += 2; continue;
    }

    // Unary minus (binds looser than ^ and postfix ²/³/⁻¹/!, tighter than ×/÷/+/-)
    const isNegSign = (ch === '−' || ch === '-') && (
      tokens.length === 0 ||
      tokens[tokens.length - 1].type === 'OP' ||
      tokens[tokens.length - 1].type === 'LPAREN' ||
      tokens[tokens.length - 1].type === 'COMMA' ||
      tokens[tokens.length - 1].type === 'FUNC'
    );
    if (isNegSign) {
      tokens.push({ type: 'OP', value: 'u-' });
      i++;
      continue;
    }

    // Numbers
    if (/[0-9.]/.test(ch)) {
      let num = '';
      while (i < len && /[0-9.]/.test(expr[i])) { num += expr[i]; i++; }
      // Scientific notation: E23, E−19, E-19, e5 (only when followed by optional sign + digit)
      if (i < len && (expr[i] === 'e' || expr[i] === 'E')) {
        let j = i + 1;
        let expSign = '';
        if (j < len && (expr[j] === '+' || expr[j] === '-' || expr[j] === '−')) {
          if (expr[j] === '-' || expr[j] === '−') expSign = '-';
          j++;
        }
        if (j < len && /[0-9]/.test(expr[j])) {
          num += 'e' + expSign;
          i = j;
          while (i < len && /[0-9]/.test(expr[i])) { num += expr[i]; i++; }
        }
      }
      // ×10^ scientific notation (require explicit ^ so 2×103 and 2×10−3 stay normal arithmetic)
      if (i < len && expr.slice(i, i + 4) === '×10^') {
        let j = i + 4;
        let expSign = '';
        if (j < len && (expr[j] === '+' || expr[j] === '-' || expr[j] === '−')) {
          if (expr[j] === '-' || expr[j] === '−') expSign = '-';
          j++;
        }
        if (j < len && /[0-9]/.test(expr[j])) {
          num += 'e' + expSign;
          i = j;
          while (i < len && /[0-9]/.test(expr[i])) { num += expr[i]; i++; }
        }
      }
      tokens.push({ type: 'NUMBER', value: num }); continue;
    }

    // Parentheses
    if (ch === '(') { tokens.push({ type: 'LPAREN', value: '(' }); i++; continue; }
    if (ch === ')') { tokens.push({ type: 'RPAREN', value: ')' }); i++; continue; }
    if (ch === ',') { tokens.push({ type: 'COMMA', value: ',' }); i++; continue; }

    // Operators (+, -, −, ×, *, ÷, /, ^, %)
    if ('+-×*÷/^%'.includes(ch) || ch === '−') {
      tokens.push({ type: 'OP', value: ch }); i++; continue;
    }

    // Prefix functions (longest match first, case-insensitive for word functions)
    let matched = false;
    for (const [rawFn, canonicalFn] of PREFIX_FUNCS) {
      const slice = expr.slice(i, i + rawFn.length);
      if (slice === rawFn || (/^[a-z]+$/i.test(rawFn) && slice.toLowerCase() === rawFn)) {
        tokens.push({ type: 'FUNC', value: canonicalFn }); i += rawFn.length; matched = true; break;
      }
    }
    if (matched) continue;

    // Binary function operators (nPr, nCr)
    for (const fn of BINARY_FUNCS) {
      if (expr.slice(i, i + fn.length) === fn) {
        tokens.push({ type: 'OP', value: fn }); i += fn.length; matched = true; break;
      }
    }
    if (matched) continue;

    // Constants
    if (ch === 'π') { tokens.push({ type: 'NUMBER', value: String(Math.PI) }); i++; continue; }
    if (expr.slice(i, i + 2).toLowerCase() === 'pi' && (i + 2 >= len || !/[a-z]/i.test(expr[i + 2]))) {
      tokens.push({ type: 'NUMBER', value: String(Math.PI) }); i += 2; continue;
    }
    if (ch === 'e' && (i + 1 >= len || !/[0-9a-z]/i.test(expr[i + 1]))) {
      tokens.push({ type: 'NUMBER', value: String(Math.E) }); i++; continue;
    }
    if (expr.slice(i, i + 3) === 'Ans') {
      tokens.push({ type: 'NUMBER', value: 'Ans' }); i += 3; continue;
    }

    throw new Error('Syntax error');
  }
  return tokens;
}

// ─── Shunting-yard → RPN ───
function precedence(op: string): number {
  switch (op) {
    case '+': case '-': case '−': return 1;
    case '×': case '*': case '÷': return 2;
    case '%': return 2;
    case '/': return 2.5;
    case 'nPr': case 'nCr': return 3;
    case 'u-': return 3.5;
    case '^': return 4;
    default: return 0;
  }
}

function isRightAssoc(op: string): boolean { return op === '^' || op === 'u-'; }

function factorial(n: number): number {
  if (n < 0 || n !== Math.floor(n)) throw new Error('Error');
  if (n > 170) return Infinity;
  let r = 1; for (let i = 2; i <= n; i++) r *= i; return r;
}

export function evaluate(expr: string, state: CalcState): number {
  const rawTokens = tokenize(expr);
  if (rawTokens.length === 0) throw new Error('Error');
  if (rawTokens.at(-1)?.type === 'OP') throw new Error('Syntax error');

  // Insert implicit multiplication only between adjacent value-ending and value-starting tokens
  const tokens: Token[] = [];
  for (let idx = 0; idx < rawTokens.length; idx++) {
    const cur = rawTokens[idx];
    const prev = tokens[tokens.length - 1];
    if (prev) {
      const prevEndsValue =
        prev.type === 'NUMBER' || prev.type === 'RPAREN' || prev.type === 'POSTFIX';
      const curStartsValue =
        cur.type === 'LPAREN' || cur.type === 'FUNC' || cur.type === 'NUMBER';
      if (prevEndsValue && curStartsValue) {
        tokens.push({ type: 'OP', value: '×' });
      }
    }
    tokens.push(cur);
  }

  const output: (number | string)[] = [];
  const ops: Token[] = [];

  for (const tok of tokens) {
    if (tok.type === 'NUMBER') {
      output.push(tok.value === 'Ans' ? state.ans : parseFloat(tok.value));
    } else if (tok.type === 'POSTFIX') {
      // Apply immediately to the last value in output
      output.push(tok.value);
    } else if (tok.type === 'FUNC') {
      ops.push(tok);
    } else if (tok.type === 'OP') {
      if (tok.value === 'u-') {
        // Prefix unary minus never pops preceding operators when pushed
        ops.push(tok);
      } else {
        while (
          ops.length > 0 &&
          ops[ops.length - 1].type !== 'LPAREN' &&
          (ops[ops.length - 1].type === 'FUNC' ||
            precedence(ops[ops.length - 1].value) > precedence(tok.value) ||
            (precedence(ops[ops.length - 1].value) === precedence(tok.value) && !isRightAssoc(tok.value)))
        ) {
          output.push(ops.pop()!.value);
        }
        ops.push(tok);
      }
    } else if (tok.type === 'LPAREN') {
      ops.push(tok);
    } else if (tok.type === 'RPAREN') {
      while (ops.length > 0 && ops[ops.length - 1].type !== 'LPAREN') {
        output.push(ops.pop()!.value);
      }
      if (ops.length > 0) ops.pop();
      if (ops.length > 0 && ops[ops.length - 1].type === 'FUNC') {
        output.push(ops.pop()!.value);
      }
    } else if (tok.type === 'COMMA') {
      while (ops.length > 0 && ops[ops.length - 1].type !== 'LPAREN') {
        output.push(ops.pop()!.value);
      }
    }
  }
  while (ops.length > 0) output.push(ops.pop()!.value);

  // ─── Evaluate RPN ───
  const stack: number[] = [];

  for (const item of output) {
    if (typeof item === 'number') {
      stack.push(item); continue;
    }
    switch (item) {
      // Postfix
      case '²': { const a = stack.pop()!; stack.push(a * a); break; }
      case '³': { const a = stack.pop()!; stack.push(a * a * a); break; }
      case '⁻¹': { const a = stack.pop()!; if (a === 0) throw new Error('Divide by 0'); stack.push(1 / a); break; }
      case '!': { const a = stack.pop()!; stack.push(factorial(a)); break; }
      // Unary & binary ops
      case 'u-': { if (stack.length < 1) throw new Error('Syntax error'); const a = stack.pop()!; stack.push(-a); break; }
      case '+': { const b = stack.pop()!, a = stack.pop() ?? 0; stack.push(a + b); break; }
      case '-': case '−': { const b = stack.pop()!, a = stack.pop() ?? 0; stack.push(a - b); break; }
      case '×': case '*': { const b = stack.pop()!, a = stack.pop()!; stack.push(a * b); break; }
      case '÷': case '/': { const b = stack.pop()!, a = stack.pop()!; if (b === 0) throw new Error('Divide by 0'); stack.push(a / b); break; }
      case '^': { const b = stack.pop()!, a = stack.pop()!; stack.push(Math.pow(a, b)); break; }
      case '%': { const b = stack.pop()!, a = stack.pop()!; stack.push(a * b / 100); break; }
      case 'nPr': { const r = stack.pop()!, n = stack.pop()!; stack.push(factorial(n) / factorial(n - r)); break; }
      case 'nCr': { const r = stack.pop()!, n = stack.pop()!; stack.push(factorial(n) / (factorial(r) * factorial(n - r))); break; }
      // Trig
      case 'sin': { const a = stack.pop()!; stack.push(Math.sin(toRadians(a, state.angleMode))); break; }
      case 'cos': { const a = stack.pop()!; stack.push(Math.cos(toRadians(a, state.angleMode))); break; }
      case 'tan': {
        const a = stack.pop()!; const r = toRadians(a, state.angleMode);
        if (Math.abs(Math.cos(r)) < 1e-15) throw new Error('Undefined');
        stack.push(Math.tan(r)); break;
      }
      case 'sin⁻¹': { const a = stack.pop()!; if (Math.abs(a) > 1) throw new Error('Domain'); stack.push(fromRadians(Math.asin(a), state.angleMode)); break; }
      case 'cos⁻¹': { const a = stack.pop()!; if (Math.abs(a) > 1) throw new Error('Domain'); stack.push(fromRadians(Math.acos(a), state.angleMode)); break; }
      case 'tan⁻¹': { const a = stack.pop()!; stack.push(fromRadians(Math.atan(a), state.angleMode)); break; }
      case 'sinh': { stack.push(Math.sinh(stack.pop()!)); break; }
      case 'cosh': { stack.push(Math.cosh(stack.pop()!)); break; }
      case 'tanh': { stack.push(Math.tanh(stack.pop()!)); break; }
      case 'sinh⁻¹': { stack.push(Math.asinh(stack.pop()!)); break; }
      case 'cosh⁻¹': { const a = stack.pop()!; if (a < 1) throw new Error('Domain'); stack.push(Math.acosh(a)); break; }
      case 'tanh⁻¹': { const a = stack.pop()!; if (Math.abs(a) >= 1) throw new Error('Domain'); stack.push(Math.atanh(a)); break; }
      // Log/exp
      case 'ln': { const a = stack.pop()!; if (a <= 0) throw new Error('Domain'); stack.push(Math.log(a)); break; }
      case 'log': { const a = stack.pop()!; if (a <= 0) throw new Error('Domain'); stack.push(Math.log10(a)); break; }
      case '10^': { stack.push(Math.pow(10, stack.pop()!)); break; }
      case 'e^': { stack.push(Math.exp(stack.pop()!)); break; }
      // Roots
      case '√': { const a = stack.pop()!; if (a < 0) throw new Error('Domain'); stack.push(Math.sqrt(a)); break; }
      case '³√': { stack.push(Math.cbrt(stack.pop()!)); break; }
      case 'abs': { stack.push(Math.abs(stack.pop()!)); break; }
      default: throw new Error('Syntax error');
    }
  }

  if (stack.length !== 1) throw new Error('Syntax error');
  const result = stack[0];
  if (!isFinite(result)) throw new Error('Overflow');
  return result;
}

// ─── Formatting ───
export function formatResult(value: number, state: CalcState): string {
  if (Number.isNaN(value)) return 'Error';
  if (!isFinite(value)) return 'Overflow';
  const v = Math.abs(value) < 1e-14 ? 0 : value;

  if (state.notationMode === 'SCI') {
    return state.fixedDecimals >= 0 ? v.toExponential(state.fixedDecimals) : v.toExponential();
  }
  if (state.notationMode === 'ENG') {
    if (v === 0) return '0';
    const exp = Math.floor(Math.log10(Math.abs(v)));
    const engExp = Math.floor(exp / 3) * 3;
    const mantissa = v / Math.pow(10, engExp);
    return state.fixedDecimals >= 0
      ? `${mantissa.toFixed(state.fixedDecimals)}×10^${engExp}`
      : `${mantissa}×10^${engExp}`;
  }
  if (state.fixedDecimals >= 0) return v.toFixed(state.fixedDecimals);
  const str = String(v);
  return str.length > 14 ? parseFloat(v.toPrecision(10)).toString() : str;
}

// ─── Fraction detection ───
export function toFraction(value: number, maxDenom: number = 10000): { num: number; den: number } | null {
  if (!isFinite(value) || Number.isNaN(value)) return null;
  if (Number.isInteger(value)) return { num: value, den: 1 };

  const sign = value < 0 ? -1 : 1;
  const abs = Math.abs(value);
  let bestNum = 0, bestDen = 1, bestErr = abs;

  for (let den = 2; den <= maxDenom; den++) {
    const num = Math.round(abs * den);
    const err = Math.abs(abs - num / den);
    if (err < bestErr) {
      bestErr = err;
      bestNum = num;
      bestDen = den;
      if (err < 1e-10) break;
    }
  }

  if (bestErr > 1e-9) return null;
  // Simplify
  const g = gcd(bestNum, bestDen);
  return { num: sign * bestNum / g, den: bestDen / g };
}

function gcd(a: number, b: number): number {
  a = Math.abs(a); b = Math.abs(b);
  while (b) { [a, b] = [b, a % b]; }
  return a;
}

// ─── Statistics ───
export function calcStats1Var(data: StatRow[]): Record<string, number> {
  const valid = data
    .filter(d => Number.isFinite(d.value) && Number.isFinite(d.freq) && d.freq >= 1)
    .map(d => ({ value: d.value, freq: Math.min(10000, Math.max(1, Math.round(d.freq))) }));
  const n = valid.reduce((s, d) => s + d.freq, 0);
  if (n === 0) return {};

  let sumX = 0, sumX2 = 0, minX = Infinity, maxX = -Infinity;
  for (const d of valid) {
    sumX += d.value * d.freq;
    sumX2 += d.value * d.value * d.freq;
    if (d.value < minX) minX = d.value;
    if (d.value > maxX) maxX = d.value;
  }

  const mean = sumX / n;
  const popVar = Math.max(0, sumX2 / n - mean * mean);
  const smpVar = n > 1 ? Math.max(0, (sumX2 - sumX * sumX / n) / (n - 1)) : NaN;

  // Median
  const expanded: number[] = [];
  for (const d of valid) for (let i = 0; i < d.freq; i++) expanded.push(d.value);
  expanded.sort((a, b) => a - b);
  const mid = Math.floor(expanded.length / 2);
  const median = expanded.length % 2 === 0
    ? (expanded[mid - 1] + expanded[mid]) / 2
    : expanded[mid];

  return {
    'x̄': mean,
    'Σx': sumX,
    'Σx²': sumX2,
    'n': n,
    'σx': Math.sqrt(popVar),
    'Sx': n > 1 ? Math.sqrt(smpVar) : NaN,
    'min': minX,
    'max': maxX,
    'Med': median,
  };
}

// 2-Var stats
export function calcStats2Var(
  xData: number[], yData: number[]
): Record<string, number> {
  const n = Math.min(xData.length, yData.length);
  if (n < 2) return {};

  let sx = 0, sy = 0, sxy = 0, sx2 = 0, sy2 = 0;
  for (let i = 0; i < n; i++) {
    sx += xData[i]; sy += yData[i];
    sxy += xData[i] * yData[i];
    sx2 += xData[i] * xData[i];
    sy2 += yData[i] * yData[i];
  }
  const mx = sx / n, my = sy / n;
  const denomX = n * sx2 - sx * sx;
  const denomY = n * sy2 - sy * sy;
  const b = denomX !== 0 ? (n * sxy - sx * sy) / denomX : NaN;
  const a = Number.isFinite(b) ? my - b * mx : NaN;
  const r = denomX > 0 && denomY > 0 ? (n * sxy - sx * sy) / Math.sqrt(denomX * denomY) : NaN;

  return { a, b, r, 'r²': Number.isFinite(r) ? r * r : NaN, n, 'Σx': sx, 'Σy': sy, 'Σxy': sxy };
}

// ─── Table ───
export function generateTable(funcExpr: string, start: number, step: number, count: number, state: CalcState): TableRow[] {
  const rows: TableRow[] = [];
  for (let i = 0; i < count; i++) {
    const x = start + i * step;
    try {
      const expr = funcExpr.replace(/(?<![a-zA-Z])x(?![a-zA-Z])/gi, `(${x})`);
      const y = evaluate(expr, state);
      rows.push({ x, y: formatResult(y, state) });
    } catch {
      rows.push({ x, y: 'Error' });
    }
  }
  return rows;
}

// ─── MathPrint expression parser ───
// Converts flat expression string into structured tokens for rich rendering
export type MathPrintToken = { value: string; start: number; end: number } & (
  | { type: 'number' | 'op' | 'func' | 'sup' | 'sqrt' | 'paren' | 'text' }
  | {
      type: 'frac'; numerator: string; denominator: string;
      numStart: number; numEnd: number; slashIndex: number; denStart: number; denEnd: number;
    }
);

const prefixes = PREFIX_FUNCS.map(([name]) => name).sort((a, b) => b.length - a.length);
const special = ['(−', 'Ans', ...BINARY_FUNCS, ...POSTFIX_OPS];

// Editing accepts incomplete input. All offsets refer to the original UTF-16 string.
export function parseMathPrint(expr: string): MathPrintToken[] {
  const tokens: MathPrintToken[] = [];
  let i = 0;
  function scanDigits() {
    while (i < expr.length && /[0-9.]/.test(expr[i]) && !expr.startsWith('10^', i)) i++;
  }

  while (i < expr.length) {
    const start = i;
    const fn = prefixes.find(name => expr.startsWith(name, i));
    if (fn) {
      i += fn.length;
      if (expr[i] === '(') i++;
      tokens.push({ type: fn.endsWith('√') ? 'sqrt' : 'func', value: expr.slice(start, i), start, end: i });
    } else if (/[0-9.]/.test(expr[i])) {
      scanDigits();
      if (expr[i] === '/') {
        const slashIndex = i++;
        const denStart = i;
        scanDigits();
        tokens.push({
          type: 'frac', value: expr.slice(start, i), start, end: i,
          numerator: expr.slice(start, slashIndex), denominator: expr.slice(denStart, i),
          numStart: start, numEnd: slashIndex, slashIndex, denStart, denEnd: i,
        });
      } else {
        tokens.push({ type: 'number', value: expr.slice(start, i), start, end: i });
      }
    } else {
      const value = special.find(name => expr.startsWith(name, i)) ?? String.fromCodePoint(expr.codePointAt(i)!);
      const type = BINARY_FUNCS.includes(value) ? 'func'
        : POSTFIX_OPS.includes(value) && value !== '!' ? 'sup'
        : '+-×÷*/^%−!'.includes(value) ? 'op' : '()'.includes(value) ? 'paren' : 'text';
      i += value.length;
      tokens.push({ type, value, start, end: i });
    }
  }
  return tokens;
}

export function getCursorStops(expr: string): number[] {
  const stops = [0];
  for (const token of parseMathPrint(expr)) {
    // Every digit, decimal point and the slash are exactly one code unit.
    if (token.type === 'number' || token.type === 'frac') {
      for (let p = token.start + 1; p < token.end; p++) stops.push(p);
    }
    stops.push(token.end);
  }
  return stops;
}

export function clampCursorStop(expr: string, pos: number, direction: 'left' | 'right') {
  const stops = getCursorStops(expr);
  return direction === 'left'
    ? stops.findLast(p => p <= pos) ?? 0
    : stops.find(p => p >= pos) ?? expr.length;
}

const slots: Record<string, string> = { '1': 'x', '2': 'y', '3': 'z', '4': 't', '5': 'a', '6': 'b', '7': 'c' };
const secondKeys: Record<string, string> = {
  sin: 'sin⁻¹', cos: 'cos⁻¹', tan: 'tan⁻¹', log: '10^', ln: 'e^',
  'x²': 'x³', '√': '³√', 'x⁻¹': 'nCr', 'π': 'e_const', ans: 'rcl',
  data: 'stat', mode: 'quit', sto: 'rcl_menu', EE: 'ENG',
};
const literals: Record<string, string> = {
  e_const: 'e', 'x²': '²', 'x³': '³', 'x⁻¹': '⁻¹', frac: '/', ans: 'Ans', 'abs(': 'abs(',
};

export function applyKeyAction(prev: CalcState, action: string, modelId?: string): CalcState {
  if (action === 'clear') {
    return {
      ...prev, expression: '', cursorPos: 0, result: '', error: null, message: null,
      display: ['', '', '', ''], secondActive: false, storingVar: false,
      recallingVar: false, justEvaluated: false,
    };
  }
  if (action === '2nd') return { ...prev, secondActive: !prev.secondActive };

  let act = action;
  if (prev.secondActive) {
    act = action === 'x²' && (modelId === 'ti-84' || modelId === 'ti-83')
      ? '√' : secondKeys[action] ?? action;
  }
  const s = { ...prev, secondActive: false, storingVar: false, recallingVar: false };
  const pos = s.cursorPos;
  const before = s.expression.slice(0, pos);
  const after = s.expression.slice(pos);
  function insert(value: string): CalcState {
    const expression = before + value + after;
    return {
      ...s, expression, cursorPos: clampCursorStop(expression, pos + value.length, 'right'),
      error: null, message: null, justEvaluated: false,
    };
  }

  const slot = slots[act];
  if (slot && prev.storingVar) {
    return { ...s, memory: { ...s.memory, [slot]: s.ans }, result: '', message: `→${slot}: ${s.ans}` };
  }
  if (slot && prev.recallingVar) {
    const value = s.memory[slot] ?? 0;
    return insert(value < 0 ? `(−${Math.abs(value)})` : String(value));
  }

  if (/^[0-9.+−×÷^%(),!π]$/.test(act) || BINARY_FUNCS.includes(act)) return insert(act);
  if (prefixes.includes(act)) return insert(act + '(');
  if (Object.hasOwn(literals, act)) return insert(literals[act]);

  switch (act) {
    case 'neg': return insert(before.endsWith('E') ? '−' : '(−');
    case 'EE':
      // Reject an existing exponent on either side of the insertion point.
      if (/[Ee][+−-]?[0-9.]*$/.test(before) || /^[0-9.]*[Ee]/.test(after)) return s;
      return insert(/[0-9.)]$/.test(before) ? 'E' : '1E');
    case 'left':
    case 'right':
    case 'del': {
      if (act === 'del' && pos === 0 && !s.error && !s.message) return s;
      s.error = null;
      s.message = null;
      s.justEvaluated = false;
      if (act === 'left' && !s.expression && prev.justEvaluated && s.history.length) {
        s.expression = s.history[0].expr;
        s.cursorPos = s.expression.length;
        break;
      }
      const stops = getCursorStops(s.expression);
      if (act === 'right') {
        s.cursorPos = stops.find(p => p > pos) ?? s.expression.length;
      } else {
        s.cursorPos = stops.findLast(p => p < pos) ?? 0;
        if (act === 'del' && pos > 0) {
          s.expression = before.slice(0, s.cursorPos) + after;
          s.cursorPos = clampCursorStop(s.expression, s.cursorPos, 'left');
        }
      }
      break;
    }
    case 'ENG':
      s.notationMode = s.notationMode === 'ENG' ? 'NORM' : 'ENG';
      if (s.result) {
        s.result = formatResult(s.ans, s);
        if (s.display[3] === prev.result) s.display = [...s.display.slice(0, 3), s.result];
      }
      break;
    case 'mode': {
      const modes: AngleMode[] = ['DEG', 'RAD', 'GRAD'];
      s.angleMode = modes[(modes.indexOf(s.angleMode) + 1) % modes.length];
      break;
    }
    case 'quit': s.calcMode = 'normal'; break;
    case 'sto': s.storingVar = true; break;
    case 'rcl_menu':
    case 'rcl':
      s.message = Object.entries(s.memory).filter(([, v]) => v !== 0)
        .map(([k, v]) => `${k}=${v}`).join(', ') || '1-7: All 0';
      s.recallingVar = true;
      s.result = '';
      break;
    case 'data':
    case 'stat': s.calcMode = 'stat'; break;
    case 'table': s.calcMode = 'table'; break;
    case 'enter': {
      s.message = null;
      const raw = s.expression;
      if (!raw.trim()) break;
      try {
        const missing = (raw.match(/\(/g)?.length ?? 0) - (raw.match(/\)/g)?.length ?? 0);
        s.ans = evaluate(raw + ')'.repeat(Math.max(0, missing)), s);
        s.result = formatResult(s.ans, s);
        s.history = [{ expr: raw, result: s.result }, ...s.history].slice(0, 50);
        s.display = [s.display[2] || '', s.display[3] || '', raw, s.result];
        s.expression = '';
        s.cursorPos = 0;
        s.justEvaluated = true;
        s.error = null;
      } catch (error) {
        s.error = error instanceof Error ? error.message : 'Error';
      }
      break;
    }
  }
  return s;
}

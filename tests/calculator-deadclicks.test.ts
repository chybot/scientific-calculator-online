import { acceptsCalculatorKey } from '../src/components/calculator/keyboard.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyKeyAction, createInitialState, getCursorStops, parseMathPrint, type CalcState,
} from '../src/components/calculator/engine.ts';

function press(state: CalcState, ...actions: string[]) {
  return actions.reduce((s, key) => applyKeyAction(s, key), state);
}
const type = (...actions: string[]) => press(createInitialState(), ...actions);
const at = (expression: string, cursorPos = expression.length) =>
  ({ ...createInitialState(), expression, cursorPos });
function check(s: CalcState, expr: string, pos: number) {
  assert.equal(s.expression, expr);
  assert.equal(s.cursorPos, pos);
  assert.ok(getCursorStops(expr).includes(pos));
}

test('insert, delete and navigate in the middle without mutating previous state', () => {
  const prev = Object.freeze(type(...'12+34', 'left', 'left'));
  const inserted = press(prev, '9');
  check(prev, '12+34', 3);
  check(inserted, '12+934', 4);
  const restored = press(inserted, 'del');
  check(restored, '12+34', 3);
  check(press(restored, 'right', 'right'), '12+34', 5);
  assert.equal(press(restored, 'enter').result, '46');
});

for (const atom of [
  'sin⁻¹(', 'cos⁻¹(', 'tan⁻¹(', 'sinh⁻¹(', 'cosh⁻¹(', 'tanh⁻¹(',
  'sin(', 'cos(', 'tan(', 'log(', 'ln(', '10^(', '10^', 'e^(', '³√(', '√(', 'abs(',
  'sin⁻¹', 'cos⁻¹', 'tan⁻¹', '³√', 'sin', 'cos', 'tan', 'log', 'ln', 'abs', '√',
  'Ans', 'nPr', 'nCr', '⁻¹', '²', '³', '!', 'π', '🙂',
]) {
  test('atomic movement and deletion of ' + atom, () => {
    const expr = atom + '2';
    assert.deepEqual(getCursorStops(expr), [0, atom.length, expr.length]);
    check(press(at(expr), 'del'), atom, atom.length);
    check(press(at(expr), 'left', 'del'), '2', 0);
    check(press(at(expr), 'left', 'left', 'del', 'right'), expr, atom.length);
  });
}

test('empty, partial and mixed input stays on reversible boundaries', () => {
  for (const expr of ['', 'sin⁻¹(2', '³√(9', '25√(9', '5⁻¹', '12.3/4.5', '12/', 'Ans']) {
    const stops = getCursorStops(expr);
    assert.deepEqual(stops, [...new Set(stops)].sort((a, b) => a - b));
    check(press(at(expr, 0), 'left', 'del'), expr, 0);
    check(press(at(expr), 'right'), expr, expr.length);
    for (const p of stops.slice(1)) check(press(at(expr, p), 'left', 'right'), expr, p);
  }
  assert.deepEqual(getCursorStops('25√(9'), [0, 1, 2, 4, 5]);
  check(press(at('25√(9'), 'left', 'del'), '259', 2);
  check(press(at('5⁻¹'), 'del'), '5', 1);
  check(type('2nd', 'sin', 'del'), '', 0);
  check(applyKeyAction(type('2nd'), 'x²', 'ti-84'), '√(', 2);
});

test('fraction offsets include slash and empty denominator', () => {
  const empty = type('1', '2', 'frac', '3', 'del');
  check(empty, '12/', 3);
  assert.deepEqual(parseMathPrint('12/')[0], {
    type: 'frac', value: '12/', numerator: '12', denominator: '', start: 0, end: 3,
    numStart: 0, numEnd: 2, slashIndex: 2, denStart: 3, denEnd: 3,
  });
  assert.deepEqual(getCursorStops('1.2/3.4'), [0,1,2,3,4,5,6,7]);
  check(press(empty, '4'), '12/4', 4);
  assert.equal(press(empty, '4', 'enter').result, '3');
  check(press(at('12/3', 3), 'del'), '123', 2);
});

test('EE uses local mantissa and neg uses the left prefix', () => {
  const s = type('2', 'EE', 'EE', 'neg', 'EE', '3', 'EE');
  check(s, '2E−3', 4);
  assert.equal(press(s, 'enter').result, '0.002');
  check(press(s, 'del'), '2E−', 3);
  check(press(s, 'del', 'del'), '2E', 2);
  check(press(s, 'del', 'del', 'del'), '2', 1);
  check(press(at('23E4', 1), 'EE'), '23E4', 1);
  check(press(at('23+4', 1), 'EE', 'neg'), '2E−3+4', 3);
  check(type('neg', 'del'), '', 0);
  check(press(s, '+', '5', 'EE'), '2E−3+5E', 7);
});

test('first left after evaluation recalls raw input only once', () => {
  const s = type(...'12+34', 'enter');
  check(s, '', 0);
  assert.equal(s.result, '46');
  assert.equal(s.justEvaluated, true);
  assert.deepEqual(s.display, ['', '', '12+34', '46']);
  check(press(s, 'left'), '12+34', 5);
  check(press(s, 'left', 'left'), '12+34', 4);
  assert.equal(press(s, 'left').history.length, 1);
  check(press(s, 'clear', 'left'), '', 0);
  check(press(s, '9', 'del', 'left'), '', 0);
});

test('syntax and divide-by-zero errors are editable in place', () => {
  const s = type('8', '+', 'enter');
  assert.equal(s.error, 'Syntax error');
  check(s, '8+', 2);
  for (const key of ['left', 'right', 'del', '2']) assert.equal(press(s, key).error, null);
  check(press(s, '2'), '8+2', 3);
  assert.equal(press(s, '2', 'enter').result, '10');
  const zero = type('8', '÷', '0', 'enter');
  assert.ok(zero.error);
  assert.equal(press(zero, 'del', '2', 'enter').result, '4');
});

test('CLEAR resets only visible and pending state and is idempotent', () => {
  const s = type('2', '5', '×', '4', 'enter', 'mode');
  assert.equal(s.result, '100');
  const stored = press(s, 'sto', '1');
  assert.equal(stored.message, '→x: 100');
  assert.equal(stored.result, '');
  assert.deepEqual(stored.display, s.display);
  const context = { ...stored, calcMode: 'table' as const, tableStep: 5, tableFunc: 'x',
    tableRows: [{ x: 1, y: '1' }], statResults: { n: 2 }, fixedDecimals: 2 };
  for (const prev of [press(s, '8', '+'), press(s, 'ans'), stored, press(stored, 'rcl'),
    press(context, 'sto', '2nd'), press(s, '8', '+', 'enter')]) {
    const cleared = press(prev, 'clear');
    assert.deepEqual(cleared, { ...prev, expression: '', result: '', display: ['', '', '', ''],
      cursorPos: 0, error: null, message: null, justEvaluated: false, secondActive: false,
      storingVar: false, recallingVar: false });
    assert.deepEqual(press(cleared, 'clear'), cleared);
    assert.equal(cleared.angleMode, 'RAD');
    assert.equal(cleared.ans, 100);
  }
  assert.equal(press(stored, 'clear').memory.x, 100);
  assert.equal(press(stored, 'clear', 'ans', 'enter').result, '100');
});

test('recall inserts at caret, prompts never become results', () => {
  const s = type('7', 'enter', 'sto', '1', '2', '3', 'left', '2nd', 'sto');
  assert.equal(s.message, 'x=7');
  assert.equal(s.result, '');
  assert.equal(s.display[3], '7');
  check(press(s, '1'), '273', 2);
  for (const key of ['1', 'del', '8', 'enter', 'clear']) assert.equal(press(s, key).message, null);
  assert.equal(press(s, 'ENG').result, '');
  const eng = type(...'12345', 'enter', '2nd', 'EE');
  assert.equal(eng.result, eng.display[3]);
  assert.notEqual(eng.result, '12345');
  assert.equal(press(eng, 'clear', 'ENG').result, '');
});

test('keyboard isolation for navigation, composition, controls and keypad descendants', () => {
  class Target {
    tags: string[];
    constructor(...tags: string[]) { this.tags = tags; }
    closest(selector: string) {
      return selector.split(', ').some(tag => this.tags.includes(tag)) ? this : null;
    }
  }
  let open = false;
  const globals = globalThis as unknown as Record<string, unknown>;
  const previous = ['document', 'Element'].map(key => [key, Object.getOwnPropertyDescriptor(globals, key)] as const);
  globals.Element = Target;
  globals.document = { querySelector: (selector: string) =>
    open && selector === '[data-nav-disclosure] [aria-expanded="true"]' };
  const accepts = (...tags: string[]) => acceptsCalculatorKey({ target: new Target(...tags) } as unknown as KeyboardEvent);
  try {
    for (const flag of ['defaultPrevented', 'isComposing', 'altKey', 'metaKey', 'ctrlKey']) {
      assert.equal(acceptsCalculatorKey({ [flag]: true } as unknown as KeyboardEvent), false);
    }
    for (const tag of ['header', 'nav', '[data-nav-disclosure]', 'a', 'input', 'textarea',
      'select', 'summary', '[contenteditable="true"]', 'button']) assert.equal(accepts(tag), false);
    assert.ok(accepts('button', 'button[data-calc-key]'));
    assert.ok(accepts('body'));
    open = true;
    assert.equal(accepts('body'), false);
    assert.equal(accepts('button', 'button[data-calc-key]'), false);
  } finally {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globals, key, descriptor);
      else delete globals[key];
    }
  }
});

test('algebraic precedence, implicit multiplication, and right-associative exponentiation', () => {
  assert.equal(type('2', '+', '3', '×', '4', 'enter').result, '14');
  assert.equal(type('(', '2', '+', '3', ')', '×', '4', 'enter').result, '20');
  assert.equal(type('2', '^', '3', '^', '2', 'enter').result, '512');
  assert.equal(type('5', '(', '3', ')', 'enter').result, '15');
  assert.equal(type('neg', '3', ')', 'x²', 'enter').result, '9');
});

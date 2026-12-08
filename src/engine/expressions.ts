/**
 * Safe, deterministic After Effects-style Expression Evaluator.
 * Supports time/value, wiggle, loopOut, Math, key/nearestKey, valueAtTime,
 * velocityAtTime, and assignment + if/else blocks from common AE recipes.
 */
export interface ExpressionKeyframe { time: number; value: number; }
export interface ExpressionContext {
  time: number;
  localTime: number;
  duration: number;
  value: number;
  seedOffset?: number;
  frameDuration?: number;
  keyframes?: ExpressionKeyframe[];
  valueAtTime?: (time: number) => number;
  velocityAtTime?: (time: number) => number;
}

const SAFE_IDENTIFIERS = new Set([
  'if', 'else', 'true', 'false', 'let', 'const', 'var', 'frameDuration',
  'time', 'localTime', 'duration', 'value',
  'wiggle', 'loopOut', 'numKeys', 'key', 'nearestKey',
  'valueAtTime', 'velocityAtTime', 'thisComp', 'Math',
  'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'sqrt', 'abs',
  'max', 'min', 'round', 'floor', 'ceil', 'pow', 'exp', 'log', 'log10',
  'sign', 'trunc', 'PI', 'E', 'cycle', 'pingpong', 'offset', 'continue',
  'amp', 'freq', 'decay', 'n', 't', 'v', 'i', 'j', 'k', 'index',
]);
const SAFE_CALLS = new Set([
  'if', 'wiggle', 'loopOut', 'key', 'nearestKey',
  'valueAtTime', 'velocityAtTime', 'sin', 'cos', 'tan', 'asin', 'acos',
  'atan', 'atan2', 'sqrt', 'abs', 'max', 'min', 'round', 'floor', 'ceil',
  'pow', 'exp', 'log', 'log10', 'sign', 'trunc',
]);
const RESERVED_PARAMETERS = new Set([
  'time', 'localTime', 'duration', 'value', 'wiggle', 'loopOut',
  'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'sqrt', 'abs',
  'max', 'min', 'round', 'floor', 'ceil', 'pow', 'exp', 'log', 'log10',
  'sign', 'trunc', 'Math', 'numKeys', 'key', 'nearestKey',
  'valueAtTime', 'velocityAtTime', 'thisComp',
]);

function hash1D(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}
function smoothNoise1D(x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  const a = hash1D(i) * 2 - 1;
  const b = hash1D(i + 1) * 2 - 1;
  return a + (b - a) * u;
}
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1').trim();
}

function validateExpressionSource(source: string): boolean {
  if (!source || source.length > 4096) return false;
  if (/\x60|[\[\]\\]/.test(source)) return false;
  if (!/^[A-Za-z0-9_$\s.+\-*/%(),;{}<>!=&|?:'"]+$/.test(source)) return false;
  const strings = source.match(/"[^"]*"/g) ?? [];
  const withoutStrings = source.replace(/"[^"]*"/g, '');
  if ((withoutStrings.match(/"/g) ?? []).length > 0 || withoutStrings.includes("'")) return false;
  if (strings.some((literal) => !['"cycle"', '"pingpong"', '"offset"', '"continue"'].includes(literal))) return false;
  if (/\b(?:new|this|window|document|globalThis|global|process|import|export|eval|Function|constructor|prototype|class|function|while|for|switch|try|catch|throw|delete|typeof|await|yield|with)\b/.test(withoutStrings)) return false;

  const safePropertyCheck = withoutStrings
    .replace(/\bMath\s*\.\s*(?:PI|E|sin|cos|tan|asin|acos|atan|atan2|sqrt|abs|max|min|round|floor|ceil|pow|exp|log|log10|sign|trunc)\b/g, '')
    .replace(/\bthisComp\s*\.\s*frameDuration\b/g, '')
    .replace(/\b(?:key|nearestKey)\s*\([^()]*\)\s*\.\s*(?:time|index|value)\b/g, '');
  if (/\.[A-Za-z_$]/.test(safePropertyCheck)) return false;

  const localVariables = new Set<string>();
  for (const match of withoutStrings.matchAll(/\b([A-Za-z_$][\w$]*)\s*=(?!=)/g)) {
    const name = match[1];
    if (!RESERVED_PARAMETERS.has(name) && !name.startsWith('__')) localVariables.add(name);
  }
  const identifiers = withoutStrings.match(/[A-Za-z_$][\w$]*/g) ?? [];
  if (identifiers.some((name) => !SAFE_IDENTIFIERS.has(name) && !localVariables.has(name))) return false;
  for (const match of withoutStrings.matchAll(/\b([A-Za-z_$][\w$]*)\s*\(/g)) {
    if (!SAFE_CALLS.has(match[1])) return false;
  }
  return true;
}

function transpileStatements(source: string): { body: string; variables: string[] } | null {
  let cursor = 0;
  const variables = new Set<string>();
  const skipWhitespace = () => { while (cursor < source.length && /\s/.test(source[cursor])) cursor += 1; };
  const startsWord = (word: string): boolean => {
    skipWhitespace();
    if (source.slice(cursor, cursor + word.length) !== word) return false;
    const before = cursor > 0 ? source[cursor - 1] : '';
    const after = source[cursor + word.length] ?? '';
    return !/[A-Za-z0-9_$]/.test(before) && !/[A-Za-z0-9_$]/.test(after);
  };
  const readBalanced = (open: string, close: string): string | null => {
    skipWhitespace();
    if (source[cursor] !== open) return null;
    cursor += 1;
    const start = cursor;
    let depth = 1;
    let quote = '';
    let escaped = false;
    while (cursor < source.length) {
      const char = source[cursor];
      if (quote) {
        if (escaped) escaped = false;
        else if (char === '\\') escaped = true;
        else if (char === quote) quote = '';
      } else if (char === '"' || char === "'") quote = char;
      else if (char === open) depth += 1;
      else if (char === close) {
        depth -= 1;
        if (depth === 0) {
          const result = source.slice(start, cursor);
          cursor += 1;
          return result;
        }
      }
      cursor += 1;
    }
    return null;
  };
  const parseBlock = (): string | null => {
    skipWhitespace();
    if (source[cursor] !== '{') return null;
    cursor += 1;
    const body = parseSequence(true);
    if (body === null) return null;
    skipWhitespace();
    if (source[cursor] !== '}') return null;
    cursor += 1;
    return body;
  };
  const parseIf = (): string | null => {
    if (!startsWord('if')) return null;
    cursor += 2;
    const condition = readBalanced('(', ')');
    if (condition === null) return null;
    const yes = parseBlock();
    if (yes === null) return null;
    skipWhitespace();
    let no = '';
    if (startsWord('else')) {
      cursor += 4;
      skipWhitespace();
      if (startsWord('if')) {
        const nested = parseIf();
        if (nested === null) return null;
        no = ' else ' + nested;
      } else {
        const alternate = parseBlock();
        if (alternate === null) return null;
        no = ' else { ' + alternate + ' }';
      }
    }
    return 'if (' + condition + ') { ' + yes + ' }' + no;
  };
  const parseSequence = (insideBlock: boolean): string | null => {
    let output = '';
    while (cursor < source.length) {
      skipWhitespace();
      if (insideBlock && source[cursor] === '}') return output;
      if (cursor >= source.length) break;
      if (startsWord('if')) {
        const statement = parseIf();
        if (statement === null) return null;
        output += statement + '\n';
      } else {
        const start = cursor;
        let parentheses = 0;
        let quote = '';
        let escaped = false;
        while (cursor < source.length) {
          const char = source[cursor];
          if (quote) {
            if (escaped) escaped = false;
            else if (char === '\\') escaped = true;
            else if (char === quote) quote = '';
          } else if (char === '"' || char === "'") quote = char;
          else if (char === '(') parentheses += 1;
          else if (char === ')') {
            parentheses -= 1;
            if (parentheses < 0) return null;
          } else if (char === ';' && parentheses === 0) break;
          else if (char === '}' && parentheses === 0) break;
          cursor += 1;
        }
        if (parentheses !== 0 || quote) return null;
        const statement = source.slice(start, cursor).trim();
        if (source[cursor] === ';') cursor += 1;
        if (!statement) continue;

        const declaration = /^(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=\s*([\s\S]+)$/.exec(statement);
        if (declaration) {
          const name = declaration[1];
          if (!RESERVED_PARAMETERS.has(name) && !name.startsWith('__')) variables.add(name);
          output += '__emit((' + name + ' = (' + declaration[2] + ')));\n';
        } else {
          const assignment = /^([A-Za-z_$][\w$]*)\s*=(?!=)/.exec(statement);
          if (assignment && !RESERVED_PARAMETERS.has(assignment[1]) && !assignment[1].startsWith('__')) variables.add(assignment[1]);
          output += '__emit((' + statement.replace(/^return\s+/, '') + '));\n';
        }
      }
    }
    return insideBlock ? null : output;
  };

  const body = parseSequence(false);
  if (body === null) return null;
  return { body, variables: [...variables] };
}

function createExpressionRunner(prepared: { body: string; variables: string[] }) {
  const parameters = [
    'time', 'localTime', 'duration', 'value', 'wiggle', 'loopOut',
    'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'sqrt',
    'abs', 'max', 'min', 'round', 'floor', 'ceil', 'pow', 'exp',
    'log', 'log10', 'sign', 'trunc', 'Math', 'numKeys', 'key',
    'nearestKey', 'valueAtTime', 'velocityAtTime', 'thisComp',
  ];
  const declarations = prepared.variables.length ? 'let ' + prepared.variables.join(', ') + ';' : '';
  const body = [
    '"use strict";',
    declarations,
    'let __result = value;',
    'const __emit = (next) => { __result = Number(next); };',
    prepared.body,
    'return __result;',
  ].join('\n');
  return new Function(...parameters, body) as (...args: unknown[]) => number;
}

function prepareExpression(expr: string): { body: string; variables: string[] } | null {
  const cleaned = stripComments(expr);
  if (!validateExpressionSource(cleaned)) return null;
  const compatible = cleaned.replace(/\bvalue\s*\+\s*wiggle\s*\(/g, 'wiggle(');
  return transpileStatements(compatible);
}

export const EXPRESSION_TEMPLATES: { label: string; expr: string }[] = [
  { label: 'Wiggle · 5 Hz / 30 px', expr: 'wiggle(5, 30)' },
  { label: 'Camera Handheld', expr: 'wiggle(1.8, 12)' },
  { label: 'Bounce / Overshoot', expr: [
    'amp = 0.1;', 'freq = 2.0;', 'decay = 2.0;', 'n = 0;',
    'if (numKeys > 0) {',
    '  n = nearestKey(time).index;',
    '  if (key(n).time > time) { n--; }',
    '}',
    'if (n == 0) {',
    '  value;',
    '} else {',
    '  t = time - key(n).time;',
    '  if (n > 0 && t < 1) {',
    '    v = velocityAtTime(key(n).time - thisComp.frameDuration / 10);',
    '    value + amp * v * Math.sin(freq * t * 2 * Math.PI) / Math.exp(decay * t);',
    '  } else { value; }',
    '}',
  ].join('\n') },
  { label: 'Loop Out · Cycle', expr: 'loopOut("cycle")' },
  { label: 'Loop Out · Ping-Pong', expr: 'loopOut("pingpong")' },
  { label: 'Linear Spin · 100°/s', expr: 'time * 100' },
  { label: 'Sine Pulse', expr: 'value + Math.sin(time * 4) * 20' },
];

export function evaluateExpression(expr: string | undefined, ctx: ExpressionContext): number {
  if (!expr || !expr.trim()) return ctx.value;
  const prepared = prepareExpression(expr);
  if (!prepared) return ctx.value;
  try {
    const keys = [...(ctx.keyframes ?? [])].sort((a, b) => a.time - b.time);
    const valueAtTime = (atTime: number): number => {
      if (!Number.isFinite(atTime)) return ctx.value;
      return ctx.valueAtTime?.(atTime) ?? ctx.value;
    };
    const velocityAtTime = (atTime: number): number => {
      if (!Number.isFinite(atTime)) return 0;
      return ctx.velocityAtTime?.(atTime) ?? 0;
    };
    const key = (oneBasedIndex: number) => {
      const index = Math.floor(oneBasedIndex) - 1;
      const item = index >= 0 && index < keys.length ? keys[index] : null;
      return item ? { index: index + 1, time: item.time, value: item.value } : { index: 0, time: 0, value: ctx.value };
    };
    const nearestKey = (atTime: number) => {
      if (!keys.length) return { index: 0, time: 0, value: ctx.value };
      let nearest = 0;
      let nearestDistance = Math.abs(keys[0].time - atTime);
      for (let index = 1; index < keys.length; index += 1) {
        const distance = Math.abs(keys[index].time - atTime);
        if (distance < nearestDistance) { nearest = index; nearestDistance = distance; }
      }
      return { index: nearest + 1, time: keys[nearest].time, value: keys[nearest].value };
    };
    const wiggle = (frequency: number, amplitude: number): number => {
      const f = Number.isFinite(frequency) ? Math.max(0, frequency) : 2;
      const a = Number.isFinite(amplitude) ? amplitude : 10;
      const t = ctx.time * f + (ctx.seedOffset ?? 0);
      const offset = smoothNoise1D(t) * 0.72 + smoothNoise1D(t * 2.13) * 0.28;
      return ctx.value + offset * a;
    };
    const loopOut = (modeOrDuration: string | number = 'cycle'): number => {
      if (keys.length < 2) {
        if (typeof modeOrDuration === 'number') {
          const cycleSeconds = Math.max(0.1, Number.isFinite(modeOrDuration) ? modeOrDuration : 2);
          const phase = (((ctx.localTime % cycleSeconds) + cycleSeconds) % cycleSeconds) / cycleSeconds;
          const triangle = phase < 0.5 ? phase * 2 : 2 - phase * 2;
          return ctx.value * (0.75 + 0.5 * triangle);
        }
        return ctx.value;
      }
      const mode = typeof modeOrDuration === 'string' ? modeOrDuration.toLowerCase() : 'cycle';
      const last = keys[keys.length - 1];
      const previous = keys[keys.length - 2];
      const span = last.time - previous.time;
      if (span <= 0 || ctx.time <= last.time) return ctx.value;
      const elapsed = ctx.time - last.time;
      const completedCycles = Math.floor(elapsed / span);
      const remainder = elapsed % span;
      if (mode === 'continue') return last.value + velocityAtTime(last.time) * elapsed;
      const reflected = mode === 'pingpong' && completedCycles % 2 === 1;
      const wrappedTime = reflected ? last.time - remainder : previous.time + remainder;
      const wrappedValue = valueAtTime(wrappedTime);
      if (mode === 'offset') return wrappedValue + (last.value - previous.value) * (completedCycles + 1);
      return wrappedValue;
    };

    const runner = createExpressionRunner(prepared);
    const result = runner(
      ctx.time, ctx.localTime, ctx.duration, ctx.value, wiggle, loopOut,
      Math.sin, Math.cos, Math.tan, Math.asin, Math.acos, Math.atan, Math.atan2, Math.sqrt,
      Math.abs, Math.max, Math.min, Math.round, Math.floor, Math.ceil, Math.pow,
      Math.exp, Math.log, Math.log10, Math.sign, Math.trunc, Math,
      keys.length, key, nearestKey, valueAtTime, velocityAtTime,
      { frameDuration: Math.max(0.000001, ctx.frameDuration ?? 1 / 30) },
    );
    return typeof result === 'number' && Number.isFinite(result) ? result : ctx.value;
  } catch {
    return ctx.value;
  }
}

export function validateExpressionSyntax(expr: string): boolean {
  if (!expr.trim()) return true;
  const prepared = prepareExpression(expr);
  if (!prepared) return false;
  try {
    createExpressionRunner(prepared);
    return true;
  } catch {
    return false;
  }
}

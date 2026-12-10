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
  layerIndex?: number;
  keyframes?: ExpressionKeyframe[];
  valueAtTime?: (time: number) => number;
  velocityAtTime?: (time: number) => number;
}

const SAFE_IDENTIFIERS = new Set([
  'if', 'else', 'true', 'false', 'let', 'const', 'var', 'return',
  'frameDuration', 'time', 'localTime', 'duration', 'value',
  'wiggle', 'loopIn', 'loopOut', 'loopInDuration', 'loopOutDuration',
  'numKeys', 'key', 'nearestKey', 'valueAtTime', 'velocityAtTime',
  'thisComp', 'Math', 'PI', 'E',
  'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'sqrt', 'abs',
  'max', 'min', 'round', 'floor', 'ceil', 'pow', 'exp', 'log', 'log10',
  'sign', 'trunc', 'linear', 'ease', 'easeIn', 'easeOut', 'clamp',
  'degreesToRadians', 'radiansToDegrees', 'framesToTime', 'timeToFrames',
  'posterizeTime', 'random', 'gaussRandom', 'seedRandom', 'smooth',
  'cycle', 'pingpong', 'offset', 'hold',
  'amp', 'freq', 'decay', 'n', 't', 'v', 'i', 'j', 'k', 'index',
]);
const SAFE_CALLS = new Set([
  'if', 'wiggle', 'loopIn', 'loopOut', 'loopInDuration', 'loopOutDuration',
  'key', 'nearestKey', 'valueAtTime', 'velocityAtTime',
  'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'sqrt', 'abs',
  'max', 'min', 'round', 'floor', 'ceil', 'pow', 'exp', 'log', 'log10',
  'sign', 'trunc', 'linear', 'ease', 'easeIn', 'easeOut', 'clamp',
  'degreesToRadians', 'radiansToDegrees', 'framesToTime', 'timeToFrames',
  'posterizeTime', 'random', 'gaussRandom', 'seedRandom', 'smooth',
]);
const RESERVED_PARAMETERS = new Set([
  'time', 'localTime', 'duration', 'value', 'frameDuration',
  'wiggle', 'loopIn', 'loopOut', 'loopInDuration', 'loopOutDuration',
  'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'sqrt', 'abs',
  'max', 'min', 'round', 'floor', 'ceil', 'pow', 'exp', 'log', 'log10',
  'sign', 'trunc', 'linear', 'ease', 'easeIn', 'easeOut', 'clamp',
  'degreesToRadians', 'radiansToDegrees', 'framesToTime', 'timeToFrames',
  'posterizeTime', 'random', 'gaussRandom', 'seedRandom', 'smooth',
  'Math', 'PI', 'E', 'numKeys', 'key', 'nearestKey',
  'valueAtTime', 'velocityAtTime', 'thisComp', 'index',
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
  if (strings.some((literal) => !['"cycle"', '"pingpong"', '"offset"', '"continue"', '"hold"'].includes(literal))) return false;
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
          const assignment = /^([A-Za-z_$][\w$]*)\s*(?:=(?!=)|\+=|-=|\*=|\/=|%=|\+\+|--)/.exec(statement);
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
    'time', 'localTime', 'duration', 'value', 'frameDuration',
    'wiggle', 'loopIn', 'loopOut', 'loopInDuration', 'loopOutDuration',
    'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'sqrt',
    'abs', 'max', 'min', 'round', 'floor', 'ceil', 'pow', 'exp',
    'log', 'log10', 'sign', 'trunc', 'Math', 'PI', 'E', 'numKeys', 'key',
    'nearestKey', 'valueAtTime', 'velocityAtTime', 'thisComp',
    'linear', 'ease', 'easeIn', 'easeOut', 'clamp', 'degreesToRadians',
    'radiansToDegrees', 'framesToTime', 'timeToFrames', 'posterizeTime',
    'random', 'gaussRandom', 'seedRandom', 'smooth',
    'cycle', 'pingpong', 'offset', 'hold', 'i', 'j', 'k', 'index',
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
  const compatible = cleaned
    .replace(/\bvalue\s*\+\s*wiggle\s*\(/g, 'wiggle(')
    .replace(/(^|[;{}\n])\s*posterizeTime\s*\(([^;]*)\)\s*;/g, '$1time = posterizeTime($2, time);');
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
  { label: 'Loop In · Cycle', expr: 'loopIn("cycle")' },
  { label: 'Loop Out · Offset', expr: 'loopOut("offset")' },
  { label: 'Loop Out · Continue', expr: 'loopOut("continue")' },
  { label: 'Smooth Motion', expr: 'smooth(0.25, 7, time)' },
  { label: 'Posterize · 12 FPS', expr: 'posterizeTime(12); time' },
  { label: 'Ease · 0–100', expr: 'ease(localTime, 0, duration, 0, 100)' },
  { label: 'Linear Spin · 100°/s', expr: 'time * 100' },
  { label: 'Sine Pulse', expr: 'value + Math.sin(time * 2 * Math.PI) * 20' },
  { label: 'Random Flicker', expr: 'seedRandom(Math.floor(time * 12), true); value * random(0.85, 1)' },
  { label: 'Fade In / Out', expr: 'value * clamp(Math.min(localTime / 0.5, (duration - localTime) / 0.5), 0, 1)' },
  { label: 'Degrees → Radians', expr: 'degreesToRadians(value)' },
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
    const getLoopKeys = (side: 'in' | 'out', count = 0, durationSeconds = 0): ExpressionKeyframe[] => {
      if (keys.length < 2) return [];
      if (durationSeconds > 0 && Number.isFinite(durationSeconds)) {
        const boundary = side === 'out'
          ? keys[keys.length - 1].time - durationSeconds
          : keys[0].time + durationSeconds;
        const inside = side === 'out'
          ? keys.filter((item) => item.time > boundary && item.time < keys[keys.length - 1].time)
          : keys.filter((item) => item.time > keys[0].time && item.time < boundary);
        const edge = { time: boundary, value: valueAtTime(boundary) };
        return side === 'out'
          ? [edge, ...inside, keys[keys.length - 1]]
          : [keys[0], ...inside, edge];
      }
      if (count > 1) {
        const size = Math.min(keys.length, Math.floor(count));
        return side === 'out' ? keys.slice(keys.length - size) : keys.slice(0, size);
      }
      return side === 'out' ? keys.slice(-2) : keys.slice(0, 2);
    };
    const evaluateLoop = (
      side: 'in' | 'out',
      modeOrDuration: string | number = 'cycle',
      keyframeCount = 0,
      durationMode = false,
    ): number => {
      const mode = typeof modeOrDuration === 'string' ? modeOrDuration.toLowerCase() : 'cycle';
      const durationSeconds = durationMode && typeof keyframeCount === 'number' ? keyframeCount : 0;
      const count = !durationMode && typeof keyframeCount === 'number'
        ? keyframeCount
        : typeof modeOrDuration === 'number' ? modeOrDuration : 0;
      // Keep the original time-based single-value loop behaviour used by existing projects.
      if (keys.length < 2 && side === 'out' && typeof modeOrDuration === 'number' && !durationMode) {
        const cycleSeconds = Math.max(0.1, Number.isFinite(modeOrDuration) ? modeOrDuration : 2);
        const phase = (((ctx.localTime % cycleSeconds) + cycleSeconds) % cycleSeconds) / cycleSeconds;
        const triangle = phase < 0.5 ? phase * 2 : 2 - phase * 2;
        return ctx.value * (0.75 + 0.5 * triangle);
      }
      const segment = getLoopKeys(side, count, durationSeconds);
      if (segment.length < 2) return ctx.value;
      const first = segment[0];
      const last = segment[segment.length - 1];
      const span = last.time - first.time;
      if (!Number.isFinite(span) || span <= 0) return ctx.value;

      if (side === 'out') {
        if (ctx.time <= last.time) return ctx.value;
        const elapsed = ctx.time - last.time;
        if (mode === 'continue') return last.value + velocityAtTime(last.time) * elapsed;
        const cycles = Math.floor(elapsed / span);
        const remainder = elapsed - cycles * span;
        if (mode === 'hold') return last.value;
        const reflected = mode === 'pingpong' && cycles % 2 === 0;
        const wrappedTime = reflected ? last.time - remainder : first.time + remainder;
        const wrappedValue = valueAtTime(wrappedTime);
        if (mode === 'offset') return wrappedValue + (last.value - first.value) * (cycles + 1);
        return wrappedValue;
      }

      if (ctx.time >= first.time) return ctx.value;
      const elapsed = first.time - ctx.time;
      if (mode === 'continue') return first.value + velocityAtTime(first.time) * (ctx.time - first.time);
      const cycles = Math.floor(elapsed / span);
      const remainder = elapsed - cycles * span;
      if (mode === 'hold') return first.value;
      const wrappedTime = mode === 'pingpong'
        ? (cycles % 2 === 0 ? first.time + remainder : last.time - remainder)
        : last.time - remainder;
      const wrappedValue = valueAtTime(wrappedTime);
      if (mode === 'offset') return wrappedValue - (last.value - first.value) * (cycles + 1);
      return wrappedValue;
    };
    const loopIn = (mode: string | number = 'cycle', keyframeCount = 0): number =>
      evaluateLoop('in', mode, keyframeCount);
    const loopOut = (mode: string | number = 'cycle', keyframeCount = 0): number =>
      evaluateLoop('out', mode, keyframeCount);
    const loopInDuration = (mode: string = 'cycle', seconds = 0): number =>
      evaluateLoop('in', mode, seconds, true);
    const loopOutDuration = (mode: string = 'cycle', seconds = 0): number =>
      evaluateLoop('out', mode, seconds, true);

    const linear = (t: number, tMin: number, tMax: number, value1 = 0, value2 = 1): number =>
      tMax === tMin ? value1 : value1 + ((t - tMin) / (tMax - tMin)) * (value2 - value1);
    const easeCurve = (t: number, tMin: number, tMax: number, value1 = 0, value2 = 1, mode: 'in' | 'out' | 'both' = 'both'): number => {
      if (tMax === tMin) return value1;
      const p = Math.max(0, Math.min(1, (t - tMin) / (tMax - tMin)));
      const eased = mode === 'in' ? p * p : mode === 'out' ? 1 - (1 - p) * (1 - p) : p * p * (3 - 2 * p);
      return value1 + eased * (value2 - value1);
    };
    const ease = (t: number, tMin: number, tMax: number, value1 = 0, value2 = 1): number =>
      easeCurve(t, tMin, tMax, value1, value2, 'both');
    const easeIn = (t: number, tMin: number, tMax: number, value1 = 0, value2 = 1): number =>
      easeCurve(t, tMin, tMax, value1, value2, 'in');
    const easeOut = (t: number, tMin: number, tMax: number, value1 = 0, value2 = 1): number =>
      easeCurve(t, tMin, tMax, value1, value2, 'out');
    const clampValue = (input: number, minValue: number, maxValue: number): number =>
      Math.min(Math.max(input, Math.min(minValue, maxValue)), Math.max(minValue, maxValue));
    const degreesToRadians = (degrees: number): number => degrees * Math.PI / 180;
    const radiansToDegrees = (radians: number): number => radians * 180 / Math.PI;
    const framesToTime = (frames: number, fps = 1 / Math.max(0.000001, ctx.frameDuration ?? 1 / 30)): number =>
      Number.isFinite(fps) && fps > 0 ? frames / fps : 0;
    const timeToFrames = (seconds: number, fps = 1 / Math.max(0.000001, ctx.frameDuration ?? 1 / 30), isDuration = false): number => {
      if (!Number.isFinite(fps) || fps <= 0) return 0;
      const frames = seconds * fps;
      return isDuration ? Math.round(frames) : Math.round(frames);
    };
    const posterizeTime = (fps: number, atTime = ctx.time): number =>
      Number.isFinite(fps) && fps > 0 ? Math.floor(atTime * fps) / fps : atTime;

    let randomSeed = (ctx.seedOffset ?? 0) + Math.floor(ctx.time / Math.max(0.000001, ctx.frameDuration ?? 1 / 30)) * 1013;
    let randomCounter = 0;
    const seedRandom = (seed: number, timeless = false): number => {
      const timeSeed = timeless ? 0 : Math.floor(ctx.time / Math.max(0.000001, ctx.frameDuration ?? 1 / 30)) * 1013;
      randomSeed = (Number.isFinite(seed) ? seed : 0) * 7919 + timeSeed + (ctx.seedOffset ?? 0);
      randomCounter = 0;
      return 0;
    };
    const random = (minOrMax = 1, maxValue?: number): number => {
      const minValue = maxValue === undefined ? 0 : minOrMax;
      const max = maxValue === undefined ? minOrMax : maxValue;
      const unit = hash1D(randomSeed + (++randomCounter * 19.19));
      return Math.min(minValue, max) + unit * Math.abs(max - minValue);
    };
    const gaussRandom = (minOrMax = 1, maxValue?: number): number => {
      const minValue = maxValue === undefined ? 0 : minOrMax;
      const max = maxValue === undefined ? minOrMax : maxValue;
      const u1 = Math.max(1e-9, hash1D(randomSeed + (++randomCounter * 17.17)));
      const u2 = hash1D(randomSeed + (++randomCounter * 29.29));
      const normal = Math.max(-1, Math.min(1, Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2) / 3));
      const mid = (minValue + max) / 2;
      return Math.max(Math.min(minValue, max), Math.min(Math.max(minValue, max), mid + normal * (max - minValue) / 2));
    };
    const smooth = (width = 0.2, samples = 5, atTime = ctx.time): number => {
      const count = Math.max(2, Math.min(64, Math.floor(Number.isFinite(samples) ? samples : 5)));
      const span = Math.max(0, Number.isFinite(width) ? width : 0.2);
      if (span === 0) return valueAtTime(atTime);
      let total = 0;
      for (let index = 0; index < count; index += 1) {
        const offset = ((index / (count - 1)) - 0.5) * span;
        total += valueAtTime(atTime + offset);
      }
      return total / count;
    };

    const runner = createExpressionRunner(prepared);
    const result = runner(
      ctx.time, ctx.localTime, ctx.duration, ctx.value, Math.max(0.000001, ctx.frameDuration ?? 1 / 30),
      wiggle, loopIn, loopOut, loopInDuration, loopOutDuration,
      Math.sin, Math.cos, Math.tan, Math.asin, Math.acos, Math.atan, Math.atan2, Math.sqrt,
      Math.abs, Math.max, Math.min, Math.round, Math.floor, Math.ceil, Math.pow,
      Math.exp, Math.log, Math.log10, Math.sign, Math.trunc, Math, Math.PI, Math.E,
      keys.length, key, nearestKey, valueAtTime, velocityAtTime,
      { frameDuration: Math.max(0.000001, ctx.frameDuration ?? 1 / 30) },
      linear, ease, easeIn, easeOut, clampValue, degreesToRadians, radiansToDegrees,
      framesToTime, timeToFrames, posterizeTime, random, gaussRandom, seedRandom, smooth,
      'cycle', 'pingpong', 'offset', 'hold', 0, 0, 0, ctx.layerIndex ?? 1,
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

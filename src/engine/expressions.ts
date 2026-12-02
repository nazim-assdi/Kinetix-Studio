import type { TimelineClip } from '../types/editor';
import { parse } from 'acorn';

type RuntimeFunction = (...args: any[]) => any;
type RuntimeValue = any;
type Node = any;

export interface ExpressionKeyframe {
  id?: string;
  time: number;
  value: any;
  easing?: string;
}

export type ExpressionClipContext = Pick<
  TimelineClip,
  'id' | 'name' | 'kind' | 'start' | 'duration' | 'parentId' | 'transform' | 'src' | 'sourceInfo' |
  'controllerSliders' | 'textProps' | 'solidProps' | 'shapeProps' | 'effects'
>;

export interface ExpressionRuntimeHost {
  getSourceInfo?: (clipId: string) => import('../types/editor').SourceInfo | undefined;
  sampleImage?: (clipId: string, point: number[], radius: number[], postEffect: boolean, time: number) => number[];
  sampleImageAsync?: (clipId: string, point: number[], radius: number[], postEffect: boolean, time: number) => Promise<number[]>;
  toComp?: (clipId: string, point: number[], time: number, worldMatrix: number[]) => number[];
  fromComp?: (clipId: string, point: number[], time: number, worldMatrix: number[]) => number[];
  toCompVec?: (clipId: string, vector: number[], time: number, worldMatrix: number[]) => number[];
  fromCompVec?: (clipId: string, vector: number[], time: number, worldMatrix: number[]) => number[];
}

export interface ExpressionContext {
  time: number;
  localTime: number;
  duration: number;
  value: number;
  source?: number;
  seedOffset?: number;
  property?: string;
  clip?: ExpressionClipContext;
  textDocument?: import('../types/editor').TextDocument;
  host?: ExpressionRuntimeHost;
  allClips?: ExpressionClipContext[];
  keyframes?: ExpressionKeyframe[];
  composition?: { width: number; height: number; duration: number; fps: number };
  /** Samples the current property's pre-expression animated value. */
  sampleValueAtTime?: (time: number) => number;
  /** Samples another layer's property without evaluating an unsafe dependency cycle. */
  sampleLayerProperty?: (clipId: string, property: string, time: number) => number | undefined;
  sampleEffectProperty?: (clipId: string, effectId: string, parameter: string, time: number) => number | undefined;
  toWorld?: (clipId: string, point: number[], time: number) => number[];
  fromWorld?: (clipId: string, point: number[], time: number) => number[];
  toComp?: (clipId: string, point: number[], time: number) => number[];
  fromComp?: (clipId: string, point: number[], time: number) => number[];
  onError?: (error: unknown) => void;
}

export const EXPRESSION_TEMPLATES: { label: string; expr: string }[] = [
  { label: 'Organic Wiggle', expr: 'wiggle(3, 18)' },
  { label: 'Camera Handheld', expr: 'wiggle(1.8, 12)' },
  { label: 'Sine Pulse Wave', expr: 'value + Math.sin(time * 4) * 20' },
  { label: 'Linear Spin', expr: 'value + time * 45' },
  { label: 'Loop Ping-Pong', expr: 'loopOut("pingpong")' },
  { label: 'Bounce Ease', expr: 'ease(time, inPoint, outPoint, 0, 100)' },
  { label: 'Clamp Opacity', expr: 'clamp(value, 0, 100)' },
];

function hash1D(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}
function smoothNoise1D(x: number): number {
  const i = Math.floor(x), f = x - Math.floor(x), u = f * f * (3 - 2 * f);
  const a = hash1D(i) * 2 - 1, b = hash1D(i + 1) * 2 - 1;
  return a + (b - a) * u;
}
function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
function isForbiddenProperty(property: string): boolean {
  return [
    'constructor', 'prototype', '__proto__', 'caller', 'callee', 'arguments',
    'call', 'apply', 'bind', 'globalThis', 'window', 'document', 'process',
    'require', 'module', 'exports', 'eval', 'Function', 'WebAssembly',
    'fetch', 'XMLHttpRequest', 'Worker', 'SharedWorker', 'importScripts',
    'localStorage', 'sessionStorage', 'indexedDB', 'navigator', 'location',
  ].includes(property);
}

class Scope {
  readonly values = new Map<string, RuntimeValue>();
  constructor(readonly parent?: Scope) {}
  define(name: string, value: RuntimeValue): void { this.values.set(name, value); }
  has(name: string): boolean { return this.values.has(name) || Boolean(this.parent?.has(name)); }
  get(name: string): RuntimeValue {
    if (this.values.has(name)) return this.values.get(name);
    if (this.parent) return this.parent.get(name);
    return undefined;
  }
  assign(name: string, value: RuntimeValue): void {
    if (this.values.has(name)) this.values.set(name, value);
    else if (this.parent?.has(name)) this.parent.assign(name, value);
    else this.values.set(name, value);
  }
}

interface Completion { type: 'normal' | 'return' | 'break' | 'continue'; value?: RuntimeValue; }
interface RuntimeState {
  steps: number;
  currentTime: number;
  currentLocalTime: number;
  randomSeed: number;
  readonly context: ExpressionContext;
  readonly safeFunctions: WeakSet<Function>;
  /** Legacy saved Kinetix expressions wrote value + wiggle(); avoid double-adding value. */
  readonly legacyWiggleOffset: boolean;
}
function tick(state: RuntimeState, count = 1): void {
  state.steps += count;
  if (state.steps > 30000) throw new Error('Expression instruction budget exceeded.');
}
function markFunction<T extends Function>(fn: T, state: RuntimeState): T {
  state.safeFunctions.add(fn);
  return fn;
}
function safeGet(target: RuntimeValue, property: RuntimeValue, state: RuntimeState): RuntimeValue {
  if (target === null || target === undefined) return undefined;
  const key = String(property);
  if (isForbiddenProperty(key)) throw new Error('Expression property access is not allowed.');
  if (typeof target === 'string') {
    if (key === 'length') return target.length;
    const methods = ['charAt','charCodeAt','concat','endsWith','includes','indexOf','lastIndexOf','match','replace','slice','split','startsWith','substring','toLowerCase','toUpperCase','trim','trimStart','trimEnd','padStart','padEnd'];
    if (methods.includes(key)) return (String.prototype as any)[key];
    if (/^\d+$/.test(key)) return target[Number(key)];
    return undefined;
  }
  if (Array.isArray(target)) {
    if (key === 'length') return target.length;
    const methods = ['at','concat','every','filter','find','findIndex','flat','flatMap','forEach','includes','indexOf','join','lastIndexOf','map','reduce','reduceRight','reverse','slice','some','sort'];
    if (methods.includes(key)) return target[key as keyof unknown[]];
    if (/^\d+$/.test(key)) return target[Number(key)];
    if (Object.prototype.hasOwnProperty.call(target, key)) return (target as any)[key];
    return undefined;
  }
  if (typeof target === 'number') {
    if (key === 'toFixed' || key === 'toPrecision' || key === 'toString') return Number.prototype[key as keyof Number];
    return undefined;
  }
  if (typeof target === 'function') {
    if (Object.prototype.hasOwnProperty.call(target, key)) return (target as any)[key];
    if (key === 'name' || key === 'length') return (target as any)[key];
    return undefined;
  }
  if (typeof target === 'object') {
    if (Object.prototype.hasOwnProperty.call(target, key)) return target[key];
    return undefined;
  }
  return undefined;
}
function safeSet(target: RuntimeValue, property: RuntimeValue, value: RuntimeValue): void {
  if (!target || (typeof target !== 'object' && !Array.isArray(target))) throw new Error('Cannot assign to this expression value.');
  const key = String(property);
  if (isForbiddenProperty(key)) throw new Error('Expression property assignment is not allowed.');
  if (Object.isFrozen(target)) throw new Error('Expression context values are read-only.');
  target[key] = value;
}
function destructure(pattern: Node, value: RuntimeValue, scope: Scope, state: RuntimeState): void {
  if (pattern.type === 'Identifier') { scope.define(pattern.name, value); return; }
  if (pattern.type === 'AssignmentPattern') {
    destructure(pattern.left, value === undefined ? evalExpression(pattern.right, scope, state) : value, scope, state); return;
  }
  if (pattern.type === 'ArrayPattern') {
    pattern.elements.forEach((item: Node, index: number) => { if (item) destructure(item, value?.[index], scope, state); }); return;
  }
  if (pattern.type === 'ObjectPattern') {
    for (const item of pattern.properties) {
      const key = item.key?.name ?? item.key?.value;
      if (item.type === 'RestElement') continue;
      destructure(item.value, safeGet(value, key, state), scope, state);
    }
    return;
  }
  throw new Error('Unsupported expression binding pattern.');
}
function makeInterpretedFunction(node: Node, closure: Scope, state: RuntimeState): RuntimeFunction {
  const fn = (...args: RuntimeValue[]) => {
    tick(state);
    const scope = new Scope(closure);
    if (node.id?.name) scope.define(node.id.name, fn);
    (node.params ?? []).forEach((param: Node, index: number) => destructure(param, args[index], scope, state));
    if (node.type === 'ArrowFunctionExpression' && node.body.type !== 'BlockStatement') {
      return evalExpression(node.body, scope, state);
    }
    const completion = evalStatement(node.body.type === 'BlockStatement' ? node.body : { type: 'BlockStatement', body: [node.body] }, scope, state, false);
    return completion.type === 'return' ? completion.value : undefined;
  };
  return markFunction(fn, state);
}
function applyBinary(operator: string, left: RuntimeValue, right: RuntimeValue): RuntimeValue {
  switch (operator) {
    case '+': return left + right;
    case '-': return left - right;
    case '*': return left * right;
    case '/': return left / right;
    case '%': return left % right;
    case '**': return left ** right;
    case '==': return left == right;
    case '!=': return left != right;
    case '===': return left === right;
    case '!==': return left !== right;
    case '<': return left < right;
    case '<=': return left <= right;
    case '>': return left > right;
    case '>=': return left >= right;
    case '|': return left | right;
    case '&': return left & right;
    case '^': return left ^ right;
    case '<<': return left << right;
    case '>>': return left >> right;
    case '>>>': return left >>> right;
    case 'in': return right != null && String(left) in Object(right);
    case 'instanceof': return false;
    default: throw new Error('Unsupported JavaScript operator: ' + operator);
  }
}

function evalExpression(node: Node, scope: Scope, state: RuntimeState): RuntimeValue {
  tick(state);
  if (!node) return undefined;
  switch (node.type) {
    case 'Literal': return node.value;
    case 'Identifier': return scope.get(node.name);
    case 'ThisExpression': return scope.get('__this');
    case 'ArrayExpression':
      return node.elements.map((item: Node) => item?.type === 'SpreadElement'
        ? [...evalExpression(item.argument, scope, state)]
        : evalExpression(item, scope, state));
    case 'ObjectExpression': {
      const result: Record<string, RuntimeValue> = Object.create(null);
      for (const property of node.properties) {
        if (property.type === 'SpreadElement') {
          Object.assign(result, evalExpression(property.argument, scope, state));
          continue;
        }
        const key = property.computed ? evalExpression(property.key, scope, state) : (property.key.name ?? property.key.value);
        if (isForbiddenProperty(String(key))) throw new Error('Forbidden object property.');
        result[String(key)] = property.method || property.value.type === 'FunctionExpression'
          ? makeInterpretedFunction(property.value, scope, state)
          : evalExpression(property.value, scope, state);
      }
      return result;
    }
    case 'UnaryExpression': {
      const value = evalExpression(node.argument, scope, state);
      switch (node.operator) {
        case '!': return !value;
        case '+': return Number(value);
        case '-': return -Number(value);
        case '~': return ~Number(value);
        case 'typeof': return typeof value;
        case 'void': return undefined;
        case 'delete':
          if (node.argument.type === 'MemberExpression') {
            const object = evalExpression(node.argument.object, scope, state);
            const property = node.argument.computed ? evalExpression(node.argument.property, scope, state) : node.argument.property.name;
            const key = String(property);
            if (isForbiddenProperty(key)) return false;
            if (object && !Object.isFrozen(object)) return delete object[key];
          }
          return false;
        default: throw new Error('Unsupported unary operator.');
      }
    }
    case 'BinaryExpression':
      return applyBinary(node.operator, evalExpression(node.left, scope, state), evalExpression(node.right, scope, state));
    case 'LogicalExpression': {
      const left = evalExpression(node.left, scope, state);
      if (node.operator === '&&') return left && evalExpression(node.right, scope, state);
      if (node.operator === '||') return left || evalExpression(node.right, scope, state);
      if (node.operator === '??') return left ?? evalExpression(node.right, scope, state);
      throw new Error('Unsupported logical operator.');
    }
    case 'ConditionalExpression':
      return evalExpression(node.test, scope, state) ? evalExpression(node.consequent, scope, state) : evalExpression(node.alternate, scope, state);
    case 'MemberExpression':
      return safeGet(evalExpression(node.object, scope, state), node.computed
        ? evalExpression(node.property, scope, state)
        : node.property.name, state);
    case 'CallExpression': {
      let receiver: RuntimeValue = undefined;
      let callable: RuntimeValue;
      if (node.callee.type === 'MemberExpression') {
        receiver = evalExpression(node.callee.object, scope, state);
        const property = node.callee.computed ? evalExpression(node.callee.property, scope, state) : node.callee.property.name;
        callable = safeGet(receiver, property, state);
        // Array/string prototype functions are whitelisted by exact method name.
        if (typeof receiver === 'string' && ['charAt','charCodeAt','concat','endsWith','includes','indexOf','lastIndexOf','match','replace','slice','split','startsWith','substring','toLowerCase','toUpperCase','trim','trimStart','trimEnd','padStart','padEnd'].includes(String(property))) {
          callable = markFunction((...args: any[]) => (String.prototype as any)[String(property)].apply(receiver, args), state);
        } else if (Array.isArray(receiver) && ['at','concat','every','filter','find','findIndex','flat','flatMap','forEach','includes','indexOf','join','lastIndexOf','map','reduce','reduceRight','reverse','slice','some','sort'].includes(String(property))) {
          callable = markFunction((...args: any[]) => (Array.prototype as any)[String(property)].apply(receiver, args), state);
        } else if (typeof receiver === 'number' && ['toFixed','toPrecision','toString'].includes(String(property))) {
          callable = markFunction((...args: any[]) => (Number.prototype as any)[String(property)].apply(receiver, args), state);
        }
      } else {
        callable = evalExpression(node.callee, scope, state);
      }
      if (typeof callable !== 'function' || !state.safeFunctions.has(callable)) throw new Error('Calling this JavaScript function is not allowed.');
      const args = node.arguments.flatMap((argument: Node) => argument.type === 'SpreadElement'
        ? [...evalExpression(argument.argument, scope, state)]
        : [evalExpression(argument, scope, state)]);
      return callable.apply(receiver, args);
    }
    case 'ArrowFunctionExpression':
    case 'FunctionExpression':
      return makeInterpretedFunction(node, scope, state);
    case 'SequenceExpression': {
      let value: RuntimeValue;
      for (const expression of node.expressions) value = evalExpression(expression, scope, state);
      return value;
    }
    case 'AssignmentExpression': {
      const value = evalExpression(node.right, scope, state);
      if (node.left.type === 'Identifier') {
        const current = scope.get(node.left.name);
        const next = node.operator === '=' ? value : applyBinary(node.operator.slice(0, -1), current, value);
        scope.assign(node.left.name, next);
        return next;
      }
      if (node.left.type === 'MemberExpression') {
        const object = evalExpression(node.left.object, scope, state);
        const property = node.left.computed ? evalExpression(node.left.property, scope, state) : node.left.property.name;
        const current = safeGet(object, property, state);
        const next = node.operator === '=' ? value : applyBinary(node.operator.slice(0, -1), current, value);
        safeSet(object, property, next);
        return next;
      }
      throw new Error('Unsupported JavaScript assignment target.');
    }
    case 'UpdateExpression': {
      let oldValue: number;
      let write: (value: number) => void;
      if (node.argument.type === 'Identifier') {
        oldValue = Number(scope.get(node.argument.name));
        write = (value) => scope.assign(node.argument.name, value);
      } else if (node.argument.type === 'MemberExpression') {
        const object = evalExpression(node.argument.object, scope, state);
        const property = node.argument.computed ? evalExpression(node.argument.property, scope, state) : node.argument.property.name;
        oldValue = Number(safeGet(object, property, state));
        write = (value) => safeSet(object, property, value);
      } else throw new Error('Unsupported update target.');
      const next = oldValue + (node.operator === '++' ? 1 : -1);
      write(next);
      return node.prefix ? next : oldValue;
    }
    case 'TemplateLiteral': {
      let out = '';
      for (let index = 0; index < node.quasis.length; index++) {
        out += node.quasis[index].value.cooked ?? '';
        if (node.expressions[index]) out += String(evalExpression(node.expressions[index], scope, state));
      }
      return out;
    }
    case 'ChainExpression': return evalExpression(node.expression, scope, state);
    case 'AwaitExpression': throw new Error('Async expressions are not supported in frame evaluation.');
    case 'NewExpression': throw new Error('The new operator is disabled in expressions.');
    case 'TaggedTemplateExpression': throw new Error('Tagged templates are not supported.');
    default: throw new Error('Unsupported JavaScript expression syntax: ' + node.type);
  }
}

function evalStatement(node: Node, scope: Scope, state: RuntimeState, captureLast = true): Completion {
  tick(state);
  switch (node.type) {
    case 'BlockStatement': {
      const local = new Scope(scope);
      let last: RuntimeValue;
      for (const statement of node.body) {
        const result = evalStatement(statement, local, state, captureLast);
        if (result.type !== 'normal') return result;
        last = result.value;
      }
      return { type: 'normal', value: last };
    }
    case 'ExpressionStatement': return { type: 'normal', value: evalExpression(node.expression, scope, state) };
    case 'EmptyStatement': return { type: 'normal', value: undefined };
    case 'VariableDeclaration':
      for (const declaration of node.declarations) destructure(declaration.id, declaration.init ? evalExpression(declaration.init, scope, state) : undefined, scope, state);
      return { type: 'normal', value: undefined };
    case 'ReturnStatement': return { type: 'return', value: node.argument ? evalExpression(node.argument, scope, state) : undefined };
    case 'IfStatement': {
      const branch = evalExpression(node.test, scope, state) ? node.consequent : node.alternate;
      return branch ? evalStatement(branch, scope, state, true) : { type: 'normal', value: undefined };
    }
    case 'FunctionDeclaration':
      if (node.id?.name) scope.define(node.id.name, makeInterpretedFunction(node, scope, state));
      return { type: 'normal', value: undefined };
    case 'ForStatement': {
      const loopScope = new Scope(scope);
      if (node.init) {
        if (node.init.type === 'VariableDeclaration') evalStatement(node.init, loopScope, state);
        else evalExpression(node.init, loopScope, state);
      }
      let last: RuntimeValue;
      for (let index = 0; index < 2000; index++) {
        tick(state);
        if (node.test && !evalExpression(node.test, loopScope, state)) break;
        const result = evalStatement(node.body, loopScope, state, true);
        if (result.type === 'return') return result;
        if (result.type === 'break') break;
        last = result.value;
        if (node.update) evalExpression(node.update, loopScope, state);
      }
      return { type: 'normal', value: last };
    }
    case 'WhileStatement':
    case 'DoWhileStatement': {
      let last: RuntimeValue;
      for (let index = 0; index < 2000; index++) {
        tick(state);
        if (node.type === 'WhileStatement' && !evalExpression(node.test, scope, state)) break;
        const result = evalStatement(node.body, scope, state, true);
        if (result.type === 'return') return result;
        if (result.type === 'break') break;
        last = result.value;
        if (node.type === 'DoWhileStatement' && !evalExpression(node.test, scope, state)) break;
      }
      return { type: 'normal', value: last };
    }
    case 'ForOfStatement':
    case 'ForInStatement': {
      const right = evalExpression(node.right, scope, state);
      const items = node.type === 'ForInStatement'
        ? Object.keys(right ?? {})
        : Array.from(right ?? []);
      let last: RuntimeValue;
      for (let index = 0; index < Math.min(items.length, 2000); index++) {
        tick(state);
        const iteration = new Scope(scope);
        const binding = node.left.type === 'VariableDeclaration' ? node.left.declarations[0].id : node.left;
        destructure(binding, items[index], iteration, state);
        const result = evalStatement(node.body, iteration, state, true);
        if (result.type === 'return') return result;
        if (result.type === 'break') break;
        last = result.value;
      }
      return { type: 'normal', value: last };
    }
    case 'BreakStatement': return { type: 'break' };
    case 'ContinueStatement': return { type: 'continue' };
    case 'ThrowStatement': throw evalExpression(node.argument, scope, state);
    case 'SwitchStatement': {
      const discriminant = evalExpression(node.discriminant, scope, state);
      let active = false, last: RuntimeValue;
      for (const branch of node.cases) {
        if (!active && (branch.test === null || evalExpression(branch.test, scope, state) === discriminant)) active = true;
        if (active) for (const statement of branch.consequent) {
          const result = evalStatement(statement, scope, state, true);
          if (result.type === 'break') return { type: 'normal', value: last };
          if (result.type === 'return') return result;
          last = result.value;
        }
      }
      return { type: 'normal', value: last };
    }
    default: throw new Error('Unsupported JavaScript statement syntax: ' + node.type);
  }
}

function createExpressionScope(ctx: ExpressionContext, state: RuntimeState): Scope {
  const scope = new Scope();
  const clip = ctx.clip;
  const keys = [...(ctx.keyframes ?? [])].sort((a, b) => a.time - b.time);
  const clipStart = clip?.start ?? (ctx.time - ctx.localTime);
  const frameDuration = 1 / Math.max(1, ctx.composition?.fps ?? 30);
  const sample = (time: number) => {
    const result = ctx.sampleValueAtTime?.(time);
    return typeof result === 'number' && Number.isFinite(result) ? result : ctx.value;
  };
  const key = (index: number) => {
    const item = keys[index - 1];
    return item ? Object.freeze({ index, time: clipStart + item.time, value: item.value }) : undefined;
  };
  const nearestKey = (time: number) => {
    if (!keys.length) return undefined;
    let best = 0, distance = Infinity;
    keys.forEach((item, index) => {
      const next = Math.abs((clipStart + item.time) - time);
      if (next < distance) { distance = next; best = index; }
    });
    return key(best + 1);
  };
  const velocityAtTime = (time: number) => {
    const delta = Math.max(0.0001, frameDuration / 10);
    return (sample(time + delta) - sample(time - delta)) / (2 * delta);
  };
  const loopValue = (direction: 'in' | 'out', type = 'cycle', requestedKeys = 0) => {
    if (keys.length < 2) {
      // Legacy Kinetix loopOut(seconds) compatibility when no AE key array is present.
      const cycle = Number(type);
      if (Number.isFinite(cycle) && cycle > 0) {
        const phase = (state.currentLocalTime % cycle) / cycle;
        const triangle = phase < 0.5 ? phase * 2 : 2 - phase * 2;
        return ctx.value * (0.75 + 0.5 * triangle);
      }
      return ctx.value;
    }
    const firstIndex = requestedKeys > 0 ? Math.max(0, keys.length - Math.floor(requestedKeys)) : 0;
    const selected = direction === 'out' ? keys.slice(firstIndex) : keys.slice(0, Math.max(2, Math.floor(requestedKeys) || keys.length));
    if (selected.length < 2) return ctx.value;
    const first = selected[0], last = selected[selected.length - 1];
    const startTime = clipStart + first.time, endTime = clipStart + last.time;
    const span = endTime - startTime;
    if (span <= 0.000001) return ctx.value;
    const elapsed = direction === 'out' ? state.currentTime - endTime : startTime - state.currentTime;
    if (elapsed <= 0) return sample(state.currentTime);
    if (type === 'continue') {
      const a = direction === 'out' ? selected[selected.length - 2] : selected[0];
      const b = direction === 'out' ? selected[selected.length - 1] : selected[1];
      const slope = (b.value - a.value) / Math.max(0.000001, b.time - a.time);
      return direction === 'out' ? last.value + slope * elapsed : first.value - slope * elapsed;
    }
    const cycles = Math.floor(elapsed / span);
    const phase = elapsed % span;
    const reverse = type === 'pingpong' || type === 'pingPong' || type === 'ping-pong';
    const sampleTime = direction === 'out'
      ? (reverse && cycles % 2 === 1 ? endTime - phase : startTime + phase)
      : (reverse && cycles % 2 === 1 ? startTime + phase : endTime - phase);
    const value = sample(sampleTime);
    if (type === 'offset') {
      const delta = last.value - first.value;
      return direction === 'out' ? value + (cycles + 1) * delta : value - (cycles + 1) * delta;
    }
    return value;
  };
  const propertyProxy = () => ({
    value: ctx.value,
    numKeys: keys.length,
    key: markFunction((index: number) => key(index), state),
    nearestKey: markFunction((time: number) => nearestKey(time), state),
    valueAtTime: markFunction((time: number) => sample(time), state),
    velocityAtTime: markFunction((time: number) => velocityAtTime(time), state),
    speedAtTime: markFunction((time: number) => Math.abs(velocityAtTime(time)), state),
  });

  const transformForClip = (layer: ExpressionClipContext, time: number) => {
    const get = (prop: string) => ctx.sampleLayerProperty?.(layer.id, prop, time)
      ?? Number((layer.transform as unknown as Record<string, number | undefined>)?.[prop] ?? (prop === 'scaleX' || prop === 'scaleY' || prop === 'scaleZ' ? layer.transform?.scale ?? 100 : 0));
    const position = [get('x'), get('y'), get('z')];
    const scale = [get('scaleX'), get('scaleY'), get('scaleZ')];
    const anchor = [get('anchorX'), get('anchorY'), 0];
    const decorateScalar = (value: number, prop: string) => Object.assign(new Number(value), {
      value,
      valueAtTime: markFunction((t: number) => ctx.sampleLayerProperty?.(layer.id, prop, t) ?? get(prop), state),
      velocityAtTime: markFunction((t: number) => {
        const delta = frameDuration / 10;
        return ((ctx.sampleLayerProperty?.(layer.id, prop, t + delta) ?? get(prop)) -
          (ctx.sampleLayerProperty?.(layer.id, prop, t - delta) ?? get(prop))) / (2 * delta);
      }, state),
      speedAtTime: markFunction((t: number) => {
        const delta = frameDuration / 10;
        return Math.abs(((ctx.sampleLayerProperty?.(layer.id, prop, t + delta) ?? get(prop)) -
          (ctx.sampleLayerProperty?.(layer.id, prop, t - delta) ?? get(prop))) / (2 * delta));
      }, state),
    });
    const decorateVector = (value: number[], properties: string[]) => Object.assign(value, {
      value,
      valueAtTime: markFunction((t: number) => properties.map((prop, index) =>
        ctx.sampleLayerProperty?.(layer.id, prop, t) ?? value[index]), state),
      velocityAtTime: markFunction((t: number) => properties.map((prop, index) => {
        const delta = frameDuration / 10;
        return ((ctx.sampleLayerProperty?.(layer.id, prop, t + delta) ?? value[index]) -
          (ctx.sampleLayerProperty?.(layer.id, prop, t - delta) ?? value[index])) / (2 * delta);
      }), state),
    });
    decorateVector(position, ['x','y','z']);
    decorateVector(scale, ['scaleX','scaleY','scaleZ']);
    decorateVector(anchor, ['anchorX','anchorY','anchorY']);
    return Object.freeze({
      position, scale, anchorPoint: anchor,
      rotation: decorateScalar(get('rotation'), 'rotation'),
      xRotation: decorateScalar(get('rotationX'), 'rotationX'),
      yRotation: decorateScalar(get('rotationY'), 'rotationY'),
      opacity: decorateScalar(get('opacity'), 'opacity'),
    });
  };
  const layerProxy = (layer: ExpressionClipContext | undefined, time: number, visited = new Set<string>()): RuntimeValue => {
    if (!layer || visited.has(layer.id)) return undefined;
    const nextVisited = new Set(visited);
    nextVisited.add(layer.id);
    const transform = transformForClip(layer, time);
    const parent = layer.parentId ? ctx.allClips?.find((candidate) => candidate.id === layer.parentId) : undefined;
    const width = layer.shapeProps?.width ?? layer.solidProps?.width ?? Math.max(120, (layer.textProps?.text?.length ?? 8) * (layer.textProps?.fontSize ?? 48) * 0.65);
    const height = layer.shapeProps?.height ?? layer.solidProps?.height ?? Math.max(48, (layer.textProps?.fontSize ?? 48) * 1.45);
    const toWorld = (point: number[]) => ctx.toWorld?.(layer.id, point, time) ?? point;
    const fromWorld = (point: number[]) => ctx.fromWorld?.(layer.id, point, time) ?? point;
    const toComp = (point: number[]) => ctx.toComp?.(layer.id, point, time) ?? point;
    const fromComp = (point: number[]) => ctx.fromComp?.(layer.id, point, time) ?? point;
    return Object.freeze({
      name: layer.name,
      id: layer.id,
      index: Math.max(1, (ctx.allClips?.findIndex((item) => item.id === layer.id) ?? 0) + 1),
      inPoint: layer.start,
      outPoint: layer.start + layer.duration,
      startTime: layer.start,
      duration: layer.duration,
      hasParent: Boolean(parent),
      parent: parent ? layerProxy(parent, time, nextVisited) : null,
      transform,
      toWorld: markFunction(toWorld, state),
      fromWorld: markFunction(fromWorld, state),
      toComp: markFunction(toComp, state),
      fromComp: markFunction(fromComp, state),
      sourceRectAtTime: markFunction(() => Object.freeze({ top: -height / 2, left: -width / 2, width, height, right: width / 2, bottom: height / 2 }), state),
      effect: markFunction((effectRef: number | string) => {
        const effects = layer.effects ?? [];
        const found = typeof effectRef === 'number'
          ? effects[Math.max(0, Math.floor(effectRef) - 1)]
          : effects.find((item) => item.name.toLowerCase() === String(effectRef).toLowerCase() ||
              item.type.toLowerCase() === String(effectRef).toLowerCase() ||
              item.id === String(effectRef));
        if (!found) return undefined;
        const parameterKeys = Object.keys(found.params ?? {});
        const parameterValue = (parameterRef: number | string) => {
          const parameter = typeof parameterRef === 'number'
            ? parameterKeys[Math.max(0, Math.floor(parameterRef) - 1)]
            : parameterKeys.find((key) => key.toLowerCase() === String(parameterRef).toLowerCase());
          if (!parameter) return undefined;
          const base = Number(found.params[parameter] ?? 0);
          const value = ctx.sampleEffectProperty?.(layer.id, found.id, parameter, time) ?? base;
          const wrapped = new Number(value);
          Object.assign(wrapped, {
            value,
            valueAtTime: markFunction((sampleTime: number) =>
              ctx.sampleEffectProperty?.(layer.id, found.id, parameter, sampleTime) ?? base, state),
            velocityAtTime: markFunction((sampleTime: number) => {
              const delta = frameDuration / 10;
              const before = ctx.sampleEffectProperty?.(layer.id, found.id, parameter, sampleTime - delta) ?? base;
              const after = ctx.sampleEffectProperty?.(layer.id, found.id, parameter, sampleTime + delta) ?? base;
              return (after - before) / (2 * delta);
            }, state),
          });
          return wrapped;
        };
        const group = markFunction((parameterRef: number | string) => parameterValue(parameterRef), state) as RuntimeFunction & Record<string, RuntimeValue>;
        Object.assign(group, {
          // Function.name is a non-writable JavaScript intrinsic; keep the AE effect label separate.
          effectName: found.name,
          id: found.id,
          enabled: found.enabled,
          numProperties: parameterKeys.length,
          param: markFunction((index: number) => parameterValue(index), state),
        });
        return group;
      }, state),
    });
  };
  const thisLayer = layerProxy(clip, ctx.time);
  const thisComp = Object.freeze({
    width: ctx.composition?.width ?? 1920,
    height: ctx.composition?.height ?? 1080,
    duration: ctx.composition?.duration ?? ctx.duration,
    frameRate: ctx.composition?.fps ?? 30,
    frameDuration,
    displayStartTime: 0,
    layer: markFunction((layerRef: number | string) => {
      const layers = ctx.allClips ?? [];
      const layer = typeof layerRef === 'number'
        ? layers[Math.max(0, Math.floor(layerRef) - 1)]
        : layers.find((item) => item.name === layerRef || item.id === layerRef);
      return layerProxy(layer, ctx.time);
    }, state),
  });
  const random = (minimum = 0, maximum = 1) => {
    state.randomSeed = (state.randomSeed * 1664525 + 1013904223) >>> 0;
    const unit = state.randomSeed / 0x100000000;
    if (Array.isArray(minimum) && Array.isArray(maximum)) {
      return minimum.map((value: number, index: number) => value + ((maximum[index] ?? value) - value) * unit);
    }
    return Number(minimum) + (Number(maximum) - Number(minimum)) * unit;
  };
  const wiggle = (frequency = 2, amplitude = 10, octaves = 1, ampMult = 0.5, seed = state.randomSeed) => {
    const f = Math.max(0.0001, Number(frequency) || 2);
    let total = 0, totalWeight = 0, weight = 1;
    const octaveCount = Math.max(1, Math.min(8, Math.floor(Number(octaves) || 1)));
    for (let index = 0; index < octaveCount; index++) {
      const t = state.currentTime * f * (2 ** index) + Number(seed) * 0.013;
      total += smoothNoise1D(t) * weight;
      totalWeight += weight;
      weight *= Number(ampMult);
    }
    let noise = total / Math.max(0.0001, totalWeight);
    // Avoid zero/invalid samples at key frame or noise lattice boundaries.
    if (!Number.isFinite(noise)) noise = 0;
    if (Math.abs(noise) < 0.01) {
      const phase = (state.currentTime + 0.12345) * f + Number(seed) * 0.0013 + (ctx.seedOffset ?? 0) * 0.017;
      const fallback = Math.sin(phase * 1.61803398875 + 0.731);
      noise = Math.abs(fallback) < 0.01 ? 0.1732050807 : Math.sign(fallback) * 0.1;
    }
    if (typeof ctx.value !== 'number') return noise * Number(amplitude);
    return state.legacyWiggleOffset
      ? noise * Number(amplitude)
      : ctx.value + noise * Number(amplitude);
  };
  const lerp = (t: number, tMin: number, tMax: number, v1: RuntimeValue, v2: RuntimeValue, easing = 'linear') => {
    const span = tMax - tMin;
    const u = clampNumber(span === 0 ? 0 : (t - tMin) / span, 0, 1);
    let eased = u;
    if (easing === 'ease') eased = u * u * (3 - 2 * u);
    if (easing === 'easeIn') eased = u * u;
    if (easing === 'easeOut') eased = 1 - (1 - u) * (1 - u);
    if (Array.isArray(v1) && Array.isArray(v2)) return v1.map((value, index) => value + (v2[index] - value) * eased);
    return Number(v1) + (Number(v2) - Number(v1)) * eased;
  };
  const safeMath: Record<string, RuntimeValue> = Object.create(null);
  for (const name of Object.getOwnPropertyNames(Math)) {
    if (name === 'random') continue;
    const value = (Math as any)[name];
    safeMath[name] = typeof value === 'function' ? markFunction(value.bind(Math), state) : value;
  }
  safeMath.random = markFunction(() => random(0, 1), state);
  Object.freeze(safeMath);

  const builtins: Record<string, RuntimeValue> = {
    time: state.currentTime,
    localTime: state.currentLocalTime,
    duration: ctx.duration,
    value: ctx.value,
    source: ctx.source ?? ctx.value,
    inPoint: clip?.start ?? 0,
    outPoint: (clip?.start ?? 0) + (clip?.duration ?? ctx.duration),
    thisComp,
    thisLayer,
    thisProperty: Object.freeze(propertyProxy()),
    Math: safeMath,
    NaN, Infinity, undefined, null: null,
    Number: markFunction((value: any) => Number(value), state),
    String: markFunction((value: any) => String(value), state),
    Boolean: markFunction((value: any) => Boolean(value), state),
    isNaN: markFunction((value: any) => Number.isNaN(Number(value)), state),
    isFinite: markFunction((value: any) => Number.isFinite(Number(value)), state),
    parseInt: markFunction((value: any, radix?: number) => Number.parseInt(String(value), radix), state),
    parseFloat: markFunction((value: any) => Number.parseFloat(String(value)), state),
    Array: markFunction((...values: any[]) => values, state),
    Object: Object.freeze({
      keys: markFunction((value: any) => Object.keys(value ?? {}), state),
      values: markFunction((value: any) => Object.values(value ?? {}), state),
      entries: markFunction((value: any) => Object.entries(value ?? {}), state),
      assign: markFunction((target: any, ...sources: any[]) => Object.assign(target, ...sources), state),
      fromEntries: markFunction((entries: any[]) => Object.fromEntries(entries), state),
      is: markFunction(Object.is, state),
      hasOwn: markFunction((value: any, key: string) => Object.prototype.hasOwnProperty.call(value, key), state),
    }),
    wiggle: markFunction(wiggle, state),
    random: markFunction(random, state),
    seedRandom: markFunction((seed: number, timeless = false) => {
      state.randomSeed = (Math.floor(Number(seed)) ^ (timeless ? 0 : Math.floor(state.currentTime * 1000)) ^ Math.floor(ctx.seedOffset ?? 0)) >>> 0;
    }, state),
    linear: markFunction((t: number, tMin: number, tMax: number, v1: any, v2: any) => lerp(t, tMin, tMax, v1, v2), state),
    ease: markFunction((t: number, tMin: number, tMax: number, v1: any, v2: any) => lerp(t, tMin, tMax, v1, v2, 'ease'), state),
    easeIn: markFunction((t: number, tMin: number, tMax: number, v1: any, v2: any) => lerp(t, tMin, tMax, v1, v2, 'easeIn'), state),
    easeOut: markFunction((t: number, tMin: number, tMax: number, v1: any, v2: any) => lerp(t, tMin, tMax, v1, v2, 'easeOut'), state),
    clamp: markFunction(clampNumber, state),
    degreesToRadians: markFunction((value: number) => value * Math.PI / 180, state),
    radiansToDegrees: markFunction((value: number) => value * 180 / Math.PI, state),
    framesToTime: markFunction((frames: number, fps = ctx.composition?.fps ?? 30) => frames / Math.max(1, fps), state),
    timeToFrames: markFunction((time = state.currentTime, fps = ctx.composition?.fps ?? 30) => time * Math.max(1, fps), state),
    posterizeTime: markFunction((fps: number) => {
      const rate = Math.max(0.001, Number(fps) || 1);
      state.currentTime = Math.floor(state.currentTime * rate) / rate;
      state.currentLocalTime = state.currentTime - clipStart;
      return state.currentTime;
    }, state),
    length: markFunction((a: any, b?: any) => Array.isArray(a)
      ? Math.hypot(...a)
      : b !== undefined ? Math.hypot(Number(a), Number(b)) : Math.abs(Number(a)), state),
    normalize: markFunction((values: number[]) => {
      const magnitude = Math.hypot(...values);
      return magnitude ? values.map((value) => value / magnitude) : values.map(() => 0);
    }, state),
    lookAt: markFunction((from: number[], to: number[]) => {
      const dx = to[0] - from[0], dy = to[1] - from[1], dz = (to[2] ?? 0) - (from[2] ?? 0);
      return [Math.atan2(dy, Math.hypot(dx, dz)) * 180 / Math.PI, Math.atan2(dx, dz) * 180 / Math.PI, 0];
    }, state),
    valueAtTime: markFunction((time: number) => sample(time), state),
    velocityAtTime: markFunction((time: number) => velocityAtTime(time), state),
    speedAtTime: markFunction((time: number) => Math.abs(velocityAtTime(time)), state),
    key: markFunction(key, state),
    nearestKey: markFunction(nearestKey, state),
    numKeys: keys.length,
    loopOut: markFunction((type = 'cycle', num = 0) => loopValue('out', String(type), Number(num)), state),
    loopIn: markFunction((type = 'cycle', num = 0) => loopValue('in', String(type), Number(num)), state),
  };
  Object.entries(builtins).forEach(([name, value]) => scope.define(name, value));
  scope.define('__this', thisLayer);
  return scope;
}

/**
 * Safe After Effects-style JavaScript expression runtime.
 * Parses with Acorn and interprets the supported ECMAScript AST; user code never runs through eval/new Function.
 * Supports JS declarations, conditionals, loops, functions, arrays/objects, operators, and common AE layer/key APIs.
 */
export function evaluateExpression(expr: string | undefined, ctx: ExpressionContext): number {
  if (!expr || !expr.trim()) return ctx.value;
  try {
    const ast = parse('function __kinetix_expression__(){\n' + expr + '\n}', {
      ecmaVersion: 'latest',
      sourceType: 'script',
      allowReturnOutsideFunction: false,
    }) as unknown as Node;
    const body = ast.body?.[0]?.body?.body as Node[] | undefined;
    if (!body) return ctx.value;
    const seed = Math.floor((ctx.seedOffset ?? 0) * 1000) ^ Math.floor(ctx.time * 1000);
    const state: RuntimeState = {
      steps: 0,
      currentTime: ctx.time,
      currentLocalTime: ctx.localTime,
      randomSeed: seed >>> 0,
      context: ctx,
      safeFunctions: new WeakSet<Function>(),
      legacyWiggleOffset: /(?:\bvalue\s*\+\s*wiggle\s*\(|\bwiggle\s*\([^)]*\)\s*\+\s*value\b)/.test(expr),
    };
    const scope = createExpressionScope(ctx, state);
    const completion = evalStatement({ type: 'BlockStatement', body }, scope, state, true);
    const result = completion.type === 'return' ? completion.value : completion.value;
    return typeof result === 'number' && Number.isFinite(result) ? result : ctx.value;
  } catch (error) {
    ctx.onError?.(error);
    return ctx.value;
  }
}

function isSafeExpressionAst(node: Node): boolean {
  if (!node || typeof node !== 'object') return true;
  if (node.type === 'Identifier' && isForbiddenProperty(node.name)) return false;
  if (node.type === 'MemberExpression') {
    const property = node.computed
      ? (node.property?.type === 'Literal' ? String(node.property.value) : undefined)
      : node.property?.name;
    if (property && isForbiddenProperty(property)) return false;
  }
  if (['NewExpression', 'AwaitExpression', 'TaggedTemplateExpression', 'ImportExpression', 'Super'].includes(node.type)) {
    return false;
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === 'start' || key === 'end' || key === 'loc') continue;
    if (Array.isArray(value)) {
      if (value.some((child) => child && typeof child === 'object' && !isSafeExpressionAst(child))) return false;
    } else if (value && typeof value === 'object' && !isSafeExpressionAst(value)) {
      return false;
    }
  }
  return true;
}

export function validateExpressionSyntax(expr: string): boolean {
  if (!expr.trim()) return true;
  try {
    const ast = parse('function __kinetix_expression__(){\n' + expr + '\n}', {
      ecmaVersion: 'latest',
      sourceType: 'script',
      allowReturnOutsideFunction: false,
    }) as unknown as Node;
    return isSafeExpressionAst(ast);
  } catch {
    return false;
  }
}

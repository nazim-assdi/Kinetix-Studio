import type { TimelineClip } from '../types/editor';
import { parse } from 'acorn';
import { createTextDocument } from './textDocument';

type RuntimeFunction = (...args: any[]) => any;
type RuntimeValue = any;
type Node = any;

export interface ExpressionKeyframe {
  id?: string;
  time: number;
  value: number;
  easing?: string;
}

export type ExpressionClipContext = Pick<
  TimelineClip,
  'id' | 'name' | 'kind' | 'start' | 'duration' | 'parentId' | 'transform' | 'src' | 'sourceInfo' |
  'controllerSliders' | 'textProps' | 'solidProps' | 'shapeProps' | 'effects'
>;

export interface ExpressionRuntimeHost {
  getSourceInfo?: (clipId: string) => import('../types/editor').SourceInfo | undefined;
  getActiveCameraId?: (time: number) => string | undefined;
  sampleImage?: (clipId: string, point: number[], radius: number[], postEffect: boolean, time: number) => number[];
  sampleImageAsync?: (clipId: string, point: number[], radius: number[], postEffect: boolean, time: number) => Promise<number[]>;
  /** Samples the rendered layer surface after masks, its effect stack, camera projection and supported lighting. */
  sampleRenderedLayerImage?: (clipId: string, point: number[], radius: number[], postEffect: boolean, time: number) => number[];
  /** Async counterpart which can await image/video decode and seeks before rendering a sample frame. */
  sampleRenderedLayerImageAsync?: (clipId: string, point: number[], radius: number[], postEffect: boolean, time: number) => Promise<number[]>;
  /** Renderer-backed sampling of animated layer transform properties. */
  sampleLayerProperty?: (clipId: string, property: string, time: number) => number | undefined;
  /** Renderer-backed sampling of keyed effect parameters. */
  sampleEffectProperty?: (clipId: string, effectId: string, parameter: string, time: number) => number | undefined;
  sampleNestedEffectProperty?: (clipId: string, effectId: string, propertyId: string, time: number) => number | undefined;
  toComp?: (clipId: string, point: number[], time: number, worldMatrix: number[]) => number[];
  fromComp?: (clipId: string, point: number[], time: number, worldMatrix: number[]) => number[];
  toCompVec?: (clipId: string, vector: number[], time: number, worldMatrix: number[]) => number[];
  fromCompVec?: (clipId: string, vector: number[], time: number, worldMatrix: number[]) => number[];
}

export interface ExpressionContext {
  time: number;
  localTime: number;
  duration: number;
  value: any;
  source?: number;
  seedOffset?: number;
  property?: string;
  clip?: ExpressionClipContext;
  textDocument?: import('../types/editor').TextDocument;
  host?: ExpressionRuntimeHost;
  activeCameraId?: string;
  markers?: { time: number; comment?: string; chapter?: string }[];
  allClips?: ExpressionClipContext[];
  keyframes?: ExpressionKeyframe[];
  composition?: { name?: string; width: number; height: number; duration: number; fps: number };
  /** Samples the current property's pre-expression animated value. */
  sampleValueAtTime?: (time: number) => number;
  /** Samples another layer's property without evaluating an unsafe dependency cycle. */
  sampleLayerProperty?: (clipId: string, property: string, time: number) => number | undefined;
  sampleEffectProperty?: (clipId: string, effectId: string, parameter: string, time: number) => number | undefined;
  sampleNestedEffectProperty?: (clipId: string, effectId: string, propertyId: string, time: number) => number | undefined;
  toWorld?: (clipId: string, point: number[], time: number) => number[];
  fromWorld?: (clipId: string, point: number[], time: number) => number[];
  toWorldVec?: (clipId: string, vector: number[], time: number) => number[];
  fromWorldVec?: (clipId: string, vector: number[], time: number) => number[];
  toComp?: (clipId: string, point: number[], time: number, worldMatrix?: number[]) => number[];
  fromComp?: (clipId: string, point: number[], time: number, worldMatrix?: number[]) => number[];
  toCompVec?: (clipId: string, vector: number[], time: number, worldMatrix?: number[]) => number[];
  fromCompVec?: (clipId: string, vector: number[], time: number, worldMatrix?: number[]) => number[];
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

function createExpressionPropertyGroup(
  group: import('../types/editor').EffectPropertyGroup,
  state: RuntimeState,
  sampleProperty?: (property: import('../types/editor').EffectProperty, time: number) => number | undefined
): RuntimeFunction & Record<string, RuntimeValue> {
  type Child =
    | { kind: 'property'; item: import('../types/editor').EffectProperty }
    | { kind: 'group'; item: import('../types/editor').EffectPropertyGroup };
  const children: Child[] = [
    ...(group.properties ?? []).map((item): Child => ({ kind: 'property', item })),
    ...(group.groups ?? []).map((item): Child => ({ kind: 'group', item })),
  ];
  const find = (reference: number | string) => typeof reference === 'number'
    ? children[Math.max(0, Math.floor(reference) - 1)]
    : children.find((child) => child.item.name.toLowerCase() === String(reference).toLowerCase() ||
        child.item.matchName?.toLowerCase() === String(reference).toLowerCase() || child.item.id === String(reference));
  const wrapProperty = (property: import('../types/editor').EffectProperty): RuntimeValue => {
    const current = typeof property.value === 'number'
      ? sampleProperty?.(property, state.currentTime) ?? property.value
      : property.value;
    if (typeof current === 'number') {
      const sampleAt = (time: number) => sampleProperty?.(property, time) ?? Number(property.value);
      const result = new Number(current);
      Object.assign(result, {
        value: current,
        name: property.name,
        matchName: property.matchName,
        enabled: property.enabled ?? true,
        valueAtTime: markFunction((time: number) => sampleAt(time), state),
        velocityAtTime: markFunction((time: number) => {
          const delta = Math.max(0.0001, 1 / 300);
          return (sampleAt(time + delta) - sampleAt(time - delta)) / (2 * delta);
        }, state),
        speedAtTime: markFunction((time: number) => Math.abs((sampleAt(time + 1 / 300) - sampleAt(time - 1 / 300)) * 150), state),
      });
      return result;
    }
    return Object.freeze({ ...property, value: current });
  };
  const wrap = (child: Child): RuntimeValue =>
    child.kind === 'group' ? createExpressionPropertyGroup(child.item, state, sampleProperty) : wrapProperty(child.item);
  const callable = markFunction((reference: number | string) => {
    const child = find(reference);
    return child ? wrap(child) : undefined;
  }, state) as RuntimeFunction & Record<string, RuntimeValue>;
  Object.assign(callable, {
    groupName: group.name,
    matchName: group.matchName ?? group.name,
    enabled: group.enabled ?? true,
    numProperties: children.length,
    property: markFunction((reference: number | string) => callable(reference), state),
  });
  return callable;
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

  const sampleHostLayerProperty = (clipId: string, property: string, sampleTime: number) =>
    ctx.sampleLayerProperty?.(clipId, property, sampleTime) ??
    ctx.host?.sampleLayerProperty?.(clipId, property, sampleTime);
  const sampleHostEffectProperty = (clipId: string, effectId: string, parameter: string, sampleTime: number) =>
    ctx.sampleEffectProperty?.(clipId, effectId, parameter, sampleTime) ??
    ctx.host?.sampleEffectProperty?.(clipId, effectId, parameter, sampleTime);
  const sampleHostNestedEffectProperty = (clipId: string, effectId: string, propertyId: string, sampleTime: number) =>
    ctx.sampleNestedEffectProperty?.(clipId, effectId, propertyId, sampleTime) ??
    ctx.host?.sampleNestedEffectProperty?.(clipId, effectId, propertyId, sampleTime);

  const transformForClip = (layer: ExpressionClipContext, time: number) => {
    const get = (prop: string) => sampleHostLayerProperty(layer.id, prop, time)
      ?? Number((layer.transform as unknown as Record<string, number | undefined>)?.[prop] ?? (prop === 'scaleX' || prop === 'scaleY' || prop === 'scaleZ' ? layer.transform?.scale ?? 100 : 0));
    const position = [get('x'), get('y'), get('z')];
    const scale = [get('scaleX'), get('scaleY'), get('scaleZ')];
    const anchor = [get('anchorX'), get('anchorY'), 0];
    const decorateScalar = (value: number, prop: string) => Object.assign(new Number(value), {
      value,
      valueAtTime: markFunction((t: number) => sampleHostLayerProperty(layer.id, prop, t) ?? get(prop), state),
      velocityAtTime: markFunction((t: number) => {
        const delta = frameDuration / 10;
        return ((sampleHostLayerProperty(layer.id, prop, t + delta) ?? get(prop)) -
          (sampleHostLayerProperty(layer.id, prop, t - delta) ?? get(prop))) / (2 * delta);
      }, state),
      speedAtTime: markFunction((t: number) => {
        const delta = frameDuration / 10;
        return Math.abs(((sampleHostLayerProperty(layer.id, prop, t + delta) ?? get(prop)) -
          (sampleHostLayerProperty(layer.id, prop, t - delta) ?? get(prop))) / (2 * delta));
      }, state),
    });
    const decorateVector = (value: number[], properties: string[]) => Object.assign(value, {
      value,
      valueAtTime: markFunction((t: number) => properties.map((prop, index) =>
        sampleHostLayerProperty(layer.id, prop, t) ?? value[index]), state),
      velocityAtTime: markFunction((t: number) => properties.map((prop, index) => {
        const delta = frameDuration / 10;
        return ((sampleHostLayerProperty(layer.id, prop, t + delta) ?? value[index]) -
          (sampleHostLayerProperty(layer.id, prop, t - delta) ?? value[index])) / (2 * delta);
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
    const sourceInfo = ctx.host?.getSourceInfo?.(layer.id) ?? layer.sourceInfo ?? {
      name: layer.name, width: 0, height: 0, duration: layer.duration,
      frameRate: ctx.composition?.fps ?? 30, pixelAspect: 1, displayStartTime: 0,
      hasVideo: layer.kind === 'video' || layer.kind === 'image',
      hasAudio: layer.kind === 'video' || layer.kind === 'audio',
      sourceType: layer.kind === 'video' ? 'video' : layer.kind === 'image' ? 'still' : layer.kind === 'audio' ? 'audio' : layer.kind === 'text' ? 'text' : layer.kind === 'shape' ? 'shape' : 'generated',
    };
    const textDocument = ctx.textDocument ?? (layer.textProps ? createTextDocument(layer.textProps) : undefined);
    const sourceRect = (includeExtents = false) => {
      const width = sourceInfo.width || layer.shapeProps?.width || layer.solidProps?.width ||
        Math.max(120, (layer.textProps?.text?.length ?? 8) * (layer.textProps?.fontSize ?? 48) * 0.65);
      const height = sourceInfo.height || layer.shapeProps?.height || layer.solidProps?.height ||
        Math.max(48, (layer.textProps?.fontSize ?? 48) * 1.45);
      const expand = includeExtents ? (layer.textProps?.strokeWidth ?? 0) * 2 : 0;
      return Object.freeze({ top: -height / 2 - expand, left: -width / 2 - expand, width: width + expand * 2, height: height + expand * 2, right: width / 2 + expand, bottom: height / 2 + expand });
    };
    const footage = Object.freeze({
      name: sourceInfo.name || layer.name,
      frameDuration: 1 / Math.max(1, sourceInfo.frameRate || ctx.composition?.fps || 30),
      frameCount: Math.max(0, Math.round(sourceInfo.duration * Math.max(1, sourceInfo.frameRate || ctx.composition?.fps || 30))),
      time: state.currentTime,
      fileName: sourceInfo.fileName ?? sourceInfo.name ?? layer.name,
      width: sourceInfo.width,
      height: sourceInfo.height,
      duration: sourceInfo.duration,
      frameRate: sourceInfo.frameRate,
      pixelAspect: sourceInfo.pixelAspect,
      displayStartTime: sourceInfo.displayStartTime,
      hasVideo: sourceInfo.hasVideo,
      hasAudio: sourceInfo.hasAudio,
      sourceType: sourceInfo.sourceType,
      colorSpace: sourceInfo.colorSpace ?? 'sRGB',
      isStill: sourceInfo.sourceType === 'still',
      isMissing: !layer.src && sourceInfo.sourceType !== 'generated',
    });
    const toWorld = (point: number[]) => ctx.toWorld?.(layer.id, point, time) ?? point;
    const fromWorld = (point: number[]) => ctx.fromWorld?.(layer.id, point, time) ?? point;
    const toWorldVec = (vector: number[]) => ctx.toWorldVec?.(layer.id, vector, time) ?? vector;
    const fromWorldVec = (vector: number[]) => ctx.fromWorldVec?.(layer.id, vector, time) ?? vector;
    const toComp = (point: number[]) => ctx.toComp?.(layer.id, point, time) ?? point;
    const fromComp = (point: number[]) => ctx.fromComp?.(layer.id, point, time) ?? point;
    const toCompVec = (vector: number[]) => ctx.host?.toCompVec?.(layer.id, vector, time, []) ?? vector;
    const fromCompVec = (vector: number[]) => ctx.host?.fromCompVec?.(layer.id, vector, time, []) ?? vector;
    const sampleImage = (point: number[], radius = [0.5, 0.5], postEffect = true, sampleTime = time) =>
      ctx.host?.sampleRenderedLayerImage?.(layer.id, point, radius, postEffect, sampleTime) ??
      ctx.host?.sampleImage?.(layer.id, point, radius, postEffect, sampleTime) ?? [0, 0, 0, 0];
    const sampleImageAsync = (point: number[], radius = [0.5, 0.5], postEffect = true, sampleTime = time) =>
      ctx.host?.sampleRenderedLayerImageAsync?.(layer.id, point, radius, postEffect, sampleTime) ??
      ctx.host?.sampleImageAsync?.(layer.id, point, radius, postEffect, sampleTime) ??
      Promise.resolve(sampleImage(point, radius, postEffect, sampleTime));
    const sourceTextDocument = textDocument ? Object.freeze({
      ...textDocument,
      /** AE-compatible character style lookup; indices are zero-based UTF-16 offsets. */
      getStyleAt: markFunction((index: number) => {
        const safeIndex = Math.max(0, Math.min(textDocument.text.length - 1, Math.floor(Number(index) || 0)));
        const range = textDocument.characterStyles.find((item) => safeIndex >= item.start && safeIndex < item.end);
        return Object.freeze({ ...(range?.style ?? {}) });
      }, state),
      /** AE-compatible paragraph style lookup; indices are zero-based UTF-16 offsets. */
      getParagraphStyleAt: markFunction((index: number) => {
        const safeIndex = Math.max(0, Math.min(textDocument.text.length - 1, Math.floor(Number(index) || 0)));
        const range = textDocument.paragraphStyles.find((item) => safeIndex >= item.start && safeIndex < item.end);
        return range ? Object.freeze({ ...range }) : undefined;
      }, state),
      toString: markFunction(() => textDocument.text, state),
      valueOf: markFunction(() => textDocument.text, state),
    }) : undefined;
    const textApi = textDocument && sourceTextDocument ? Object.freeze({
      sourceText: sourceTextDocument,
      /** Read-only TextDocument fields are mirrored on the text group for convenient expressions. */
      document: sourceTextDocument,
      animator: Object.freeze({ selector: Object.freeze({ amount: 100 }) }),
      characterRange: markFunction((start: number, length = 1) => {
        const from = Math.max(0, Math.min(textDocument.text.length, Math.floor(Number(start) || 0)));
        const count = Math.max(0, Math.min(textDocument.text.length - from, Math.floor(Number(length) || 0)));
        const style = textDocument.characterStyles.find((range) => from >= range.start && from < range.end)?.style ?? {};
        return Object.freeze({ start: from, length: count, ...style, text: textDocument.text.slice(from, from + count) });
      }, state),
      paragraphRange: markFunction((start: number, length = 1) => {
        const from = Math.max(0, Math.min(textDocument.text.length, Math.floor(Number(start) || 0)));
        const count = Math.max(0, Math.min(textDocument.text.length - from, Math.floor(Number(length) || 0)));
        const style = textDocument.paragraphStyles.find((range) => from >= range.start && from < range.end);
        return Object.freeze({ start: from, length: count, ...(style ?? {}) });
      }, state),
    }) : undefined;
    const markerApi = Object.freeze({
      numKeys: (ctx.markers ?? []).length,
      key: markFunction((index: number) => {
        const marker = ctx.markers?.[index - 1];
        return marker ? Object.freeze({ index, time: marker.time, comment: marker.comment ?? '', chapter: marker.chapter ?? '' }) : undefined;
      }, state),
      nearestKey: markFunction((sampleTime: number) => {
        const marker = [...(ctx.markers ?? [])].sort((a, b) => Math.abs(a.time - sampleTime) - Math.abs(b.time - sampleTime))[0];
        return marker ? Object.freeze({ time: marker.time, comment: marker.comment ?? '', chapter: marker.chapter ?? '' }) : undefined;
      }, state),
    });
    return Object.freeze({
      name: layer.name,
      id: layer.id,
      index: Math.max(1, (ctx.allClips?.findIndex((item) => item.id === layer.id) ?? 0) + 1),
      inPoint: layer.start,
      outPoint: layer.start + layer.duration,
      startTime: layer.start,
      duration: layer.duration,
      source: footage,
      footage,
      hasVideo: sourceInfo.hasVideo,
      hasAudio: sourceInfo.hasAudio,
      hasParent: Boolean(parent),
      hasVideoFrame: sourceInfo.hasVideo,
      marker: markerApi,
      text: textApi,
      parent: parent ? layerProxy(parent, time, nextVisited) : null,
      transform,
      toWorld: markFunction(toWorld, state),
      fromWorld: markFunction(fromWorld, state),
      toWorldVec: markFunction(toWorldVec, state),
      fromWorldVec: markFunction(fromWorldVec, state),
      toComp: markFunction(toComp, state),
      fromComp: markFunction(fromComp, state),
      toCompVec: markFunction(toCompVec, state),
      fromCompVec: markFunction(fromCompVec, state),
      sampleImage: markFunction(sampleImage, state),
      sampleImageAsync: markFunction(sampleImageAsync, state),
      sourceRectAtTime: markFunction((_sampleTime = time, includeExtents = false) => sourceRect(Boolean(includeExtents)), state),
      effect: markFunction((effectRef: number | string) => {
        const effects = layer.effects ?? [];
        const found = typeof effectRef === 'number'
          ? effects[Math.max(0, Math.floor(effectRef) - 1)]
          : effects.find((item) => item.name.toLowerCase() === String(effectRef).toLowerCase() ||
              item.type.toLowerCase() === String(effectRef).toLowerCase() ||
              item.id === String(effectRef));
        if (!found) return undefined;
        const parameterKeys = Object.keys(found.params ?? {});
        const nestedProperties = found.propertyGroups ?? [];
        const parameterValue = (parameterRef: number | string) => {
          const parameter = typeof parameterRef === 'number'
            ? parameterKeys[Math.max(0, Math.floor(parameterRef) - 1)]
            : parameterKeys.find((key) => key.toLowerCase() === String(parameterRef).toLowerCase());
          if (!parameter) {
            const childGroup = nestedProperties.find((group) => group.name.toLowerCase() === String(parameterRef).toLowerCase() || group.matchName?.toLowerCase() === String(parameterRef).toLowerCase());
            return childGroup ? createExpressionPropertyGroup(childGroup, state, (nestedProperty, sampleTime) =>
              sampleHostNestedEffectProperty(layer.id, found.id, nestedProperty.id, sampleTime)) : undefined;
          }
          const base = Number(found.params[parameter] ?? 0);
          const value = sampleHostEffectProperty(layer.id, found.id, parameter, time) ?? base;
          const wrapped = new Number(value);
          Object.assign(wrapped, {
            value,
            valueAtTime: markFunction((sampleTime: number) =>
              sampleHostEffectProperty(layer.id, found.id, parameter, sampleTime) ?? base, state),
            velocityAtTime: markFunction((sampleTime: number) => {
              const delta = frameDuration / 10;
              const before = sampleHostEffectProperty(layer.id, found.id, parameter, sampleTime - delta) ?? base;
              const after = sampleHostEffectProperty(layer.id, found.id, parameter, sampleTime + delta) ?? base;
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
          numProperties: parameterKeys.length + nestedProperties.length,
          property: markFunction((index: number | string) => parameterValue(index), state),
          param: markFunction((index: number) => parameterValue(index), state),
          group: markFunction((name: string) => parameterValue(name), state),
        });
        return group;
      }, state),
    });
  };
  const thisLayer = layerProxy(clip, ctx.time);
  const activeCameraClip = ctx.activeCameraId
    ? ctx.allClips?.find((candidate) => candidate.id === ctx.activeCameraId)
    : ctx.allClips?.find((candidate) => candidate.kind === 'camera' && state.currentTime >= candidate.start && state.currentTime <= candidate.start + candidate.duration);
  const thisComp = Object.freeze({
    name: ctx.composition?.name ?? 'Kinetix Comp',
    width: ctx.composition?.width ?? 1920,
    height: ctx.composition?.height ?? 1080,
    duration: ctx.composition?.duration ?? ctx.duration,
    frameRate: ctx.composition?.fps ?? 30,
    frameDuration,
    displayStartTime: 0,
    numLayers: (ctx.allClips ?? []).filter((candidate) => !['audio','light'].includes(candidate.kind)).length,
    activeCamera: activeCameraClip ? layerProxy(activeCameraClip, ctx.time) : null,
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
    comp: markFunction((name?: string) =>
      !name || name === (ctx.composition?.name ?? 'Kinetix Comp') ? thisComp : undefined, state),
    footage: markFunction((clipRef?: string | number) => {
      const layer = clipRef === undefined ? clip : typeof clipRef === 'number'
        ? (ctx.allClips ?? [])[Math.max(0, Math.floor(clipRef) - 1)]
        : (ctx.allClips ?? []).find((item) => item.id === clipRef || item.name === clipRef);
      if (!layer) return undefined;
      return ctx.host?.getSourceInfo?.(layer.id) ?? layer.sourceInfo;
    }, state),
    time: state.currentTime,
    localTime: state.currentLocalTime,
    duration: ctx.duration,
    value: ctx.value,
    source: ctx.source ?? (clip ? (ctx.host?.getSourceInfo?.(clip.id) ?? clip.sourceInfo ?? clip) : ctx.value),

    sampleImage: markFunction((point: number[], radius = [0.5, 0.5], postEffect = true) =>
      ctx.host?.sampleImage?.(clip?.id ?? '', point, radius, postEffect, state.currentTime) ?? [0, 0, 0, 0], state),
    sampleImageAsync: markFunction((point: number[], radius = [0.5, 0.5], postEffect = true) =>
      ctx.host?.sampleImageAsync?.(clip?.id ?? '', point, radius, postEffect, state.currentTime) ?? Promise.resolve([0, 0, 0, 0]), state),
    thisSource: clip ? (ctx.host?.getSourceInfo?.(clip.id) ?? clip.sourceInfo) : undefined,
    thisCompWidth: ctx.composition?.width ?? 1920,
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
    Promise: Object.freeze({
      resolve: markFunction((value: any) => Promise.resolve(value), state),
      all: markFunction((values: any[]) => Promise.all(values), state),
      race: markFunction((values: any[]) => Promise.race(values), state),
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
    smooth: markFunction((sampleTime: number, width = 5, samples = 5) => {
      const count = Math.max(2, Math.min(64, Math.floor(samples)));
      const span = Math.max(frameDuration, Number(width) || 5);
      let total = 0;
      for (let index = 0; index < count; index++) {
        const at = sampleTime - span / 2 + (span * index) / (count - 1);
        total += sample(at);
      }
      return total / count;
    }, state),
    createPath: markFunction((points: number[][], inTangents: number[][] = [], outTangents: number[][] = [], isClosed = false) =>
      Object.freeze({
        vertices: points.map((point) => [...point]),
        inTangents: inTangents.map((point) => [...point]),
        outTangents: outTangents.map((point) => [...point]),
        isClosed: Boolean(isClosed),
      }), state),
    createTextDocument: markFunction((text: string) => {
      if (!clip?.textProps) return { text: String(text ?? ''), fontFamily: 'Arial', fontSize: 48, fontWeight: 400, fillColor: '#FFFFFF', strokeColor: '#000000', strokeWidth: 0, tracking: 0, leading: 57.6, justification: 'left', baselineShift: 0, fauxBold: false, fauxItalic: false, applyFill: true, applyStroke: false, boxText: false, boxWidth: 0, boxHeight: 0, characterStyles: [], paragraphStyles: [] };
      return createTextDocument({ ...clip.textProps, text: String(text ?? '') });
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
function createRuntimeState(expr: string, ctx: ExpressionContext): RuntimeState {
  const seed = Math.floor((ctx.seedOffset ?? 0) * 1000) ^ Math.floor(ctx.time * 1000);
  return {
    steps: 0,
    currentTime: ctx.time,
    currentLocalTime: ctx.localTime,
    randomSeed: seed >>> 0,
    context: ctx,
    safeFunctions: new WeakSet<Function>(),
    legacyWiggleOffset: /(?:\bvalue\s*\+\s*wiggle\s*\(|\bwiggle\s*\([^)]*\)\s*\+\s*value\b)/.test(expr),
  };
}

/** Evaluates an expression whose result may be a number, string, array or TextDocument object. */
export function evaluateExpressionValue(expr: string | undefined, ctx: ExpressionContext): any {
  if (!expr || !expr.trim()) return ctx.value;
  try {
    const ast = parse('function __kinetix_expression__(){\n' + expr + '\n}', {
      ecmaVersion: 'latest',
      sourceType: 'script',
      allowReturnOutsideFunction: false,
    }) as unknown as Node;
    const body = ast.body?.[0]?.body?.body as Node[] | undefined;
    if (!body) return ctx.value;
    const state = createRuntimeState(expr, ctx);
    const scope = createExpressionScope(ctx, state);
    const completion = evalStatement({ type: 'BlockStatement', body }, scope, state, true);
    return completion.value === undefined ? ctx.value : completion.value;
  } catch (error) {
    ctx.onError?.(error);
    return ctx.value;
  }
}

/** Numeric transform-property adapter. Non-numeric expression results fall back to the animated value. */
export function evaluateExpression(expr: string | undefined, ctx: ExpressionContext): number {
  const result = evaluateExpressionValue(expr, ctx);
  return typeof result === 'number' && Number.isFinite(result)
    ? result
    : typeof ctx.value === 'number' ? ctx.value : 0;
}

async function bindPatternAsync(pattern: Node, value: RuntimeValue, scope: Scope, state: RuntimeState): Promise<void> {
  if (pattern.type === 'Identifier') { scope.define(pattern.name, value); return; }
  if (pattern.type === 'AssignmentPattern') {
    const next = value === undefined ? await evalExpressionAsync(pattern.right, scope, state) : value;
    return bindPatternAsync(pattern.left, next, scope, state);
  }
  if (pattern.type === 'ArrayPattern') {
    for (let index = 0; index < pattern.elements.length; index++) {
      if (pattern.elements[index]) await bindPatternAsync(pattern.elements[index], value?.[index], scope, state);
    }
    return;
  }
  if (pattern.type === 'ObjectPattern') {
    for (const item of pattern.properties) {
      if (item.type === 'RestElement') continue;
      const key = item.key?.name ?? item.key?.value;
      await bindPatternAsync(item.value, safeGet(value, key, state), scope, state);
    }
    return;
  }
  throw new Error('Unsupported async expression binding pattern.');
}

function makeAsyncInterpretedFunction(node: Node, closure: Scope, state: RuntimeState): RuntimeFunction {
  const fn = async (...args: RuntimeValue[]) => {
    tick(state);
    const scope = new Scope(closure);
    if (node.id?.name) scope.define(node.id.name, fn);
    for (let index = 0; index < (node.params ?? []).length; index++) {
      await bindPatternAsync(node.params[index], args[index], scope, state);
    }
    if (node.type === 'ArrowFunctionExpression' && node.body.type !== 'BlockStatement') {
      return evalExpressionAsync(node.body, scope, state);
    }
    const body = node.body.type === 'BlockStatement'
      ? node.body
      : { type: 'BlockStatement', body: [node.body] };
    const result = await evalStatementAsync(body, scope, state);
    return result.type === 'return' ? result.value : result.value;
  };
  return markFunction(fn, state);
}

/** Promise-aware version of the expression AST evaluator. It awaits only sandbox-approved callables. */
async function evalExpressionAsync(node: Node, scope: Scope, state: RuntimeState): Promise<RuntimeValue> {
  tick(state);
  if (!node) return undefined;
  switch (node.type) {
    case 'Literal': return node.value;
    case 'Identifier': return scope.get(node.name);
    case 'ThisExpression': return scope.get('__this');
    case 'ArrayExpression': {
      const values: RuntimeValue[] = [];
      for (const item of node.elements) {
        if (!item) { values.push(undefined); continue; }
        if (item.type === 'SpreadElement') values.push(...(await evalExpressionAsync(item.argument, scope, state) ?? []));
        else values.push(await evalExpressionAsync(item, scope, state));
      }
      return values;
    }
    case 'ObjectExpression': {
      const result: Record<string, RuntimeValue> = Object.create(null);
      for (const property of node.properties) {
        if (property.type === 'SpreadElement') {
          Object.assign(result, await evalExpressionAsync(property.argument, scope, state));
          continue;
        }
        const key = property.computed ? await evalExpressionAsync(property.key, scope, state) : (property.key.name ?? property.key.value);
        if (isForbiddenProperty(String(key))) throw new Error('Forbidden object property.');
        result[String(key)] = property.method || property.value.type === 'FunctionExpression'
          ? makeAsyncInterpretedFunction(property.value, scope, state)
          : await evalExpressionAsync(property.value, scope, state);
      }
      return result;
    }
    case 'UnaryExpression': {
      const value = await evalExpressionAsync(node.argument, scope, state);
      switch (node.operator) {
        case '!': return !value;
        case '+': return Number(value);
        case '-': return -Number(value);
        case '~': return ~Number(value);
        case 'typeof': return typeof value;
        case 'void': return undefined;
        default: throw new Error('Unsupported async unary operator.');
      }
    }
    case 'BinaryExpression': {
      const left = await evalExpressionAsync(node.left, scope, state);
      const right = await evalExpressionAsync(node.right, scope, state);
      return applyBinary(node.operator, left, right);
    }
    case 'LogicalExpression': {
      const left = await evalExpressionAsync(node.left, scope, state);
      if (node.operator === '&&') return left && await evalExpressionAsync(node.right, scope, state);
      if (node.operator === '||') return left || await evalExpressionAsync(node.right, scope, state);
      if (node.operator === '??') return left ?? await evalExpressionAsync(node.right, scope, state);
      throw new Error('Unsupported async logical operator.');
    }
    case 'ConditionalExpression':
      return await evalExpressionAsync(node.test, scope, state)
        ? evalExpressionAsync(node.consequent, scope, state)
        : evalExpressionAsync(node.alternate, scope, state);
    case 'MemberExpression':
      return safeGet(await evalExpressionAsync(node.object, scope, state), node.computed
        ? await evalExpressionAsync(node.property, scope, state)
        : node.property.name, state);
    case 'CallExpression': {
      let receiver: RuntimeValue = undefined;
      let callable: RuntimeValue;
      let property: RuntimeValue;
      if (node.callee.type === 'MemberExpression') {
        receiver = await evalExpressionAsync(node.callee.object, scope, state);
        property = node.callee.computed ? await evalExpressionAsync(node.callee.property, scope, state) : node.callee.property.name;
        callable = safeGet(receiver, property, state);
        const key = String(property);
        if (typeof receiver === 'string' && ['charAt','charCodeAt','concat','endsWith','includes','indexOf','lastIndexOf','match','replace','slice','split','startsWith','substring','toLowerCase','toUpperCase','trim','trimStart','trimEnd','padStart','padEnd'].includes(key)) {
          callable = markFunction((...args: any[]) => (String.prototype as any)[key].apply(receiver, args), state);
        } else if (Array.isArray(receiver) && ['at','concat','every','filter','find','findIndex','flat','flatMap','forEach','includes','indexOf','join','lastIndexOf','map','reduce','reduceRight','reverse','slice','some','sort'].includes(key)) {
          callable = markFunction((...args: any[]) => (Array.prototype as any)[key].apply(receiver, args), state);
        } else if (typeof receiver === 'number' && ['toFixed','toPrecision','toString'].includes(key)) {
          callable = markFunction((...args: any[]) => (Number.prototype as any)[key].apply(receiver, args), state);
        }
      } else {
        callable = await evalExpressionAsync(node.callee, scope, state);
      }
      if (typeof callable !== 'function' || !state.safeFunctions.has(callable)) {
        throw new Error('Calling this asynchronous JavaScript function is not allowed.');
      }
      const args: RuntimeValue[] = [];
      for (const argument of node.arguments) {
        if (argument.type === 'SpreadElement') args.push(...(await evalExpressionAsync(argument.argument, scope, state) ?? []));
        else args.push(await evalExpressionAsync(argument, scope, state));
      }
      return await callable.apply(receiver, args);
    }
    case 'ArrowFunctionExpression':
    case 'FunctionExpression':
      return makeAsyncInterpretedFunction(node, scope, state);
    case 'SequenceExpression': {
      let value: RuntimeValue;
      for (const item of node.expressions) value = await evalExpressionAsync(item, scope, state);
      return value;
    }
    case 'AssignmentExpression': {
      const value = await evalExpressionAsync(node.right, scope, state);
      if (node.left.type === 'Identifier') {
        const current = scope.get(node.left.name);
        const next = node.operator === '=' ? value : applyBinary(node.operator.slice(0, -1), current, value);
        scope.assign(node.left.name, next);
        return next;
      }
      if (node.left.type === 'MemberExpression') {
        const object = await evalExpressionAsync(node.left.object, scope, state);
        const property = node.left.computed ? await evalExpressionAsync(node.left.property, scope, state) : node.left.property.name;
        const current = safeGet(object, property, state);
        const next = node.operator === '=' ? value : applyBinary(node.operator.slice(0, -1), current, value);
        safeSet(object, property, next);
        return next;
      }
      throw new Error('Unsupported async assignment target.');
    }
    case 'UpdateExpression': {
      let oldValue: number;
      let write: (value: number) => void;
      if (node.argument.type === 'Identifier') {
        oldValue = Number(scope.get(node.argument.name));
        write = (value) => scope.assign(node.argument.name, value);
      } else if (node.argument.type === 'MemberExpression') {
        const object = await evalExpressionAsync(node.argument.object, scope, state);
        const property = node.argument.computed ? await evalExpressionAsync(node.argument.property, scope, state) : node.argument.property.name;
        oldValue = Number(safeGet(object, property, state));
        write = (value) => safeSet(object, property, value);
      } else throw new Error('Unsupported async update target.');
      const next = oldValue + (node.operator === '++' ? 1 : -1);
      write(next);
      return node.prefix ? next : oldValue;
    }
    case 'TemplateLiteral': {
      let out = '';
      for (let index = 0; index < node.quasis.length; index++) {
        out += node.quasis[index].value.cooked ?? '';
        if (node.expressions[index]) out += String(await evalExpressionAsync(node.expressions[index], scope, state));
      }
      return out;
    }
    case 'ChainExpression': return evalExpressionAsync(node.expression, scope, state);
    case 'AwaitExpression': return await evalExpressionAsync(node.argument, scope, state);
    case 'NewExpression': throw new Error('The new operator is disabled in the sandbox.');
    case 'TaggedTemplateExpression': throw new Error('Tagged templates are not supported.');
    default: throw new Error('Unsupported asynchronous expression syntax: ' + node.type);
  }
}

async function evalStatementAsync(node: Node, scope: Scope, state: RuntimeState): Promise<Completion> {
  tick(state);
  switch (node.type) {
    case 'BlockStatement': {
      const local = new Scope(scope);
      let last: RuntimeValue;
      for (const item of node.body) {
        const result = await evalStatementAsync(item, local, state);
        if (result.type !== 'normal') return result;
        last = result.value;
      }
      return { type: 'normal', value: last };
    }
    case 'ExpressionStatement': return { type: 'normal', value: await evalExpressionAsync(node.expression, scope, state) };
    case 'EmptyStatement': return { type: 'normal' };
    case 'VariableDeclaration':
      for (const declaration of node.declarations) {
        await bindPatternAsync(declaration.id, declaration.init ? await evalExpressionAsync(declaration.init, scope, state) : undefined, scope, state);
      }
      return { type: 'normal' };
    case 'ReturnStatement': return { type: 'return', value: node.argument ? await evalExpressionAsync(node.argument, scope, state) : undefined };
    case 'IfStatement': {
      const branch = await evalExpressionAsync(node.test, scope, state) ? node.consequent : node.alternate;
      return branch ? evalStatementAsync(branch, scope, state) : { type: 'normal' };
    }
    case 'FunctionDeclaration':
      if (node.id?.name) scope.define(node.id.name, makeAsyncInterpretedFunction(node, scope, state));
      return { type: 'normal' };
    case 'ForStatement': {
      const local = new Scope(scope);
      if (node.init) {
        if (node.init.type === 'VariableDeclaration') await evalStatementAsync(node.init, local, state);
        else await evalExpressionAsync(node.init, local, state);
      }
      let last: RuntimeValue;
      for (let index = 0; index < 2000; index++) {
        tick(state);
        if (node.test && !(await evalExpressionAsync(node.test, local, state))) break;
        const result = await evalStatementAsync(node.body, local, state);
        if (result.type === 'return') return result;
        if (result.type === 'break') break;
        last = result.value;
        if (result.type !== 'continue' && node.update) await evalExpressionAsync(node.update, local, state);
        else if (result.type === 'continue' && node.update) await evalExpressionAsync(node.update, local, state);
      }
      return { type: 'normal', value: last };
    }
    case 'WhileStatement':
    case 'DoWhileStatement': {
      let last: RuntimeValue;
      for (let index = 0; index < 2000; index++) {
        tick(state);
        if (node.type === 'WhileStatement' && !(await evalExpressionAsync(node.test, scope, state))) break;
        const result = await evalStatementAsync(node.body, scope, state);
        if (result.type === 'return') return result;
        if (result.type === 'break') break;
        last = result.value;
        if (node.type === 'DoWhileStatement' && !(await evalExpressionAsync(node.test, scope, state))) break;
      }
      return { type: 'normal', value: last };
    }
    case 'ForOfStatement':
    case 'ForInStatement': {
      const right = await evalExpressionAsync(node.right, scope, state);
      const items = node.type === 'ForInStatement' ? Object.keys(right ?? {}) : Array.from(right ?? []);
      let last: RuntimeValue;
      for (let index = 0; index < Math.min(items.length, 2000); index++) {
        tick(state);
        const iteration = new Scope(scope);
        const binding = node.left.type === 'VariableDeclaration' ? node.left.declarations[0].id : node.left;
        await bindPatternAsync(binding, items[index], iteration, state);
        const result = await evalStatementAsync(node.body, iteration, state);
        if (result.type === 'return') return result;
        if (result.type === 'break') break;
        last = result.value;
      }
      return { type: 'normal', value: last };
    }
    case 'BreakStatement': return { type: 'break' };
    case 'ContinueStatement': return { type: 'continue' };
    case 'ThrowStatement': throw await evalExpressionAsync(node.argument, scope, state);
    case 'SwitchStatement': {
      const discriminant = await evalExpressionAsync(node.discriminant, scope, state);
      let active = false, last: RuntimeValue;
      for (const branch of node.cases) {
        if (!active && (branch.test === null || await evalExpressionAsync(branch.test, scope, state) === discriminant)) active = true;
        if (active) for (const statement of branch.consequent) {
          const result = await evalStatementAsync(statement, scope, state);
          if (result.type === 'break') return { type: 'normal', value: last };
          if (result.type === 'return') return result;
          last = result.value;
        }
      }
      return { type: 'normal', value: last };
    }
    case 'TryStatement': {
      try {
        const result = await evalStatementAsync(node.block, scope, state);
        if (result.type !== 'normal') return result;
        if (node.finalizer) return evalStatementAsync(node.finalizer, scope, state);
        return result;
      } catch (error) {
        if (node.handler) {
          const catchScope = new Scope(scope);
          if (node.handler.param) await bindPatternAsync(node.handler.param, error, catchScope, state);
          const result = await evalStatementAsync(node.handler.body, catchScope, state);
          if (node.finalizer) await evalStatementAsync(node.finalizer, scope, state);
          return result;
        }
        if (node.finalizer) await evalStatementAsync(node.finalizer, scope, state);
        throw error;
      }
    }
    default: throw new Error('Unsupported asynchronous JavaScript statement: ' + node.type);
  }
}

/** Asynchronous sandboxed expression entry point for explicit offline/script jobs; frame render remains deterministic/synchronous. */
export async function evaluateExpressionAsync(expr: string | undefined, ctx: ExpressionContext): Promise<any> {
  if (!expr || !expr.trim()) return ctx.value;
  try {
    const ast = parse('async function __kinetix_async_expression__(){\n' + expr + '\n}', {
      ecmaVersion: 'latest',
      sourceType: 'script',
      allowReturnOutsideFunction: false,
    }) as unknown as Node;
    if (!isSafeExpressionAst(ast, true)) throw new Error('Unsafe asynchronous expression syntax.');
    const body = ast.body?.[0]?.body?.body as Node[] | undefined;
    if (!body) return ctx.value;
    const state = createRuntimeState(expr, ctx);
    const scope = createExpressionScope(ctx, state);
    const completion = await evalStatementAsync({ type: 'BlockStatement', body }, scope, state);
    return completion.value === undefined ? ctx.value : completion.value;
  } catch (error) {
    ctx.onError?.(error);
    return ctx.value;
  }
}

function isSafeExpressionAst(node: Node, allowAsync = false): boolean {
  if (!node || typeof node !== 'object') return true;
  if (node.type === 'Identifier' && isForbiddenProperty(node.name)) return false;
  if (node.type === 'MemberExpression') {
    const property = node.computed
      ? (node.property?.type === 'Literal' ? String(node.property.value) : undefined)
      : node.property?.name;
    if (property && isForbiddenProperty(property)) return false;
  }
  if (['NewExpression', 'TaggedTemplateExpression', 'ImportExpression', 'Super'].includes(node.type) || (!allowAsync && node.type === 'AwaitExpression')) {
    return false;
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === 'start' || key === 'end' || key === 'loc') continue;
    if (Array.isArray(value)) {
      if (value.some((child) => child && typeof child === 'object' && !isSafeExpressionAst(child, allowAsync))) return false;
    } else if (value && typeof value === 'object' && !isSafeExpressionAst(value, allowAsync)) {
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
    return isSafeExpressionAst(ast, false);
  } catch {
    return false;
  }
}

export function validateAsyncExpressionSyntax(expr: string): boolean {
  if (!expr.trim()) return true;
  try {
    const ast = parse('async function __kinetix_async_expression__(){\n' + expr + '\n}', {
      ecmaVersion: 'latest',
      sourceType: 'script',
      allowReturnOutsideFunction: false,
    }) as unknown as Node;
    return isSafeExpressionAst(ast, true);
  } catch {
    return false;
  }
}

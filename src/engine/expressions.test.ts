import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateExpression,
  EXPRESSION_TEMPLATES,
  validateExpressionSyntax,
} from './expressions';

const makeContext = (overrides: Partial<Parameters<typeof evaluateExpression>[1]> = {}) => {
  const keyframes = [{ time: 0, value: 0 }, { time: 1, value: 10 }];
  return {
    time: 0.5,
    localTime: 0.5,
    duration: 2,
    value: 5,
    frameDuration: 1 / 24,
    keyframes,
    valueAtTime: (time: number) => time * 10,
    velocityAtTime: (_time: number) => 10,
    ...overrides,
  };
};

test('all built-in expression presets compile and evaluate to finite values', () => {
  for (const preset of EXPRESSION_TEMPLATES) {
    assert.equal(validateExpressionSyntax(preset.expr), true, `invalid preset: ${preset.label}`);
    const result = evaluateExpression(preset.expr, makeContext());
    assert.equal(Number.isFinite(result), true, `non-finite preset: ${preset.label}`);
  }
});

test('supports frame duration, PI constants, and return statements', () => {
  const ctx = makeContext({ time: 1, localTime: 1 });
  assert.equal(evaluateExpression('frameDuration * 24', ctx), 1);
  assert.ok(Math.abs(evaluateExpression('Math.sin(PI / 2) + E - E', ctx) - 1) < 1e-9);
  assert.equal(evaluateExpression('return value * 2;', ctx), 10);
});

test('supports common interpolation and unit conversion helpers', () => {
  const ctx = makeContext({ time: 0.5 });
  assert.equal(evaluateExpression('linear(time, 0, 1, 0, 100)', ctx), 50);
  assert.equal(evaluateExpression('ease(time, 0, 1, 0, 100)', ctx), 50);
  assert.equal(evaluateExpression('clamp(120, 0, 100)', ctx), 100);
  assert.ok(Math.abs(evaluateExpression('radiansToDegrees(degreesToRadians(90))', ctx) - 90) < 1e-9);
  assert.equal(evaluateExpression('framesToTime(24, 24)', ctx), 1);
  assert.equal(evaluateExpression('timeToFrames(1, 24)', ctx), 24);
});

test('posterizeTime changes the expression time before later statements', () => {
  const ctx = makeContext({ time: 1.27, localTime: 1.27 });
  assert.equal(evaluateExpression('posterizeTime(12); time', ctx), 1.25);
});

test('loopOut and loopIn follow cycle, ping-pong and offset modes', () => {
  const keys = [{ time: 0, value: 0 }, { time: 1, value: 10 }];
  const after = makeContext({ time: 1.25, keyframes: keys, valueAtTime: (time) => time * 10 });
  const before = makeContext({ time: -0.25, keyframes: keys, valueAtTime: (time) => time * 10 });
  assert.equal(evaluateExpression('loopOut("cycle")', after), 2.5);
  assert.equal(evaluateExpression('loopOut("pingpong")', after), 7.5);
  assert.equal(evaluateExpression('loopOut("offset")', after), 12.5);
  assert.equal(evaluateExpression('loopIn("cycle")', before), 7.5);
  assert.equal(evaluateExpression('loopIn("pingpong")', before), 2.5);
  assert.equal(evaluateExpression('loopIn("offset")', before), -2.5);
});

test('loopOut with no keyframes keeps the original property value', () => {
  const ctx = makeContext({ keyframes: [], time: 4, value: 42 });
  assert.equal(evaluateExpression('loopOut()', ctx), 42);
  assert.equal(evaluateExpression('loopIn("pingpong")', ctx), 42);
});

test('seeded random is deterministic and compound assignments are supported', () => {
  const ctx = makeContext({ time: 1.2 });
  assert.equal(
    evaluateExpression('seedRandom(7, true); random(0, 1)', ctx),
    evaluateExpression('seedRandom(7, true); random(0, 1)', ctx),
  );
  assert.equal(evaluateExpression('var amount = value; amount += 5; amount;', ctx), 10);
});

test('unsupported globals and malformed expressions are rejected safely', () => {
  assert.equal(validateExpressionSyntax('globalThis.process'), false);
  assert.equal(validateExpressionSyntax('window.alert(1)'), false);
  assert.equal(validateExpressionSyntax('if (value > 1) { value;'), false);
  assert.equal(evaluateExpression('globalThis.process', makeContext()), 5);
});

// 逐帧检查工具的回归：node tools/frame-jump.test.mjs（2026-11-30 Codex 审查列的误报、漏报、停不下来）
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const queue = [];
globalThis.window = globalThis;
globalThis.requestAnimationFrame = (f) => queue.push(f);
globalThis.document = { querySelector: () => null };
globalThis.performance ??= { now: () => 0 };
new Function(readFileSync(new URL('./frame-jump.js', import.meta.url), 'utf8'))();
const { frameJump } = globalThis;
const flush = () => { for (let n = queue.length; n > 0; n--) queue.shift()(); };

// 一帧 16.7ms；每帧一个元素：中心 x、版面宽，其余不动
const el = ({ x = 100, w = 20, h = 20, y = 50, bw = w, bh = h, op = 1 }) => [y, h, op, x, w, bw, bh];
const run = (list, dts) => {
  let t = 0;
  const frames = list.map((s, i) => [(t += i ? (dts?.[i] ?? 16.7) : 0), [el(s)]]);
  const out = frameJump.report(frames, ['#a']);
  return { jumps: out.一帧跳变 === '没有' ? [] : out.一帧跳变, slow: out.掉帧 === '没有' ? [] : out.掉帧 };
};
const xs = (steps, from = 100) => { const out = [from]; for (const s of steps) out.push(out.at(-1) + s); return out.map(x => ({ x })); };
const cases = [];
const check = async (name, fn) => { try { await fn(); cases.push(`✓ ${name}`); } catch (e) { cases.push(`✗ ${name}：${e.message}`); process.exitCode = 1; } };

check('项目自带的 80 毫秒弹簧移 16px（0.8、9.8、4.2…）不算跳', () => assert.deepEqual(run(xs([0, 0, 0.8, 9.8, 4.2, 1, 0.2, 0, 0])).jumps, []));
check('匀速滑动中途一帧多走一截，算突快', () => assert.equal(run(xs([3, 3, 3, 3, 10, 3, 3, 3, 3])).jumps.length, 1));
check('匀速滑动漏采一帧（走两帧的路、用两帧的时间），只记掉帧、不算突快', () => {
  const r = run(xs([3, 3, 3, 3, 6, 3, 3, 3, 3]), [0, 16.7, 16.7, 16.7, 16.7, 33.4, 16.7, 16.7, 16.7, 16.7]);
  assert.deepEqual(r.jumps, []);
  assert.equal(r.slow.length, 1);
});
check('停着的东西一帧挪整 2px 算跳', () => assert.equal(run(xs([0, 0, 2, 0, 0])).jumps.length, 1));
check('停着时同一帧变宽 4、往右挪 20：宽度和位置都报', () => {
  const r = run([{}, {}, { w: 24, x: 120 }, { w: 24, x: 120 }, { w: 24, x: 120 }]).jumps;
  assert.ok(r.some(s => s.includes('宽度')) && r.some(s => s.includes('左右位置')), r.join(' / '));
});
check('停着时只往右长 4（左边不动，中心挪 2）只报宽度', () => {
  const r = run([{}, {}, { w: 24, x: 102 }, { w: 24, x: 102 }]).jumps;
  assert.deepEqual(r.map(s => s.includes('宽度')), [true]);
});
check('停着时绕中心一帧放大一倍（版面宽高不变），报看上去变大', () => {
  const r = run([{}, {}, { bw: 40, bh: 40 }, { bw: 40, bh: 40 }]).jumps;
  assert.ok(r.some(s => s.includes('看上去的宽')), r.join(' / '));
});
check('箭头转动时外框忽宽忽窄（中心、版面宽不动）不算跳', () => assert.deepEqual(run([16, 16, 18, 20.5, 22.4, 20.5, 18, 16, 16].map(bw => ({ bw, bh: bw }))).jumps, []));

check('连着开始两次再停一次，第一次的采样也停了', () => {
  queue.length = 0;
  frameJump.start(['#a']);
  frameJump.start(['#a']);
  flush(); flush();
  assert.equal(queue.length, 1);
  frameJump.stop();
  flush();
  assert.equal(queue.length, 0);
});
await check('自动模式里动作抛错，采样照样停', async () => {
  queue.length = 0;
  const p = frameJump(() => { throw new Error('点不到'); }, ['#a'], { ms: 0 });
  for (let i = 0; i < 4; i++) { flush(); await Promise.resolve(); }
  await assert.rejects(p);
  flush();
  assert.equal(queue.length, 0);
});

console.log(cases.join('\n'));

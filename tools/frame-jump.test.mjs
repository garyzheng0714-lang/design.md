// 逐帧检查工具的回归：node tools/frame-jump.test.mjs（2026-11-30 Codex 审查列的误报、漏报、停不下来）
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const queue = [];
globalThis.window = globalThis;
globalThis.requestAnimationFrame = (f) => queue.push(f);
globalThis.document = { querySelector: () => null };
globalThis.performance ??= { now: () => 0 };
const src = readFileSync(new URL('./frame-jump.js', import.meta.url), 'utf8');
new Function(src)();
const { frameJump } = globalThis;
const flush = () => { for (let n = queue.length; n > 0; n--) queue.shift()(); };

const makeEnv = () => {
  let nextRafId = 1;
  const rafs = new Map();
  const timers = new Map();
  let nextTimerId = 1;
  const win = {};
  const runner = new Function('window', 'document', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle', 'setTimeout', 'clearTimeout', src);
  const evalScript = () => runner(
    win,
    { querySelector: () => null },
    { now: () => 0 },
    (cb) => { const id = nextRafId++; rafs.set(id, cb); return id; },
    (id) => { rafs.delete(id); },
    () => ({ width: '20px', height: '20px', opacity: '1' }),
    (cb) => { const id = nextTimerId++; timers.set(id, cb); return id; },
    (id) => { timers.delete(id); },
  );
  const flushQ = () => {
    const batch = [...rafs.entries()];
    rafs.clear();
    for (const [, cb] of batch) cb();
  };
  const flushTimers = () => { for (const [id, cb] of [...timers]) { timers.delete(id); cb(); } };
  const q = { get length() { return rafs.size; } };
  evalScript();
  return { win, q, rafs, timers, evalScript, flushQ, flushTimers };
};

// 一帧 16.7ms；每帧一个元素：中心 x、版面宽，其余不动
const el = ({ x = 100, w = 20, h = 20, y = 50, bw = w, bh = h, op = 1 } = {}) => [y, h, op, x, w, bw, bh];
const run = (list, dts) => {
  let t = 0;
  const frames = list.map((s, i) => [(t += i ? (dts?.[i] ?? 16.7) : 0), [s === null ? null : el(s)]]);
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
check('长时间静止时保留掉帧和相邻的 4px 闪跳，不反复扫描静止元素的邻帧', () => {
  let reads = 0;
  const frames = Array.from({ length: 90 }, (_, i) => {
    const fixed = el();
    Object.defineProperty(fixed, 3, { get() { reads++; return 100; } });
    return [16 * (i + (i >= 30 ? 1 : 0)), [fixed, el({ x: i === 45 ? 104 : 100 })]];
  });
  const report = frameJump.report(frames, ['#fixed', '#arrow']);
  assert.equal(report.帧数, 90);
  assert.deepEqual(report.掉帧, ['496ms 这一帧 32ms']);
  assert.deepEqual(report.一帧跳变, ['#arrow 的左右位置在 736ms 一帧闪跳：+4px、-4px']);
  // 用读数次数做回归检查，避免受机器快慢影响。
  assert.ok(reads <= 4 * frames.length, `静止元素的横坐标被读取了 ${reads} 次`);
});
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

await check('二次注入脚本前自动停掉旧采样（手动与自动都不留孤儿循环）', async () => {
  const env = makeEnv();
  env.win.frameJump.start(['#a']);
  env.flushQ();
  assert.equal(env.q.length, 1);
  env.evalScript();
  assert.equal(env.win.frameJump.stop(), '没在记，先调 frameJump.start([...])');
  env.flushQ();
  assert.equal(env.q.length, 0);

  const p = env.win.frameJump(async () => {}, ['#a'], { ms: 1500 });
  env.flushQ();
  env.evalScript();
  env.flushQ();
  assert.equal(env.q.length, 0);
  await Promise.resolve();
  env.flushTimers();
  await p;
  env.flushQ();
  assert.equal(env.q.length, 0);
});

await check('自动模式与手动 start 交错不产生双循环，stop 后清零', async () => {
  const env = makeEnv();
  const p = env.win.frameJump(async () => {}, ['#a'], { ms: 1500 });
  env.flushQ();
  env.win.frameJump.start(['#b']);
  env.flushQ();
  assert.equal(env.q.length, 1);
  env.win.frameJump.stop();
  env.flushQ();
  assert.equal(env.q.length, 0);
  await Promise.resolve();
  env.flushTimers();
  await p;
  env.flushQ();
  assert.equal(env.q.length, 0);
});

await check('连续两次自动模式并发启动，前一次被停且收尾不误停后一次', async () => {
  const env = makeEnv();
  let act1Ran = false;
  let act2Ran = false;
  let p1Settled = false;
  const p1 = env.win.frameJump(async () => { act1Ran = true; }, ['#a'], { ms: 1500 });
  p1.then(() => { p1Settled = true; });
  env.flushQ();
  const p2 = env.win.frameJump(async () => { act2Ran = true; }, ['#b'], { ms: 1500 });
  env.flushQ();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(p1Settled, true, '被抢占的前一次自动采样应立即收尾');
  assert.equal(act1Ran, false);
  env.flushQ();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(act2Ran, true);
  assert.equal(env.q.length, 1);
  env.flushTimers();
  await p2;
  env.flushQ();
  assert.equal(env.q.length, 0);
});

await check('自动模式运行中直接调用 frameJump.stop() 能停掉采样并返回报告', async () => {
  const env = makeEnv();
  let pSettled = false;
  const p = env.win.frameJump(async () => {}, ['#a'], { ms: 1500 });
  p.then(() => { pSettled = true; });
  env.flushQ();
  env.flushQ();
  await Promise.resolve();
  const stopped = env.win.frameJump.stop();
  assert.equal(typeof stopped, 'object');
  assert.equal(stopped.一帧跳变, '没有');
  env.flushQ();
  assert.equal(env.q.length, 0);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(pSettled, true, '手动 stop 应让自动模式 Promise 正常收尾');
  await p;
  env.flushQ();
  assert.equal(env.q.length, 0);
});

await check('静止后连续两帧大跳（+100px 再 +40px）与单帧来回闪跳均算跳', () => {
  const r1 = run([{ y: 50 }, { y: 50 }, { y: 50 }, { y: 150 }, { y: 190 }, { y: 190 }, { y: 190 }]).jumps;
  assert.equal(r1.length, 1, r1.join(' / '));
  assert.ok(r1[0].includes('上下位置') && r1[0].includes('连续两帧'), r1[0]);
  const r2 = run([{ x: 100 }, { x: 100 }, { x: 100 }, { x: 200 }, { x: 100 }, { x: 100 }, { x: 100 }]).jumps;
  assert.equal(r2.length, 1, r2.join(' / '));
  assert.ok(r2[0].includes('左右位置'), r2[0]);
});

await check('滑动收尾最后一帧瞬移 +100px，算跳', () => {
  const r = run([{ x: 100 }, { x: 100 }, { x: 100 }, { x: 103 }, { x: 106 }, { x: 206 }, { x: 206 }, { x: 206 }]).jumps;
  assert.equal(r.length, 1, r.join(' / '));
  assert.ok(r[0].includes('左右位置') && r[0].includes('收尾'), r[0]);
});

await check('首帧瞬移 +100px 后匀速滑动，算跳', () => {
  const r = run([{ x: 100 }, { x: 100 }, { x: 100 }, { x: 200 }, { x: 203 }, { x: 206 }, { x: 206 }, { x: 206 }]).jumps;
  assert.equal(r.length, 1, r.join(' / '));
  assert.ok(r[0].includes('左右位置') && r[0].includes('起步'), r[0]);
});

await check('第 1 帧元素消失或冒出也报跳变，与位置跳变对称', () => {
  const vanish = run([{}, null, null, null]).jumps;
  assert.equal(vanish.length, 1, vanish.join(' / '));
  assert.ok(vanish[0].includes('没了'), vanish[0]);
  const appear = run([null, {}, {}, {}]).jumps;
  assert.equal(appear.length, 1, appear.join(' / '));
  assert.ok(appear[0].includes('冒出来'), appear[0]);
  const pos1 = run([{ y: 50 }, { y: 150 }, { y: 150 }]).jumps;
  assert.equal(pos1.length, 1, pos1.join(' / '));
});

await check('不透明度一帧从 0 硬切到 0.9 或 1 算跳，正常快淡入不算', () => {
  assert.equal(run([{ op: 0 }, { op: 0 }, { op: 1 }, { op: 1 }]).jumps.length, 1);
  assert.equal(run([{ op: 0 }, { op: 0 }, { op: 0.9 }, { op: 0.9 }]).jumps.length, 1);
  assert.equal(run([{ op: 0.9 }, { op: 0.9 }, { op: 0 }, { op: 0 }]).jumps.length, 1);
  assert.deepEqual(run([{ op: 0 }, { op: 0 }, { op: 0.5 }, { op: 1 }, { op: 1 }]).jumps, []);
  assert.deepEqual(run([{ op: 0 }, { op: 0 }, { op: 0.35 }, { op: 0.7 }, { op: 1 }, { op: 1 }]).jumps, []);
});

await check('纵向高度、上下位置与看上去的高同样能检出跳变', () => {
  const hOnly = run([{}, {}, { h: 24, y: 52 }, { h: 24, y: 52 }]).jumps;
  assert.deepEqual(hOnly.map(s => s.includes('高度')), [true]);
  const bhOnly = run([{}, {}, { bh: 40 }, { bh: 40 }]).jumps;
  assert.ok(bhOnly.some(s => s.includes('看上去的高')), bhOnly.join(' / '));
  const yOnly = run([{ y: 50 }, { y: 50 }, { y: 54 }, { y: 54 }]).jumps;
  assert.ok(yOnly.some(s => s.includes('上下位置')), yOnly.join(' / '));
});

await check('两帧宽度右扩（左边不动）只报宽度、不重复报左右位置', () => {
  const r = run([{}, {}, { w: 40, x: 110 }, { w: 60, x: 120 }, { w: 60, x: 120 }]).jumps;
  assert.equal(r.length, 1, r.join(' / '));
  assert.ok(r[0].includes('宽度'), r[0]);
});

await check('常见合理快速动画（快速弹簧、ease-out、expo-out、ease-in、50ms 线性、回弹）均不误报', () => {
  assert.deepEqual(run(xs([0, 0, 5, 61.25, 26.25, 6.25, 1.25, 0, 0])).jumps, []);
  assert.deepEqual(run(xs([0, 0, 0, 4, 2, 0, 0])).jumps, []);
  assert.deepEqual(run(xs([0, 0, 72, 55, 39, 26, 19, 13, 8, 5, 3, 1.5, 0.8, 0.2, 0, 0])).jumps, []);
  assert.deepEqual(run(xs([0, 0, 307, 72, 17, 4, 0, 0])).jumps, []);
  assert.deepEqual(run(xs([0, 0, 0.5, 3.2, 8.8, 17.1, 28.3, 42.1, 0, 0])).jumps, []);
  assert.deepEqual(run(xs([0, 0, 33.3, 33.3, 33.3, 0, 0])).jumps, []);
  assert.deepEqual(run(xs([0, 0, 13, 3, 0, 0])).jumps, []);
  assert.deepEqual(run(xs([0, 0, 6, 1, 1, 0, 0])).jumps, []);
  assert.deepEqual(run(xs([0, 0, 18, 36, 28, 12, 2, -6, -4, -1, 0, 0])).jumps, []);
});

await check('滑动起步/收尾或两帧期间遇到掉帧只记掉帧，录屏中途截断不误报', () => {
  const endDrop = run(xs([0, 0, 3, 3, 6, 0, 0]), [0, 16.7, 16.7, 16.7, 16.7, 33.4, 16.7, 16.7]);
  assert.deepEqual(endDrop.jumps, []);
  assert.equal(endDrop.slow.length, 1);

  const startDrop = run(xs([0, 0, 6, 3, 3, 0, 0]), [0, 16.7, 16.7, 33.4, 16.7, 16.7, 16.7, 16.7]);
  assert.deepEqual(startDrop.jumps, []);
  assert.equal(startDrop.slow.length, 1);

  const twoFrameDrop = run(xs([0, 0, 40, 20, 0, 0]), [0, 16.7, 16.7, 33.4, 16.7, 16.7, 16.7]);
  assert.deepEqual(twoFrameDrop.jumps, []);
  assert.equal(twoFrameDrop.slow.length, 1);

  assert.deepEqual(run(xs([0, 0, 30, 30])).jumps, []);
});

await check('自动模式热身阶段被 stop 或重注入时立刻取消热身 rAF，不残留孤儿回调', async () => {
  const env = makeEnv();
  const p = env.win.frameJump(async () => {}, ['#a'], { ms: 1500 });
  assert.equal(env.q.length, 2);
  env.win.frameJump.stop();
  assert.equal(env.q.length, 0, 'stop 应同时取消采样与热身 rAF');
  await p;

  const p2 = env.win.frameJump(async () => {}, ['#a'], { ms: 1500 });
  env.flushQ();
  assert.equal(env.q.length, 2, '热身第二帧期间仍挂着采样与第二帧热身 rAF');
  env.evalScript();
  assert.equal(env.q.length, 0, '重注入应立即取消热身第二帧 rAF');
  await p2;
});

await check('60Hz/120Hz 常见正常快缓动（含 50-60ms expo-out 与 cubic-bezier(0.16,1,0.3,1) 亚帧相位）0 误报', () => {
  const cubicBezier = (x1, y1, x2, y2) => {
    const sx = t => ((1 - 3 * x2 + 3 * x1) * t + (3 * x2 - 6 * x1)) * t * t + 3 * x1 * t;
    const sy = t => ((1 - 3 * y2 + 3 * y1) * t + (3 * y2 - 6 * y1)) * t * t + 3 * y1 * t;
    return (x) => {
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      let lo = 0, hi = 1;
      for (let i = 0; i < 30; i++) {
        const mid = (lo + hi) / 2;
        if (sx(mid) < x) lo = mid; else hi = mid;
      }
      return sy((lo + hi) / 2);
    };
  };
  const curves = {
    expoOut: u => (u >= 1 ? 1 : 1 - Math.pow(2, -10 * u)),
    panelBezier: cubicBezier(0.16, 1, 0.3, 1),
    materialDecel: cubicBezier(0, 0, 0.2, 1),
    easeOut: cubicBezier(0, 0, 0.58, 1),
    easeIn: cubicBezier(0.42, 0, 1, 1),
    snappySpring: u => (u >= 1 ? 1 : 1 - Math.exp(-8 * u) * (1 + 8 * u)),
  };
  const fps = [];
  for (const [name, fn] of Object.entries(curves)) {
    for (const dt of [16.7, 8.33]) {
      for (const dur of [50, 60, 80, 100, 120, 150, 200]) {
        for (const dist of [20, 25, 30, 40, 60, 100, 200]) {
          for (const phase of [0, 3, 6, 9, 12, 15]) {
            if (phase >= dt) continue;
            const list = [{ x: 100 }, { x: 100 }, { x: 100 }];
            for (let t = dt - phase; t <= dur + dt * 3; t += dt) {
              list.push({ x: 100 + dist * fn(Math.min(1, Math.max(0, t / dur))) });
            }
            list.push({ x: 100 + dist }, { x: 100 + dist }, { x: 100 + dist });
            const dts = list.map((_, i) => (i ? dt : 0));
            const r = run(list, dts);
            if (r.jumps.length > 0) fps.push(`${name}@${dt}/${dur}ms/${dist}px/p${phase}: ${r.jumps.join(' ; ')}`);
          }
        }
      }
    }
  }
  assert.deepEqual(fps, [], `合理快缓动出现误报（共 ${fps.length} 条）：${fps.slice(0, 5).join(' | ')}`);
});

await check('单帧反向闪跳（2px、4px、9px）均报跳，亚阈值（1.5px）与单纯宽度右扩不误报位置', () => {
  for (const d of [2, 4, 9]) {
    const r = run([{ x: 100 }, { x: 100 }, { x: 100 + d }, { x: 100 }, { x: 100 }]).jumps;
    assert.equal(r.length, 1, `+${d}px/-${d}px 应报跳：${r.join(' / ')}`);
    assert.ok(r[0].includes('左右位置'), r[0]);
  }
  const sub = run([{ x: 100 }, { x: 100 }, { x: 101.5 }, { x: 100 }, { x: 100 }]).jumps;
  assert.deepEqual(sub, [], '低于 px 阈值的 1.5px 来回微抖不应误报');

  const wFlash = run([{}, {}, { w: 24, x: 102 }, {}, {}]).jumps;
  assert.equal(wFlash.length, 1, `仅宽度闪扩 4px（左边不动）应只报宽度：${wFlash.join(' / ')}`);
  assert.ok(wFlash[0].includes('宽度'), wFlash[0]);
});

await check('滑动第 2 帧、倒数第 2 帧与慢帧相邻边缘瞬移（90px/100px/200px）均检出，掉帧不误报', () => {
  const penult = run(xs([0, 0, 3, 3, 100, 3, 0, 0])).jumps;
  assert.equal(penult.length, 1, `倒数第 2 帧 +100px 应报跳：${penult.join(' / ')}`);
  const second = run(xs([0, 0, 3, 100, 3, 3, 0, 0])).jumps;
  assert.equal(second.length, 1, `第 2 帧 +100px 应报跳：${second.join(' / ')}`);

  const end90 = run(xs([0, 0, 0.8, 5, 90, 0, 0])).jumps;
  assert.equal(end90.length, 1, `慢起步后收尾 +90px 应报跳：${end90.join(' / ')}`);
  const end200 = run(xs([0, 0, 1.0, 8, 200, 0, 0])).jumps;
  assert.equal(end200.length, 1, `慢起步后收尾 +200px 应报跳：${end200.join(' / ')}`);
  const start90 = run(xs([0, 0, 90, 5, 0.8, 0, 0])).jumps;
  assert.equal(start90.length, 1, `起步 +90px 后慢收尾应报跳：${start90.join(' / ')}`);

  // 第 2 帧 / 倒数第 2 帧掉帧折算后速度一致，只记掉帧不误报
  const secondDrop = run(xs([0, 0, 3, 6, 3, 3, 0, 0]), [0, 16.7, 16.7, 16.7, 33.4, 16.7, 16.7, 16.7, 16.7]);
  assert.deepEqual(secondDrop.jumps, []);
  assert.equal(secondDrop.slow.length, 1);
  const penultDrop = run(xs([0, 0, 3, 3, 6, 3, 0, 0]), [0, 16.7, 16.7, 16.7, 16.7, 33.4, 16.7, 16.7, 16.7]);
  assert.deepEqual(penultDrop.jumps, []);
  assert.equal(penultDrop.slow.length, 1);
});

console.log(cases.join('\n'));

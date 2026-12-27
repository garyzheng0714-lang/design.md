// 逐帧看动画有没有一帧跳变（2026-11-24 资讯订阅热点展开：骨架到真内容同一帧整块换掉，下一行跳 146px，截图根本看不出来）。
// 在 Claude in Chrome 的 javascript_tool 里：
//   eval(await (await fetch('http://localhost:5291/frame-jump.js', { cache: 'no-store' })).text())
//   await frameJump(() => document.querySelector('…').click(), ['选择器1', '选择器2'], { ms: 1500 })
// 要真鼠标的（指着露出、移开收回这类，脚本点不出来）：先 frameJump.start(['选择器…'])，再用 computer 工具真指、真点、真移开，最后 frameJump.stop() 拿结果。
// 2026-11-30 资讯订阅左栏：渠道展开收起到一半滚动条一出一收，整栏横跳 4px，箭头滑回去的半路一帧多走 10px；
// 当时只用脚本点、只看每帧多长，跳的那一帧不费时间，用户先发现了。所以停着的东西挪 2px 就算，滑动中途一帧比前后都快一大截也算，掉帧单列。
// 盯看得见的东西（下面一行、外框、行尾的箭头），别盯被外层裁住、自己先撑到最终高度的内层（Fluid 侧栏子菜单的 ul 就是这样，外层在做高度动画）。
// 位置量中心、宽高量版面上的宽高：转动的箭头外框忽宽忽窄、左边缘跟着动，中心和版面宽高都不动（同日实测转到 45 度时外框宽 22.4、左边缘挪 3px，按外框量误报一帧跳 10px）。
// 同日 Codex 审查补的：快慢按每帧实际时长折算（掉一帧走两帧的路不算突快，只记掉帧）；弹簧起步、收尾那两帧本来就忽快忽慢，前后各有两帧在动才查突快；
// 宽高跳了，中心只扣掉宽高能解释的那一半，多出来的照样算挪；看上去的大小（缩放）停着时一帧变了也算，转动不算（转动从不停着跳）。
// 回归：node tools/frame-jump.test.mjs
(() => {
  const STOP = Symbol.for('frameJump.stop');
  window.frameJump?.[STOP]?.();
  let active = null;
  const stopState = (state) => {
    if (!state) return;
    state.run = false;
    if (state.raf != null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(state.raf);
    state.raf = null;
    if (state.cancel) { const fn = state.cancel; state.cancel = null; fn(); }
  };
  const stopActive = () => {
    const prev = active;
    active = null;
    stopState(prev);
  };
  // 每帧每个元素：[中心 y, 版面高, 不透明度, 中心 x, 版面宽, 看上去的宽, 看上去的高]
  const begin = (selectors) => {
    const sample = () => selectors.map(sel => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(), c = getComputedStyle(el), w = parseFloat(c.width), h = parseFloat(c.height); return [r.top + r.height / 2, Number.isNaN(h) ? r.height : h, Number(c.opacity), r.left + r.width / 2, Number.isNaN(w) ? r.width : w, r.width, r.height]; });
    const frames = [];
    const t0 = performance.now();
    const state = { run: true, frames, selectors, raf: null, cancel: null };
    const tick = () => {
      state.raf = null;
      if (!state.run) return;
      frames.push([performance.now() - t0, sample()]);
      state.raf = requestAnimationFrame(tick);
    };
    state.raf = requestAnimationFrame(tick);
    return state;
  };
  const r1 = x => Math.round(x * 10) / 10;
  const sameSample = (a, b) => {
    for (let j = 0; j < 7; j++) if (a[j] !== b[j]) return false;
    return true;
  };
  const report = (state, { px = 2, spike = 1.8 } = {}) => {
    stopState(state);
    const { frames, selectors } = state;
    const T = frames.map(([t]) => t);
    const gaps = T.slice(1).map((t, i) => t - T[i]).sort((a, b) => a - b);
    const vsync = gaps[Math.floor(gaps.length / 2)] || 16.7;
    const slow = T.slice(1).map((t, i) => [Math.round(t), t - T[i]]).filter(([, d]) => d > vsync * 1.5).map(([t, d]) => `${t}ms 这一帧 ${Math.round(d)}ms`);
    const jumps = [];
    selectors.forEach((sel, k) => {
      const v = frames.map(([, s]) => s[k]);
      const step = (i, j) => (v[i] && v[i - 1] ? Math.abs(v[i][j] - v[i - 1][j]) : null);
      // 折算成一帧标准时长走多少
      const speed = (i, j) => { const s = step(i, j); return s === null ? null : s * vsync / (T[i] - T[i - 1] || vsync); };
      const still = (i, j) => { const s = step(i, j); return s === null || s < 0.5; };
      const stillObs = (i, j) => { const s = step(i, j); return s !== null && s < 0.5; };
      const trend = (near, far) => Math.min(7, Math.max(1, (near + 0.5) / Math.max(0.5, far - 0.5)));
      for (let i = 1; i < v.length; i++) {
        const t = Math.round(T[i]), cur = v[i], prev = v[i - 1];
        if (!cur || !prev) { if (cur !== prev) jumps.push(`${sel} 在 ${t}ms ${cur ? '冒出来' : '没了'}`); continue; }
        // 静止帧仍参与掉帧统计和相邻帧判断。px 为 0 时，零位移也能命中阈值。
        if (px > 0 && sameSample(cur, prev)) continue;
        const hit = (what, d) => jumps.push(`${sel} 的${what}在 ${t}ms 一帧${d > 0 ? '+' : ''}${r1(d)}px`);
        const stillAround = j => still(i - 1, j) && still(i + 1, j);
        // 版面宽高
        for (const [j, what] of [[1, '高度'], [4, '宽度']]) { const d = cur[j] - prev[j]; if (Math.abs(d) >= px && stillAround(j)) hit(what, d); }
        // 中心：扣掉宽高变化能解释的一半
        for (const [j, size, what] of [[0, 1, '上下位置'], [3, 4, '左右位置']]) {
          const d = cur[j] - prev[j], left = Math.abs(d) - Math.abs(cur[size] - prev[size]) / 2;
          if (left >= px && stillAround(j)) hit(what, d);
        }
        // 看上去的大小（缩放）：版面宽高没跟着变的部分
        for (const [j, size, what] of [[5, 4, '看上去的宽'], [6, 1, '看上去的高']]) {
          if (cur[j] === undefined) continue;
          const d = cur[j] - prev[j];
          if (Math.abs(d - (cur[size] - prev[size])) >= px && stillAround(j)) hit(what, d);
        }
        // 静止间两帧异常：反向单帧闪跳按 px 阈值报，同向两帧避开正常快缓动小收尾
        const next = v[i + 1];
        if (next && T[i + 1] - T[i - 1] <= vsync * 2.5) {
          const twoMin = Math.max(px * 2, 20);
          const twoEachMin = Math.max(px, 8);
          const eff = (idx, j, size) => {
            const d = Math.abs(v[idx][j] - v[idx - 1][j]);
            return size === null ? d : Math.max(0, d - Math.abs(v[idx][size] - v[idx - 1][size]) / 2);
          };
          for (const [j, size, what] of [[1, null, '高度'], [4, null, '宽度'], [0, 1, '上下位置'], [3, 4, '左右位置']]) {
            if (!stillObs(i - 1, j) || !stillObs(i + 2, j)) continue;
            const e1 = eff(i, j, size), e2 = eff(i + 1, j, size);
            if (e1 < 0.5 || e2 < 0.5) continue;
            const d1 = cur[j] - prev[j], d2 = next[j] - cur[j];
            if (d1 * d2 < 0 && Math.min(e1, e2) >= px) {
              jumps.push(`${sel} 的${what}在 ${t}ms 一帧闪跳：${d1 > 0 ? '+' : ''}${r1(d1)}px、${d2 > 0 ? '+' : ''}${r1(d2)}px`);
            } else if (d1 * d2 > 0 && Math.min(e1, e2) >= twoEachMin && e1 + e2 >= twoMin) {
              jumps.push(`${sel} 的${what}在 ${t}ms 连续两帧跳变：${d1 > 0 ? '+' : ''}${r1(d1)}px、${d2 > 0 ? '+' : ''}${r1(d2)}px`);
            }
          }
        }
        // 滑动中途与边缘（起步、第 2 帧、倒数第 2 帧、收尾）一帧突快：按实际帧长折算，用有上限的邻帧走势避开正常缓动与弹簧
        for (const [j, what] of [[1, '高度'], [4, '宽度'], [0, '上下位置'], [3, '左右位置']]) {
          const d = speed(i, j);
          if (!(d > 3)) continue;
          const p = speed(i - 1, j), pp = speed(i - 2, j), n = speed(i + 1, j), nn = speed(i + 2, j);
          const mP = p !== null && p > 0.5, mPP = pp !== null && pp > 0.5;
          const mN = n !== null && n > 0.5, mNN = nn !== null && nn > 0.5;
          if (mP && mN && (mPP || mNN)) {
            const edgeTrend = mPP && mNN ? 1 : (mNN ? trend(n, nn) : trend(p, pp));
            if (((mPP && mNN) || d > 8 + 1e-6) && d > spike * Math.max(p, n) * edgeTrend) jumps.push(`${sel} 的${what}在 ${t}ms 滑动中途一帧突快：走了 ${r1(step(i, j))}px，前后两帧 ${r1(step(i - 1, j))}、${r1(step(i + 1, j))}px（帧长正常，多半是版面跳了，对着录屏确认）`);
          } else if (stillObs(i + 1, j) && mP && mPP) {
            if (d > spike * Math.max(p, pp) && d > spike * p * trend(p, pp)) jumps.push(`${sel} 的${what}在 ${t}ms 滑动收尾一帧突快：走了 ${r1(step(i, j))}px，前两帧 ${r1(step(i - 2, j))}、${r1(step(i - 1, j))}px（帧长正常，多半是版面跳了，对着录屏确认）`);
          } else if (stillObs(i - 1, j) && mN && mNN) {
            if (d > 8 + 1e-6 && d > spike * Math.max(n, nn) && d > spike * n * trend(n, nn)) jumps.push(`${sel} 的${what}在 ${t}ms 滑动起步一帧突快：走了 ${r1(step(i, j))}px，后两帧 ${r1(step(i + 1, j))}、${r1(step(i + 2, j))}px（帧长正常，多半是版面跳了，对着录屏确认）`);
          }
        }
        if (Math.abs(cur[2] - prev[2]) >= 0.9 - 1e-9) jumps.push(`${sel} 在 ${t}ms 一帧从不透明度 ${prev[2]} 硬切到 ${cur[2]}`);
      }
    });
    const end = frames.at(-1)?.[1] ?? [];
    return { 帧数: frames.length, 一帧多长: `${r1(vsync)}ms`, 一帧跳变: jumps.length ? jumps : '没有', 掉帧: slow.length ? slow : '没有', 最后: selectors.map((sel, k) => end[k] ? `${sel}: top ${Math.round(end[k][0] - end[k][1] / 2)} left ${Math.round(end[k][3] - end[k][4] / 2)} 高 ${Math.round(end[k][1])} 宽 ${Math.round(end[k][4])}` : `${sel}: 不在`) };
  };
  window.frameJump = async (act, selectors, { ms = 1500, ...opts } = {}) => {
    stopActive();
    const state = begin(selectors);
    active = state;
    try {
      await new Promise(r => {
        let warmRaf = null;
        state.cancel = () => {
          if (warmRaf != null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(warmRaf);
          warmRaf = null;
          r();
        };
        warmRaf = requestAnimationFrame(() => {
          warmRaf = null;
          if (!state.run) { r(); return; }
          warmRaf = requestAnimationFrame(() => { warmRaf = null; r(); });
        });
      });
      state.cancel = null;
      if (!state.run) return report(state, opts);
      await act();
      if (!state.run) return report(state, opts);
      await new Promise(r => {
        let timerId;
        state.cancel = () => { if (typeof clearTimeout === 'function') clearTimeout(timerId); r(); };
        timerId = setTimeout(() => { state.cancel = null; r(); }, ms);
      });
      return report(state, opts);
    } finally {
      stopState(state);
      if (active === state) active = null;
    }
  };
  window.frameJump.start = (selectors) => { stopActive(); active = begin(selectors); return `开始记 ${selectors.length} 个，做完动作调 frameJump.stop()`; };
  window.frameJump.stop = (opts) => { if (!active) return '没在记，先调 frameJump.start([...])'; const s = active; active = null; return report(s, opts); };
  // 拿存下来的帧重算（回归检查也用它）：frames 是 [[毫秒, [每个选择器一份上面那七个数]], …]
  window.frameJump.report = (frames, selectors, opts) => report({ run: false, frames, selectors }, opts);
  window.frameJump[STOP] = stopActive;
})();

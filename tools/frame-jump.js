// 逐帧看动画有没有一帧跳变（2026-11-24 资讯订阅热点展开：骨架到真内容同一帧整块换掉，下一行跳 146px，截图根本看不出来）。
// 在 Claude in Chrome 的 javascript_tool 里：
//   eval(await (await fetch('http://localhost:5291/frame-jump.js', { cache: 'no-store' })).text())
//   await frameJump(() => document.querySelector('…').click(), ['选择器1', '选择器2'], { ms: 1500 })
// 要真鼠标的（指着露出、移开收回这类，脚本点不出来）：先 frameJump.start(['选择器…'])，再用 computer 工具真指、真点、真移开，最后 frameJump.stop() 拿结果。
// 2026-11-30 资讯订阅左栏：渠道展开收起到一半滚动条一出一收，整栏横跳 4px，箭头滑回去的半路一帧多走 10px；
// 当时只用脚本点、只看每帧多长，跳的那一帧不费时间，用户先发现了。所以停着的东西挪 2px 就算，滑动中途一帧比前后都快一大截也算，掉帧单列。
// 盯看得见的东西（下面一行、外框、行尾的箭头），别盯被外层裁住、自己先撑到最终高度的内层（Fluid 侧栏子菜单的 ul 就是这样，外层在做高度动画）。
// 位置量中心、宽高量版面上的宽高：转动的箭头外框忽宽忽窄、左边缘跟着动，中心和版面宽高都不动（同日实测转到 45 度时外框宽 22.4、左边缘挪 3px，按外框量误报一帧跳 10px）。
(() => {
  let rec = null;
  const begin = (selectors) => {
    const sample = () => selectors.map(sel => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(), c = getComputedStyle(el), w = parseFloat(c.width), h = parseFloat(c.height); return [r.top + r.height / 2, Number.isNaN(h) ? r.height : h, Number(c.opacity), r.left + r.width / 2, Number.isNaN(w) ? r.width : w]; });
    const frames = [];
    const t0 = performance.now();
    const state = { run: true, frames, selectors };
    const tick = () => { frames.push([performance.now() - t0, sample()]); if (state.run) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    return state;
  };
  const report = (state, { px = 2, spike = 1.8 } = {}) => {
    state.run = false;
    const { frames, selectors } = state;
    const gaps = frames.slice(1).map(([t], i) => t - frames[i][0]).sort((a, b) => a - b);
    const vsync = gaps[Math.floor(gaps.length / 2)] || 16.7;
    const slow = frames.slice(1).map(([t], i) => [Math.round(t), t - frames[i][0]]).filter(([, d]) => d > vsync * 1.5).map(([t, d]) => `${t}ms 这一帧 ${Math.round(d)}ms`);
    const jumps = [];
    selectors.forEach((sel, k) => {
      const v = frames.map(([t, s]) => [Math.round(t), s[k]]);
      for (let i = 1; i < v.length; i++) {
        const [t, cur] = v[i], prev = v[i - 1][1], before = v[i - 2]?.[1], after = v[i + 1]?.[1];
        if (!cur || !prev) { if (cur !== prev && i > 1) jumps.push(`${sel} 在 ${t}ms ${cur ? '冒出来' : '没了'}`); continue; }
        const dt = frames[i][0] - frames[i - 1][0];
        const sized = new Set();
        for (const [j, what] of [[1, '高度'], [4, '宽度'], [0, '上下位置'], [3, '左右位置']]) {
          if ((j === 0 && sized.has(1)) || (j === 3 && sized.has(4))) continue;
          const before0 = jumps.length;
          const d = cur[j] - prev[j];
          const step = (a, b) => (a && b ? Math.abs(a[j] - b[j]) : 0);
          const still = (a, b) => step(a, b) < 0.5;
          if (Math.abs(d) > px && still(before, prev) && still(cur, after)) { jumps.push(`${sel} 的${what}在 ${t}ms 一帧${d > 0 ? '+' : ''}${Math.round(d * 10) / 10}px`); sized.add(j); continue; }
          const p = step(before, prev), n = step(cur, after);
          if (Math.abs(d) > 3 && p > 0.5 && n > 0.5 && Math.abs(d) > spike * Math.max(p, n)) jumps.push(`${sel} 的${what}在 ${t}ms 滑动中途一帧走了 ${Math.round(Math.abs(d) * 10) / 10}px，前后两帧 ${Math.round(p * 10) / 10}、${Math.round(n * 10) / 10}px${dt > vsync * 1.5 ? '（这一帧掉了帧）' : '（不是掉帧，是版面跳了）'}`);
          if (jumps.length > before0) sized.add(j);
        }
        if (Math.abs(cur[2] - prev[2]) > 0.9) jumps.push(`${sel} 在 ${t}ms 一帧从不透明度 ${prev[2]} 硬切到 ${cur[2]}`);
      }
    });
    const end = frames.at(-1)?.[1] ?? [];
    return { 帧数: frames.length, 一帧多长: `${Math.round(vsync * 10) / 10}ms`, 一帧跳变: jumps.length ? jumps : '没有', 掉帧: slow.length ? slow : '没有', 最后: selectors.map((sel, k) => end[k] ? `${sel}: top ${Math.round(end[k][0] - end[k][1] / 2)} left ${Math.round(end[k][3] - end[k][4] / 2)} 高 ${Math.round(end[k][1])} 宽 ${Math.round(end[k][4])}` : `${sel}: 不在`) };
  };
  window.frameJump = async (act, selectors, { ms = 1500, ...opts } = {}) => {
    const state = begin(selectors);
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    await act();
    await new Promise(r => setTimeout(r, ms));
    return report(state, opts);
  };
  window.frameJump.start = (selectors) => { rec = begin(selectors); return `开始记 ${selectors.length} 个，做完动作调 frameJump.stop()`; };
  window.frameJump.stop = (opts) => { if (!rec) return '没在记，先调 frameJump.start([...])'; const out = report(rec, opts); rec = null; return out; };
})();

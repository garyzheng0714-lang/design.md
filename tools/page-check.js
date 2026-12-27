// 页面自查：把用户发现过的毛病查一遍，交付前在 Chrome 里跑。
// 在开发者工具的控制台里粘贴运行，或者交给 Claude in Chrome 的 javascript_tool。
// 页面和它里面同源的 iframe 都查；会把每个滚动区滚到中间再滚回去。查不出问题时只说查了什么，不说「都正常」。
(async () => {
  // 藏着的空 iframe（没打开的面板、about:blank）不算页面（2026-11-24 FBIF-电脑端群发工具预览页：两个 0×0 的 iframe 报回弹）
  const docs = [document, ...[...document.querySelectorAll('iframe')].filter(f => f.checkVisibility() && f.getBoundingClientRect().width > 0).map(f => { try { return f.contentDocument; } catch { return null; } }).filter(Boolean)];
  const out = [];
  // 透明的挡板（Fluid 弹层开着时铺满全屏、只拦点击的 popup-shield，背景 rgba(0,0,0,0)、没字没边没影）什么都不画，挡在上面不算盖住（2026-11-24 FBIF-电脑端群发工具会话报的误报）
  const paintsNothing = el => { const c = getComputedStyle(el); return !el.textContent.trim() && !el.querySelector('img, svg, video, canvas') && c.backgroundColor === 'rgba(0, 0, 0, 0)' && c.backgroundImage === 'none' && c.boxShadow === 'none' && !parseFloat(c.borderTopWidth) && !parseFloat(c.borderBottomWidth) && !parseFloat(c.borderLeftWidth) && !parseFloat(c.borderRightWidth) && c.outlineStyle === 'none'; };
  const name = el => (el.id ? `#${el.id}` : el.tagName.toLowerCase()) + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).slice(0, 3).join('.') : '');
  const frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));

  for (const doc of docs) {
    const win = doc.defaultView, css = el => win.getComputedStyle(el);
    const where = doc === document ? '页面' : 'iframe 里的页面';
    out.push(`—— ${where}（${doc.documentElement.clientWidth}×${doc.documentElement.clientHeight}）`);
    // 48. 选人框即使整体不溢出，长名字和状态标签也可能被框内操作盖住。
    {
      let checked = 0, covered = 0;
      for (const selected of doc.querySelectorAll('.lark-entity-picker__single')) {
        if (!selected.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
        const picker = selected.closest('.lark-entity-picker');
        if (!picker) continue;
        const parts = selected.querySelectorAll('.lark-entity-picker__single-name, .lark-entity-picker__single-tag');
        let sampled = false, blocked = false;
        for (const part of parts) {
          const r = part.getBoundingClientRect(), y = (r.top + r.bottom) / 2;
          if (r.width < 4 || y < 0 || y >= win.innerHeight || r.right > win.innerWidth || r.right < 2) continue;
          const hit = doc.elementFromPoint(r.right - 2, y);
          if (!hit || hit.closest('[role=listbox], [role=menu], [role=tooltip]')) continue;
          sampled = true;
          const action = hit.closest('button, [role=button]');
          if (action && !action.contains(selected) && !selected.contains(action) &&
              (picker.contains(action) || action.parentElement?.contains(picker))) blocked = true;
        }
        if (sampled) checked++;
        if (blocked) covered++;
      }
      if (checked) out.push(covered ? `✗ 选人框操作挡住姓名或标签末尾，共 ${covered} 处` : '✓ 选人框姓名和标签末尾未被按钮挡住');
    }
    // 47. 宽度正常也可能被固定操作栏挡住。只查同屏可操作的字段，不报姓名和输入值。
    // 对话框、选项和日历会有意覆盖页面，打开时不检查底下的字段。
    {
      const fields = [...doc.querySelectorAll('.lark-entity-picker, .lark-select, input:not([type=hidden]), textarea')]
        .filter(el => !el.matches(':disabled, [aria-disabled=true]') && !el.closest('[inert], [aria-hidden=true]') &&
          el.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
      const obscured = new Set();
      for (const el of fields) {
        const field = el.closest('.lark-entity-picker, .lark-select') || el;
        const r = field.getBoundingClientRect();
        if (r.width < 40 || r.height < 16 || r.top < 0 || r.bottom > win.innerHeight) continue;
        const hit = doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (!hit || field.contains(hit) || hit.contains(field) || hit.closest('[role=dialog], [role=listbox], [role=menu], [role=tooltip], [popover], [data-popper-placement]')) continue;
        for (let p = hit; p && !p.contains(field); p = p.parentElement) {
          if (!['sticky', 'fixed'].includes(css(p).position) || p.getBoundingClientRect().width < win.innerWidth / 2) continue;
          if (p.matches('header,footer,[role=toolbar]') || p.querySelector('button, [role=button]')) obscured.add(field);
          break;
        }
      }
      if (fields.length) out.push(obscured.size ? `✗ 固定操作栏挡住了 ${obscured.size} 个字段的中心，检查窄屏和横竖屏切换` : '✓ 同屏表单字段中心未命中固定操作栏');
    }
    // 46. 选人要核对加载结果。只报数量，不输出姓名、地址或标识。
    // 在会滚动或失焦的检查之前取样，否则下拉已经关了。
    for (const [state, selector] of [
      ['下拉', '.lark-entity-picker__option'],
      ['选中', '.lark-entity-picker__single, .lark-entity-picker__multi-tag'],
    ]) {
      const rows = [...doc.querySelectorAll(selector)].filter(el => el.getClientRects().length && css(el).visibility !== 'hidden');
      if (!rows.length) continue;
      let loaded = 0, failed = 0, pending = 0, initials = 0, missingDetails = 0;
      for (const row of rows) {
        const img = row.querySelector('.lark-avatar img');
        if (state === '下拉' && !row.querySelector('.lark-entity-picker__option-desc')?.textContent.trim()) missingDetails++;
        if (!img) continue;
        if (!img.complete) { pending++; continue; }
        if (!img.naturalWidth) { failed++; continue; }
        // 单字 SVG 仍属占位，不把它算作已加载的头像。
        if (/^data:image\/svg\+xml[;,]/i.test(img.src)) {
          try {
            const data = img.src.slice(img.src.indexOf(',') + 1);
            const svg = /;base64,/i.test(img.src) ? atob(data) : decodeURIComponent(data);
            if (/<text\b/i.test(svg) && !/<(?:path|image|use)\b/i.test(svg)) { initials++; continue; }
          } catch { failed++; continue; }
        }
        loaded++;
      }
      const fallback = rows.length - loaded - failed - pending;
      const status = failed || initials || (!loaded && !pending && rows.length > 1) ? '✗' : fallback || pending || missingDetails ? '待核' : '✓';
      out.push(`${status} 选人${state}：${rows.length} 项，图片加载 ${loaded}、失败 ${failed}、等待 ${pending}、占位 ${fallback}（含文字图 ${initials}）` +
        (state === '下拉' ? `，缺副信息 ${missingDetails}` : '') +
        (fallback ? '。逐项和有权限的源名单核对，源头无图才算正常回退' : ''));
    }
    const all = [...doc.querySelectorAll('*')];
    const scrollers = all.filter(el => /(auto|scroll)/.test(css(el).overflowY + css(el).overflowX) && (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1));
    // 弹层（Fluid 的搜索面板、下拉、选择框）里的滚动区是组件自己的，组件原样不改；2026-11-24 对过 Fluid 官网 CommandMenu：视口 overscroll auto、行底色伸进轨道 6px、行尾的字离边 12px，和资讯订阅一模一样
    const POPUP = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';
    const inPopup = el => !!el.closest(POPUP);
    // 开着模态框时，后面的页面被遮罩盖住是设计如此，只查框里的
    const modal = [...doc.querySelectorAll('[role="dialog"], [role="alertdialog"]')].find(d => d.getAttribute('aria-modal') === 'true' || doc.querySelector('[data-base-ui-inert], [data-slot$="overlay"], [data-slot$="backdrop"]'));

    // 1. 到头回弹、带着整页晃：contain 只挡住连带滚动，回弹还在，要 none。
    // 滚动区只看它真能滚的方向；滚不动的方向要留 auto，不然 Chrome 里滚轮停在它上面传不到外层（第 29 项，2026-11-25 FBIF-合同盖章）。
    const canY = el => /(auto|scroll)/.test(css(el).overflowY) && el.scrollHeight > el.clientHeight + 1;
    const canX = el => /(auto|scroll)/.test(css(el).overflowX) && el.scrollWidth > el.clientWidth + 1;
    // auto 也行，只要它到头把滚轮交给最近一层同方向能滚的外层、那一层是 none：回弹只出在连带滚动停下的那一层（2026-11-25 FBIF-合同盖章：上下叠时页面区滚到底接着滚整页，Codex 复查提的）
    const chainsToNone = (el, can, prop) => { for (let p = el.parentElement; p; p = p.parentElement) if (can(p)) return css(p)[prop] === 'none'; return false; };
    const axisBouncy = (el, can, prop) => can(el) && css(el)[prop] !== 'none' && !(css(el)[prop] === 'auto' && chainsToNone(el, can, prop));
    // 高度跟着内容走、自己滚不动的 iframe（排版预览）：滚轮要交给外层页面，外层是 none 就不回弹；它的 html、body 在滚不动的方向反而不能写 none（见第 29 项）
    const frameRoot = doc !== document;
    const rootCan = { y: doc.documentElement.scrollHeight > doc.documentElement.clientHeight + 1, x: doc.documentElement.scrollWidth > doc.documentElement.clientWidth + 1 };
    const bouncy = el => el === doc.documentElement || el === doc.body
      ? (!frameRoot || rootCan.y) && css(el).overscrollBehaviorY !== 'none' || (!frameRoot || rootCan.x) && css(el).overscrollBehaviorX !== 'none'
      : axisBouncy(el, canY, 'overscrollBehaviorY') || axisBouncy(el, canX, 'overscrollBehaviorX');
    const bounce = [doc.documentElement, doc.body, ...scrollers.filter(el => !inPopup(el))].filter(bouncy);
    const popupLoose = scrollers.filter(el => inPopup(el) && bouncy(el)).length;
    const popupNote = popupLoose ? `；另有 ${popupLoose} 个在 Fluid 弹层里，照组件原样 auto，不算` : '';
    out.push(bounce.length ? `✗ 回弹：${bounce.length} 处不是 overscroll-behavior: none：${bounce.slice(0, 5).map(el => `${name(el)}（${css(el).overscrollBehaviorY}）`).join('，')}${popupNote}` : `✓ 回弹：html、body 和页面里的滚动区都是 none 或连带给 none 的外层（触控板手感没实测）${popupNote}`);

    // 1b. 滚动条以为超出：内容没超出，指着却露出一整条滚动条（2026-11-29 FBIF-One-Api 换密钥页：Fluid 表格先出加载占位条再出数据，Base UI 的滚动区没再量，横向一直当成超宽）。
    // 要在下面把滚动区滚到中间之前查：一滚它就重量、标记就没了。
    const staleBars = [];
    for (const root of doc.querySelectorAll('[data-slot="scroll-area"]')) {
      const vp = root.querySelector(':scope > [data-slot="scroll-area-viewport"]') ?? root.querySelector('[data-slot="scroll-area-viewport"]');
      if (!vp || !root.checkVisibility()) continue;
      if (root.hasAttribute('data-has-overflow-x') && vp.scrollWidth <= vp.clientWidth + 1) staleBars.push(`${name(root)} 横向`);
      if (root.hasAttribute('data-has-overflow-y') && vp.scrollHeight <= vp.clientHeight + 1) staleBars.push(`${name(root)} 竖向`);
    }
    out.push(staleBars.length ? `✗ 滚动条以为超出：${staleBars.length} 处内容没超出，指着却会露出滚动条，例：${staleBars.slice(0, 3).join('，')}（Fluid 表格从加载占位换成数据时重新挂一次表格）` : '✓ 滚动条以为超出：没有');

    // 2. 横向溢出：整页不该横向滚；滚动区里的横向滚动列出来自己判断。
    const pageWide = doc.documentElement.scrollWidth > doc.documentElement.clientWidth + 1;
    const wide = scrollers.filter(el => el.scrollWidth > el.clientWidth + 1);
    out.push(pageWide ? `✗ 横向溢出：整页宽 ${doc.documentElement.scrollWidth}，窗口 ${doc.documentElement.clientWidth}` : wide.length ? `△ 横向溢出：整页没有；${wide.length} 个区域能横向滚：${wide.slice(0, 3).map(name).join('，')}` : '✓ 横向溢出：没有');

    // 3. 「·」分隔。规矩管的是界面自己拿「·」隔开内容；Fluid .typeset 里排的是文章原文（人名里的间隔号、原站页脚），原文是来源事实、不能改，单列出来不算错
    const dots = [], quoted = [];
    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    // 中文的间隔号夹在一个名字中间（「界面新闻·消费」「列夫·托尔斯泰」）是标点，不是分隔；规矩管的是两段内容中间带空格的「 · 」和单独一个「·」
    for (let n; (n = walker.nextNode());) {
      if (!n.textContent.includes('·') || n.parentElement?.closest('script, style, noscript, template')) continue;
      const t = n.textContent.trim();
      if (n.parentElement?.closest('.typeset')) quoted.push(t.slice(0, 20));
      else if (t === '·' || /\s·|·\s/.test(n.textContent)) dots.push(t.slice(0, 20));
    }
    const quotedNote = quoted.length ? `（另有 ${quoted.length} 处在 .typeset 排的文章原文里，不算）` : '';
    out.push(dots.length ? `✗ 「·」：${dots.length} 处，例：${dots.slice(0, 3).join(' / ')}${quotedNote}` : `✓ 「·」：界面里没有${quotedNote}`);

    // 4. 固定的表头、栏头被滚上来的内容盖住（组件里的 z-index 互相打架时会这样）。
    const covered = [];
    // Chrome 命中测试可碰到右侧不足 1px 处的邻格。表头两端各取完整一像素，
    // 保留中间的采样，让浏览器区分越界的伪元素与已经裁掉的内容。
    function* sampleX(st, r) {
      const header = st.tagName === 'TH';
      const end = header ? r.right - 1 : r.right;
      for (let x = r.left + 4; x < end; x += 8) yield x;
      if (header && end >= r.left) {
        yield r.left;
        if (end > r.left) yield end;
      }
    }
    for (const sc of scrollers) {
      const top = sc.scrollTop;
      sc.scrollTop = (sc.scrollHeight - sc.clientHeight) / 2;
      await frame();
      // 只往左右冻结的格子（表格冻结的第一列）滚到顶上冻结的表头底下，本来就该被表头盖住，不算
      const frozenBy = el => { for (let e = el; e && e !== sc; e = e.parentElement) if (css(e).position === 'sticky') return e; return null; };
      const atTop = el => css(el).top !== 'auto';
      for (const st of [...sc.querySelectorAll('*')].filter(el => css(el).position === 'sticky')) {
        const r = st.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        for (const x of sampleX(st, r)) {
          const hit = doc.elementFromPoint(x, r.top + r.height / 2);
          if (!hit || hit === sc || st.contains(hit) || !sc.contains(hit) || paintsNothing(hit)) continue;
          const over = frozenBy(hit);
          if (over && !atTop(st) && atTop(over)) continue;
          covered.push(`${name(st)} 被 ${name(hit)} 盖住`); break;
        }
      }
      sc.scrollTop = top;
    }
    out.push(covered.length ? `✗ 固定表头被盖：${[...new Set(covered)].slice(0, 3).join('；')}` : '✓ 固定表头被盖：滚到中间看过，没有');

    // 5. 字体：第一个要是页面自己加载的字体，系统字体名打头时用户的 Chrome 会显示成宋体。
    const firsts = new Set(all.filter(el => el.childNodes.length && [...el.childNodes].some(c => c.nodeType === 3 && c.textContent.trim())).map(el => css(el).fontFamily.split(',')[0].trim().replace(/"/g, '')));
    const system = [...firsts].filter(f => /^(-apple-system|system-ui|BlinkMacSystemFont|PingFang|Microsoft YaHei|sans-serif|serif)/i.test(f));
    out.push(system.length ? `✗ 字体：${system.join('、')} 打头` : `✓ 字体：打头的是 ${[...firsts].join('、')}`);

    // 6. 悬停底色要跟手：要一行行扫的列表（6 行以上），鼠标换到下一行，底色马上滑到那一行。
    // Fluid 的悬停底色用 spring.fast（80ms）滑过去，等 250ms 还没到，就是停在半路、看着错位。
    // 只能查脚本画出来的底色（不接鼠标、有底色的那层）；CSS :hover 脚本触发不了，要人眼看。
    const hit = el => (el.matches('li') ? el.querySelector('a[href], button') : el);
    const lists = [...new Set([...doc.querySelectorAll('button, a[href], li')].map(el => el.parentElement))]
      .map(p => [...p.children].filter(c => c.matches('button, a[href], li') && hit(c)))
      .filter(items => items.length >= 6);
    const lag = [];
    // 底色画在「不接鼠标、有底色」的那层；悬停前就在的（选中项的底色）不算
    const painted = box => [...box.querySelectorAll('*')].filter(el => {
      const s = css(el), r = el.getBoundingClientRect();
      return s.pointerEvents === 'none' && r.height > 8 && Number(s.opacity) > 0.1 && s.backgroundColor !== 'rgba(0, 0, 0, 0)';
    });
    // 有的按 mouseover 认行，有的（Fluid 的 useFluidHover）按 mousemove 的坐标认行，两样都发、带上那一行中心的坐标
    const at = el => { const r = el.getBoundingClientRect(); return { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }; };
    const move = (el, from) => {
      el.dispatchEvent(new win.MouseEvent('mouseover', { bubbles: true, relatedTarget: from, ...at(el) }));
      el.dispatchEvent(new win.MouseEvent('mousemove', { bubbles: true, ...at(el) }));
    };
    let untested = 0;
    for (const items of lists) {
      const [a, b] = items.map(hit);
      const box = items[0].parentElement;
      const before = new Set(painted(box));
      move(a, doc.body);
      await new Promise(r => setTimeout(r, 500));
      // React 从 mouseout 算「离开 a、进入 b」，所以两个事件都发。
      a.dispatchEvent(new win.MouseEvent('mouseout', { bubbles: true, relatedTarget: b, ...at(b) }));
      move(b, a);
      await new Promise(r => setTimeout(r, 250));
      const top = items[1].getBoundingClientRect().top;
      const marks = painted(box).filter(m => !before.has(m) || Math.abs(m.getBoundingClientRect().top - top) <= 2);
      if (!marks.length) untested++;
      const off = Math.max(0, ...marks.map(m => Math.round(Math.abs(m.getBoundingClientRect().top - top))));
      if (off > 2) lag.push(`${name(box)} 慢了 ${off}px`);
      b.dispatchEvent(new win.MouseEvent('mouseout', { bubbles: true, relatedTarget: doc.body }));
      box.dispatchEvent(new win.MouseEvent('mouseleave', { bubbles: false }));
    }
    out.push(lag.length ? `✗ 悬停底色 250ms 还没滑到鼠标那一行：${lag.slice(0, 3).join('；')}` : `✓ 悬停底色：${lists.length - untested} 组列表 250ms 内都到位${untested ? `，${untested} 组脚本没让底色出来（CSS 悬停之类），要人眼看` : ''}`);

    // 7. 选中、正在看、当前页的那一项，描边和外圈要整圈看得见：贴边的栏头、相邻的块、父级裁切都可能盖掉一条边。
    const cut = [];
    const clear = c => c === 'rgba(0, 0, 0, 0)' || c === 'transparent';
    // 收起的下拉里也有「选中」的选项，看不见的不算
    // 现查，不用开头存下的 all：上面第 4 项把滚动区滚到中间再滚回来，虚拟列表会把行换成新节点
    const marked = [...doc.querySelectorAll('[data-selected],[aria-pressed="true"],[aria-current]:not([aria-current="false"]),[aria-selected="true"]')].filter(el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && (!modal || modal.contains(el)));
    // 每个都先像键盘移过去那样滚进视野（nearest），再看四条边；查完滚回原处
    const scrolled = el => { const keep = []; for (let a = el.parentElement; a; a = a.parentElement) keep.push([a, a.scrollTop, a.scrollLeft]); return keep; };
    for (const el of marked) {
      const keep = scrolled(el);
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      await frame();
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.height < 8) { for (const [a, t, l] of keep) { a.scrollTop = t; a.scrollLeft = l; } continue; }
      // 外圈有多宽：box-shadow 的扩展半径、outline 的宽加偏移，取最大；没有外圈就查描边本身
      const spreads = [...css(el).boxShadow.matchAll(/0px 0px 0px (\d+(?:\.\d+)?)px(?! inset)/g)].map(x => +x[1]);
      if (css(el).outlineStyle !== 'none') spreads.push(parseFloat(css(el).outlineWidth) + parseFloat(css(el).outlineOffset));
      const g = Math.max(0, ...spreads), d = g ? -(g - 0.5) : 0.5;
      const pts = [[r.left + r.width / 2, r.top + d], [r.left + r.width / 2, r.bottom - d], [r.left + d, r.top + r.height / 2], [r.right - d, r.top + r.height / 2]];
      for (const [x, y] of pts) {
        if (y < 0 || y > win.innerHeight || x < 0 || x > win.innerWidth) continue;
        const hit = doc.elementFromPoint(x, y);
        // 浏览器插件往 body 里塞的空壳（0×0、内容在封闭的 shadow 里）会抢走点位，它不是页面的东西、本身也画不出来，不算盖住
        const ghost = hit && hit.parentElement === doc.body && !hit.getBoundingClientRect().width && !hit.getBoundingClientRect().height && !hit.attributes.length;
        // 弹层里行的底色被它所在滚动区自己画的滚动条盖住：Fluid 官网 CommandMenu 一样（滚动条平时透明，指着、滚动时才出来），组件原样不改
        const ownBar = hit && inPopup(el) && hit.closest('[data-orientation="vertical"], [class*="group/scrollbar"]');
        if (hit && !ghost && !ownBar && !paintsNothing(hit) && hit !== el && !el.contains(hit) && !hit.contains(el)) { cut.push(`${name(el)} 被 ${name(hit)} 盖住`); break; }
      }
      for (let a = el.parentElement; a && a !== doc.body; a = a.parentElement) {
        const o = css(a).overflowX + css(a).overflowY;
        if (!/(hidden|clip|auto|scroll)/.test(o)) continue;
        const ar = a.getBoundingClientRect(), m = parseFloat(css(a).overflowClipMargin) || 0;
        if (r.top - g < ar.top - m - 0.5 || r.bottom + g > ar.bottom + m + 0.5 || r.left - g < ar.left - m - 0.5 || r.right + g > ar.right + m + 0.5) { cut.push(`${name(el)} 被 ${name(a)} 裁掉`); break; }
      }
      // Mac 默认的滚动条浮在内容上，鼠标靠近会变宽到约 15px，盖住贴边的外圈；脚本看不见它，只能量留白。
      // 藏了原生滚动条、自己画的（滚动区外面一层里贴着它右边的那条），就量自己画的轨道和滑块有没有压到。
      for (let a = el.parentElement; a && a !== doc.body; a = a.parentElement) {
        if (!/(auto|scroll)/.test(css(a).overflowY) || a.scrollHeight <= a.clientHeight + 1) continue;
        const ar = a.getBoundingClientRect();
        if (inPopup(el)) break;
        if (css(a).scrollbarWidth === 'none') {
          const strips = [...(a.parentElement?.querySelectorAll('*') ?? [])].filter(t => !a.contains(t) && css(t).position === 'absolute' && (() => { const q = t.getBoundingClientRect(); return q.width > 0 && q.width < 24 && Math.abs(q.right - ar.right) < 2; })());
          const drawn = strips.flatMap(t => [t, ...t.querySelectorAll('*')]).filter(t => !clear(css(t).backgroundColor)).map(t => t.getBoundingClientRect()).filter(q => q.width > 0 && q.top < r.bottom && q.bottom > r.top);
          const lap = drawn.length ? r.right + g - Math.min(...drawn.map(q => q.left)) : 0;
          if (lap > 0.5) cut.push(`${name(el)} 被自己画的滚动条压住 ${Math.round(lap)}px`);
        } else {
          const room = ar.right - (a.offsetWidth - a.clientWidth) - (r.right + g);
          if (a.offsetWidth === a.clientWidth && room < 16) cut.push(`${name(el)} 离滚动区右边只有 ${Math.round(room)}px，浮动滚动条会盖住`);
        }
        break;
      }
      for (const [a, t, l] of keep) { a.scrollTop = t; a.scrollLeft = l; }
    }
    out.push(cut.length ? `✗ 选中描边被盖或被裁：${[...new Set(cut)].slice(0, 3).join('；')}` : `✓ 选中描边：${marked.length} 个选中、正在看的项整圈都看得见`);

    // 8. 指着和选中要分得清：选中那项旁边的一项被指着时，两样不能差不多，底色的圆角也要一样，不然两项挨着就糊成一块。
    // 脚本画的悬停底色（滑块）直接比；CSS :hover 的，把命中的悬停规则临时贴到旁边那项上（关掉过渡）再比。
    // 底色按明度（L*）比：指着的和选中的至少差 3，而且不能比它离原本的底色还近不少（至少是那段的八成），不然挨着选中的一行看着像两行都选中了
    // （7 级灰：221 和 228 压在 #f3f3f3 上，就是这样）。底色分不清时，细边框按「色差 × 线宽 ÷ 4」算分，线宽或外圈多出 1px 算 6 分，阴影不同加 2 分，到 6 分也算分得清。
    // 两行的字一样深、一样粗时只剩底色这一条线索，要求更严：和选中的差距至少是离原本底色的两倍（2026-11-23：指着 4%、选中 9% 压在 #f3f3f3 上，
    // 差 4.2 过了上面那条，可指着的字也变黑，挨着选中的一行看着还是两块一样的灰）。指着选中那一项自己时，选中的底色要是实色，半透明的会让下面的指着色块透上来、选中的变深。
    const cv = doc.createElement('canvas'); cv.width = cv.height = 1;
    const g = cv.getContext('2d', { willReadFrequently: true });
    const over = (color, under) => { g.globalCompositeOperation = 'copy'; g.fillStyle = under; g.fillRect(0, 0, 1, 1); g.globalCompositeOperation = 'source-over'; g.fillStyle = color; g.fillRect(0, 0, 1, 1); const d = g.getImageData(0, 0, 1, 1).data; return `rgb(${d[0]}, ${d[1]}, ${d[2]})`; };
    const backdrop = el => { const layers = []; for (let a = el.parentElement; a; a = a.parentElement) { const b = css(a).backgroundColor; if (!clear(b)) layers.push(b); } return layers.reverse().reduce((acc, b) => over(b, acc), 'rgb(255, 255, 255)'); };
    const levels = (a, b) => { const x = a.match(/\d+/g).map(Number), y = b.match(/\d+/g).map(Number); return Math.max(...[0, 1, 2].map(i => Math.abs(x[i] - y[i]))); };
    const lstar = c => { const [r, gg, b] = c.match(/\d+/g).slice(0, 3).map(v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); const y = 0.2126 * r + 0.7152 * gg + 0.0722 * b; return y > 216 / 24389 ? 116 * Math.cbrt(y) - 16 : (24389 / 27) * y; };
    // 字也变了（Fluid 卡片选中时标题加粗）底色差 2.5 就够：Fluid 官网卡片演示指着 4% 黑、选中 7% 黑，差 2.8（2026-11-24 实测）
    const apart = (hover, picked, base, only = false) => { const d = Math.abs(lstar(hover) - lstar(picked)), e = Math.abs(lstar(hover) - lstar(base)); return { ok: d >= (only ? 3 : 2.5) && d >= (only ? 2 : 0.8) * e, text: `明度差 ${d.toFixed(1)}，离原本底色 ${e.toFixed(1)}${only ? '，字一样深一样粗' : ''}` }; };
    const translucent = c => over(c, 'rgb(0, 0, 0)') !== over(c, 'rgb(255, 255, 255)');
    // 一项里字最多的那层，看它的字色和字重；指着的规则先贴到这一项上，字色是继承来的也算进去
    // 跳过看不见的字：Fluid 的「幽灵字」是一份隐藏的加粗副本，只占宽度
    const mainText = el => [el, ...el.querySelectorAll('*')].filter(e => e === el || css(e).visibility !== 'hidden').map(e => [e, [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent.trim()).join('').length]).sort((a, b) => b[1] - a[1])[0][0];
    const inkOf = (el, rules) => {
      const keep = el.getAttribute('style');
      if (rules) { el.style.setProperty('transition', 'none', 'important'); for (const st of rules) for (let i = 0; i < st.length; i++) el.style.setProperty(st[i], st.getPropertyValue(st[i]), st.getPropertyPriority(st[i])); }
      // 卡片的点击层是一块没字的按钮盖在上面：往上找到带字的那一层再量（Fluid Card 2026-11-24）
      // 往上找时取字号最大的那行（卡片的标题，选中时它变粗；一样大取最前面的），不取最长的灰色说明，也不取标题上面的小标签
      const first = a => [a, ...a.querySelectorAll('*')].filter(e => css(e).visibility !== 'hidden' && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())).sort((x, y) => parseFloat(css(y).fontSize) - parseFloat(css(x).fontSize))[0];
      let t = mainText(el);
      for (let a = el; !t.textContent.trim() && a.parentElement && a.parentElement !== doc.body; a = a.parentElement) t = first(a.parentElement) || t;
      // Fluid 加粗靠字体的 wght 轴（font-variation-settings），font-weight 一直是 400，两样都读
      const s = css(t), wght = /"wght"\s+(\d+(?:\.\d+)?)/.exec(s.fontVariationSettings);
      const v = { color: over(s.color, 'rgb(255, 255, 255)'), weight: wght ? Number(wght[1]) : Number(s.fontWeight) || 400 };
      if (rules) { if (keep === null) el.removeAttribute('style'); else el.setAttribute('style', keep); }
      return v;
    };
    const sameInk = (a, b) => Math.abs(lstar(a.color) - lstar(b.color)) < 10 && Math.abs(a.weight - b.weight) < 100;
    const ring = s => Math.max(0, ...[...s.matchAll(/0px 0px 0px (\d+(?:\.\d+)?)px(?! inset)/g)].map(x => +x[1]));
    const SEL = '[aria-current]:not([aria-current="false"]),[aria-selected="true"],[data-selected]';
    const ITEM = 'button, a[href], [role="treeitem"], [role="option"], [role="tab"]';
    const isItem = c => c.matches(ITEM) || !!c.querySelector(ITEM);
    // 选中的样子画在哪：自己有底色就是自己，不然找和它一样大、有底色的那层（菜单的选中块常是里面一层）
    const layerOf = el => {
      if (!clear(css(el).backgroundColor)) return el;
      const r = el.getBoundingClientRect();
      return [...el.querySelectorAll('*')].find(d => { const q = d.getBoundingClientRect(); return !clear(css(d).backgroundColor) && Math.abs(q.width - r.width) < 3 && Math.abs(q.height - r.height) < 3; }) || null;
    };
    // 类名里转义的「\:hover」（hover:、not-aria-selected:hover: 这类写法）不是伪类，只认没转义的
    const HOVER = /(?<!\\):hover/, HOVERS = /(?<!\\):hover/g;
    const spec = sel => {
      const t = sel.replace(/:where\((?:[^()]|\([^()]*\))*\)/g, '');
      let ids = 0, cls = 0;
      for (let i = 0; i < t.length; i++) {
        if (t[i - 1] === '\\') continue;
        if (t[i] === '#') ids++;
        else if (t[i] === '.' || t[i] === '[') cls++;
        else if (t[i] === ':' && t[i + 1] !== ':' && t[i - 1] !== ':' && !/^:(not|is|has)\(/.test(t.slice(i))) cls++;
      }
      return ids * 100 + cls;
    };
    const hoverRules = el => {
      const found = [];
      const walk = (rules, parents) => {
        for (const r of rules) {
          if (r instanceof win.CSSMediaRule) { if (win.matchMedia(r.media.mediaText).matches) walk(r.cssRules, parents); }
          else if (r instanceof win.CSSStyleRule) {
            const own = r.selectorText.split(/,(?![^(]*\))/).map(s => s.trim());
            const full = parents ? own.flatMap(s => parents.map(p => (s.includes('&') ? s.replaceAll('&', p) : `${p} ${s}`))) : own;
            const hit = full.filter(s => HOVER.test(s) && (() => { try { return el.matches(s.replace(HOVERS, '')); } catch { return false; } })());
            if (r.style.length && hit.length) found.push([r.style, Math.max(...hit.map(spec))]);
            if (r.cssRules?.length) walk(r.cssRules, full);
          } else if (win.CSSNestedDeclarations && r instanceof win.CSSNestedDeclarations) {
            const hit = (parents || []).filter(s => HOVER.test(s) && (() => { try { return el.matches(s.replace(HOVERS, '')); } catch { return false; } })());
            if (r.style.length && hit.length) found.push([r.style, Math.max(...hit.map(spec))]);
          } else if (r.cssRules) walk(r.cssRules, parents);
        }
      };
      for (const sheet of doc.styleSheets) { try { walk(sheet.cssRules, null); } catch { /* 跨域样式表读不了 */ } }
      // 按选择器的权重排，后贴的盖前面的，和浏览器一样（not-aria-selected:hover: 比 hover: 重，指着时字不变深的写法才算得对）
      return found.sort((a, b) => a[1] - b[1]).map(([st]) => st);
    };
    const looks = (el, rules) => {
      const keep = el.getAttribute('style');
      if (rules) { el.style.setProperty('transition', 'none', 'important'); for (const st of rules) for (let i = 0; i < st.length; i++) el.style.setProperty(st[i], st.getPropertyValue(st[i]), st.getPropertyPriority(st[i])); }
      const s = css(el), bg = over(s.backgroundColor, backdrop(el));
      const v = { bg, border: over(s.borderTopColor, bg), width: parseFloat(s.borderTopWidth) || 0, ring: ring(s.boxShadow), shadow: s.boxShadow };
      if (rules) { if (keep === null) el.removeAttribute('style'); else el.setAttribute('style', keep); }
      return v;
    };
    const blur = [];
    let paired = 0;
    for (const S of [...doc.querySelectorAll(SEL)].filter(el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }))) {
      const P = layerOf(S);
      if (!P) continue;
      let I = S;
      while (I.parentElement && [...I.parentElement.children].filter(isItem).length < 2) I = I.parentElement;
      if (!I.parentElement) continue;
      const sibs = [...I.parentElement.children], k = sibs.indexOf(I);
      const N = [...sibs.slice(0, k).reverse(), ...sibs.slice(k + 1)].find(c => isItem(c) && !c.matches(SEL) && !c.querySelector(SEL) && c.checkVisibility());
      if (!N) continue;
      const T = N.matches(ITEM) ? N : N.querySelector(ITEM);
      const path = [];
      for (let a = S; a !== I; a = a.parentElement) path.unshift([...a.parentElement.children].indexOf(a));
      const C = path.reduce((c, i) => c?.children[i], N) || T;
      paired++;
      // Fluid 的悬停底色按 mousemove 的坐标认行，带坐标发，等弹簧走完再量
      move(T, doc.body);
      await new Promise(r => setTimeout(r, 300));
      const tr = T.getBoundingClientRect(), cx = tr.left + tr.width / 2, cy = tr.top + tr.height / 2;
      const M = [...I.parentElement.querySelectorAll('*')].find(el => { const s = css(el), r = el.getBoundingClientRect(); return s.pointerEvents === 'none' && !clear(s.backgroundColor) && Number(s.opacity) > 0.1 && r.height > 8 && r.width >= tr.width * 0.5 && r.left <= cx && cx <= r.right && r.top <= cy && cy <= r.bottom; });
      const sel = looks(P, null);
      const ST = S.matches(ITEM) ? S : S.querySelector(ITEM) || S;
      if (M) {
        const a = apart(over(css(M).backgroundColor, backdrop(M)), sel.bg, backdrop(M), sameInk(inkOf(T, hoverRules(T)), inkOf(ST, null)));
        if (!a.ok) blur.push(`${name(S)} 和指着的 ${name(T)} 底色分不清（${a.text}）`);
        const rm = parseFloat(css(M).borderTopLeftRadius), rp = parseFloat(css(P).borderTopLeftRadius);
        if (Math.abs(rm - rp) > 1) blur.push(`${name(S)} 选中的圆角 ${rp}px、指着的 ${rm}px`);
        // 两块底色挨着不留缝，看着像一大块（2026-11-24 资讯订阅列表卡片、演讲嘉宾名单各犯一次；Fluid CardGroup 用 separated 隔开 8px）
        const mr = M.getBoundingClientRect(), pr = P.getBoundingClientRect();
        const gx = Math.max(mr.left - pr.right, pr.left - mr.right), gy = Math.max(mr.top - pr.bottom, pr.top - mr.bottom);
        const gap = Math.max(gx, gy);
        if (gap < 2) blur.push(`${name(S)} 选中的底色和指着旁边一项的底色贴在一起（间隙 ${Math.max(0, Math.round(gap))}px）`);
      } else {
        const hov = looks(C, hoverRules(C)), still = looks(C, null);
        const a = apart(hov.bg, sel.bg, still.bg, sameInk(inkOf(C, hoverRules(C)), inkOf(ST, null)));
        const score = Math.max(Math.round((levels(hov.border, sel.border) * Math.min(1, hov.width, sel.width)) / 4), Math.abs(hov.width - sel.width) >= 1 || Math.abs(hov.ring - sel.ring) >= 1 ? 6 : 0) + (hov.shadow !== sel.shadow ? 2 : 0);
        if (!a.ok && score < 6) blur.push(`${name(S)} 选中的样子和指着别的项时差不多（底色${a.text}，边框和阴影 ${score} 分）`);
      }
      T.dispatchEvent(new win.MouseEvent('mouseout', { bubbles: true, relatedTarget: doc.body }));
      I.parentElement.dispatchEvent(new win.MouseEvent('mouseleave', { bubbles: false }));
      if (M && ST !== T) {
        ST.dispatchEvent(new win.MouseEvent('mouseover', { bubbles: true, relatedTarget: doc.body }));
        await frame();
        const sr = ST.getBoundingClientRect(), sx = sr.left + sr.width / 2, sy = sr.top + sr.height / 2;
        const under = [...I.parentElement.querySelectorAll('*')].find(el => { const s = css(el), r = el.getBoundingClientRect(); return el !== P && s.pointerEvents === 'none' && !clear(s.backgroundColor) && Number(s.opacity) > 0.1 && r.height > 8 && r.left <= sx && sx <= r.right && r.top <= sy && sy <= r.bottom; });
        if (under && translucent(css(P).backgroundColor)) blur.push(`${name(S)} 选中的底色是半透明的，指着它时下面的色块透上来、选中的变深`);
        ST.dispatchEvent(new win.MouseEvent('mouseout', { bubbles: true, relatedTarget: doc.body }));
      }
    }
    out.push(blur.length ? `✗ 指着和选中分不清：${[...new Set(blur)].slice(0, 4).join('；')}` : `✓ 指着和选中：${paired} 个选中项和旁边一项比过，分得清`);

    // 9. 一行写不下打省略号的字，自己要比外面裁切的框窄：grid 的列没写 minmax(0, 1fr)、flex 子项没写 min-w-0 时，这一行会撑到整句那么宽，
    // 省略号跑到框外被裁掉，看着像字被切了一半。外层能横向滚的归第 2 项，这里只查 hidden、clip 裁掉的。
    const clipped = [];
    const dotted = all.filter(el => css(el).textOverflow === 'ellipsis' && el.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
    for (const el of dotted) {
      const r = el.getBoundingClientRect();
      if (r.width < 1) continue;
      for (let a = el.parentElement; a && a !== doc.documentElement; a = a.parentElement) {
        const o = css(a).overflowX;
        if (o === 'visible') continue;
        if (o === 'hidden' || o === 'clip') {
          const ar = a.getBoundingClientRect(), m = parseFloat(css(a).overflowClipMargin) || 0;
          const off = Math.max(r.right - ar.right - m, ar.left - m - r.left);
          if (off > 1) clipped.push(`${name(el)}「${el.textContent.trim().slice(0, 12)}」超出 ${name(a)} ${Math.round(off)}px`);
        }
        break;
      }
    }
    out.push(clipped.length ? `✗ 省略号被裁掉：${clipped.length} 处，例：${clipped.slice(0, 3).join('；')}` : `✓ 省略号：${dotted.length} 处打省略号的字都在框里`);

    // 10. 字的上下被裁：Fluid 把一行收到大写字母那么高（text-box-trim），外面再套一层 overflow hidden、clip（比如 truncate），
    // 汉字高出、低于那条线的笔画就被切掉，「营」看着像「宫」（2026-11-24 资讯订阅热点页、电脑端群发工具执行记录各犯一次）。
    // 字框比裁切框多出字号的 15% 以上才算：行高写成 1 的字，字框本来就比字形高一点。整行藏起来的（line-clamp 后面几行）不算。
    const sliced = [];
    let lines = 0;
    const texts = doc.createTreeWalker(doc.body, win.NodeFilter.SHOW_TEXT);
    for (let n; (n = texts.nextNode());) {
      const el = n.parentElement;
      if (!n.textContent.trim() || !el || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      let a = el;
      for (; a && a !== doc.documentElement; a = a.parentElement) {
        const o = css(a).overflowY;
        if (o === 'hidden' || o === 'clip' || o === 'auto' || o === 'scroll') break;
      }
      if (!a || a === doc.documentElement || /(auto|scroll)/.test(css(a).overflowY)) continue;
      // 只给读屏读的字（sr-only：收成 1px、整块裁掉，比如表格里开关的「取消订阅 某某」）本来就看不见，不算
      const srOnly = e => { const r = e.getBoundingClientRect(), c = css(e); return (r.width <= 1 && r.height <= 1) || c.clip === 'rect(0px, 0px, 0px, 0px)' || c.clipPath === 'inset(50%)'; };
      if (srOnly(a) || srOnly(el)) continue;
      const box = a.getBoundingClientRect(), m = parseFloat(css(a).overflowClipMargin) || 0, size = parseFloat(css(el).fontSize) || 14;
      const range = doc.createRange();
      range.selectNodeContents(n);
      for (const r of range.getClientRects()) {
        if (r.width < 1 || r.bottom <= box.top || r.top >= box.bottom) continue;
        lines++;
        const off = Math.max(box.top - m - r.top, r.bottom - box.bottom - m);
        if (off > size * 0.15 + 1) { sliced.push(`${name(el)}「${n.textContent.trim().slice(0, 12)}」上下被 ${name(a)} 裁掉 ${Math.round(off)}px`); break; }
      }
    }
    out.push(sliced.length ? `✗ 字的上下被裁：${sliced.length} 处，例：${sliced.slice(0, 3).join('；')}` : `✓ 字的上下：${lines} 行裁切框里的字都完整`);

    // 11. 滚动条压内容（2026-09-29、2026-11-24 资讯订阅列表各挨骂一次，同日演讲嘉宾名单又犯）：Mac 的滚动条、Fluid ScrollArea 自己画的滚动条都浮在内容上，
    // 指着时变宽。列表里每一行（卡片、列表项、整行按钮）的右边都要让出滚动条的轨道：自己画的量轨道宽，原生浮动的按 12px 算。占位的经典滚动条不压内容，不查。
    const pressed = [];
    let rowsSeen = 0;
    for (const sc of scrollers) {
      if (!/(auto|scroll)/.test(css(sc).overflowY) || sc.scrollHeight <= sc.clientHeight + 1 || sc.offsetWidth - sc.clientWidth > 2) continue;
      const vr = sc.getBoundingClientRect();
      const strips = [...(sc.parentElement?.querySelectorAll('*') ?? [])].filter(t => !sc.contains(t) && (() => { const q = t.getBoundingClientRect(); return q.width > 0 && q.width < 24 && q.height > 40 && Math.abs(q.right - vr.right) < 2; })());
      const track = strips.length ? Math.max(...strips.map(t => t.getBoundingClientRect().width)) : 12;
      const rows = [...sc.querySelectorAll('[data-slot="card"], [data-fluid-hover-index], li, [role="option"], [role="row"], [role="treeitem"], button, a[href]')]
        .filter(el => { const r = el.getBoundingClientRect(); return r.width > vr.width * 0.5 && r.bottom > vr.top && r.top < vr.bottom && el.checkVisibility({ opacityProperty: true, visibilityProperty: true }); });
      rowsSeen += rows.length;
      // 弹层里的行：底色照 Fluid 原样伸进轨道，查行里的字和图标让没让出轨道
      const edge = el => inPopup(sc) ? Math.max(el.getBoundingClientRect().left, ...[...el.querySelectorAll('*')].filter(e => !e.children.length && e.getBoundingClientRect().width).map(e => e.getBoundingClientRect().right)) : el.getBoundingClientRect().right;
      const worst = rows.reduce((m, el) => (edge(el) > m.right ? { right: edge(el) } : m), { right: -Infinity });
      const lap = worst.right - (vr.right - track);
      if (lap > 0.5) pressed.push(`${name(sc)} 里的行伸进滚动条 ${Math.round(lap)}px（轨道 ${Math.round(track)}px 宽，行的右边离滚动区右边只有 ${Math.round(vr.right - worst.right)}px）`);
    }
    out.push(pressed.length ? `✗ 滚动条压内容：${pressed.slice(0, 3).join('；')}` : `✓ 滚动条压内容：${rowsSeen} 行都让出了滚动条`);

    // 12. 同一排的图标钮一样大（2026-11-24 资讯订阅栏头：侧栏开关 36、旁边的筛选、复制链接 28）。只看栏头、工具条这种横排，列表行里的行尾钮不算。
    // 只有图标没有字的按钮，按中线同高（差 4px 以内）归成一排，一排里高或图标大小不一样就算。带字的按钮高和它们不一样的列出来人眼看。
    const visible = el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && el.getBoundingClientRect().width > 0;
    const inRow = el => el.closest('li, [role="row"], [role="option"], [role="treeitem"], [data-slot="card"], table, [data-sidebar="menu-item"], [data-sidebar="menu-sub-item"]');
    const label = el => [...el.childNodes].map(n => (n.nodeType === 3 ? n.textContent : n.nodeType === 1 && !n.matches('svg, [class*="sr-only"]') ? n.textContent : '')).join('').trim();
    const controls = [...doc.querySelectorAll('button, [role="button"], [role="combobox"], a[href]')].filter(el => visible(el) && !inRow(el));
    const bands = [];
    for (const el of controls) {
      const r = el.getBoundingClientRect(), y = r.top + r.height / 2;
      const band = bands.find(b => Math.abs(b.y - y) <= 4) || (bands.push({ y, items: [] }), bands.at(-1));
      band.items.push(el);
    }
    const uneven = [], loose = [];
    for (const b of bands) {
      // 分段切换里的一格（role=tab、role=radio）大小跟着外框走，不和旁边单个的图标钮比（2026-12-03 FoodTalks-客户投稿：顶栏的编辑、电脑预览、手机预览三格 28，被拿去和 36 的收起侧栏比）
      const icons = b.items.filter(el => el.querySelector('svg') && !label(el) && !el.matches('[role="tab"], [role="radio"]'));
      if (icons.length < 2) continue;
      const hs = new Set(icons.map(el => Math.round(el.getBoundingClientRect().height)));
      const gs = new Set(icons.map(el => Math.round(el.querySelector('svg').getBoundingClientRect().width)));
      if (hs.size > 1 || gs.size > 1) uneven.push(`中线 y≈${Math.round(b.y)} 的一排：${icons.map(el => `${el.getAttribute('aria-label') || name(el)} ${Math.round(el.getBoundingClientRect().height)}/${Math.round(el.querySelector('svg').getBoundingClientRect().width)}`).join('，')}`);
      const ih = Math.max(...hs);
      for (const el of b.items.filter(e => label(e) && e.tagName !== 'A' && Math.abs(e.getBoundingClientRect().height - ih) > 1)) loose.push(`「${label(el).slice(0, 10)}」${Math.round(el.getBoundingClientRect().height)}（图标钮 ${ih}）`);
    }
    out.push(uneven.length ? `✗ 同一排图标钮大小不一（钮高/图标宽）：${uneven.slice(0, 3).join('；')}` : `✓ 同一排图标钮：${bands.filter(b => b.items.length > 1).length} 排都一样大`);
    if (loose.length) out.push(`△ 同一排里带字的按钮和图标钮不一样高，人眼看是不是该一样：${loose.slice(0, 4).join('，')}`);

    // 13. 行尾操作平时藏着（2026-11-24 资讯订阅左栏渠道行的「＋」一直露着）：Fluid 侧栏的 SidebarMenuAction 要写 showOnHover，指着那一行才出。
    // 真要常驻的，在代码注释里写清为什么。手机宽度（Fluid 侧栏 768 以下变抽屉）和没有指针悬停的设备照 shadcn 侧栏原版一直露着，不算。
    const touch = doc.documentElement.clientWidth < 768 || win.matchMedia('(hover: none)').matches;
    const resting = touch ? [] : [...doc.querySelectorAll('[data-sidebar="menu-action"]')].filter(el => visible(el) && !el.closest('[data-sidebar="menu-item"], [data-sidebar="menu-sub-item"]')?.matches(':hover, :focus-within') && Number(css(el).opacity) > 0.5 && !el.hasAttribute('data-show-on-hover'));
    out.push(touch ? '✓ 行尾操作：手机宽度，照 Fluid 原版一直露着，不查' : resting.length ? `✗ 行尾操作一直露着：${resting.length} 个，例：${resting.slice(0, 3).map(el => el.getAttribute('aria-label') || name(el)).join('，')}（侧栏写 showOnHover）` : '✓ 行尾操作：没有一直露着的');

    // 14. 提示框挂在侧栏行的按钮上（2026-11-24 资讯订阅右栏「其他报道」）：Fluid 侧栏见到行按钮带 data-popup-open 就当成弹出菜单开着，
    // 提示一开整个侧栏的悬停底色都冻在原地，指针移到别的行，底色和深色字还留在上一行。提示挂到整行（SidebarMenuItem）上；行尾操作的提示是 Fluid 自己的做法，不算。
    const tipped = [...doc.querySelectorAll('[data-sidebar="menu-button"], [data-sidebar="menu-sub-button"]')].filter(el => el.hasAttribute('data-base-ui-tooltip-trigger') || /^(delayed|instant)-open$|^closed$/.test(el.getAttribute('data-state') || '') && el.matches('[data-slot="tooltip-trigger"]'));
    out.push(tipped.length ? `✗ 提示挂在侧栏行的按钮上：${tipped.length} 行，例：${tipped.slice(0, 3).map(el => label(el).slice(0, 12) || name(el)).join('，')}（提示一开整栏悬停冻住，挂到 SidebarMenuItem 上）` : '✓ 侧栏行的提示：没有挂在行按钮上的');

    // 15. 时间被省略号截掉（2026-11-24 资讯订阅搜索面板「小食代 2026年11…」、热点报道行长日期压住标题）：行尾的时间、日期要按自己的宽度占位（shrink-0），
    // 截的是标题、来源名。打了省略号、字没放下，而且字的结尾是时间或日期的，都算。
    const DATE_END = /(\d{4}年\d{1,2}月\d{1,2}日|\d{1,2}月\d{1,2}日|\d{1,2}:\d{2}|昨天|前天)(周[一二三四五六日])?$/;
    const cutTimes = [...doc.querySelectorAll('*')].filter(el => visible(el) && css(el).textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth + 1 && DATE_END.test(el.textContent.trim()));
    out.push(cutTimes.length ? `✗ 时间被省略号截掉：${cutTimes.length} 处，例：${cutTimes.slice(0, 3).map(el => `「${el.textContent.trim().slice(-14)}」`).join('，')}（时间单拎出来 shrink-0，截前面的标题、来源）` : '✓ 时间：没有被省略号截掉的');

    // 16. 骨架和真内容不一样大（2026-11-24 资讯订阅热点展开：三条骨架叠在一格里成了一行，报道到了下面的事件一帧跳 146px；右栏「其他报道」骨架少了行距，跳 5px）：
    // 照 Fluid reveal 的 reveal-swap，一格里只放一块骨架、一块真内容，叠在一起；骨架照真内容的行数、行高、行距做。骨架比真内容高会在下面留白。
    // 同一帧整块换掉、数据到了一帧跳，这里看不出来，用 tools/frame-jump.js 逐帧看。
    const swaps = [...doc.querySelectorAll('.reveal-swap')].filter(el => el.getBoundingClientRect().width > 0);
    const crowded = swaps.filter(el => el.children.length > 2);
    const skelOf = el => [...el.children].find(c => c.getAttribute('aria-hidden') === 'true' || c.matches('[data-slot="skeleton"], [data-sidebar="menu-skeleton"]'));
    const tall = swaps.filter(el => el.children.length === 2 && skelOf(el)).map(el => { const sk = skelOf(el), real = [...el.children].find(c => c !== sk); return [el, Math.round(sk.getBoundingClientRect().height - real.getBoundingClientRect().height)]; }).filter(([, d]) => d > 2);
    out.push(crowded.length ? `✗ 骨架叠成一格：${crowded.length} 处 reveal-swap 里放了 ${crowded[0].children.length} 块（一格只放一块骨架、一块真内容，多行骨架先包成一块）` : tall.length ? `✗ 骨架比真内容高：${tall.length} 处，例：${tall.slice(0, 3).map(([el, d]) => `${name(el)} 高出 ${d}px`).join('，')}（骨架照真内容的行数、行高、行距做）` : `✓ 骨架：${swaps.length} 处 reveal-swap，没有叠成一格或比真内容高的`);

    // 17. 表格行被格子里的控件撑高（2026-11-24 资讯订阅后台来源表：「订阅」开关 36 高、头像 24 高把每行撑到 53，Fluid 表格的骨架行是 37，数据一到整表一帧跳 800px）：
    // 照 Fluid DataTable 的选择框格，高过一行字的控件、头像、徽标用负的上下外边距伸进格子的留白，不撑行。整行每格都只有一行字、行却比「上下留白 + 一行字」高的，算被撑高。
    const textLines = td => { const tops = new Set(); const w = doc.createTreeWalker(td, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) { if (!n.textContent.trim()) continue; const r = doc.createRange(); r.selectNodeContents(n); for (const rc of r.getClientRects()) if (rc.height) tops.add(Math.round(rc.top / 6)); } return tops.size; };
    const stretched = [];
    for (const table of doc.querySelectorAll('table')) {
      if (!visible(table)) continue;
      const tr = [...table.querySelectorAll('tbody tr')].find(r => r.getAttribute('aria-hidden') !== 'true' && r.children.length > 1);
      if (!tr) continue;
      const cells = [...tr.children];
      // 窄屏把表格竖着排（2026-11-26 FBIF-演讲嘉宾同步 待发布：一格一行，整行本来就是几行高），逐格量：一行字的格子比「上下留白 + 一行字」高才算撑高
      if (css(tr).display !== 'table-row') {
        for (const td of cells) {
          if (!visible(td) || textLines(td) > 1) continue;
          const c = css(td), one = parseFloat(c.paddingTop) + parseFloat(c.paddingBottom) + (parseFloat(c.lineHeight) || 20) + parseFloat(c.borderTopWidth) + parseFloat(c.borderBottomWidth);
          const h = td.getBoundingClientRect().height;
          if (h > one + 2) { stretched.push(`${name(table)} 竖排的一格 ${Math.round(h)}px（一行字该是 ${Math.round(one)}）`); break; }
        }
        continue;
      }
      if (cells.some(td => textLines(td) > 1)) continue;
      // 每格字号可以不一样（2026-11-25 FBIF-演讲嘉宾同步 对照表：第一格是小字标签，后面是正文），按最高的一格算
      const one = Math.max(...cells.map(td => { const c = css(td); return parseFloat(c.paddingTop) + parseFloat(c.paddingBottom) + (parseFloat(c.lineHeight) || 20) + parseFloat(c.borderTopWidth) + parseFloat(c.borderBottomWidth); }));
      const h = tr.getBoundingClientRect().height;
      if (h > one + 2) stretched.push(`${name(table)} 每行 ${Math.round(h)}px（一行字该是 ${Math.round(one)}）`);
    }
    out.push(stretched.length ? `✗ 表格行被控件撑高：${stretched.join('，')}（开关、头像、徽标用负的上下外边距伸进格子留白，照 Fluid 表格的选择框格）` : '✓ 表格行高：没有被格子里的控件撑高的');

    // 18. 截断的字指上去看不到全文（2026-11-24 资讯订阅独立审查：右栏目录、热点事件行、报道子行打了省略号，指上去什么都不出）：
    // 设计总纲《文字排版》「电脑上悬停能看到全文」。打了省略号、字没放下的，往上几层要有提示（Fluid Tooltip 的触发元素）。
    const cutNoTip = [...doc.querySelectorAll('*')].filter(el => visible(el) && css(el).visibility !== 'hidden' && css(el).textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth + 1 && el.textContent.trim() && !el.closest('[data-base-ui-tooltip-trigger], [data-state][data-slot="tooltip-trigger"], [title], [aria-describedby]'));
    out.push(cutNoTip.length ? `✗ 截断了看不到全文：${cutNoTip.length} 处，例：${cutNoTip.slice(0, 3).map(el => `「${el.textContent.trim().slice(0, 12)}…」`).join('，')}（被截断时挂 Fluid Tooltip 写出全文，照 Fluid 面包屑：截了才出）` : '✓ 截断：打了省略号的都能指上去看全文');

    // 19. 浮层压在滚动条上（2026-11-24 资讯订阅独立审查：正文滚动条的滑块在右栏浮卡底下，x1453–1457，浮卡右边在 1454）：
    // 会滚的区域右边那条轨道（10px）上，不能被不属于它的东西盖住；浮在上面的卡片离右边至少让出轨道。
    // 浏览器插件挂在页面上的按钮（沉浸式翻译之类）不算页面的浮层：它们放在 shadow DOM 里，或者 id、class 带插件名
    const fromExtension = el => { for (let e = el; e && e !== doc.body; e = e.parentElement) if (e.shadowRoot || /^(immersive-translate|grammarly|monica|sider)/i.test(e.id || String(e.className))) return true; return false; };
    const trackCovered = [];
    for (const sc of doc.querySelectorAll('*')) {
      const st = css(sc);
      // 开着模态框时，后面的页面被遮罩盖住是设计如此，只查框里的（2026-11-24 FBIF-电脑端群发工具执行记录详情：遮罩被报成压住列表的滚动条）
      if (!/(auto|scroll)/.test(st.overflowY) || sc.scrollHeight <= sc.clientHeight + 1 || !visible(sc) || (modal && !modal.contains(sc))) continue;
      const r = sc.getBoundingClientRect();
      if (r.height < 80) continue;
      const root = sc.parentElement?.parentElement || sc;
      for (let y = r.top + 20; y < r.bottom - 20; y += 40) {
        const hit = doc.elementFromPoint(r.right - 5, y);
        if (hit && !root.contains(hit) && !hit.contains(sc) && !fromExtension(hit) && !paintsNothing(hit)) { trackCovered.push(`${name(sc)} 的轨道被 ${name(hit)} 盖住（y${Math.round(y)}）`); break; }
      }
    }
    out.push(trackCovered.length ? `✗ 浮层压在滚动条上：${trackCovered.slice(0, 3).join('，')}（浮层离滚动区右边让出轨道）` : '✓ 滚动条轨道：没有被浮层盖住的');

    // 20. 日期被中英文自动留空拆开（2026-11-24 资讯订阅：整页开了 text-autospace，AI 摘要写成「11 月 25 日至 30 日」，公众号正文把「11」「月」「22」「日」各放一个小标签，写成「11月 22 日」）：
    // 设计总纲《文字排版》：中文和英文、数字之间留空，日期和时间不算在内。同一段的字连起来找年月日、几点几分，每一小块所在的元素都得是 text-autospace: no-autospace（或者字里插了不可见连字符 U+2060，那样认不出日期，自然不算）。
    if (CSS.supports('text-autospace', 'normal')) {
      const DATE = /(?<![\d.])(?:\d{4}年(?:\d{1,2}月(?:\d{1,2}日)?)?|\d{1,2}月(?:\d{1,2}日)?|\d{1,2}日(?![元币])|\d{1,2}[点時时](?:\d{1,2}分)?)/g;
      const BLOCK = 'p, div, li, h1, h2, h3, h4, h5, h6, section, blockquote, td, th, figcaption, dd, dt, table, button, a, label';
      const groups = new Map();
      const tw = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
      for (let n = tw.nextNode(); n; n = tw.nextNode()) {
        const p = n.parentElement;
        if (!p || !/\d/.test(n.data) && !/[年月日点時时分]/.test(n.data) || p.closest('script, style, code, pre, input, textarea') || !visible(p)) continue;
        const b = p.closest(BLOCK) || doc.body;
        if (!groups.has(b)) groups.set(b, []);
        groups.get(b).push(n);
      }
      const split = [];
      for (const nodes of groups.values()) {
        const joined = nodes.map(n => n.data).join('');
        for (const m of joined.matchAll(DATE)) {
          let at = 0, spaced = false;
          for (const n of nodes) { const from = at, to = (at += n.data.length); if (m.index < to && m.index + m[0].length > from && css(n.parentElement).textAutospace !== 'no-autospace') spaced = true; }
          if (spaced) split.push(m[0]);
        }
      }
      out.push(split.length ? `✗ 日期被自动留空拆开：${split.length} 处，例：${[...new Set(split)].slice(0, 4).map(t => `「${t}」`).join('，')}（日期包进 time 或 no-autospace 的标签；只收纯文字的组件在数字和字之间插 U+2060）` : '✓ 日期：开着自动留空，没有被拆开的');
    } else out.push('✓ 日期：这个浏览器不支持 text-autospace，不会被拆开');

    const textRects = (el, skip) => { const w = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT), rs = []; for (let n = w.nextNode(); n; n = w.nextNode()) { if (!n.data.trim() || (skip && n.parentElement.closest(skip))) continue; const r = doc.createRange(); r.selectNodeContents(n); rs.push(...r.getClientRects()); } return rs.filter(r => r.width > 0); };

    // 21. 行尾让位收不回来（2026-11-24 资讯订阅左栏：鼠标点过「微信公众号」、指针走开，箭头还缩在左边给「＋」让位）：Fluid 侧栏行里有焦点就一直让位（group-focus-within），
    // 鼠标点一下按钮就留下焦点。挨个给带行尾操作的行按钮焦点（鼠标点过的样子，不显示焦点框），指针不在上面时右边距要回到静止值 --row-gutter；键盘 Tab 到（显示焦点框）照旧让位。
    {
      const gut = b => [parseFloat(css(b).getPropertyValue('--row-gutter')), parseFloat(css(b).getPropertyValue('--row-gutter-hover'))];
      const rows = [...doc.querySelectorAll('[data-sidebar="menu-button"], [data-sidebar="menu-sub-button"]')].filter(b => { const [r, h] = gut(b); return visible(b) && r >= 0 && h > r; }).slice(0, 30);
      const before = doc.activeElement, stuck = [];
      let tried = 0;
      for (const b of rows) {
        if (b.closest('li')?.matches(':hover')) continue;
        b.focus({ preventScroll: true, focusVisible: false });
        if (b.matches(':focus-visible')) { b.blur(); continue; }
        tried++;
        await new Promise(r => setTimeout(r, 180));
        if (Math.abs(parseFloat(css(b).paddingRight) - gut(b)[0]) > 1) stuck.push(b.textContent.trim().slice(0, 10));
        b.blur();
      }
      before?.focus?.({ preventScroll: true });
      out.push(stuck.length ? `✗ 行尾让位收不回来：${stuck.length} 行点过、指针走开后还在给行尾操作让位，例：${stuck.slice(0, 4).map(t => `「${t}」`).join('，')}（不指着、不是键盘焦点时回到 --row-gutter）`
        : !rows.length ? '✓ 行尾让位：没有带行尾操作的侧栏行' : tried ? `✓ 行尾让位：${tried} 行点过、指针走开后都收回了` : '△ 行尾让位：浏览器把脚本给的焦点都当键盘焦点，先用鼠标点一下页面再跑');
    }

    // 22. 面包屑「›」两边不一样宽（2026-11-24 资讯订阅阅读器栏头「Foodnavigator ›   可口可乐…」，用户：看着难受吗？和谐吗）：Fluid 面包屑的分隔符长在前一节里，
    // 后一节自己还带一份左边距，「›」右边比左边宽一倍。量分隔符的笔画到两边的字（或头像）的距离，差 3px 以上就算。
    {
      const lopsided = [];
      for (const s of [...doc.querySelectorAll('[data-slot="breadcrumb-separator"]')].filter(visible)) {
        const svg = s.querySelector('svg'), ink = (svg?.querySelector('path, polyline, line') ?? s).getBoundingClientRect();
        const crumb = s.parentElement, next = crumb.closest('li')?.nextElementSibling;
        // 名字被省略号截掉时，字的位置量不准（整段字还在框外），按省略号所在那个框的右边量
        const cut = [...crumb.querySelectorAll('*')].find(e => !e.closest('[data-slot="breadcrumb-separator"]') && e.scrollWidth > e.clientWidth + 1 && /hidden|clip/.test(css(e).overflowX));
        const left = cut ? { right: cut.getBoundingClientRect().right - parseFloat(css(cut).paddingRight) } : textRects(crumb, '[data-slot="breadcrumb-separator"]').filter(r => r.right <= ink.left + 1).pop();
        const marks = next ? [...textRects(next), ...[...next.querySelectorAll('img, svg, [role="img"]')].filter(visible).map(e => e.getBoundingClientRect())] : [];
        if (!left || !marks.length) continue;
        const l = ink.left - left.right, r = Math.min(...marks.map(m => m.left)) - ink.right;
        if (Math.abs(l - r) > 3) lopsided.push(`「${crumb.textContent.trim().slice(0, 8)} ›」左 ${Math.round(l)}、右 ${Math.round(r)}`);
      }
      out.push(lopsided.length ? `✗ 面包屑「›」两边不一样宽：${lopsided.slice(0, 3).join('，')}（后一节收回自己的左边距）` : '✓ 面包屑：「›」两边一样宽（或没有面包屑）');
    }

    // 23. 中文标题提前换行（2026-11-24 资讯订阅列表卡片：标题开了 text-wrap balance，窄栏里第一行只写到一半就折下来，用户：这个标题怎么突然就换行截断了？）：
    // 中文每个字都能断，第二行开头是汉字、第一行末尾却空着 3 个字以上，就是被均衡、pretty 之类提前折了。查限了行数的字和标题。
    {
      const CJK = /[぀-ヿ㐀-鿿豈-﫿]/;
      const early = [];
      for (const el of [...doc.querySelectorAll('h1, h2, h3, h4, [class*="line-clamp"]')].filter(visible).slice(0, 80)) {
        const w = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT), r = doc.createRange();
        const box = el.getBoundingClientRect(), fs = parseFloat(css(el).fontSize), right = box.right - parseFloat(css(el).paddingRight);
        let top = null, lineEnd = 0, found = null;
        for (let n = w.nextNode(); n && !found; n = w.nextNode()) for (let i = 0; i < n.data.length; i++) {
          r.setStart(n, i); r.setEnd(n, i + 1); const c = r.getClientRects()[0]; if (!c || !c.width) continue;
          if (top === null) top = c.top;
          if (c.top > top + fs / 2) { found = n.data[i]; break; }
          lineEnd = c.right;
        }
        if (found && CJK.test(found) && right - lineEnd > 3 * fs) early.push(`「${el.textContent.trim().slice(0, 12)}」空 ${Math.round((right - lineEnd) / fs)} 字`);
      }
      out.push(early.length ? `✗ 中文标题提前换行：${early.length} 处，例：${early.slice(0, 3).join('，')}（中文标题不用 text-wrap balance、pretty）` : '✓ 换行：中文标题和限了行数的字没有提前折下来');
    }

    // 24. 一列卡片之间没有分隔（2026-11-24 资讯订阅列表：换成 Fluid 卡片后两篇之间只隔 8px 空白，旧版的通栏细线丢了，用户：资讯与资讯之间，为什么抛弃了之前的设计？）：
    // 透明、无边框的卡片竖着排 3 张以上，相邻两张之间要有一样看得见的东西：细线（边框或 ::before、::after）、卡片自己的底色，或者 24px 以上的空。
    {
      const bare = [];
      const paints = (el, pseudo) => { const c = win.getComputedStyle(el, pseudo); return (pseudo ? c.content !== 'none' : true) && c.display !== 'none' && (c.backgroundColor !== 'rgba(0, 0, 0, 0)' && (!pseudo || parseFloat(c.height) <= 2) || ['Top', 'Bottom'].some(k => parseFloat(c[`border${k}Width`]) > 0 && c[`border${k}Style`] !== 'none' && !c[`border${k}Color`].endsWith(', 0)'))); };
      for (const g of doc.querySelectorAll('[data-slot="card-group"]')) {
        const cards = [...g.querySelectorAll(':scope > [data-slot="card"], :scope > * > [data-slot="card"]')].filter(visible).sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
        if (cards.length < 3) continue;
        let pairs = 0, lined = 0;
        for (let i = 0; i + 1 < cards.length; i++) {
          const a = cards[i], b = cards[i + 1], ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
          if (Math.abs(ra.left - rb.left) > 2 || a.matches('[data-selected], [aria-selected="true"]') || b.matches('[data-selected], [aria-selected="true"]') || a.querySelector('[aria-pressed="true"]:not([data-slot] *)')) continue;
          pairs++;
          // Fluid CardGroup 的分隔线是卡片里贴着底边的 1px 子元素，不是伪元素（2026-11-24 FBIF-电脑端群发工具执行记录：线在却报没有）
          const edgeLine = c => { const rc = c.getBoundingClientRect(); return [...c.children].some(k => { const r = k.getBoundingClientRect(); return r.height > 0 && r.height <= 2 && r.width >= rc.width / 2 && (Math.abs(r.bottom - rc.bottom) <= 2 || Math.abs(r.top - rc.top) <= 2) && paints(k); }); };
          if (rb.top - ra.bottom >= 24 || [a, b].some(c => paints(c) || paints(c, '::after') || paints(c, '::before') || edgeLine(c))) lined++;
        }
        if (pairs && lined < pairs) bare.push(`${name(g)} ${pairs - lined}/${pairs} 对`);
      }
      out.push(bare.length ? `✗ 卡片之间没有分隔：${bare.slice(0, 2).join('，')}（相邻两张之间加细线，或者给卡片底色）` : '✓ 卡片分隔：一列卡片之间都有线、底色或足够的空');
    }

    // 25. 卡片里的缩略图圆角太小（2026-11-24 资讯订阅列表封面圆角 2，外面卡片、指着的底色是 12，用户：封面图的圆角不对）：
    // 卡片、列表行里 48px 以上的图，圆角跟 Fluid 内层圆角（圆角模式 8）走，小于 6 就算；头像是圆的，不算。正文里的图是文章内容，不查。
    {
      const sharp = [];
      for (const img of [...doc.querySelectorAll('img')].filter(visible)) {
        const r = img.getBoundingClientRect();
        if (r.width < 48 || r.height < 48 || !img.closest('[data-slot="card"], [role="option"], li') || img.closest('.typeset, .article-body, figure')) continue;
        const clip = [img, img.parentElement, img.parentElement?.parentElement].filter(Boolean).map(e => parseFloat(css(e).borderTopLeftRadius) || 0);
        const radius = Math.max(...clip);
        if (radius < 6) sharp.push(`${Math.round(r.width)}×${Math.round(r.height)} 圆角 ${radius}`);
      }
      out.push(sharp.length ? `✗ 缩略图圆角太小：${sharp.length} 张，例：${sharp.slice(0, 3).join('，')}（用 Fluid 内层圆角 shape.bg）` : '✓ 缩略图圆角：卡片里的图都跟着内层圆角');
    }

    // 26. 正文里有段落比正文小（2026-11-24 资讯订阅阅读器中外对照：外文原文一段用了 12 号说明字，正文 13 号，用户：字怎么那么小）：
    // .typeset、文章正文里，直接带字的段落都要和正文同一个字号；图注、表格、代码、上下标、时间不算。
    // 图注除了 figcaption，还认 class 里带 caption 的段落（2026-11-26 FoodTalks-资讯订阅：原文图注挂 p.rss-caption、13 号灰字，被当成正文报了）
    {
      const small = [];
      for (const root of doc.querySelectorAll('.typeset, .article-body')) {
        if (!visible(root)) continue;
        const blocks = [...root.querySelectorAll('p, li, blockquote, dd')].filter(el => visible(el) && !el.closest('figure, figcaption, table, pre, code, aside, [class*="caption"]') && [...el.childNodes].some(n => n.nodeType === 3 && n.data.trim()));
        if (blocks.length < 3) continue;
        // 正文字号认容器自己的（Fluid .typeset 在容器上定正文字号）；不取段落里最常见的，中外对照时外文段落和中文一样多，会把小字当成正文
        const sizes = blocks.map(el => parseFloat(css(el).fontSize)), body = parseFloat(css(root).fontSize);
        blocks.forEach((el, i) => { if (sizes[i] < body - 0.5) small.push(`${sizes[i]} 对 ${body}「${el.textContent.trim().slice(0, 10)}」`); });
      }
      out.push(small.length ? `✗ 正文里有段落比正文小：${small.length} 段，例：${small.slice(0, 2).join('，')}（对照的原文、引文都和正文同一个字号，靠颜色分主次）` : '✓ 正文字号：段落都和正文一样大');
    }

    // 27. 文章原文的图被加了框或底色（2026-11-24 资讯订阅阅读器：正文图统一加了灰底和 10% 细框，透明的章节号「03」、白底刊头都成了一个个方块，用户截图「03」）：
    // .typeset、文章正文里的图是原文内容，照原样摆，不加 outline、边框、阴影和底色；圆角可以有。
    {
      const framed = [];
      for (const img of doc.querySelectorAll('.typeset img, .article-body img')) {
        if (!visible(img) || img.closest('.not-typeset')) continue;
        const c = css(img), r = img.getBoundingClientRect();
        if (r.width < 48) continue;
        const ink = (c.outlineStyle !== 'none' && parseFloat(c.outlineWidth) > 0) || parseFloat(c.borderTopWidth) > 0 || c.boxShadow !== 'none' || !/rgba\(0, 0, 0, 0\)|transparent/.test(c.backgroundColor);
        if (ink) framed.push(`${Math.round(r.width)}×${Math.round(r.height)}`);
      }
      out.push(framed.length ? `✗ 原文的图被加了框或底色：${framed.length} 张，例：${framed.slice(0, 3).join('，')}（透明图、白底图会变成方块；原文的图照原样摆）` : '✓ 原文的图：没有加框和底色');
    }

    // 28. 长文正文字太小、颜色发灰（2026-11-24 资讯订阅阅读器：文章正文用了 Fluid .typeset 默认的 13 号灰字，用户「正文的字有点小」「颜色也怪」，旧版是 16/26 正文色）：
    // .typeset 里有 6 段以上、平均每段 60 字以上就当长文读，正文不小于 15px，颜色要用正文色（和小标题一样深），不用说明文字的灰。
    // 看字数最多的那种样子，不看第一段（2026-11-25 FoodTalks-资讯订阅：第一段是原文 13 号灰字的图注，正文 2549 字都是 16 号深色，被报成正文发灰）。
    {
      const weak = [];
      for (const root of doc.querySelectorAll('.typeset, .article-body')) {
        if (!visible(root) || root.parentElement?.closest('.typeset, .article-body')) continue;
        const ps = [...root.querySelectorAll('p')].filter(p => visible(p) && !p.closest('figure, aside, blockquote, .not-typeset') && p.textContent.trim().length >= 20);
        if (ps.length < 6 || ps.reduce((n, p) => n + p.textContent.trim().length, 0) / ps.length < 60) continue;
        const tally = new Map();
        for (const p of ps) { const k = css(p), key = `${k.fontSize}|${k.color}`; tally.set(key, { c: k, p: tally.get(key)?.p || p, n: (tally.get(key)?.n || 0) + p.textContent.trim().length }); }
        const main = [...tally.values()].sort((a, b) => b.n - a.n)[0], c = main.c, fs = parseFloat(c.fontSize);
        const lum = col => { const m = col.match(/[\d.]+/g).map(Number); return m.length >= 3 ? (m[0] + m[1] + m[2]) / 3 : 0; };
        const fg = css(doc.body).color, muted = lum(c.color) - lum(fg) > 40;
        if (fs < 15 || muted) weak.push(`${fs}px ${c.color}「${main.p.textContent.trim().slice(0, 10)}」`);
      }
      out.push(weak.length ? `✗ 长文正文太小或发灰：${weak.slice(0, 2).join('，')}（长文正文不小于 15px、用正文色）` : '✓ 长文正文：字号和颜色够读');
    }

    // 29. 滚轮被挡（2026-11-25 FBIF-合同盖章：操作审计的表格包在只横着滚的滚动区里，上下也写了「不回弹」，指着表格滚轮整页不动；
    // 窄屏三栏上下叠时，右栏里那个滚不动的滚动区也把整页挡住）。Chrome 里滚动盒在某个方向写了 none / contain，
    // 哪怕它在这个方向滚不动，滚轮也不往外传。查：滚动盒在它滚不动的方向写了 none/contain，外面又有在这个方向能滚的。
    {
      const pageCan = { y: doc.documentElement.scrollHeight > doc.documentElement.clientHeight + 1, x: doc.documentElement.scrollWidth > doc.documentElement.clientWidth + 1 };
      const traps = [];
      for (const el of all) {
        if (el === doc.documentElement || el === doc.body || inPopup(el) || !/(auto|scroll|hidden)/.test(css(el).overflowX + css(el).overflowY)) continue;
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height || !el.checkVisibility()) continue;
        for (const [axis, label, prop, can] of [['y', '上下', 'overscrollBehaviorY', canY], ['x', '左右', 'overscrollBehaviorX', canX]]) {
          if (css(el)[prop] === 'auto' || can(el)) continue;
          let p = el.parentElement;
          while (p && p !== doc.body && !can(p)) p = p.parentElement;
          if ((p && p !== doc.body) || pageCan[axis]) traps.push(`${name(el)}（${label}）`);
        }
      }
      // iframe 自己滚不动（高度跟着内容走）却在 html、body 上写了 none/contain：指着 iframe 滚轮停在里面，外层页面滚不动（2026-11-29 FoodTalks-客户投稿：排版预览和发给外人的预览页都滚不动，独立复查用滚轮试出来的）
      const host = frameRoot ? win.frameElement : null;
      if (host) {
        const pwin = host.ownerDocument.defaultView, pcss = el => pwin.getComputedStyle(el), proot = host.ownerDocument.documentElement;
        const outerCan = { y: proot.scrollHeight > proot.clientHeight + 1, x: proot.scrollWidth > proot.clientWidth + 1 };
        for (let p = host.parentElement; p; p = p.parentElement) {
          if (/(auto|scroll)/.test(pcss(p).overflowY) && p.scrollHeight > p.clientHeight + 1) outerCan.y = true;
          if (/(auto|scroll)/.test(pcss(p).overflowX) && p.scrollWidth > p.clientWidth + 1) outerCan.x = true;
        }
        for (const el of [doc.documentElement, doc.body])
          for (const [axis, label, prop] of [['y', '上下', 'overscrollBehaviorY'], ['x', '左右', 'overscrollBehaviorX']])
            if (css(el)[prop] !== 'auto' && !rootCan[axis] && outerCan[axis]) traps.push(`iframe 的 ${el.tagName.toLowerCase()}（${label}）`);
      }
      out.push(traps.length ? `✗ 滚轮被挡：${traps.length} 处滚动盒在滚不动的方向写了 ${'none/contain'}，指着它外层滚不动：${traps.slice(0, 4).join('，')}（overscroll-behavior 只写在它能滚的方向）` : '✓ 滚轮：没有滚动盒挡住外层滚动');
    }

    // 30-31. 带字的按钮没底色、主按钮是黑的（2026-11-25 FBIF-演讲嘉宾同步：卡片上「下架」只有一行黑字，主按钮用了 Fluid 原版的黑；
    // 用户：「可点击的按钮你都是没有背景色的，我超级讨厌这种设计」「我的主色你为什么不用」）。
    // 侧栏只排除侧栏本身（data-slot="sidebar"）：Fluid 的主内容区是 sidebar-inset、外壳是 sidebar-wrapper，按前缀排除会把整页按钮都跳过（2026-11-25 FBIF-合同盖章 黑底「下载」、只有字的「取消选择」都打了 ✓）。
    // 只查平时就摆着的动作按钮：菜单项、选项卡、选择框、侧栏行、表头、手风琴、面包屑这些不是动作按钮，不查；只有图标的按钮不查（另有图标钮规矩）。
    // 手风琴的行按钮 Fluid 不打 data-slot：Base UI 版认 aria-expanded + data-orientation + data-index，Radix 版认 aria-expanded + data-orientation + data-radix-collection-item（2026-11-29 FBIF-One-Api 换值记录：一行一条的折叠列表被报成 11 个没底色的按钮）。
    // 面包屑按 Fluid 的 data-slot 认，不只认英文的 aria-label（2026-11-25 FoodTalks-资讯订阅：面包屑起名「位置」，「微信公众号」「小食代」被报成没底色的按钮）。
    {
      const NOT_ACTION = '[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="option"], [role="tab"], [role="switch"], [role="checkbox"], [role="radio"], [role="combobox"], [aria-haspopup="listbox"], th, [data-sidebar], [data-slot="sidebar"], nav[aria-label*="readcrumb"], [data-slot="breadcrumb"], [data-slot*="accordion"], [data-slot*="tabs"], [data-slot*="toggle"], button[aria-expanded][data-orientation][data-index], button[aria-expanded][data-orientation][data-radix-collection-item]';
      const clear = c => c === 'transparent' || /rgba?\([^)]*,\s*0\)$/.test(c) || /\/\s*0\)$/.test(c);
      const shows = el => { const r = el.getBoundingClientRect(); return r.width > 2 && r.height > 2 && el.checkVisibility(); };
      const textOf = b => { let t = ''; const w = doc.createTreeWalker(b, NodeFilter.SHOW_TEXT); for (let n; (n = w.nextNode());) if (n.textContent.trim() && shows(n.parentElement) && css(n.parentElement).opacity !== '0') t += n.textContent.trim(); return t; };
      const bordered = e => { const s = css(e); return ['Top', 'Right', 'Bottom', 'Left'].every(k => parseFloat(s[`border${k}Width`]) > 0 && s[`border${k}Style`] !== 'none' && !clear(s[`border${k}Color`])); };
      // 底色铺在紧裹着按钮、和它一样大的外层也算（2026-11-25 FoodTalks-资讯订阅：Fluid DatePicker 只有 outline 和 ghost，日期按钮的灰底铺在它外面那层，被报成没底色）；比按钮大的外层（一整条灰底工具栏）不算
      // 几颗按钮并成一颗胶囊、共用外面一层底色（日期和它的「×」）也算：那层里只有按钮、正好裹着它们不留边；一整条灰底工具栏有内边距或别的字，照样不算（2026-11-25 FoodTalks-资讯订阅 栏头日期并成一颗后被报没底色）
      const same = (q, r) => Math.abs(q.left - r.left) <= 1 && Math.abs(q.top - r.top) <= 1 && Math.abs(q.right - r.right) <= 1 && Math.abs(q.bottom - r.bottom) <= 1;
      const group = p => { const kids = [...p.children].filter(shows); if (kids.length < 2 || !kids.every(k => k.matches('button, [role="button"]') || (k.querySelector('button, [role="button"]') && !textOf(k).replace(textOf(k.querySelector('button, [role="button"]')), '')))) return false; const u = kids.map(k => k.getBoundingClientRect()); return same(p.getBoundingClientRect(), { left: Math.min(...u.map(r => r.left)), top: Math.min(...u.map(r => r.top)), right: Math.max(...u.map(r => r.right)), bottom: Math.max(...u.map(r => r.bottom)) }); };
      const wraps = b => { const r = b.getBoundingClientRect(), up = []; for (let p = b.parentElement; p && p !== doc.body; p = p.parentElement) { if (!same(p.getBoundingClientRect(), r)) { if (group(p)) up.push(p); break; } up.push(p); } return up; };
      const ACTION_VERB = /(?:上传|下载|打印|新建|新增|添加|创建|编辑|修改|提交|保存|确认|确定|完成|删除|移除|移出|发送|撤回|撤销|导入|导出|关联|绑定|发布|拒绝|接受|同意|通过|驳回|退回|还原|恢复|复制|分享|邀请|生成|同步|启用|停用|归档)/;
      // 真实 <a> 外链或带下划线链接不查底色；lark-design 不带 href 的 <button class="lark-button--link"> 仅在非动作词且不在上传区时放行
      const linky = (b, t) => b.tagName === 'A' || css(b).textDecorationLine.includes('underline') || !['auto', '0px'].includes(css(b).textUnderlineOffset) || (b.classList.contains('lark-button--link') && !ACTION_VERB.test(t) && !b.closest('.lark-upload'));
      // 飞书组件库合法轻按钮（与 SKILL 保持一致）：非上传区且非独立动作词的蓝字轻按钮（如清空条件、显示）、或返回按钮
      const allowedLightLarkBtn = (b, t) => {
        if (!b.classList.contains('lark-button') || b.closest('.lark-upload')) return false;
        if (ACTION_VERB.test(t)) return false;
        if (b.classList.contains('lark-button--text-primary')) return true;
        if (b.classList.contains('lark-button--text') && (b.className.includes('back') || /^返回$/.test(t) || Boolean(b.querySelector('.i-icon-left, .lucide-arrow-left, .lucide-chevron-left')))) return true;
        return false;
      };
      // 飞书组件库 outlined 按钮本身有边框和白底，text/text-secondary/link(无href) 既无底色又无可见边框（2026-12-08 FBIF-招聘系统 资料页 4 排无框黑字上传）
      const hasSurface = b => {
        const layers = [b, ...b.querySelectorAll('*'), ...wraps(b)].filter(shows);
        const bgLayers = layers.filter(e => !clear(css(e).backgroundColor) || css(e).backgroundImage !== 'none');
        if (b.classList.contains('lark-button')) {
          if (b.classList.contains('lark-button--text') || b.classList.contains('lark-button--text-secondary') || b.classList.contains('lark-button--link')) {
            return bgLayers.length > 0 || bordered(b);
          }
          return bgLayers.length > 0 || layers.some(bordered);
        }
        if (b.classList.contains('lark-attach-field__btn') && b.closest('.lark-attach-field__box')) {
          return bordered(b.closest('.lark-attach-field__box'));
        }
        return bgLayers.length > 0;
      };
      const fills = b => [b, ...b.querySelectorAll('*'), ...wraps(b)].filter(e => shows(e) && (!clear(css(e).backgroundColor) || css(e).backgroundImage !== 'none'));
      // 先画到 1×1 画布上换成屏幕颜色再判断：oklch、lab、color-mix 写的黑底按字面量读不出亮度（2026-11-25 FBIF-合同盖章 Fluid 原版黑底按钮是 lab(2.75 0 0)，这项照样打了 ✓）
      const pen = doc.createElement('canvas').getContext('2d', { willReadFrequently: true });
      const rgba = c => { pen.clearRect(0, 0, 1, 1); pen.fillStyle = '#000'; pen.fillStyle = c; pen.fillRect(0, 0, 1, 1); const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data; return { l: (r + g + b) / 3, a: a / 255 }; };
      const lightPage = clear(css(doc.body).backgroundColor) || rgba(css(doc.body).backgroundColor).l > 128;
      const bare = [], black = [];
      for (const b of doc.querySelectorAll('button, [role="button"]')) {
        if (!shows(b) || b.closest(NOT_ACTION) || b.matches(NOT_ACTION) || b.disabled) continue;
        // 折叠展开按钮不按独立动作按钮查底色
        if (b.hasAttribute('aria-expanded')) continue;
        const t = textOf(b);
        if (!t || linky(b, t) || allowedLightLarkBtn(b, t)) continue;
        if (!hasSurface(b)) { bare.push(`「${t.slice(0, 10)}」`); continue; }
        const f = fills(b);
        if (!f.length) continue;
        // 半透明的灰底（secondary 是 8% 黑）不算黑，只看几乎不透明的底
        const { l, a } = rgba(css(f[0]).backgroundColor);
        if (lightPage && a > 0.9 && l < 60) black.push(`「${t.slice(0, 8)}」`);
      }
      out.push(bare.length ? `✗ 带字的按钮没有底色或边框：${bare.length} 个，例：${[...new Set(bare)].slice(0, 5).join('，')}（Fluid 用 primary/secondary/destructive；lark-design 用 filled/outlined，禁止拿无底无框的 text/text-secondary/无href link 充当独立操作或上传入口）` : '✓ 按钮外观：带字的动作按钮都有清楚的底色或边框');
      out.push(black.length ? `✗ 主按钮是黑的：${black.length} 个，例：${[...new Set(black)].slice(0, 4).join('，')}（主按钮填主色 --fluid-accent 或 lark-design color="primary"）` : '✓ 主按钮颜色：没有黑底按钮');
      // 30b. 飞书上传入口运行态检查：每个可见 .lark-upload 必须有可见拖拽区、表单粘贴附件框或带底色/边框的按钮
      const badUploads = [];
      for (const up of doc.querySelectorAll('.lark-upload')) {
        if (!shows(up)) continue;
        const dragArea = up.querySelector('.lark-upload-drag-area, .lark-attach-field__box');
        if (dragArea && shows(dragArea)) continue;
        const trigBtns = [...up.querySelectorAll('.lark-upload-trigger button, .lark-upload-trigger [role="button"]')].filter(shows);
        if (!trigBtns.length || !trigBtns.some(hasSurface)) {
          badUploads.push(`「${(textOf(up.querySelector('.lark-upload-trigger') || up) || '空上传区').slice(0, 10)}」`);
        }
      }
      out.push(badUploads.length ? `✗ 上传入口退化成无框文字或无可见触发区：${badUploads.length} 处，例：${badUploads.slice(0, 4).join('，')}（必须使用拖拽区或 outlined/filled 按钮）` : '✓ 上传入口：均有可见拖拽区或带框/底色按钮');
      // 30c. 飞书抽屉头检查（2026-12-08 FBIF-招聘系统 候选人抽屉头没头像且上下紧叠方圆两种蓝标签）
      // 仅对明确标记 data-drawer-kind="person"、已知人物抽屉类、或纯人事状态标签（排除「草稿」等通用单据状态）查头像
      const PERSON_ONLY_TAG_RE = /^(?:待入职|在职|离职|离职中|试用期|已入职)$/;
      const badDrawers = [];
      for (const hdr of doc.querySelectorAll('.lark-drawer__header')) {
        if (!shows(hdr)) continue;
        const drawerRoot = hdr.closest('.lark-drawer__content__wrapper, [data-drawer-kind]') || hdr;
        // 组件库的 RecordDrawer 把人物头（DetailHeader）放在抽屉正文顶上、不在 .lark-drawer__header 里，两处一起算抽屉头（2026-12-10 FBIF-招聘系统 候选人抽屉换成 RecordDrawer 后误报缺头像）
        const heads = [hdr, ...drawerRoot.querySelectorAll('.lark-pl-rdrawer__header')];
        const inHeads = sel => heads.flatMap(h => [...h.querySelectorAll(sel)]);
        const tags = inHeads('.lark-tag').filter(shows);
        const shapes = new Set(tags.map(t => (t.classList.contains('lark-tag-round') ? 'round' : 'rect')));
        if (tags.length >= 2 && shapes.size >= 2) badDrawers.push('方角与圆角标签混叠');
        else if (tags.length >= 2) badDrawers.push(`抽屉头叠放 ${tags.length} 个标签`);
        const isPersonDrawer =
          drawerRoot.getAttribute('data-drawer-kind') === 'person' ||
          Boolean(hdr.querySelector('[data-drawer-kind="person"]')) ||
          drawerRoot.classList.contains('hr-cand-drawer') ||
          drawerRoot.classList.contains('hr-person') ||
          tags.some(t => PERSON_ONLY_TAG_RE.test(textOf(t)));
        const hasAvatar = inHeads('.lark-avatar').some(shows);
        const isSkeleton = inHeads('.lark-skeleton, .hr-skeleton').length > 0;
        if (isPersonDrawer && !hasAvatar && !isSkeleton) badDrawers.push('人物详情抽屉头缺少头像');
      }
      out.push(badDrawers.length ? `✗ 抽屉头规范违规：${badDrawers.join('，')}（人物详情抽屉头照飞书人事范式 B：左大头像 + 右姓名 + 次行单个状态标签与 1px 细竖线分隔）` : '✓ 抽屉头：人物抽屉有头像且无混叠打架的标签');
    }

    // 32. 卡片上挂状态短词（2026-11-25 FBIF-演讲嘉宾同步：嘉宾卡上「● 官网也改过」「缺名字」，用户：「超级难看和恶心人」「谁看得懂」）。
    // 卡片和列表行上不挂状态胶囊；要人做的事写成按钮（「补头像」），状态写进点开的框里。查卡片里不是按钮的小胶囊。
    {
      const pills = [];
      for (const card of doc.querySelectorAll('[data-slot="card"]')) {
        for (const e of card.querySelectorAll('span, div, p')) {
          if (e.closest('button, [role="button"]') || !e.checkVisibility()) continue;
          const r = e.getBoundingClientRect(), c = css(e), t = e.textContent.trim();
          // 圆的（宽不比高多）是头像的首字，不是胶囊（2026-11-25 FoodTalks-资讯订阅：来源头像「三」「蓝」被报成状态词）
          if (!t || t.length > 10 || r.height > 28 || r.height < 12 || r.width <= r.height + 2 || e.querySelector('img')) continue;
          const painted = !/^(transparent|rgba\([^)]*,\s*0\))$/.test(c.backgroundColor) || parseFloat(c.borderTopWidth) > 0;
          if (painted && parseFloat(c.borderTopLeftRadius) >= r.height / 2 - 1) pills.push(`「${t}」`);
        }
      }
      out.push(pills.length ? `✗ 卡片上挂了状态短词：${pills.length} 个，例：${[...new Set(pills)].slice(0, 4).join('，')}（卡片上不挂状态；要人做的事写成按钮，状态写进点开的框里）` : '✓ 卡片状态词：卡片上没有挂状态胶囊');
    }

    // 33. 按钮里图标和字不在一行（2026-11-25 FBIF-电脑端群发工具 设置 → 关于「打开日志文件夹」：图标当子元素塞进 Fluid 按钮，
    // 按钮把子元素包进同一个块，图标叠到字上面、字掉出按钮，「字的上下」量不出来）。带图标的按钮，图标整个在字上面或下面就算。
    {
      const seen = e => e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
      const range = doc.createRange(), split = [];
      for (const b of doc.querySelectorAll('button, [role="button"]')) {
        if (!seen(b)) continue;
        const icon = [...b.querySelectorAll('svg')].find(s => seen(s) && s.getBoundingClientRect().height > 4);
        if (!icon) continue;
        let line = null, t = '';
        const w = doc.createTreeWalker(b, NodeFilter.SHOW_TEXT);
        for (let n; !line && (n = w.nextNode());) {
          // 只给读屏的字（1px 的 sr-only）不算
          if (!n.textContent.trim() || !seen(n.parentElement) || n.parentElement.getBoundingClientRect().width <= 1) continue;
          range.selectNodeContents(n);
          const r = range.getBoundingClientRect();
          if (r.height) { line = r; t = n.textContent.trim(); }
        }
        const r = icon.getBoundingClientRect();
        if (line && (r.bottom <= line.top + 1 || r.top >= line.bottom - 1)) split.push(`「${t.slice(0, 8)}」`);
      }
      out.push(split.length ? `✗ 按钮里图标和字不在一行：${split.length} 个，例：${[...new Set(split)].slice(0, 4).join('，')}（图标用按钮的 leadingIcon；要换图标动画就把图标和字包进一个 inline-flex）` : '✓ 按钮图标：图标和字都在一行');
    }

    // 34. 卡片被撑高、底下空一截（2026-11-25 FoodTalks-资讯订阅 热点专页：报道到之前先排的骨架比卡片高，和卡片叠在同一格，卡片被拉成骨架那么高，标题底下空出 12，用户：这个页面有点乱）。
    // 竖排的卡片，最后一样东西底下加上自己的下内边距，离卡片底边还多出 4px 以上就算；同一排并肩的卡片拉成一样高是故意的，Fluid 卡片最小高度撑出来的也不算。
    {
      const tall = [];
      const cards = [...doc.querySelectorAll('[data-slot="card"]')].filter(visible);
      const beside = (a, b) => { const r = a.getBoundingClientRect(), o = b.getBoundingClientRect(); return o.top < r.bottom - 1 && o.bottom > r.top + 1 && (o.right <= r.left + 1 || o.left >= r.right - 1); };
      for (const c of cards) {
        const s = css(c), rc = c.getBoundingClientRect();
        if (s.flexDirection !== 'column' || rc.height <= (parseFloat(s.minHeight) || 0) + 1 || cards.some(o => o !== c && beside(c, o))) continue;
        const flow = [...c.children].filter(k => !['absolute', 'fixed'].includes(css(k).position) && visible(k));
        if (!flow.length) continue;
        const end = Math.max(...flow.map(k => k.getBoundingClientRect().bottom + (parseFloat(css(k).marginBottom) || 0))) + parseFloat(s.paddingBottom) + parseFloat(s.borderBottomWidth);
        if (rc.bottom - end > 4) tall.push(`${Math.round(rc.bottom - end)}px「${c.textContent.trim().slice(0, 10)}」`);
      }
      out.push(tall.length ? `✗ 卡片被撑高、底下空一截：${tall.length} 张，例：${tall.slice(0, 3).join('，')}（多半是和更高的骨架叠在一格被拉高：叠放的外层加 items-start，骨架照卡片的行高排）` : '✓ 卡片高度：没有被撑高、底下空一截的');
    }

    // 35. 说明字用了主色（2026-11-25 FBIF-演讲嘉宾同步 对照框：「官网上有人改过中文职位、英文职位，发出去会换成表里的」整句主色蓝字，
    // 看着像链接，用户：「这句话不清晰」）。不是链接、按钮、选中项的字，颜色和 --fluid-accent 一样就算；说明用 Fluid 的 Banner。
    {
      const probe = doc.createElement('span');
      probe.style.color = 'var(--fluid-accent)';
      doc.body.appendChild(probe);
      const accent = css(probe).color;
      probe.remove();
      const blue = [];
      if (accent !== css(doc.body).color) {
        const w = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
        for (let n; (n = w.nextNode());) {
          const e = n.parentElement, t = n.textContent.trim();
          if (!t || !e || !visible(e) || e.closest('a, button, [role="button"], [role="link"], [role="tab"], [role="option"], [role="menuitem"], [aria-current], [aria-selected="true"]')) continue;
          if (css(e).color === accent) blue.push(`「${t.slice(0, 12)}」`);
        }
      }
      out.push(blue.length ? `✗ 说明字用了主色：${blue.length} 处，例：${[...new Set(blue)].slice(0, 4).join('，')}（主色字像链接，看不出是说明；说明用 Fluid 的 Banner）` : '✓ 说明字颜色：不是链接和按钮的字都没用主色');
    }

    // 36. 状态、按钮、空状态的字太口语（2026-11-25「这种口语化的描述，超级难看和恶心人」，2026-11-26 发布台样稿又犯：
    // 「和官网上那位是同一人」「照片都齐了」「没填名字」，用户：「这些状态，我感觉有点太口语化了」）。
    // 只看界面自己写的短字（按钮、14 字以内的一段字），输入框、正文、长文不看；写法照 文字排版.md：已X、待X、暂无X，按钮写动作。
    {
      const COLLOQ = /(了$|[一那这哪]位|没有要|还没|没填|没成功|一下|[吧呢啦咯哦]$|都(齐|公开|好|发|完|有))/;
      const talky = [];
      const w = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
      for (let n; (n = w.nextNode());) {
        const e = n.parentElement, t = n.textContent.trim();
        if (!t || t.length > 14 || !e || !visible(e) || e.closest('input, textarea, [contenteditable="true"], article, .prose, .typeset, [data-user-text]')) continue;
        const own = (e.closest('button, [role="button"], [role="status"], [role="alert"]') || e).textContent.trim();
        if (COLLOQ.test(t) || (own.length <= 14 && COLLOQ.test(own))) talky.push(`「${own.length <= 14 ? own : t}」`);
      }
      out.push(talky.length ? `✗ 字太口语：${new Set(talky).size} 处，例：${[...new Set(talky)].slice(0, 5).join('，')}（状态写 已X、待X，空状态写 暂无X，按钮写动作；不写整句）` : '✓ 口语：按钮、状态和空状态的短字都是书面写法');
    }

    // 37. 滚动条一出一收改版面（2026-11-30 资讯订阅左栏：只在要滚时让行的右边让 4，渠道展开收起到一半滚动条出来，整栏连同行尾箭头横跳 4px，用户先发现的）：
    // 要给滚动条让位就一直让着，或者照 Fluid 浮在上面。两样都查：滚动区的状态标记（Base UI 的 data-has-overflow-y 这类）一翻，里面的东西横着竖着挪没挪；
    // 显示经典滚动条时（系统设置里「始终显示滚动条」），会滚的区域没写 scrollbar-gutter: stable，内容一长滚动条占位，里面的东西也挪。
    // 同日 Codex 审查：翻标记是在真页面上改，只停这一块的过渡、同一轮里改完就还原（出错也还原）；先限量再量（能展开收起的和图标先算进去，凑够 300 个）；
    // 能展开收起的认 aria-expanded 但不带 aria-haspopup 的（下拉菜单不算）和 details，里面有这种的挪了才是 ✗，其余换内容时一起挪，只提醒。
    {
      const FLAGS = ['data-has-overflow-x', 'data-has-overflow-y', 'data-overflow-x-start', 'data-overflow-x-end', 'data-overflow-y-start', 'data-overflow-y-end', 'data-scrolling'];
      const DISCLOSE = '[aria-expanded]:not([aria-haspopup]), details';
      const MARK = 'data-page-check-still';
      const hosts = [...doc.querySelectorAll('*')].filter(el => (FLAGS.some(f => el.hasAttribute(f)) || el.matches('[data-slot="scroll-area"], [data-slot="scroll-area-viewport"]')) && el.checkVisibility() && el.getBoundingClientRect().width > 0);
      const still = doc.createElement('style');
      still.textContent = `[${MARK}], [${MARK}] *, [${MARK}] *::before, [${MARK}] *::after { transition: none !important; }`;
      const shifted = [], swapped = [];
      doc.head.appendChild(still);
      try {
        for (const host of hosts) {
          const all = [...host.querySelectorAll('*')].filter(e => !e.closest('[data-slot="scroll-area-scrollbar"]'));
          const kids = [...new Set([...all.filter(e => e.matches(`${DISCLOSE}, svg`)), ...all])].slice(0, 300);
          const at = () => kids.map(e => { const r = e.getBoundingClientRect(); return r.width > 0 ? [r.left, r.top, r.width, r.height] : null; });
          host.setAttribute(MARK, '');
          try {
            const base = at();
            for (const f of FLAGS) {
              const had = host.getAttribute(f);
              let now;
              try {
                if (had === null) host.setAttribute(f, ''); else host.removeAttribute(f);
                now = at();
              } finally {
                if (had === null) host.removeAttribute(f); else host.setAttribute(f, had);
              }
              let worst = 0, who = null, way = '';
              now.forEach((b, i) => {
                const a = base[i];
                if (!a || !b) return;
                const dx = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[2] - a[2])), dy = Math.max(Math.abs(b[1] - a[1]), Math.abs(b[3] - a[3]));
                if (Math.max(dx, dy) > worst) { worst = Math.max(dx, dy); who = kids[i]; way = dx >= dy ? '横着' : '竖着'; }
              });
              if (worst > 0.5) (host.querySelector(DISCLOSE) ? shifted : swapped).push(`${name(host)} 的 ${f} ${had === null ? '出现' : '消失'}时，${name(who)} ${way}挪了 ${Math.round(worst * 10) / 10}px`);
            }
          } finally {
            host.removeAttribute(MARK);
          }
        }
      } finally {
        still.remove();
      }
      const probe = doc.createElement('div');
      probe.style.cssText = 'position:absolute;top:-999px;width:100px;height:100px;overflow:scroll';
      doc.body.appendChild(probe);
      const classic = probe.offsetWidth - probe.clientWidth > 0;
      probe.remove();
      const ungutter = classic ? [...doc.querySelectorAll('*')].filter(el => { const c = css(el); return el !== doc.documentElement && el !== doc.body && c.overflowY === 'auto' && c.scrollbarWidth !== 'none' && !c.scrollbarGutter.includes('stable') && !inPopup(el) && el.clientHeight >= 80 && el.clientWidth >= 120 && el.checkVisibility(); }) : [];
      const growing = ungutter.filter(el => el.querySelector(DISCLOSE));
      out.push(shifted.length ? `✗ 滚动条一出一收改版面：${shifted.slice(0, 3).join('；')}（给滚动条让位就一直让着，或者照 Fluid 浮在上面）`
        : `✓ 滚动条一出一收：${hosts.length} 个滚动区的状态标记翻过，有展开收起的都没挪`);
      if (swapped.length) out.push(`△ 滚动条一出一收会挪，但里面没有展开收起，人眼看换内容时挪一下要不要紧：${swapped.slice(0, 3).join('；')}`);
      if (growing.length) out.push(`✗ 经典滚动条一出就挤：${growing.length} 个会滚、里面能展开收起的区域没写 scrollbar-gutter: stable，例：${growing.slice(0, 3).map(name).join('，')}`);
      if (ungutter.length > growing.length) out.push(`△ 经典滚动条：${ungutter.length - growing.length} 个会滚的区域没写 scrollbar-gutter: stable，里面不会展开收起，内容变长时才挤，例：${ungutter.filter(el => !growing.includes(el)).slice(0, 3).map(name).join('，')}`);
    }

    // 38. 表格列里的东西和表头字对不齐（2026-11-30 资讯订阅后台来源表：收藏、订阅、极速三列，开关比表头字往右偏 12，用户：最基本的对齐都不会做了是吗）：
    // 每一列按格子自己的对齐方向（text-align 左、中、右）拿表头的字和格子里看得见的东西（字、图标、开关、选择框、头像、输入框）比，差 2px 以内才算齐；
    // 表头量字连同旁边的图标和排序箭头的空位（居中的列只量字），表头没字只有控件（全选框）就比中线；藏了字的控件常带着原来那一行的左右空白。
    // 同日 Codex 审查：跨行跨列按真实的格子位置配对，表头表体拆成两张表的去下面左边对齐的那张找表体，一行也算，配不上的报没查，不报通过。
    {
      const CONTROLS = 'svg, img, input, select, textarea, [role="switch"], [role="checkbox"], [role="radio"]';
      const boxOf = boxes => (boxes.length ? { left: Math.min(...boxes.map(b => b.left)), right: Math.max(...boxes.map(b => b.right)) } : null);
      const textBoxes = cell => {
        const boxes = [];
        const w = doc.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
        for (let n; (n = w.nextNode());) {
          const e = n.parentElement;
          if (!n.textContent.trim() || !e || e.closest('svg') || !visible(e) || e.getBoundingClientRect().width <= 1) continue;
          const rg = doc.createRange(); rg.selectNodeContents(n);
          const r = rg.getBoundingClientRect(); if (r.width) boxes.push(r);
        }
        return boxes;
      };
      const controlBoxes = cell => [...cell.querySelectorAll(CONTROLS)].filter(e => visible(e) && e.getBoundingClientRect().width > 1).map(e => e.getBoundingClientRect());
      // 表头字旁边给排序箭头、图标留的空位（Fluid 表头字后面固定留 14px 的箭头格，没排序时是空的）：右对齐的列，数字对的是这格的右边；只认紧挨着字（8px 内、同一行）的，拖宽度的把手这类不算
      const slotBoxes = th => [...th.querySelectorAll('[aria-hidden="true"], svg')].map(e => e.getBoundingClientRect()).filter(r => r.width > 1 && r.width <= 24 && r.height <= 24);
      const side = cell => { const a = css(cell).textAlign; return a === 'right' || a === 'end' || a === '-webkit-right' ? 'right' : a === 'center' || a === '-webkit-center' ? 'center' : 'left'; };
      // 每行每一列是哪一格（跨行、跨列都摊开）
      const grid = rows => {
        const g = [];
        rows.forEach((r, y) => {
          g[y] ??= [];
          let x = 0;
          for (const c of r.cells) {
            while (g[y][x]) x++;
            for (let dy = 0; dy < (c.rowSpan || 1); dy++) for (let dx = 0; dx < (c.colSpan || 1); dx++) (g[y + dy] ??= [])[x + dx] = c;
            x += c.colSpan || 1;
          }
        });
        return g;
      };
      const tables = [...doc.querySelectorAll('table')].filter(t => visible(t) && !(modal && !modal.contains(t)));
      const bodyRows = t => [...t.querySelectorAll('tbody tr')].filter(visible);
      const skew = [];
      let cols = 0, blind = 0;
      for (const table of tables) {
        const headRows = [...(table.tHead?.rows ?? [])];
        if (!headRows.length) continue;
        let rows = bodyRows(table);
        if (!rows.length) {
          const hr = table.getBoundingClientRect();
          const twin = tables.find(t => t !== table && !t.tHead?.rows.length && bodyRows(t).length && Math.abs(t.getBoundingClientRect().left - hr.left) <= 2 && t.getBoundingClientRect().top >= hr.bottom - 2);
          rows = twin ? bodyRows(twin) : [];
        }
        const heads = grid(headRows).at(-1) ?? [];
        const body = grid(rows.slice(0, 40));
        let checked = 0;
        heads.forEach((th, x) => {
          if (!th || (th.colSpan || 1) > 1 || heads.indexOf(th) !== x) return;
          const cells = [...new Set(body.map(r => r[x]))].filter(c => c && (c.colSpan || 1) === 1);
          const words = textBoxes(th), ht = boxOf(words), hs = ht && boxOf([...words, ...slotBoxes(th).filter(r => r.left - ht.right <= 8 && ht.left - r.right <= 8 && r.bottom > words[0].top && r.top < words[0].bottom)]), hc = ht ? null : boxOf(controlBoxes(th));
          if (!ht && !hc) return;
          const gaps = cells.map(c => {
            const b = boxOf([...textBoxes(c), ...controlBoxes(c)]);
            if (!b) return undefined;
            const way = hc ? 'center' : side(c), h = hc ?? (way === 'center' ? ht : hs);
            const d = way === 'right' ? b.right - h.right : way === 'center' ? (b.left + b.right - h.left - h.right) / 2 : b.left - h.left;
            return Math.abs(d) > 2 ? d : null;
          }).filter(g => g !== undefined);
          if (!gaps.length) return;
          checked++;
          const bad = gaps.filter(g => g !== null);
          if (bad.length && bad.length * 2 >= gaps.length) skew.push(`「${th.textContent.trim().slice(0, 8) || '没字的列'}」列格子里的东西比表头${bad[0] > 0 ? '靠右' : '靠左'} ${Math.round(Math.abs(bad[0]))}px（${bad.length}/${gaps.length} 格）`);
        });
        cols += checked;
        if (!checked) blind++;
      }
      if (skew.length) out.push(`✗ 表格列和表头对不齐：${skew.slice(0, 4).join('，')}（格子里的控件去掉多余的左右空白，或表头跟着同样对齐）`);
      else if (cols) out.push(`✓ 表格列：${cols} 列格子里的东西都和表头对齐`);
      if (blind) out.push(`△ 表格列：${blind} 张带表头的表没查成（找不到表体或没有能比的列），人眼看一下`);
      if (!tables.some(t => t.tHead?.rows.length)) out.push('– 表格列：这页没有带表头的表格，没查');
    }

    // 39. 输入框拿到焦点，圆角把光标和第一个字切掉（2026-12-03 FoodTalks-客户投稿 同事试用：「这里你的圆弧形把光标挡住了」「字也会被挡住」。
    // 全站给拿到焦点的东西加了 8px 圆角，标题框没有内边距、字又大，一圆就把左上角的光标和第一个字切了）。
    // 每个看得见的输入框真拿一次焦点再量：圆角在第一行字顶那个高度往里切多宽，比字的起点还靠里就算。量完把焦点还回去。
    {
      const fields = [...doc.querySelectorAll('textarea, input:not([type]), input[type="text"], input[type="search"], input[type="url"], input[type="email"], input[type="tel"], input[type="number"], input[type="password"]')].filter(el => visible(el) && !el.disabled);
      const before = doc.activeElement, cut = [];
      for (const el of fields) {
        el.focus({ preventScroll: true });
        const c = css(el), r = parseFloat(c.borderTopLeftRadius) || 0;
        if (!r) continue;
        const fs = parseFloat(c.fontSize), lh = parseFloat(c.lineHeight) || fs * 1.2;
        const x = (parseFloat(c.borderLeftWidth) || 0) + (parseFloat(c.paddingLeft) || 0);
        const y = (parseFloat(c.borderTopWidth) || 0) + (parseFloat(c.paddingTop) || 0) + Math.max(0, (lh - fs) / 2);
        const eaten = y >= r ? 0 : r - Math.sqrt(r * r - (r - y) * (r - y));
        if (x < eaten - 0.5) cut.push(`「${el.getAttribute('aria-label') || el.placeholder || name(el)}」圆角 ${r}，字从 ${Math.round(x)}px 起，角上切进 ${eaten.toFixed(1)}px`);
      }
      if (before && before !== doc.body && before.focus) before.focus({ preventScroll: true }); else if (doc.activeElement && doc.activeElement !== doc.body) doc.activeElement.blur();
      if (cut.length) out.push(`✗ 输入框圆角切字：${cut.length} 处，例：${cut.slice(0, 3).join('；')}（没有内边距的框不吃全站的焦点圆角，或给它留出内边距）`);
      else if (fields.length) out.push(`✓ 输入框圆角：${fields.length} 个输入框拿到焦点时，圆角都没切到第一个字`);
      else out.push('– 输入框圆角：这页没有看得见的输入框，没查');
    }

    // 40. 只有图标的按钮指上去要说人话（2026-12-03 同事试用：「鼠标悬停应该有文字提示，现在不知道是干啥的」，工具条一排图标一个都指不出字）。
    // 没有名字（aria-label、title、藏着的字都没有）直接算；有名字的，没写 title 就真指一下，等提示框出来。最多指 30 个，其余的说没查。
    {
      const iconOnly = [...doc.querySelectorAll('button, [role="button"], [role="tab"], a[href]')].filter(el => visible(el) && !label(el) && el.querySelector('svg, img, i'));
      const nameless = iconOnly.filter(el => !(el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('aria-labelledby') || el.textContent.trim()));
      // 提示框认三种：写了 role=tooltip 的、data-slot 带 tooltip 的、挂在弹层容器里的（Fluid 的提示框两样都不写，只在 data-base-ui-portal 里多出一块有字的；2026-12-03 在 FoodTalks-客户投稿 真页面上 12 个有提示的按钮全被报成没提示）
      const tips = () => [...new Set([document, doc])].flatMap(d => [...d.querySelectorAll('[role="tooltip"], [data-slot*="tooltip"], [data-base-ui-portal] *, [data-radix-popper-content-wrapper] *')]).filter(t => !t.children.length && t.checkVisibility() && t.textContent.trim());
      const fire = (el, types, x, y) => types.forEach(type => el.dispatchEvent(new (type.startsWith('pointer') ? win.PointerEvent : win.MouseEvent)(type, { bubbles: !/enter|leave/.test(type), cancelable: true, composed: true, clientX: x, clientY: y, view: win, pointerType: 'mouse' })));
      // 指的是按钮正中最上面那一层（提示的触发点可能是铺在按钮里的一层垫子），进、出的事件从按钮到那一层挨个给
      const pathTo = (el, x, y) => { const deep = doc.elementFromPoint(x, y), path = []; for (let p = deep && el.contains(deep) ? deep : el; p; p = p.parentElement) { path.push(p); if (p === el) break; } return path; };
      const silent = [];
      const toHover = iconOnly.filter(el => !nameless.includes(el) && !el.getAttribute('title') && !el.disabled).slice(0, 30);
      for (const el of toHover) {
        const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, had = tips().length;
        const path = pathTo(el, x, y), top = path[0], down = [...path].reverse();
        fire(top, ['pointerover'], x, y); down.forEach(p => fire(p, ['pointerenter'], x, y));
        fire(top, ['mouseover'], x, y); down.forEach(p => fire(p, ['mouseenter'], x, y));
        fire(top, ['pointermove', 'mousemove'], x, y);
        let shown = false;
        for (let i = 0; i < 12 && !shown; i++) { await new Promise(r2 => setTimeout(r2, 100)); shown = tips().length > had || path.some(p => p.hasAttribute('data-popup-open')); }
        fire(top, ['pointerout'], x, y); path.forEach(p => fire(p, ['pointerleave'], x, y));
        fire(top, ['mouseout'], x, y); path.forEach(p => fire(p, ['mouseleave'], x, y));
        if (!shown) silent.push(`「${el.getAttribute('aria-label') || el.textContent.trim()}」`);
        for (let i = 0; i < 10 && tips().length > had; i++) await new Promise(r2 => setTimeout(r2, 60));
      }
      const rest = iconOnly.length - nameless.length - toHover.length - iconOnly.filter(el => !nameless.includes(el) && el.getAttribute('title')).length;
      if (nameless.length) out.push(`✗ 图标按钮没有名字：${nameless.length} 个只有图标的按钮连名字都没有，例：${nameless.slice(0, 3).map(name).join('，')}`);
      if (silent.length) out.push(`✗ 图标按钮指上去没提示：${silent.length} 个，例：${silent.slice(0, 5).join('，')}（用组件库的提示框，指上去写它是干什么的；脚本是模拟指的，报了先真指一下确认）`);
      if (!nameless.length && !silent.length) out.push(iconOnly.length ? `✓ 图标按钮：${iconOnly.length} 个只有图标的按钮都有名字，指上去有提示${rest > 0 ? `（另有 ${rest} 个没指）` : ''}` : '– 图标按钮：这页没有只有图标的按钮，没查');
    }

    // 41. 中文界面里夹着英文（2026-12-03 同事试用：侧栏按钮指上去写 Toggle Sidebar；同日自查又翻出 Open user menu、Close、Sidebar）。
    // 页面语言写的是中文才查。看得见的字、藏给读屏的字、aria-label、title、placeholder、alt 里整段是普通英文词句的算；FoodTalks、FBIF、PDF 这类专名不算；输入框里的字、正文不看。
    if (/^zh/i.test(doc.documentElement.lang || document.documentElement.lang)) {
      const EN = /^[A-Za-z][a-z]{1,}(?:[ -][A-Za-z]?[a-z]+)*[.!?…]?$/;
      const SKIP = 'input, textarea, [contenteditable="true"], article, .prose, .typeset, [data-user-text], code, pre, kbd, svg, script, style';
      const found = new Set();
      for (const el of all) {
        if (el.closest(SKIP) && !el.matches('input, textarea')) continue;
        if (!visible(el)) continue;
        for (const a of ['aria-label', 'title', 'placeholder', 'alt']) { const v = el.getAttribute(a)?.trim(); if (v && v.length >= 3 && EN.test(v)) found.add(`${a}="${v}"`); }
      }
      const w = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
      for (let n; (n = w.nextNode());) {
        const e = n.parentElement, t = n.textContent.trim();
        if (!e || t.length < 3 || !EN.test(t) || e.closest(SKIP) || !visible(e)) continue;
        found.add(`「${t}」`);
      }
      out.push(found.size ? `✗ 中文界面里的英文：${found.size} 处，例：${[...found].slice(0, 6).join('，')}（换成中文；写死在组件里的报给组件库）` : '✓ 英文：看得见的字、读屏的字和提示里没有落下的英文');
    } else out.push('– 英文：页面语言没写成中文（html lang），没查');

    // 42. 占位字和真字叠在一起（2026-12-03 同事试用：贴来的图片说明和「图片说明」占位字重叠。占位字靠样式猜空不空，说明后面带个换行就猜错了）。
    // 能打字的地方，已经有字了，那一块上还挂着一条不占地方的占位字（::before、::after 写了字、绝对定位或浮动）就算。
    {
      const overlap = [];
      for (const el of all) {
        if (!(el.isContentEditable || el.closest('[contenteditable="true"]')) || !visible(el) || !el.textContent.replace(/[\s​﻿]/g, '')) continue;
        for (const pseudo of ['::before', '::after']) {
          const p = win.getComputedStyle(el, pseudo);
          let text = p.content;
          if (!text || text === 'none' || text === 'normal') continue;
          const attr = /^attr\(([^)]+)\)/.exec(text);
          text = attr ? el.getAttribute(attr[1].trim()) ?? '' : text.replace(/^["']|["']$/g, '');
          if (text.trim().length < 2 || p.display === 'none' || p.visibility === 'hidden' || +p.opacity === 0) continue;
          if (p.position !== 'absolute' && p.float === 'none') continue;
          overlap.push(`${name(el)} 上的「${text.trim()}」`);
        }
      }
      out.push(overlap.length ? `✗ 占位字叠在字上：${overlap.length} 处，例：${overlap.slice(0, 3).join('，')}（空不空用程序打记号，不靠样式猜）` : '✓ 占位字：能打字的地方有了字，占位字都收起来了');
    }

    // 43. 基本对齐体检（2026-12-10 用户定：「你连最基本的对齐。都做不到」「我最烦的事情之一就是没有对齐」）：
    // 查五类最常见的不对齐：
    // (a) 横排同组卡片/指标/页签/分段按钮高矮不一（例：MetricStrip 64px vs 82px）；
    // (b) 头部/行里的头像、图标、装饰竖条与紧邻文字块中线偏差 > 2px（例：DetailHeader/PageSection 误用 flex-start）；
    // (c) 水平键值行（dt/dd 或 label/value）顶边与中线全错位 > 2px；
    // (d) 左侧带短标签的横排行（如 preview-row + preview-label）控件折行后掉到标签正下方，未对齐首列控件（2026-12-10 按钮页「已禁用」掉到「默认」底下）；
    // (e) 导航式步骤条（lark-steps--navigation）右侧分隔箭头与标题中线偏差 > 2px。
    {
      const skew = [];
      const midY = el => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; };
      // (a) 同组横排按钮/页签/指标高矮不一
      const rowGroups = [...doc.querySelectorAll('[role="tablist"], [role="radiogroup"], .lark-pl-metrics__group, .lark-radio-group--button')].filter(visible);
      for (const g of rowGroups) {
        if (css(g).flexDirection === 'column') continue;
        const kids = [...g.children].filter(el => visible(el) && el.matches('button, [role="tab"], [role="radio"], label') && el.getBoundingClientRect().width > 12);
        if (kids.length < 2) continue;
        // 只比真在同一行的兄弟
        const y0 = midY(kids[0]);
        const sameRow = kids.filter(k => Math.abs(midY(k) - y0) < Math.max(24, kids[0].getBoundingClientRect().height));
        if (sameRow.length < 2) continue;
        const hs = sameRow.map(k => Math.round(k.getBoundingClientRect().height));
        if (Math.max(...hs) - Math.min(...hs) > 2) {
          skew.push(`同组高矮不一 ${name(g)}（${hs.join('/')}px）`);
        }
      }
      // (b) 头像/图标/装饰竖条与右侧正文块中线偏差
      const heads = [...doc.querySelectorAll('.lark-pl-detail-head, .lark-pl-section__head, .lark-pl-section__head-main, .lark-pl-section__title-row, .lark-pl-hub-card__body--right, .hr-person-head')].filter(visible);
      for (const h of heads) {
        const kids = [...h.children].filter(el => visible(el) && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0);
        if (kids.length < 2) continue;
        const a = kids[0], b = kids[1];
        // 换行堆成上下两行的不算
        if (Math.abs(a.getBoundingClientRect().left - b.getBoundingClientRect().left) < 4) continue;
        const d = Math.abs(midY(a) - midY(b));
        if (d > 2) skew.push(`中线错位 ${name(h)}（${name(a)} 与 ${name(b)} 差 ${d.toFixed(1)}px）`);
      }
      // (c) 水平键值行（dl > div 含 dt + dd）上下错位
      for (const row of [...doc.querySelectorAll('dl > div')].filter(visible)) {
        const dt = row.querySelector(':scope > dt'), dd = row.querySelector(':scope > dd');
        if (!dt || !dd || !visible(dt) || !visible(dd)) continue;
        if (Math.abs(dt.getBoundingClientRect().left - dd.getBoundingClientRect().left) < 8) continue; // 垂直排布
        const topD = Math.abs(dt.getBoundingClientRect().top - dd.getBoundingClientRect().top);
        const midD = Math.abs(midY(dt) - midY(dd));
        if (topD > 2 && midD > 2) skew.push(`键值错位「${dt.textContent.trim().slice(0, 10)}」（顶差 ${topD.toFixed(1)}px，中线差 ${midD.toFixed(1)}px）`);
      }
      // (d) 左侧带短标签的横排行：折行控件掉到标签列底下，或标签与首行控件中线错位
      for (const row of [...doc.querySelectorAll('.preview-row')].filter(visible)) {
        const kids = [...row.children].filter(visible);
        if (kids.length < 2 || !kids[0].classList.contains('preview-label')) continue;
        const lbl = kids[0];
        const controls = kids[1].classList.contains('preview-controls') ? [...kids[1].children].filter(visible) : kids.slice(1);
        if (!controls.length) continue;
        const r0 = controls[0].getBoundingClientRect();
        const lr = lbl.getBoundingClientRect();
        // 并排模式（非手机竖排堆叠）时才查左列与首行中线
        if (r0.left > lr.right - 2) {
          const dropped = controls.filter(c => c.getBoundingClientRect().left < r0.left - 2 && c.getBoundingClientRect().top > r0.top + 4);
          if (dropped.length) skew.push(`折行掉到标签底下「${lbl.textContent.trim().slice(0, 8)}」（首列 ${Math.round(r0.left)}px，折行落到 ${Math.round(dropped[0].getBoundingClientRect().left)}px）`);
          const firstRowControls = controls.filter(c => Math.abs(c.getBoundingClientRect().top - r0.top) < 16);
          const row1Top = Math.min(...firstRowControls.map(c => c.getBoundingClientRect().top));
          const row1Bot = Math.max(...firstRowControls.map(c => c.getBoundingClientRect().bottom));
          const row1Mid = (row1Top + row1Bot) / 2;
          const md = Math.abs(midY(lbl) - row1Mid);
          if (md > 2 && css(row).alignItems !== 'flex-start') skew.push(`标签未对齐首行「${lbl.textContent.trim().slice(0, 8)}」（中线差 ${md.toFixed(1)}px）`);
        }
      }
      // (e) 导航式步骤条分隔箭头与标题中线偏差
      for (const st of [...doc.querySelectorAll('.lark-steps--navigation .lark-steps__item')].filter(visible)) {
        const arrow = st.querySelector('.lark-steps__item-arrow'), title = st.querySelector('.lark-steps__item-title');
        if (!arrow || !title || !visible(arrow) || !visible(title)) continue;
        const icon = arrow.querySelector('svg') || arrow;
        const d = Math.abs(midY(icon) - midY(title));
        if (d > 2) skew.push(`步骤条箭头错位「${title.textContent.trim().slice(0, 8)}」（中线差 ${d.toFixed(1)}px）`);
      }
      out.push(skew.length ? `✗ 基本对齐：${skew.length} 处偏差 > 2px，例：${[...new Set(skew)].slice(0, 4).join('；')}` : `✓ 基本对齐：同组等高、头部中线、折行标签列、步骤箭头与水平键值全部对齐（偏差 ≤ 2px）`);
    }

    // 44. 短通知、提示卡、气泡里单颗小按钮独占底行（2026-12-11 FBIF-电脑端群发工具：「能一行解决的，你非得分成三行」「什么单独按钮占一行」）：
    // 扫所有可见的通知、提示条、气泡、折叠内容与轻量小卡（宽 ≤ 520px、高 ≤ 220px），里面只有 1 颗非关闭的带字动作按钮，且所有文字都在它上方结束、没有任何元素跟它同一行时报错。
    {
      const orphan = [];
      const boxes = [...doc.querySelectorAll('[role="alert"], .lark-notification__notice-content, .lark-notice, .lark-popover-content, .lark-collapse-content-box, .lark-card')].filter(el => {
        if (!visible(el)) return false;
        const r = el.getBoundingClientRect();
        return r.width >= 140 && r.width <= 520 && r.height >= 40 && r.height <= 220;
      });
      const isCloseBtn = b => b.matches('.lark-notification__notice-close, .lark-notice__close, [aria-label="关闭"], [aria-expanded]') || (!b.textContent.trim() && b.getBoundingClientRect().width <= 34);
      for (const box of boxes) {
        if (boxes.some(other => other !== box && box.contains(other))) continue;
        const br = box.getBoundingClientRect();
        const btns = [...box.querySelectorAll('button, [role="button"]')].filter(b => visible(b) && !isCloseBtn(b));
        if (btns.length !== 1) continue;
        const btn = btns[0], r = btn.getBoundingClientRect();
        if (!btn.textContent.trim() || r.width < 24) continue;
        const texts = [];
        const w = doc.createTreeWalker(box, NodeFilter.SHOW_TEXT);
        for (let n; (n = w.nextNode());) {
          const p = n.parentElement;
          if (!n.textContent.trim() || !p || btn.contains(p) || p.closest('svg') || !visible(p)) continue;
          const rg = doc.createRange(); rg.selectNodeContents(n);
          const tr = rg.getBoundingClientRect();
          if (tr.width > 1 && tr.height > 1) texts.push(tr);
        }
        if (!texts.length) continue;
        const maxTextBottom = Math.max(...texts.map(t => t.bottom));
        const sharesRow = texts.some(t => t.bottom > r.top + 3 && t.top < r.bottom - 3);
        if (!sharesRow && maxTextBottom <= r.top + 3 && (r.width < br.width * 0.65 || box.matches('[role="alert"], .lark-notice, .lark-notification__notice-content'))) {
          orphan.push(`${name(box)} 里的「${btn.textContent.trim().slice(0, 8)}」（宽 ${Math.round(r.width)}/${Math.round(br.width)}px，独霸底行）`);
        }
      }
      out.push(orphan.length ? `✗ 卡片/通知单按钮独占底行：${orphan.length} 处，例：${orphan.slice(0, 4).join('；')}（能一行放平就排一行，两行时按钮放右侧与文字并排居中）`
        : boxes.length ? `✓ 卡片/通知布局：${boxes.length} 个轻量容器均无单按钮独占底行` : '– 卡片/通知布局：这页没有轻量通知/卡片，没查');
    }

    // 45. 一屏里同一个数、同一句字重复出现（2026-12-13 FBIF-电脑端群发工具：「现在就是全部都是文字，一下全面扑面而来」「真的太丑」；
    // 启动页一屏「12」出现四次：剩 12、还剩 12 条待发送、样例旁、继续发送 (12)，账号名和表名也各出现两次）：
    // 只看视口里看得见的字，按屏幕上的行拼起来（滚动数字拆成几个格子也能拼回）；弹层里的不看；日期、时刻、版本号、快捷键先去掉。
    // 同一个两位以上的数，或同一行 2 字以上的字，在两行以上出现就报；只是表格行、列表项、页签之间互相重复（每行都有的状态、计数）不算，列表里的也出现在列表外才算。
    {
      const vw = win.innerWidth, vh = win.innerHeight;
      const ROWISH = 'table, tr, li, [role="row"], [role="listitem"], [role="option"], [role="menuitem"], [role="tab"], [role="tooltip"]';
      const bits = [];
      const tw = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
      for (let n; (n = tw.nextNode());) {
        const p = n.parentElement, t = n.textContent.replace(/\s+/g, ' ').trim();
        if (!t || !p || p.closest('svg, script, style, kbd, [aria-hidden="true"]') || inPopup(p) || !visible(p)) continue;
        const rg = doc.createRange(); rg.selectNodeContents(n);
        const r = rg.getBoundingClientRect();
        if (r.width < 1 || r.height < 1 || r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw) continue;
        // 被外层裁掉看不见的（滚动数字没轮到的那几格）不算
        let clipped = false;
        for (let a = p; a && a !== doc.body; a = a.parentElement) {
          if (css(a).overflow === 'visible') continue;
          const ar = a.getBoundingClientRect();
          if ((r.top + r.bottom) / 2 < ar.top || (r.top + r.bottom) / 2 > ar.bottom || (r.left + r.right) / 2 < ar.left || (r.left + r.right) / 2 > ar.right) { clipped = true; break; }
        }
        if (!clipped) bits.push({ t: n.textContent.replace(/\s+/g, ' '), r, row: !!p.closest(ROWISH) });
      }
      bits.sort((a, b) => (a.r.top + a.r.bottom) / 2 - (b.r.top + b.r.bottom) / 2 || a.r.left - b.r.left);
      const lines = [];
      for (const b of bits) {
        const mid = (b.r.top + b.r.bottom) / 2;
        const line = lines.find(l => Math.abs(l.mid - mid) < 4 && b.r.left - l.right < 16 && b.r.left - l.right > -2);
        if (line) { line.t += b.t; line.right = b.r.right; line.row ||= b.row; } else lines.push({ t: b.t, mid, right: b.r.right, row: b.row });
      }
      const kept = lines.map(l => ({ t: l.t.replace(/\s+/g, ' ').trim(), row: l.row })).filter(l => l.t);
      const texts = kept.map(l => l.t);
      const outsideRows = ls => ls.some(i => !kept[i].row);
      const strip = s => s
        .replace(/\d{4}\s*[-/.年]\s*\d{1,2}(\s*[-/.月]\s*\d{1,2}\s*日?)?/g, ' ')
        .replace(/\d{1,2}\s*月\s*\d{1,2}\s*日?/g, ' ')
        .replace(/\d{1,2}:\d{2}(:\d{2})?/g, ' ')
        .replace(/v?\d+(\.\d+){1,3}/gi, ' ')
        .replace(/(Ctrl|Alt|Shift|Cmd)\s*\+\s*\w+/gi, ' ');
      const lineAt = new Map();
      texts.forEach((s, i) => { if (s.replace(/[\d\s\p{P}\p{S}]/gu, '').length >= 2) lineAt.set(s, [...(lineAt.get(s) || []), i]); });
      const twice = [...lineAt].filter(([, ls]) => ls.length >= 2 && outsideRows(ls));
      const repeatLines = twice.map(([s, ls]) => `「${s.slice(0, 14)}」${ls.length} 处`);
      // 整句已经报了重复的，句里的数不再另报一遍
      const numLines = new Map();
      texts.forEach((s, i) => { if (twice.some(([t]) => t === s)) return; for (const m of new Set(strip(s).match(/\d{2,}/g) || [])) numLines.set(m, [...(numLines.get(m) || []), i]); });
      const repeatNums = [...numLines].filter(([, ls]) => ls.length >= 2 && outsideRows(ls)).map(([num, ls]) => `「${num}」${ls.length} 处（${ls.slice(0, 4).map(i => texts[i].slice(0, 14)).join(' / ')}）`);
      const all = [...repeatNums, ...repeatLines];
      out.push(all.length ? `✗ 一屏重复：${all.length} 处，例：${all.slice(0, 5).join('；')}（同一件事一屏只说一次，删掉多余的，不是换个说法）`
        : `✓ 一屏重复：视口里 ${texts.length} 行字，没有重复的数或句子`);
    }
    // 49. 主栏左右留白不对称（2026-12-15 FoodTalks-客户投稿 写稿页：没有目录的快讯稿，正文左边空 246、右边只空 40；
    // 用户：「这种两边都不对称的，我绝不允许出现第二次」「左边空这么多？」）：
    // 覆盖无需滚动的普通页面和页面内独立滚动区；直接按未取整的左右留白差判断，容忍 1 CSS px；
    // 主栏可含可见目录整体居中；常驻贴边宽栏作为可用区边界；窄把手、窄浮钮与隐藏目录不占位；
    // 普通并排卡片和无主栏页不判错，没量到主栏时明确报未测。
    {
      const vw = doc.documentElement.clientWidth, vh = win.innerHeight;
      const se = doc.scrollingElement || doc.documentElement;
      const SKIP_COL = 'header, footer, nav, aside, pre, code, [role="banner"], [role="contentinfo"], [role="navigation"], [role="complementary"]';
      const SIDE_ROLE = 'aside, nav, [role="complementary"], [role="navigation"]';
      const CHROME_ROLE = 'header, footer, [role="banner"], [role="contentinfo"]';
      const nonEmptyBg = bg => !!bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent';
      const bSide = (w, s, col) => parseFloat(w) > 0 && s !== 'none' && nonEmptyBg(col);
      const effectiveBg = el => {
        for (let a = el; a; a = a.parentElement) {
          const bg = css(a).backgroundColor;
          if (nonEmptyBg(bg)) return bg;
        }
        return 'rgb(255, 255, 255)';
      };
      const rectCache = new Map();
      const visibleRect = el => {
        if (rectCache.has(el)) return rectCache.get(el);
        if (!visible(el)) { rectCache.set(el, null); return null; }
        const r = el.getBoundingClientRect();
        let left = r.left, right = r.right, top = r.top, bottom = r.bottom;
        let cur = el;
        while (cur && cur !== doc.documentElement) {
          const pos = css(cur).position;
          if (pos === 'fixed') break;
          const a = pos === 'absolute' ? cur.offsetParent : cur.parentElement;
          if (!a || a === doc.documentElement) break;
          const ac = css(a);
          if (ac.clip === 'rect(0px, 0px, 0px, 0px)') { rectCache.set(el, null); return null; }
          if (/(hidden|clip|auto|scroll)/.test(ac.overflowX)) {
            const ar = a.getBoundingClientRect();
            left = Math.max(left, ar.left + a.clientLeft);
            right = Math.min(right, ar.left + a.clientLeft + a.clientWidth);
          }
          if (/(hidden|clip|auto|scroll)/.test(ac.overflowY)) {
            const ar = a.getBoundingClientRect();
            top = Math.max(top, ar.top + a.clientTop);
            bottom = Math.min(bottom, ar.top + a.clientTop + a.clientHeight);
          }
          if (right <= left || bottom <= top) { rectCache.set(el, null); return null; }
          cur = a;
        }
        const res = { left, right, top, bottom, width: right - left, height: bottom - top };
        rectCache.set(el, res);
        return res;
      };
      const hasOwnVisual = (el, bgRef) => {
        const c = css(el);
        if (el.matches('img, svg, video, canvas, iframe, input, textarea, select, hr')) return true;
        if ([...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) return true;
        if (nonEmptyBg(c.backgroundColor) && (!bgRef || c.backgroundColor !== bgRef)) return true;
        if (c.backgroundImage !== 'none' || c.boxShadow !== 'none') return true;
        if (c.outlineStyle !== 'none' && parseFloat(c.outlineWidth) > 0) return true;
        return bSide(c.borderTopWidth, c.borderTopStyle, c.borderTopColor) ||
          bSide(c.borderBottomWidth, c.borderBottomStyle, c.borderBottomColor) ||
          bSide(c.borderLeftWidth, c.borderLeftStyle, c.borderLeftColor) ||
          bSide(c.borderRightWidth, c.borderRightStyle, c.borderRightColor);
      };
      const hasVisiblePaint = (el, bgRef) => {
        const r = visibleRect(el);
        if (!r || r.width < 1 || r.height < 1) return false;
        if (hasOwnVisual(el, bgRef)) return true;
        for (const d of el.querySelectorAll('*')) {
          const dr = visibleRect(d);
          if (dr && dr.width >= 1 && dr.height >= 1 && hasOwnVisual(d, bgRef)) return true;
        }
        return false;
      };
      const isFramed = (el, bgRef) => {
        const c = css(el);
        if (nonEmptyBg(c.backgroundColor) && c.backgroundColor !== bgRef) return true;
        if (c.backgroundImage !== 'none' || c.boxShadow !== 'none') return true;
        return bSide(c.borderLeftWidth, c.borderLeftStyle, c.borderLeftColor) ||
          bSide(c.borderRightWidth, c.borderRightStyle, c.borderRightColor);
      };
      const isEqualCardGrid = el => {
        const c = css(el);
        if (!c.display.includes('grid')) return false;
        const tracks = c.gridTemplateColumns.trim().split(/\s+/).map(parseFloat).filter(n => n > 0);
        return tracks.length >= 2 && Math.max(...tracks) / Math.min(...tracks) <= 1.25;
      };
      const isSideScrollBox = el => {
        if (el.closest(SIDE_ROLE) || el.matches('pre, code')) return true;
        const r = visibleRect(el);
        if (!r) return true;
        if (r.width <= Math.min(480, vw * 0.42) && (r.left <= 2 || r.right >= vw - 2)) {
          for (let a = el; a && a !== doc.body; a = a.parentElement) {
            const p = a.parentElement;
            if (!p) break;
            const ar = visibleRect(a);
            if (!ar || ar.width > Math.min(480, vw * 0.42)) break;
            const wider = [...p.children].some(s => {
              if (s === a || !visible(s) || inPopup(s)) return false;
              const sr = visibleRect(s);
              return sr && sr.width > ar.width * 1.35 && Math.min(sr.bottom, ar.bottom) - Math.max(sr.top, ar.top) > Math.min(sr.height, ar.height) * 0.4;
            });
            if (wider) return true;
          }
        }
        return false;
      };
      const depthOf = el => { let d = 0; for (let a = el; a; a = a.parentElement) d++; return d; };
      const innerBoxes = [...doc.querySelectorAll('*')]
        .filter(el => el !== se && el !== doc.body && /(auto|scroll)/.test(css(el).overflowY) && el.clientWidth >= 320 && el.clientHeight >= 120 && visible(el) && !inPopup(el) && !isSideScrollBox(el))
        .sort((a, b) => depthOf(b) - depthOf(a));
      const boxes = [...innerBoxes];
      if (se && !boxes.includes(se) && vw >= 320) boxes.push(se);

      const checkedBoxes = new Set();
      const seen = new Set(), ok = [], bad = [];
      const fmt = (n, d = 2) => String(Number((Math.abs(n) < 1e-4 ? 0 : n).toFixed(d)));
      const overlapY = (a, b) => Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      const sameRow = (a, b) => overlapY(a, b) >= Math.min(a.height, b.height) * 0.4;
      // 回到顶部、重开目录这类窄浮钮（宽 ≤64）不算摆着东西
      const floaty = el => {
        for (let a = el; a && a !== doc.body; a = a.parentElement) {
          if (/^(absolute|fixed|sticky)$/.test(css(a).position)) return a.getBoundingClientRect().width <= 64;
        }
        return false;
      };
      const isPeerCardRow = items => {
        if (items.length >= 3) return true;
        if (items.length !== 2) return false;
        const [sm, lg] = [...items].sort((a, b) => a.r.width - b.r.width);
        const smIsNav = sm.el.matches(SIDE_ROLE);
        if (smIsNav && sm.r.width < lg.r.width * 0.55 && sm.r.width <= 320) return false;
        if (!smIsNav && sm.r.width < lg.r.width * 0.45 && sm.r.width <= 280) return false;
        return true;
      };

      for (const box of boxes) {
        const isDoc = box === se;
        const br = box.getBoundingClientRect();
        let L = isDoc ? 0 : br.left + box.clientLeft;
        let R = L + (isDoc ? vw : box.clientWidth);
        const top = Math.max(isDoc ? 0 : br.top, 0);
        const bottom = Math.min(isDoc ? vh : br.bottom, vh);
        if (bottom - top < 80 || R - L < 320) continue;
        const boxBg = effectiveBg(isDoc ? doc.body : box);

        // 先识别定位型常驻贴边宽栏（fixed / absolute / sticky）作为可用区边界
        const stageH = bottom - top;
        const posDocked = [];
        for (const el of doc.querySelectorAll('body *')) {
          if (el === box || el.contains(box) || inPopup(el) || el.matches(CHROME_ROLE)) continue;
          const pos = css(el).position;
          if (!/^(fixed|absolute|sticky)$/.test(pos)) continue;
          const r = visibleRect(el);
          if (!r || r.width <= 48 || r.width > Math.min(480, (R - L) * 0.42)) continue;
          const ovH = Math.min(r.bottom, bottom) - Math.max(r.top, top);
          if (ovH < Math.min(200, stageH * 0.55)) continue;
          if (!hasVisiblePaint(el) && !el.matches(SIDE_ROLE)) continue;
          const touchL = r.left <= L + 2 && r.right > L + 48 && r.right < R - 200;
          const touchR = r.right >= R - 2 && r.left < R - 48 && r.left > L + 200;
          if (touchL || touchR) posDocked.push({ el, r, touchL, touchR });
        }
        for (const d of posDocked) {
          const remL = d.touchL ? Math.max(L, d.r.right) : L;
          const remR = d.touchR ? Math.min(R, d.r.left) : R;
          if (remR - remL < 240) continue;
          const hasOther = [...(isDoc ? doc.body : box).querySelectorAll('*')].some(other => {
            if (d.el.contains(other) || other.contains(d.el) || other.matches(CHROME_ROLE) || inPopup(other)) return false;
            const or = visibleRect(other);
            return or && or.width >= 40 && or.height >= 40 && or.bottom > top && or.top < bottom && or.left >= remL - 1 && or.right <= remR + 1 && hasOwnVisual(other, boxBg);
          });
          if (hasOther) { L = remL; R = remR; }
        }

        const layoutChildren = parent => [...parent.children].filter(el => {
          if (inPopup(el) || /^(absolute|fixed)$/.test(css(el).position) || el.matches(CHROME_ROLE)) return false;
          const r = visibleRect(el);
          return r && r.width >= 4 && r.height >= 4 && r.bottom > top && r.top < bottom && hasVisiblePaint(el, boxBg);
        }).map(el => ({ el, r: visibleRect(el) }));

        const unwrapCol = (candidate, minWidth) => {
          let cur = candidate;
          while (cur) {
            if (isFramed(cur, boxBg) || isEqualCardGrid(cur)) break;
            const cr = visibleRect(cur);
            if (!cr) break;
            const kids = layoutChildren(cur);
            if (kids.length !== 1) break;
            const { el, r } = kids[0];
            if (r.width < minWidth || r.height < 120 || el.matches(SKIP_COL) || r.width >= cr.width - 1) break;
            cur = el;
          }
          return cur;
        };

        const findIn = (root, curL, curR) => {
          const availW = curR - curL;
          if (availW < 320) return null;
          // 两边各 24px 的桌面主栏和各 16px 的窄屏主栏，都要量到外缘。
          const minGutters = availW < 768 ? 32 : 48;
          const minWidth = Math.min(240, availW * 0.7);
          const rawKids = [...root.children].filter(el => {
            if (checkedBoxes.has(el) || inPopup(el) || /^(absolute|fixed)$/.test(css(el).position)) return false;
            const r = visibleRect(el);
            if (!r || r.width < 4 || r.height < 4 || r.bottom <= top || r.top >= bottom) return false;
            if (r.right <= curL + 1 || r.left >= curR - 1) return false;
            return hasVisiblePaint(el, boxBg);
          }).map(el => ({ el, r: visibleRect(el) }));
          if (!rawKids.length) return null;

          const rows = [];
          for (const item of rawKids) {
            const row = rows.find(g => g.some(x => sameRow(x.r, item.r)));
            if (row) row.push(item); else rows.push([item]);
          }
          const rowVisH = row => Math.min(Math.max(...row.map(x => x.r.bottom)), bottom) - Math.max(Math.min(...row.map(x => x.r.top)), top);
          rows.sort((a, b) => rowVisH(b) - rowVisH(a));
          for (const row of rows) {
            if (row.length >= 2) {
              const sorted = [...row].sort((a, b) => b.r.width - a.r.width);
              const mainPane = sorted[0];
              const others = sorted.slice(1);
              if (mainPane.r.width >= Math.max(320, availW * 0.45) && mainPane.r.height >= 120) {
                const docked = others.filter(o => {
                  const touchL = o.r.left <= curL + 2 && o.r.right <= mainPane.r.left + 2;
                  const touchR = o.r.right >= curR - 2 && o.r.left >= mainPane.r.right - 2;
                  const tallEnough = o.r.height >= Math.min(240, stageH * 0.55) || o.r.height >= mainPane.r.height * 0.7 || o.el.matches(SIDE_ROLE);
                  return (touchL || touchR) && o.r.width > 48 && o.r.width <= Math.min(480, availW * 0.42) && o.r.width < mainPane.r.width * 0.72 && tallEnough;
                });
                const dockW = docked.reduce((s, o) => s + o.r.width, 0);
                if (docked.length === others.length && mainPane.r.width >= availW - dockW - 32) {
                  let nL = curL, nR = curR;
                  for (const d of docked) {
                    if (d.r.left <= curL + 2) nL = Math.max(nL, d.r.right);
                    if (d.r.right >= curR - 2) nR = Math.min(nR, d.r.left);
                  }
                  return findIn(mainPane.el, nL, nR);
                }
              }
            }
          }

          for (const row of rows) {
            const usable = row.filter(x => !x.el.matches(CHROME_ROLE));
            if (!usable.length || isPeerCardRow(usable)) continue;
            const { el, r } = usable.reduce((a, b) => a.r.width >= b.r.width ? a : b);
            if (el.matches(SKIP_COL) || r.height < 120 || r.width < minWidth) continue;
            if (r.width <= availW - minGutters) return { col: unwrapCol(el, minWidth), L: curL, R: curR };
            if (isEqualCardGrid(el)) continue;
            const deeper = findIn(el, curL, curR);
            if (deeper) return deeper;
          }
          return null;
        };

        const found = findIn(isDoc ? doc.body : box, L, R);
        if (!isDoc) checkedBoxes.add(box);
        if (!found || !found.col) continue;
        const col = found.col;
        L = found.L;
        R = found.R;
        if (seen.has(col) || [...seen].some(s => s.contains(col) || col.contains(s))) continue;
        seen.add(col);

        const cr = visibleRect(col), cc = css(col);
        if (!cr) continue;
        const framed = isFramed(col, boxBg);
        let cl = framed ? cr.left : cr.left + parseFloat(cc.paddingLeft);
        let crr = framed ? cr.right : cr.right - parseFloat(cc.paddingRight);
        if (!framed && !isEqualCardGrid(col)) {
          const vkids = layoutChildren(col);
          const hasPeerRow = vkids.length >= 2 && vkids.some((a, i) => vkids.slice(i + 1).some(b => sameRow(a.r, b.r))) && isPeerCardRow(vkids);
          if (vkids.length && !hasPeerRow) {
            const minL = Math.min(...vkids.map(k => k.r.left));
            const maxR = Math.max(...vkids.map(k => k.r.right));
            if (maxR - minL >= 200) { cl = Math.max(cl, minL); crr = Math.min(crr, maxR); }
          }
        }
        const padT = framed ? 0 : parseFloat(cc.paddingTop), padB = framed ? 0 : parseFloat(cc.paddingBottom);
        const y0 = Math.max(cr.top + padT, top), y1 = Math.min(cr.bottom - padB, bottom);
        if (y1 - y0 < 40) continue;

        const isEdgeHandle = el => {
          let outer = el;
          for (let a = el.parentElement; a && a !== doc.body && a !== box; a = a.parentElement) {
            if (a.contains(col)) break;
            const ar = visibleRect(a);
            if (!ar) break;
            if (ar.left >= L - 1 && ar.right <= R + 1 && (ar.right <= cl + 1 || ar.left >= crr - 1)) {
              if (hasOwnVisual(a, boxBg) || /^(absolute|fixed|sticky)$/.test(css(a).position)) outer = a;
            } else break;
          }
          const or = visibleRect(outer);
          return !!or && or.width <= 48 && (or.left <= L + 1 || or.right >= R - 1);
        };

        const gutterRects = [];
        for (const el of doc.querySelectorAll('body *')) {
          if (el === col || el.contains(col) || inPopup(el) || el.closest(CHROME_ROLE) || !hasOwnVisual(el, boxBg) || floaty(el)) continue;
          const r = visibleRect(el);
          if (!r || r.width < 4 || r.height < 4 || r.bottom <= y0 || r.top >= y1) continue;
          if (r.left < L - 1 || r.right > R + 1) continue;
          if (r.right > cl + 1 && r.left < crr - 1) continue;
          if (isEdgeHandle(el)) continue;
          gutterRects.push(r);
        }

        const leftEdge = Math.min(cl, ...gutterRects.filter(r => r.right <= cl + 1).map(r => r.left));
        const rightEdge = Math.max(crr, ...gutterRects.filter(r => r.left >= crr - 1).map(r => r.right));
        const rawL = leftEdge - L, rawR = R - rightEdge, diff = Math.abs(rawL - rawR);
        if (rawL < 1 && rawR < 1) continue;
        if (diff > 1 + 1e-6) {
          const d = Number(diff.toFixed(2)) <= 1 ? 3 : 2;
          bad.push(`${name(col)} 左 ${fmt(rawL, d)}px 右 ${fmt(rawR, d)}px（差 ${fmt(diff, d)}px）`);
        } else {
          ok.push(`${name(col)} 左 ${fmt(rawL)}px 右 ${fmt(rawR)}px`);
        }
      }
      if (bad.length) out.push(`✗ 主栏左右留白不对称：${bad.join('；')}（空着的一边不留位置，摆着目录时目录加正文整体居中）`);
      for (const item of ok) out.push(`✓ 主栏左右留白：${item}`);
      if (!bad.length && !ok.length) out.push('– 主栏左右留白：这页没量到独立主栏，未测');
    }
    // 50. 两块底色贴在一起（2026-12-17 FBIF-演讲嘉宾同步 发布台：表头灰底和选中行蓝底上下零缝，用户第八、九次提，
    // 「最讨厌的就是这个背景跟背景连在一起」，没有例外）。第 8 项只比选中项和指着的旁边一项，表头、静止的色块之间从来没量过。
    // 平时、指着、选中三种样子都量：两块不互相包含、看得出颜色的底色，上下或左右之间至少留 4px 白缝。
    // 指着：CSS :hover 规则按被指的那一项整组贴上再量；脚本画的滑块（Fluid）真指一下再量。选中：量页面当前的样子，没有选中项就报没量。
    // 只有同色、零缝、贴着的那边都是直角的算一整块（表格一行里的几个格子）；交叠超过 1.5px 的算叠放（弹层、头像叠放），不算贴着。
    // 整页都量，不只视口：滚出去的部分照样算，只裁掉 overflow 藏起来的部分；脚本画的滑块要真指，只指视口里的列表。
    // 滚动区里的和滚动区外的比，滚动区里那块只算滚动区框里看得见的部分（滚出框的行碰不到框外的东西）；
    // 弹层里的和页面上的比，被弹层盖住、看不见的那块不算（2026-12-17 lark-design 演示页实测的两类误报）。量之前等入场动画放完。
    {
      const GAP = 4, MIN = 8;
      await Promise.race([
        Promise.all(doc.getAnimations().filter(a => a.playState === 'running' && Number.isFinite(a.effect?.getComputedTiming?.().endTime)).map(a => a.finished.catch(() => {}))),
        new Promise(r => setTimeout(r, 1000)),
      ]);
      const SKIP = 'img, svg, svg *, canvas, video, iframe, picture, input[type="range"]';
      const WHITE = 'rgb(255, 255, 255)';
      const compCache = new Map();
      const comp = el => {
        if (!el) return WHITE;
        if (compCache.has(el)) return compCache.get(el);
        const b = css(el).backgroundColor, under = comp(el.parentElement);
        const v = clear(b) ? under : over(b, under);
        compCache.set(el, v);
        return v;
      };
      const shown = el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
      // 只裁「藏起来」的（hidden、clip）；滚动区里滚出去的部分滚一下就看得到，照样量，它外面的层也不再裁
      // 一路经过的滚动区记在 scr 里，跟滚动区外的东西比时再按它裁（见 cut）
      const clip = (el, r0 = el.getBoundingClientRect()) => {
        let l = r0.left, t = r0.top, r = r0.right, b = r0.bottom, freeX = false, freeY = false;
        const scr = [];
        if (css(el).position !== 'fixed') for (let a = el.parentElement; a && a !== doc.body && a !== doc.documentElement; a = a.parentElement) {
          const s = css(a);
          const cutX = !freeX && /hidden|clip/.test(s.overflowX), cutY = !freeY && /hidden|clip/.test(s.overflowY);
          if (cutX || cutY) {
            const q = a.getBoundingClientRect();
            if (cutX) { l = Math.max(l, q.left); r = Math.min(r, q.right); }
            if (cutY) { t = Math.max(t, q.top); b = Math.min(b, q.bottom); }
          }
          const sx = /auto|scroll/.test(s.overflowX), sy = /auto|scroll/.test(s.overflowY);
          if (sx || sy) scr.push({ el: a, x: sx, y: sy, q: a.getBoundingClientRect() });
          if (sx) freeX = true;
          if (sy) freeY = true;
          if (s.position === 'fixed') break;
        }
        return r - l >= MIN && b - t >= MIN ? { l, t, r, b, scr } : null;
      };
      // F 和 O 不在同一个滚动区：F 只留它自己那个滚动区框里看得见的部分
      const cut = (F, O) => {
        let { l, t, r, b } = F.box;
        for (const s of F.box.scr) {
          if (O.box.scr.some(o => o.el === s.el)) continue;
          if (s.x) { l = Math.max(l, s.q.left); r = Math.min(r, s.q.right); }
          if (s.y) { t = Math.max(t, s.q.top); b = Math.min(b, s.q.bottom); }
        }
        return r - l >= MIN && b - t >= MIN ? { ...F, box: { l, t, r, b, scr: F.box.scr } } : null;
      };
      // 弹层（挂在 body 下的另一层）和页面上的比：贴着的那条边上取三个点，最上面那层都不是它自己那层，就是被盖住了
      const topOf = el => { let a = el; while (a.parentElement && a.parentElement !== doc.body && a.parentElement !== doc.documentElement) a = a.parentElement; return a; };
      const seen = (F, O, t) => {
        const b = F.box, o = O.box;
        const pts = t.axis === 'y'
          ? [0.2, 0.5, 0.8].map(k => { const l = Math.max(b.l, o.l), r = Math.min(b.r, o.r); return [l + (r - l) * k, b.t < o.t ? b.b - 2 : b.t + 2]; })
          : [0.2, 0.5, 0.8].map(k => { const tp = Math.max(b.t, o.t), bt = Math.min(b.b, o.b); return [b.l < o.l ? b.r - 2 : b.l + 2, tp + (bt - tp) * k]; });
        if (pts.some(([x, y]) => x < 0 || y < 0 || x >= win.innerWidth || y >= win.innerHeight)) return true;
        const mine = topOf(F.el);
        return pts.some(([x, y]) => { const h = doc.elementFromPoint(x, y); return !h || topOf(h) === mine; });
      };
      const rad = el => { const s = css(el); return [s.borderTopLeftRadius, s.borderTopRightRadius, s.borderBottomRightRadius, s.borderBottomLeftRadius].map(v => parseFloat(v) || 0); };
      // 一块底色：颜色要和它底下的那层差 3 级以上才算看得出；行内元素按每一行的小块分开算
      // background-clip 是 padding-box、content-box 时，底色比元素小一圈，按底色实际画到的范围量
      const fillsOf = (el, color) => {
        const s = css(el);
        if (s.display === 'inline') return [...el.getClientRects()].map(r => clip(el, r)).filter(Boolean).map(box => ({ el, color, box, rad: rad(el) }));
        const r0 = el.getBoundingClientRect(), px = v => parseFloat(v) || 0;
        const inner = s.backgroundClip === 'padding-box' || s.backgroundClip === 'content-box';
        const pad = s.backgroundClip === 'content-box';
        const L = inner ? px(s.borderLeftWidth) + (pad ? px(s.paddingLeft) : 0) : 0, R = inner ? px(s.borderRightWidth) + (pad ? px(s.paddingRight) : 0) : 0;
        const T = inner ? px(s.borderTopWidth) + (pad ? px(s.paddingTop) : 0) : 0, B = inner ? px(s.borderBottomWidth) + (pad ? px(s.paddingBottom) : 0) : 0;
        const box = clip(el, new win.DOMRect(r0.left + L, r0.top + T, r0.width - L - R, r0.height - T - B));
        return box ? [{ el, color, box, rad: rad(el) }] : [];
      };
      const fills = [];
      let pseudo = 0;
      for (const el of doc.querySelectorAll('body *')) {
        if (el.matches(SKIP)) continue;
        // 画在 ::before、::after 上的底色量不到位置，数出来让人眼看；组件的底色要画在元素自己身上
        for (const pe of ['::before', '::after']) { const q = win.getComputedStyle(el, pe); if (q.content !== 'none' && q.display !== 'none' && !clear(q.backgroundColor) && !/,\s*0\)$|\/\s*0\)$/.test(q.backgroundColor) && shown(el)) pseudo++; }
        const s = css(el);
        if (clear(s.backgroundColor) || s.display === 'contents' || !shown(el)) continue;
        const color = comp(el);
        if (levels(color, comp(el.parentElement)) < 3) continue;
        fills.push(...fillsOf(el, color));
      }
      const nested = (a, b) => a.contains(b) || b.contains(a);
      const touch = (A, B) => {
        const a = A.box, b = B.box;
        const gx = Math.max(b.l - a.r, a.l - b.r), gy = Math.max(b.t - a.b, a.t - b.b);
        if (gy >= -1.5 && gy < GAP && gx < -4) return { axis: 'y', gap: Math.max(0, gy) };
        if (gx >= -1.5 && gx < GAP && gy < -4) return { axis: 'x', gap: Math.max(0, gx) };
        return null;
      };
      // 同色、零缝、贴着的那边四个角都是直角：拼成一整块，不算两块
      const seam = (A, B, t) => {
        if (levels(A.color, B.color) >= 3 || t.gap > 0.5) return false;
        const [p, q] = t.axis === 'y' ? (A.box.t <= B.box.t ? [A, B] : [B, A]) : (A.box.l <= B.box.l ? [A, B] : [B, A]);
        const corners = t.axis === 'y' ? [p.rad[2], p.rad[3], q.rad[0], q.rad[1]] : [p.rad[1], p.rad[2], q.rad[0], q.rad[3]];
        return corners.every(r => r <= 1);
      };
      const hits = new Map();
      const report = (state, A, B, t) => {
        const key = `${state}|${[name(A.el), name(B.el)].sort().join('|')}`;
        if (!hits.has(key)) hits.set(key, { text: `${state}：${name(A.el)}（${A.color}）和 ${name(B.el)}（${B.color}）${t.axis === 'y' ? '上下' : '左右'}只隔 ${Math.round(t.gap * 10) / 10}px`, n: 0 });
        hits.get(key).n++;
      };
      const compare = (state, mine, others, skip) => {
        for (const A0 of mine) for (const B0 of others) {
          if (A0.el === B0.el || nested(A0.el, B0.el) || skip(B0)) continue;
          const A = cut(A0, B0), B = cut(B0, A0);
          if (!A || !B) continue;
          const t = touch(A, B);
          if (!t || seam(A, B, t)) continue;
          if (topOf(A.el) !== topOf(B.el) && !(seen(A, B, t) && seen(B, A, t))) continue;
          report(state, A, B, t);
        }
      };
      // 平时（含页面上当前选中的那项）
      for (let i = 0; i < fills.length; i++) compare('平时', [fills[i]], fills.slice(i + 1), () => false);
      // 指着：收齐设了底色的 :hover 规则，去掉 :hover 找到会变色的元素，按被指的那一项分组，一组一组贴上再量
      const hov = [];
      const add = (sels, st) => { if (!st.getPropertyValue('background-color') && !st.getPropertyValue('background')) return; for (const s of sels) if (HOVER.test(s)) hov.push([s, st]); };
      const walk = (rules, parents) => {
        for (const r of rules) {
          if (r instanceof win.CSSMediaRule) { if (win.matchMedia(r.media.mediaText).matches) walk(r.cssRules, parents); }
          else if (r instanceof win.CSSStyleRule) {
            const own = r.selectorText.split(/,(?![^(]*\))/).map(s => s.trim());
            const full = parents ? own.flatMap(s => parents.map(p => (s.includes('&') ? s.replaceAll('&', p) : `${p} ${s}`))) : own;
            add(full, r.style);
            if (r.cssRules?.length) walk(r.cssRules, full);
          } else if (win.CSSNestedDeclarations && r instanceof win.CSSNestedDeclarations) add(parents || [], r.style);
          else if (r.cssRules) walk(r.cssRules, parents);
        }
      };
      for (const sheet of doc.styleSheets) { try { walk(sheet.cssRules, null); } catch { /* 跨域样式表读不了 */ } }
      const inView = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.bottom > 0 && r.top < win.innerHeight && r.right > 0 && r.left < win.innerWidth; };
      const laidOut = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
      const near = el => { const r = el.getBoundingClientRect(); return fills.some(F => !nested(F.el, el) && F.box.l < r.right + GAP + 2 && F.box.r > r.left - GAP - 2 && F.box.t < r.bottom + GAP + 2 && F.box.b > r.top - GAP - 2); };
      const groups = new Map();
      for (const [s, st] of hov) {
        const i = s.search(HOVER), pre = s.slice(0, i);
        const subj = !pre || /[\s>+~]$/.test(pre) ? `${pre.replace(HOVERS, '')}*` : pre.replace(HOVERS, '');
        let els;
        try { els = doc.querySelectorAll(s.replace(HOVERS, '')); } catch { continue; }
        for (const el of els) {
          if (el.matches(SKIP) || !shown(el) || !laidOut(el)) continue;
          let sub;
          try { sub = el.closest(subj) || el; } catch { sub = el; }
          if (!groups.has(sub)) groups.set(sub, new Map());
          const m = groups.get(sub);
          if (!m.has(el)) m.set(el, []);
          m.get(el).push([st, spec(s)]);
        }
      }
      let hovered = 0;
      for (const [, m] of groups) {
        if (![...m.keys()].some(near)) continue;
        hovered++;
        const keep = new Map();
        // 按整段声明贴（cssText），「background: var(--x)」这种简写拆成单项会是空的；元素自己的行内样式照浏览器的规矩压在最上面
        for (const [el, list] of m) {
          const own = el.getAttribute('style');
          keep.set(el, own);
          el.style.cssText = `transition: none !important; ${list.sort((a, b) => a[1] - b[1]).map(([st]) => st.cssText).join(' ')} ${own || ''}`;
        }
        const mine = [];
        for (const el of m.keys()) {
          const b = css(el).backgroundColor;
          if (clear(b)) continue;
          const under = comp(el.parentElement), color = over(b, under);
          if (levels(color, under) >= 3) mine.push(...fillsOf(el, color));
        }
        for (const [el, v] of keep) { if (v === null) el.removeAttribute('style'); else el.setAttribute('style', v); }
        // 叠在变色那块上面的（变色的格子里的标签、头像）跟着它走，不算另一块
        compare('指着', mine, fills, B => { for (let a = B.el; a; a = a.parentElement) if (m.has(a)) return true; return false; });
      }
      // 指着：脚本画的滑块。有选中项的列表指它上下两项，没有的指第一项
      const GLIDE = 'button, a[href], li, [role="option"], [role="menuitem"], [role="treeitem"], [role="row"], [role="tab"]';
      const groupsOfItems = [...new Set([...doc.querySelectorAll(GLIDE)].map(el => el.parentElement).filter(Boolean))]
        .map(p => [...p.children].filter(c => c.matches(GLIDE) && css(c).pointerEvents !== 'none' && shown(c) && inView(c)))
        .filter(items => items.length >= 2).slice(0, 12);
      // 选中项：带选中属性的，或者类名里写着 selected、active、current 的（滑块侧栏常只靠类名标选中）
      const isPicked = c => c.matches(SEL) || !!c.querySelector(SEL) || /(^|[-_])(selected|active|current)(\s|$)/.test(typeof c.className === 'string' ? c.className : '');
      let glided = 0;
      for (const items of groupsOfItems) {
        const box = items[0].parentElement;
        const k = items.findIndex(isPicked);
        const targets = k >= 0 ? [items[k - 1], items[k + 1]].filter(Boolean) : [items[0]];
        for (const t of targets) {
          const el = t.matches('li') ? t.querySelector('a[href], button') || t : t;
          const before = new Set(painted(box));
          // 鼠标事件和指针事件都发：Fluid 认 mouse*，lark-design 的 useGlide 认 pointermove
          move(el, doc.body);
          const po = { bubbles: true, pointerType: 'mouse', isPrimary: true, ...at(el) };
          el.dispatchEvent(new win.PointerEvent('pointerover', po));
          el.dispatchEvent(new win.PointerEvent('pointermove', po));
          await new Promise(r => setTimeout(r, 300));
          const marks = painted(box).filter(m => !before.has(m));
          if (marks.length) glided++;
          const mine = marks.flatMap(mk => { const color = comp(mk); return levels(color, comp(mk.parentElement)) >= 3 ? fillsOf(mk, color) : []; });
          compare('指着', mine, fills, B => nested(B.el, t));
          el.dispatchEvent(new win.MouseEvent('mouseout', { bubbles: true, relatedTarget: doc.body }));
          box.dispatchEvent(new win.MouseEvent('mouseleave', { bubbles: false }));
          for (let a = el; a && a !== doc.body; a = a.parentElement) a.dispatchEvent(new win.PointerEvent('pointerleave', { bubbles: false, pointerType: 'mouse' }));
          await frame();
        }
      }
      const picked = [...doc.querySelectorAll('[aria-current]:not([aria-current="false"]),[aria-selected="true"],[data-selected]:not([data-selected="false"]),[aria-checked="true"]')].filter(shown).length;
      const all = [...hits.values()].map(h => (h.n > 1 ? `${h.text}（同样的 ${h.n} 对）` : h.text));
      out.push(all.length
        ? `✗ 两块底色贴在一起：${all.length} 处，例：${all.slice(0, 6).join('；')}（两块底色之间至少留 ${GAP}px 白缝，平时、指着、选中都一样，没有例外）`
        : `✓ 两块底色：平时 ${fills.length} 块、指着 ${hovered} 组 CSS 悬停和 ${glided} 次滑块，两两之间都留了 ${GAP}px 以上白缝`);
      if (!picked) out.push('– 两块底色：页面上没有选中项，选中的样子没量，点开一项再跑一遍');
      if (pseudo) out.push(`– 两块底色：${pseudo} 处底色画在 ::before、::after 上，脚本量不到，人眼看有没有贴着别的底色`);
    }
    // 51. 单行控件内容垂直居中（2026-12-22 FBIF-排版工具 账号下拉框：inline-flex + vertical-align: middle 把绿色图标往下拽了 1.31px、文字偏下 1.06px；
    // 用户原话：「我感觉这个里面的内容没有上下居中，这种错误是绝不能出现的」）。
    // button-check.js 只量按钮，第 43 项只量六类页头容器；下拉框、选人框、分段开关、选项行、标签、按钮里的图标/头像/箭头/单行文字全部在这里统一量一遍。
    {
      const CTRL = [
        '.lark-select__selector:not(.lark-select__selector-multiple)',
        '.lark-entity-picker__single',
        '[data-slot="select-trigger"]',
        '.lark-radio-button',
        '.lark-select__list__item',
        '.lark-tag',
        '.lark-entity-tag',
        'button',
        'a.lark-button',
        '[role="button"]',
        '[role="tab"]',
        '[role="option"]',
        '[role="menuitem"]',
      ].join(', ');
      const SKIP_TEXT = 'script, style, noscript, .sr-only, [aria-hidden="true"], .lark-select__selector__search__measure';
      const fmt1 = n => (Math.round(n * 100) / 100).toFixed(2).replace(/\.?0+$/, '');
      const controls = [...doc.querySelectorAll(CTRL)].filter(el => {
        if (!visible(el)) return false;
        if (el.closest('.ud-slide-up-leave, .lark-select__dropdown-hidden, [inert], [aria-hidden="true"]')) return false;
        const r = el.getBoundingClientRect();
        if (r.height < 18 || r.height > 48 || r.width < 20) return false;
        if (el.querySelector('textarea')) return false;
        return true;
      });
      let checked = 0;
      const bad = [];
      for (const el of controls) {
        const s = css(el);
        const r = el.getBoundingClientRect();
        const bt = parseFloat(s.borderTopWidth) || 0, bb = parseFloat(s.borderBottomWidth) || 0;
        const mid = (r.top + bt + r.bottom - bb) / 2;

        // 收集单行文字矩形（多行文字或上下分行的选项跳过）
        const tRects = [];
        const lineBuckets = new Set();
        const tw = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n; (n = tw.nextNode());) {
          if (!n.data.trim()) continue;
          const p = n.parentElement;
          if (!p || p.closest(SKIP_TEXT) || !visible(p)) continue;
          if (parseFloat(css(p).opacity) <= 0.05) continue;
          const rng = doc.createRange();
          rng.selectNodeContents(n);
          for (const rc of rng.getClientRects()) {
            if (rc.width < 1 || rc.height < 6) continue;
            if (rc.bottom < r.top - 2 || rc.top > r.bottom + 2) continue;
            tRects.push(rc);
            lineBuckets.add(Math.round(rc.top / 6));
          }
        }
        if (lineBuckets.size > 1) continue;

        // 收集可见图形（头像、图片、图标；头像内部嵌套的 img/svg 不重复计）
        const graphics = [...el.querySelectorAll('.lark-avatar, img, svg')].filter(g => {
          if (!visible(g)) return false;
          if (parseFloat(css(g).opacity) <= 0.05) return false;
          if (!g.classList.contains('lark-avatar') && g.closest('.lark-avatar')) return false;
          if (g.tagName.toLowerCase() === 'svg' && g.parentElement?.closest('svg')) return false;
          const gr = g.getBoundingClientRect();
          if (gr.width < 8 || gr.height < 8 || gr.height > r.height + 2) return false;
          if (gr.bottom < r.top - 2 || gr.top > r.bottom + 2) return false;
          return true;
        });
        if (!graphics.length && !tRects.length) continue;
        // 纵向堆叠的两块图形不是单行排布
        if (graphics.length >= 2) {
          const mids = graphics.map(g => { const gr = g.getBoundingClientRect(); return (gr.top + gr.bottom) / 2; });
          if (Math.max(...mids) - Math.min(...mids) > 6) continue;
        }
        checked++;

        const textMid = tRects.length
          ? (Math.min(...tRects.map(rc => rc.top)) + Math.max(...tRects.map(rc => rc.bottom))) / 2
          : null;
        const labelText = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 14);
        const tag = `${name(el)}${labelText ? `「${labelText}」` : ''}`;

        let hit = '';
        for (const g of graphics) {
          const gr = g.getBoundingClientRect();
          const gMid = (gr.top + gr.bottom) / 2;
          const d = gMid - mid;
          if (Math.abs(d) > 1.05) {
            hit = `${tag} 内图形${d > 0 ? '偏下' : '偏上'} ${fmt1(Math.abs(d))}px（上空 ${fmt1(gr.top - (r.top + bt))}px / 下空 ${fmt1((r.bottom - bb) - gr.bottom)}px）`;
            break;
          }
          if (textMid !== null && Math.abs(gMid - textMid) > 1.5) {
            const gd = gMid - textMid;
            hit = `${tag} 图形与文字中线错位 ${fmt1(Math.abs(gd))}px`;
            break;
          }
        }
        if (!hit && textMid !== null) {
          const td = textMid - mid;
          if (Math.abs(td) > 1.5) {
            hit = `${tag} 内文字${td > 0 ? '偏下' : '偏上'} ${fmt1(Math.abs(td))}px`;
          }
        }
        if (hit) bad.push(hit);
      }
      if (bad.length) {
        out.push(`✗ 单行控件内容未垂直居中：${bad.length} 处，例：${bad.slice(0, 6).join('；')}（单行下拉框、按钮、选项和标签里的图标、头像、文字都要相对外框上下居中，别用 inline-flex 配 vertical-align: middle，改用 display: flex; align-items: center）`);
      } else if (checked) {
        out.push(`✓ 单行控件垂直居中：量了 ${checked} 个单行控件（下拉、按钮、标签、选项等），图形与文字均垂直居中（偏差 ≤ 1px）`);
      } else {
        out.push('– 单行控件垂直居中：这页没量到单行控件，未测');
      }
    }
  }
  return out.join('\n');
})();

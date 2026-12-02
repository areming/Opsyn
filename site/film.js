// Opsyn intro page: the product film in the hero. Rebuilt from the app's own look (tokens, layout),
// so it stays sharp, follows the language switch and can show every palette. No video file.
// Chapters: terminal (#) → several hosts → handing work to an agent → hosts page → palettes → the line.
(() => {
  const root = document.querySelector('[data-film]');
  if (!root) return;
  const frame = root.querySelector('[data-film-frame]');
  const canvas = root.querySelector('[data-film-canvas]');
  const view = root.querySelector('[data-film-view]');
  const bar = root.querySelector('[data-film-bar]');
  const replay = root.querySelector('[data-film-replay]');
  const end = root.querySelector('[data-film-end]');
  const stacked = matchMedia('(max-width: 760px)');
  const html = document.documentElement;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const W = 1120, H = 680;
  // ?filmspeed=6 runs the film faster (screenshot script).
  const SPEED = Math.min(20, Math.max(1, +new URLSearchParams(location.search).get('filmspeed') || 1));

  const en = () => html.lang === 'en';
  const L = (zh, e) => (en() ? e : zh);
  const node = markup => { const t = document.createElement('template'); t.innerHTML = markup.trim(); return t.content.firstElementChild; };

  // ── Clock: waits only advance while playing, so pausing freezes the film mid-step ──
  class Cancel extends Error {}
  let now = 0, last = 0, playing = false, gen = 0, waits = [];
  function tick(t) {
    const dt = last ? Math.min(t - last, 100) : 0;
    last = t;
    if (playing) {
      now += dt * SPEED;
      const due = waits.filter(w => w.until <= now);
      waits = waits.filter(w => w.until > now);
      due.forEach(w => w.resolve());
      progress();
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
  function cancel() {
    gen++;
    const old = waits; waits = [];
    old.forEach(w => w.reject(new Cancel()));
    delete html.dataset.palette;
  }

  // A run is one pass through the chapters; instant runs (reduced motion) skip every wait.
  function runner(instant) {
    const g = gen;
    const alive = () => { if (g !== gen) throw new Cancel(); };
    const wait = ms => {
      alive();
      if (instant) return Promise.resolve();
      return new Promise((resolve, reject) => waits.push({ until: now + ms, resolve, reject }));
    };
    const type = async (el, text, speed) => {
      if (instant) { el.textContent += text; return; }
      const per = speed || (en() ? 20 : 42);
      for (const ch of text) { alive(); el.textContent += ch; await wait(per + Math.random() * per * 0.6); }
    };
    // Repeat fn every ms until this run ends (live metrics).
    const every = (ms, fn) => {
      (async () => { try { for (;;) { fn(); await wait(instant ? 0 : ms); if (instant) return; } } catch {} })();
    };
    return { instant, wait, type, every, alive };
  }

  // ── Stage ─────────────────────────────────────────────
  function fit() {
    const s = view.clientWidth / W;
    canvas.style.setProperty('--s', s);
    view.style.height = `${Math.round(H * s)}px`;
  }
  new ResizeObserver(fit).observe(view);

  // The line and its buttons sit over the film; while the film plays they are hidden from keyboard and screen readers.
  // On narrow screens the line sits below the film and is always available.
  function setEnd(on) {
    frame.classList.toggle('is-end', on);
    end.inert = !on && !stacked.matches;
  }
  stacked.addEventListener('change', () => setEnd(frame.classList.contains('is-end')));
  function describe() {
    view.setAttribute('role', 'img');
    view.setAttribute('aria-label', L('产品演示：在终端里用 # 排查网站 502；一个对话里用三台机器搭建 Kubernetes；Claude Code 把发布交给 Opsyn 后继续写代码，Opsyn 提出不同意见、说明改动范围、请求批准，全程没有人介入；最后回到主机页，并展示四套配色。', 'Product film: fixing a 502 with # in the terminal; building a Kubernetes cluster on three hosts in one conversation; Claude Code hands a deploy to Opsyn and keeps coding while Opsyn raises a concern, agrees the scope and asks for approval, with no human in the loop; then the live hosts page and the four palettes.'));
  }

  function show(scene) {
    for (const old of canvas.querySelectorAll('.scene:not(.leaving)')) {
      old.classList.add('leaving');
      setTimeout(() => old.remove(), 420);
    }
    canvas.querySelector('.film-poster')?.remove();
    canvas.append(scene);
    requestAnimationFrame(() => scene.classList.add('in'));
    return scene;
  }
  const scrollEnd = box => { box.scrollTop = box.scrollHeight; };

  // Pointer that moves to a button and presses it.
  async function press(r, scene, target) {
    let cur = scene.querySelector('.cursor');
    if (!cur) {
      cur = node('<span class="cursor" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 3l14 8-6 1.5L10 19z"/></svg></span>');
      scene.append(cur);
    }
    const s = view.clientWidth / W;
    const a = scene.getBoundingClientRect(), b = target.getBoundingClientRect();
    const x = (b.left - a.left + b.width * 0.6) / s, y = (b.top - a.top + b.height * 0.55) / s;
    cur.style.transform = `translate(${x}px, ${y}px)`;
    cur.classList.add('on');
    await r.wait(900);
    target.classList.add('pressed');
    await r.wait(260);
    target.classList.remove('pressed');
    cur.classList.remove('on');
  }

  // ── App chrome ─────────────────────────────────────────
  const ICON = {
    hosts: '<rect x="4" y="4" width="16" height="7" rx="2"/><rect x="4" y="13" width="16" height="7" rx="2"/><path d="M8 7.5h.01M8 16.5h.01"/>',
    term: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3M13 15h4"/>',
    files: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    ai: '<path d="M12 3c.8 4.2 3.8 7.2 8 8-4.2.8-7.2 3.8-8 8-.8-4.2-3.8-7.2-8-8 4.2-.8 7.2-3.8 8-8z"/>',
    set: '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>',
    search: '<circle cx="11" cy="11" r="6"/><path d="m20 20-4.5-4.5"/>',
    warn: '<path d="M12 4 2.5 20h19z"/><path d="M12 10v4M12 17h.01"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    server: '<rect x="4" y="5" width="16" height="6" rx="1.5"/><rect x="4" y="13" width="16" height="6" rx="1.5"/>',
    grid: '<rect x="5" y="5" width="6" height="6" rx="1"/><rect x="13" y="5" width="6" height="6" rx="1"/><rect x="5" y="13" width="6" height="6" rx="1"/><rect x="13" y="13" width="6" height="6" rx="1"/>',
    list: '<path d="M9 7h10M9 12h10M9 17h10M5 7h.01M5 12h.01M5 17h.01"/>',
    imp: '<path d="M14 4H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9z"/><path d="M14 4v5h5M9 14h6m-3-3 3 3-3 3"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
    trash: '<path d="M5 7h14M10 7V5h4v2M7 7l1 13h8l1-13"/>',
  };
  const ico = (k, cls = '') => `<svg class="ico ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg>`;
  const MARK = '<svg viewBox="0 0 256 256" aria-hidden="true"><rect x="8" y="8" width="240" height="240" rx="56" fill="#13262e"/><path d="M58 76 108 128 58 180" fill="none" stroke="#7fe0c6" stroke-width="26" stroke-linecap="round" stroke-linejoin="round"/><path d="M172 106Q179 143 216 150Q179 157 172 194Q165 157 128 150Q165 143 172 106Z" fill="#d2f8ee"/></svg>';
  const WORD = '<svg class="w-word" viewBox="0 38 296 94" aria-hidden="true"><g fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="12"><g stroke="currentColor"><circle cx="30" cy="70" r="24"/><path d="M72 46V124"/><circle cx="96" cy="70" r="24"/><path d="M188 46L209 94M230 46L198 124"/><path d="M246 46V94M246 66C246 54 256 46 268 46C280 46 290 54 290 66V94"/></g><path stroke="var(--accent)" d="M172 52C168 46.5 161 46 154 46C142 46 136 52 136 58.5C136 66 144 69 154 70C164 71 172 74 172 82C172 89 165 94 154 94C146 94 139 91 136 86"/></g></svg>';

  function app(active, body, { compact = false } = {}) {
    const items = [['hosts', L('主机', 'Hosts')], ['term', L('终端', 'Terminal')], ['files', L('文件', 'Files')], ['ai', L('助手', 'Assistant')]];
    return `<div class="win${compact ? ' compact' : ''}">
      <aside class="w-rail"><span class="w-mark">${MARK}</span>
        ${items.map(([k, t]) => `<span class="w-nav${k === active ? ' on' : ''}">${ico(k)}<span>${t}</span></span>`).join('')}
        <span class="w-nav w-set">${ico('set')}<span>${L('设置', 'Settings')}</span></span>
      </aside>
      <div class="w-main">
        <header class="w-top">${WORD}<span class="w-search">${ico('search')}<span>${L('搜索主机或操作…', 'Search hosts or actions…')}</span><kbd>Ctrl K</kbd></span></header>
        <div class="w-body">${body}</div>
      </div>
    </div>`;
  }

  // Assistant-page pieces.
  const stepRow = (text, meta = '') => node(`<div class="a-step run"><span class="a-st">${ico('check')}</span><span>${text}</span><span class="a-meta">${meta}</span></div>`);
  async function step(r, box, text, meta, ms = 900) {
    const row = box.appendChild(stepRow(text, meta));
    scrollEnd(box.closest('.a-scroll') || box, r);
    await r.wait(ms);
    row.classList.remove('run');
    return row;
  }
  function say(box, text, cls = '') { return box.appendChild(node(`<p class="a-say ${cls}">${text}</p>`)); }

  // ── Chapter 1: terminal, "#" ─────────────────────────────
  async function chTerminal(r) {
    const scene = show(node(`<div class="scene">${app('term', `
      <div class="term">
        <div class="t-tabs">
          ${['web-01', 'web-02', 'db-01'].map(n => `<span class="t-tab"><i class="dot"></i>${n}</span>`).join('')}
          <span class="t-tab on"><i class="dot"></i>shop-01</span>
          <span class="t-ask">${ico('ai')}${L('问 AI', 'Ask AI')}</span>
        </div>
        <div class="t-body" data-body></div>
        <div class="t-status">
          <span><i class="dot"></i>${L('已连接', 'Connected')}</span><span class="muted">Ubuntu 24.04 LTS</span><span class="grow"></span>
          <span>CPU <b data-cpu>6%</b></span><span>${L('内存', 'Mem')} <b data-mem>18%</b></span><span>${L('磁盘', 'Disk')} <b>46%</b></span><span>↓ <b data-net>3 KB/s</b></span>
        </div>
      </div>`)}</div>`));
    const body = scene.querySelector('[data-body]');
    const out = (markup, cls = '') => { const l = body.appendChild(node(`<div class="t-line ${cls}">${markup}</div>`)); scrollEnd(body, r); return l; };
    const prompt = () => out('<span class="hp">root@shop-01</span>:<span class="cwd">~</span># <span class="ty"></span><span class="caret"></span>');
    const done = l => l.querySelector('.caret')?.remove();
    const tool = async (title, cmd, lines, ms = 1100) => {
      const l = out(`<span class="bul run">●</span> <b>${title}</b>  <span class="tc">${cmd}</span>`);
      await r.wait(ms);
      l.querySelector('.bul').classList.remove('run');
      lines.forEach((t, i) => out(`<span class="tree">${i ? ' ' : '└'}</span> ${t}`, 'sub'));
      await r.wait(500);
    };
    const mem = scene.querySelector('[data-mem]'), cpu = scene.querySelector('[data-cpu]');

    let l = prompt();
    await r.wait(500);
    await r.type(l.querySelector('.ty'), 'curl -sI https://shop.example.com | head -1', 18);
    done(l); await r.wait(300);
    out('<span class="err">HTTP/1.1 502 Bad Gateway</span>');
    await r.wait(700);
    l = prompt();
    const ty = l.querySelector('.ty');
    ty.classList.add('ask');
    await r.type(ty, L('# 网站突然 502，帮我查一下', '# the site suddenly returns 502, find out why'));
    done(l); await r.wait(400);
    await tool(L('看 nginx 错误日志', 'Read the nginx error log'), 'tail -n 50 /var/log/nginx/error.log', ['connect() failed (111: Connection refused) upstream: <span class="net">127.0.0.1:8080</span>']);
    await tool(L('看后端服务', 'Check the backend service'), 'systemctl status shop-api', ['Active: <span class="err">failed (Result: oom-kill)</span> since 14:02']);
    await tool(L('查内存不足的记录', 'Look for out-of-memory kills'), 'journalctl -k --since -2h | grep -i oom', ['Out of memory: Killed process 2817 (node) anon-rss:<span class="warn">1.9G</span>']);
    await tool(L('对比最近一次发布的改动', 'Compare the last release'), 'git -C /srv/shop log -1 -p -- .env', ['<span class="err">- WORKERS=2</span>', '<span class="ok">+ WORKERS=8</span>  <span class="muted">14:00 · deploy</span>']);
    out(`<span class="bul">●</span> ${L('原因：14:00 的发布把 <b>WORKERS</b> 从 2 改成 8，2 GB 内存撑不住，shop-api 被系统杀掉，nginx 连不上后端。', 'Cause: the 14:00 release raised <b>WORKERS</b> from 2 to 8; 2 GB of memory can’t hold that, so the kernel killed shop-api and nginx lost its backend.')}`, 'say');
    await r.wait(500);
    out(`  ${L('方案：把 WORKERS 改成 3（先备份 .env），重启 shop-api，再验证网站。', 'Plan: set WORKERS to 3 (backing up .env first), restart shop-api, then check the site.')}`, 'say');
    await r.wait(500);
    out(`<span class="warn">⚠ ${L('重启 shop-api（停止、重启服务）需要你确认', 'Restarting shop-api (stops / restarts a service) needs your OK')}</span>  <span class="muted">${L('y 允许 · n 不执行', 'y allow · n skip')}</span>`);
    l = out('<span class="hp">›</span> <span class="ty"></span><span class="caret"></span>');
    await r.wait(900);
    await r.type(l.querySelector('.ty'), 'y', 60);
    done(l); await r.wait(400);
    await tool(L('改 WORKERS=3', 'Set WORKERS=3'), 'sed -i s/WORKERS=8/WORKERS=3/ /srv/shop/.env', [L('已备份 .env，可撤销', '.env backed up, can be undone')], 700);
    await tool(L('重启 shop-api', 'Restart shop-api'), 'systemctl restart shop-api', ['Active: <span class="ok">active (running)</span>'], 1000);
    mem.textContent = '61%'; cpu.textContent = '23%';
    await tool(L('验证网站', 'Check the site'), 'curl -sI https://shop.example.com | head -1', ['<span class="ok">HTTP/1.1 200 OK</span>'], 800);
    out(`<span class="ok">✓</span> ${L('网站已恢复。内存 1.2 / 2 GB，留了余量；改动可以撤销。', 'The site is back. Memory 1.2 / 2 GB with room to spare; the change can be undone.')}`, 'say');
    r.every(900, () => { cpu.textContent = `${18 + Math.round(Math.random() * 10)}%`; });
    await r.wait(2600);
  }

  // ── Chapter 2: start a conversation, pick three hosts, add a fourth along the way ─────
  const ALL_HOSTS = [
    { name: 'k8s-1', ip: '10.0.2.11', group: 'c' }, { name: 'k8s-2', ip: '10.0.2.12', group: 'c' },
    { name: 'k8s-3', ip: '10.0.2.13', group: 'c' }, { name: 'k8s-4', ip: '10.0.2.14', group: 'c' },
    { name: 'shop-01', ip: '10.0.1.21', group: 'a' }, { name: 'db-01', ip: '10.0.1.31', group: 'a' },
  ];
  // Host picker dialog, as in the app: grouped rows with a check each.
  function hostDialog(title, hint, names) {
    const rows = g => ALL_HOSTS.filter(h => h.group === g && names.includes(h.name)).map(h => `
      <p class="dlg-row" data-pick="${h.name}"><span class="ck">${ico('check')}</span><b>${h.name}</b><span class="mono">root@${h.ip}</span></p>`).join('');
    const c = rows('c'), a = rows('a');
    return node(`<div class="dlg"><div class="dlg-box">
      <p class="dlg-t">${title}</p><p class="dlg-hint">${hint}</p>
      ${c ? `<p class="dlg-g">${L('集群', 'Cluster')}</p>${c}` : ''}${a ? `<p class="dlg-g">${L('业务', 'Apps')}</p>${a}` : ''}
      <div class="card-f"><span class="btn-s">${L('取消', 'Cancel')}</span><span class="btn-s primary" data-ok>${L('确定', 'OK')}</span></div>
    </div></div>`);
  }
  async function pick(r, scene, dlg, names) {
    for (const n of names) {
      const row = dlg.querySelector(`[data-pick="${n}"]`);
      await press(r, scene, row.querySelector('.ck'));
      row.classList.add('on');
    }
    await press(r, scene, dlg.querySelector('[data-ok]'));
    dlg.classList.add('out');
    await r.wait(250);
    dlg.remove();
  }

  async function chCluster(r) {
    const nodes = ['k8s-1', 'k8s-2', 'k8s-3'];
    const title = L('搭建 Kubernetes 集群', 'Set up a Kubernetes cluster');
    const prompt = L('用这几台搭一套 Kubernetes，k8s-1 做控制面，网络用 Calico。', 'Build a Kubernetes cluster on these, with k8s-1 as the control plane and Calico for networking.');
    const scene = show(node(`<div class="scene">${app('ai', `
      <div class="ai">
        <aside class="a-list" data-list>
          <p class="a-list-h">${L('对话', 'Conversations')}<span class="a-plus">+</span></p>
          <p class="a-group">${ico('server')}shop-01</p>
          <p class="a-item"><i class="dot"></i>${L('网站 502', 'Site returns 502')}<span>14:07</span></p>
          <p class="a-group">${ico('server')}db-01</p>
          <p class="a-item"><i class="dot"></i>${L('每日备份检查', 'Daily backup check')}<span>${L('昨天', 'Yesterday')}</span></p>
        </aside>
        <section class="a-main" data-main>
          <header class="a-head"><b data-title>${L('新对话', 'New conversation')}</b><span class="chip" data-count hidden></span><span class="chip state" data-state hidden></span></header>
          <div class="compose" data-compose>
            <p class="compose-t"><span class="compose-mark">${ico('ai')}</span>${L('要在服务器上做什么？', 'What should happen on your servers?')}</p>
            <p class="compose-hint">${L('问问题、排查、动手都行；复杂的改动会先给你方案', 'Ask, troubleshoot or change things; bigger changes get a plan first')}</p>
            <div class="composer-big">
              <p class="cb-text"><span class="ty" data-ty></span><span class="caret"></span></p>
              <div class="cb-bar"><span class="btn-s ghost" data-pick-btn>${ico('server')}<span>${L('选择主机', 'Choose hosts')}</span></span><span class="grow"></span><span class="btn-s primary" data-send>${L('发送', 'Send')}</span></div>
            </div>
            <div class="sugs">${[L('磁盘空间', 'Disk space'), L('排查网站 502', 'Debug a 502'), L('系统更新', 'System updates'), L('检查安全', 'Security check')].map(s => `<span class="chip">${s}</span>`).join('')}</div>
          </div>
          <div class="a-scroll" data-box hidden></div>
          <div class="a-input" data-input hidden><span class="grow" data-follow>${L('继续对话…', 'Continue…')}</span><span data-badges></span><span class="btn-s ghost icon" data-add>+</span></div>
        </section>
      </div>`)}</div>`));
    const $ = s => scene.querySelector(s);
    const box = $('[data-box]'), state = $('[data-state]');
    const setState = (t, cls = '') => { state.hidden = false; state.textContent = t; state.className = `chip state ${cls}`; };

    // 1. New conversation: the task, then the hosts.
    await r.wait(500);
    await r.type($('[data-ty]'), prompt);
    $('.composer-big .caret').remove();
    await r.wait(300);
    const pickBtn = $('[data-pick-btn]');
    await press(r, scene, pickBtn);
    const dlg = scene.appendChild(hostDialog(L('选择主机', 'Choose hosts'), L('助手只能操作这里选中的主机。', 'The assistant can only work on the hosts chosen here.'), ALL_HOSTS.map(h => h.name)));
    await r.wait(500);
    await pick(r, scene, dlg, nodes);
    pickBtn.querySelector('span').textContent = nodes.join('、');
    pickBtn.classList.add('set');
    await r.wait(400);
    await press(r, scene, $('[data-send]'));

    // 2. The conversation: look, plan, run in parallel.
    $('[data-compose]').hidden = true;
    box.hidden = false; $('[data-input]').hidden = false;
    $('[data-title]').textContent = title;
    const count = $('[data-count]'); count.hidden = false; count.textContent = L('3 台主机', '3 hosts');
    const badges = $('[data-badges]');
    badges.innerHTML = nodes.map(n => `<span class="chip">${ico('server')}${n}</span>`).join('');
    const list = $('[data-list]');
    const group = node(`<p class="a-group">${ico('server')}<span data-g>k8s-1 · k8s-2 · k8s-3</span></p>`);
    const item = node(`<p class="a-item on"><i class="dot run"></i>${title}<span>${L('刚刚', 'now')}</span></p>`);
    list.children[0].after(group, item);
    setState(L('检查中…', 'Checking…'));
    box.append(node(`<div class="a-user">${prompt}</div>`));
    await r.wait(500);
    box.append(node(`<p class="a-who">${MARK}Opsyn</p>`));
    say(box, L('先看三台机器的现状。', 'Looking at all three machines first.'));
    const lanes = box.appendChild(node('<div class="lanes"></div>'));
    const addLane = n => lanes.append(node(`<div class="lane" data-lane="${n}"><span class="lane-n"><i class="dot run"></i>${n}</span><span class="lane-t">${L('检查中…', 'Checking…')}</span><span class="lane-bar"><i></i></span></div>`));
    nodes.forEach(addLane);
    const lane = (n, text, pct, st) => {
      const el = lanes.querySelector(`[data-lane="${n}"]`);
      el.querySelector('.lane-t').innerHTML = text;
      el.querySelector('.lane-bar i').style.transform = `scaleX(${pct / 100})`;
      el.querySelector('.dot').className = `dot ${st || 'run'}`;
    };
    scrollEnd(box, r);
    await r.wait(1100);
    nodes.forEach((n, i) => lane(n, L(`Ubuntu 24.04 · 4 核 8 GB · swap 开着${i ? '' : ' · 6443 空闲'}`, `Ubuntu 24.04 · 4 cores 8 GB · swap on${i ? '' : ' · 6443 free'}`), 0, 'idle'));
    await r.wait(500);
    setState(L('等你确认方案', 'Waiting for your OK'), 'warn');
    const steps = [
      L('三台：关闭 swap，加载 overlay、br_netfilter', 'All three: swap off, load overlay and br_netfilter'),
      L('三台：安装 containerd 和 kubeadm 1.31', 'All three: install containerd and kubeadm 1.31'),
      L('k8s-1：kubeadm init，初始化控制面', 'k8s-1: kubeadm init for the control plane'),
      L('k8s-1：安装 Calico 网络', 'k8s-1: install Calico networking'),
      L('k8s-2、k8s-3：加入集群', 'k8s-2, k8s-3: join the cluster'),
      L('验证：节点 Ready，跑一个测试 Pod', 'Verify: nodes Ready, a test Pod runs'),
    ];
    const plan = box.appendChild(node(`<div class="card plan">
      <p class="card-h">${L('方案', 'Plan')} <span class="muted">${L('6 步 · 约 6 分钟', '6 steps · about 6 min')}</span></p>
      <ol>${steps.map(s => `<li>${s}</li>`).join('')}</ol>
      <p class="keep">${L('不碰：已有的 /data 目录和 nginx', 'Leaves alone: the existing /data and nginx')}</p>
      <div class="card-f"><span class="btn-s">${L('调整', 'Adjust')}</span><span class="btn-s primary" data-go>${L('执行方案', 'Run plan')}</span></div>
    </div>`));
    scrollEnd(box, r);
    await r.wait(1300);
    const go = plan.querySelector('[data-go]');
    await press(r, scene, go);
    go.textContent = L('已开始执行方案', 'Plan started'); go.classList.add('done');
    setState(L('执行中', 'Running'));
    nodes.forEach(n => lane(n, L('关闭 swap，加载内核模块', 'swap off, kernel modules'), 14));
    await r.wait(900);
    nodes.forEach((n, i) => lane(n, L('安装 containerd、kubeadm', 'installing containerd, kubeadm'), 30 + i * 4));
    await r.wait(1000);
    nodes.forEach(n => lane(n, 'containerd 1.7 · kubeadm 1.31', 40));
    await step(r, box, L('三台都装好 containerd 和 kubeadm', 'containerd and kubeadm on all three'), L('2 分 10 秒', '2 min 10 s'), 300);
    lane('k8s-1', 'kubeadm init…', 60);
    lane('k8s-2', L('等控制面', 'waiting for the control plane'), 40, 'idle');
    lane('k8s-3', L('等控制面', 'waiting for the control plane'), 40, 'idle');
    await r.wait(1200);
    lane('k8s-1', L('安装 Calico', 'installing Calico'), 80);
    await step(r, box, L('控制面已初始化，Calico 正常', 'Control plane up, Calico healthy'), L('1 分 32 秒', '1 min 32 s'), 800);
    lane('k8s-2', 'kubeadm join…', 70); lane('k8s-3', 'kubeadm join…', 66);
    await r.wait(1100);
    nodes.forEach(n => lane(n, 'Ready', 100, 'ok'));
    await step(r, box, L('k8s-2、k8s-3 已加入，测试 Pod 正常', 'k8s-2 and k8s-3 joined, test Pod running'), L('41 秒', '41 s'), 500);
    setState(L('已完成', 'Done'), 'ok');
    item.querySelector('.dot').className = 'dot';
    scrollEnd(box, r);
    await r.wait(1200);

    // 3. One more machine, same conversation.
    await press(r, scene, $('[data-add]'));
    const more = scene.appendChild(hostDialog(L('给这个对话加主机', 'Add hosts to this conversation'), L('加进来的主机，助手从下一步开始就能操作。', 'The assistant can work on added hosts from its next step.'), ['k8s-4', 'shop-01', 'db-01']));
    await r.wait(400);
    await pick(r, scene, more, ['k8s-4']);
    badges.append(node(`<span class="chip new">${ico('server')}k8s-4</span>`));
    count.textContent = L('4 台主机', '4 hosts');
    group.querySelector('[data-g]').textContent = 'k8s-1 · k8s-2 · k8s-3 · k8s-4';
    const follow = $('[data-follow]');
    follow.textContent = ''; follow.classList.add('typing');
    await r.type(follow, L('把 k8s-4 也加进集群，做工作节点。', 'Add k8s-4 to the cluster as a worker too.'));
    await r.wait(300);
    follow.textContent = L('继续对话…', 'Continue…'); follow.classList.remove('typing');
    box.append(node(`<div class="a-user">${L('把 k8s-4 也加进集群，做工作节点。', 'Add k8s-4 to the cluster as a worker too.')}</div>`));
    item.querySelector('.dot').className = 'dot run';
    setState(L('执行中', 'Running'));
    addLane('k8s-4');
    lanes.querySelector('[data-lane="k8s-4"]').classList.add('new');
    box.append(lanes);   // the lanes follow the conversation down
    scrollEnd(box, r);
    await r.wait(800);
    lane('k8s-4', L('同样的准备：swap、内核模块、containerd、kubeadm', 'same prep: swap, modules, containerd, kubeadm'), 45);
    await r.wait(1100);
    lane('k8s-4', 'kubeadm join…', 80);
    await r.wait(900);
    lane('k8s-4', 'Ready', 100, 'ok');
    await step(r, box, L('k8s-4 已加入', 'k8s-4 joined'), L('1 分 05 秒', '1 min 05 s'), 400);
    box.append(node(`<pre class="a-out"><span class="muted">$ kubectl get nodes</span>
NAME    STATUS   ROLES           VERSION
k8s-1   <span class="ok">Ready</span>    control-plane   v1.31.2
k8s-2   <span class="ok">Ready</span>    &lt;none&gt;          v1.31.2
k8s-3   <span class="ok">Ready</span>    &lt;none&gt;          v1.31.2
k8s-4   <span class="ok">Ready</span>    &lt;none&gt;          v1.31.2</pre>`));
    box.append(node(`<div class="card done"><p class="card-h">${ico('check')}${L('已完成', 'Done')}</p><p>${L('集群就绪：4 个节点 Ready，测试 Pod 正常。kubeconfig 在 k8s-1 的 <code>/root/.kube/config</code>。', 'Cluster ready: 4 nodes Ready, test Pod healthy. kubeconfig is at <code>/root/.kube/config</code> on k8s-1.')}</p></div>`));
    setState(L('已完成', 'Done'), 'ok');
    item.querySelector('.dot').className = 'dot';
    scrollEnd(box, r);
    await r.wait(2800);
  }

  // ── Chapter 3: Claude Code in the editor hands the deploy to Opsyn, keeps working, decides when asked ──
  const CODE = [
    [' ', 'export async function listOrders(req, res) {'],
    ['-', '  const rows = await db.orders.findAll();'],
    ['+', '  const page = Math.max(1, Number(req.query.page) || 1);'],
    ['+', '  const size = Math.min(100, Number(req.query.size) || 20);'],
    ['+', '  const { rows, count } = await db.orders.findAndCount({'],
    ['+', '    offset: (page - 1) * size, limit: size,'],
    ['+', '  });'],
    ['-', '  res.json(rows);'],
    ['+', '  res.json({ items: rows, page, size, total: count });'],
    [' ', '}'],
  ];
  async function chAgents(r) {
    const tree = ['src/', '  routes/', '    orders.ts', 'test/', '  orders.test.ts', 'docs/', '  api.md', 'package.json'];
    const scene = show(node(`<div class="scene desk">
      <div class="ed">
        <header class="ed-top"><span class="ed-name">shop-api</span><span class="muted">${L('编辑器', 'Editor')}</span></header>
        <div class="ed-body">
          <aside class="ed-tree">${tree.map(t => `<p class="${t.trim() === 'orders.ts' ? 'on' : ''}" data-file="${t.trim()}">${t.replace(/ /g, '&nbsp;')}</p>`).join('')}</aside>
          <div class="ed-main">
            <div class="ed-tabs"><span class="on" data-tab>orders.ts</span></div>
            <pre class="ed-code" data-code></pre>
            <div class="ed-term">
              <div class="ed-term-tabs"><span class="on">${L('终端', 'Terminal')}</span><span class="muted">claude</span></div>
              <div class="cc-body" data-cc></div>
              <div class="cc-status" data-bg hidden><i class="spin"></i><span>${L('后台监听 Opsyn', 'Watching Opsyn in the background')}</span><code>opsyn watch</code></div>
            </div>
          </div>
        </div>
      </div>
      <div class="ow" data-ow>${app('ai', `<section class="a-main solo">
          <header class="a-head"><b>${L('发布 shop-api 1.9.0 到集群', 'Deploy shop-api 1.9.0 to the cluster')}</b><span class="chip">${L('来自 Claude Code', 'From Claude Code')}</span><span class="chip state" data-state>${L('进行中', 'Working')}</span></header>
          <div class="a-scroll" data-box></div>
        </section>`, { compact: true })}</div>
      <div class="dock">
        <span class="grow"></span>
        <span class="dock-app" data-ed title="${L('编辑器', 'Editor')}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 8-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14"/></svg><i class="run"></i></span>
        <span class="dock-app op" data-op title="Opsyn">${MARK}<i class="ring"></i><i class="badge"></i><i class="run"></i></span>
        <span class="grow"></span>
        <span class="solo-badge"><i class="dot run"></i>${L('全程没有人介入', 'No human in the loop')}</span>
      </div>
    </div>`));
    const $ = s => scene.querySelector(s);
    const cc = $('[data-cc]'), code = $('[data-code]'), box = $('[data-box]'), state = $('[data-state]');
    const op = $('[data-op]'), ed = $('[data-ed]'), ow = $('[data-ow]'), bg = $('[data-bg]');
    const s = () => view.clientWidth / W;

    const ccLine = (markup, cls = '') => { const l = cc.appendChild(node(`<div class="cc-l ${cls}">${markup}</div>`)); scrollEnd(cc, r); return l; };
    const ccDo = async (text, meta = '', ms = 800) => {
      const l = ccLine(`<span class="bul run">●</span> ${text}${meta ? ` <span class="tool">${meta}</span>` : ''}`);
      await r.wait(ms);
      l.querySelector('.bul').classList.remove('run');
      return l;
    };
    const think = async thought => {
      const l = ccLine(`<span class="think">✻ ${L('思考中…', 'Thinking…')}</span>`);
      await r.wait(900);
      l.innerHTML = `<span class="think">✻</span> <span class="thought"></span>`;
      await r.type(l.querySelector('.thought'), thought, en() ? 16 : 34);
      await r.wait(400);
    };
    // A message flies between the terminal line and the Opsyn icon in the dock.
    const fly = async (from, to, cls) => {
      const a = scene.getBoundingClientRect(), k = s();
      const p = el => { const b = el.getBoundingClientRect(); return [Math.min(W, Math.max(0, (b.left - a.left + Math.min(b.width, 40) / 2) / k)), Math.min(H, Math.max(0, (b.top - a.top + b.height / 2) / k))]; };
      const [x0, y0] = p(from), [x1, y1] = p(to);
      const dot = scene.appendChild(node(`<i class="fly ${cls || ''}" style="transform:translate(${x0}px,${y0}px)"></i>`));
      if (r.instant) { dot.remove(); return; }
      void dot.offsetWidth;
      dot.style.transform = `translate(${x1}px,${y1}px)`;
      await r.wait(650);
      dot.remove();
    };
    const opState = st => { op.className = `dock-app op ${st}`; };
    const setState = (t, cls = '') => { state.textContent = t; state.className = `chip state ${cls}`; };
    const notify = async (text, extra = []) => {
      opState('ask');
      await r.wait(500);
      const l = ccLine(`<span class="tree">⎿</span> <span class="note">${L('Opsyn 需要你', 'Opsyn needs you')}</span> ${text}`);
      extra.forEach(t => ccLine(`<span class="tree"> </span> <span class="muted">${t}</span>`));
      await fly(op, l, 'back');
      await r.wait(300);
    };
    const reply = async (text, call, ms = 500) => {
      const l = await ccDo(text, call, ms);
      opState('busy');
      await fly(l, op);
    };

    // 1. Claude Code does its own work.
    const p = ccLine('<span class="hp">&gt;</span> <span class="ty"></span><span class="caret"></span>');
    await r.wait(400);
    await r.type(p.querySelector('.ty'), L('给订单接口加分页，测完发布到 k8s 集群', 'add pagination to the orders API, test it, then deploy to the k8s cluster'));
    p.querySelector('.caret').remove();
    await r.wait(300);
    const edit = ccLine(`<span class="bul run">●</span> ${L('修改', 'Edit')} src/routes/orders.ts`);
    for (const [kind, text] of CODE) {
      code.append(node(`<span class="cl ${kind === '+' ? 'add' : kind === '-' ? 'del' : ''}">${kind === ' ' ? ' ' : kind} ${text.replace(/</g, '&lt;')}</span>`));
      await r.wait(kind === ' ' ? 60 : 160);
    }
    edit.querySelector('.bul').classList.remove('run');
    edit.insertAdjacentHTML('beforeend', ' <span class="muted">+7 −2</span>');
    await ccDo(L('运行测试', 'Run tests'), '', 700);
    ccLine(`<span class="tree">⎿</span> <span class="ok">48 passed</span>`);

    // 2. The deploy goes to Opsyn; Claude Code watches in the background and moves on.
    const hand = await ccDo(L('发布交给 Opsyn', 'Hand the deploy to Opsyn'), 'opsyn · start_conversation', 500);
    opState('busy');
    await fly(hand, op);
    box.append(node(`<div class="a-user agent"><span class="a-from">Claude Code</span>${L('把 shop-api 1.9.0 发布到 k8s 集群（3 副本），对外域名 shop.example.com，确认 /health 正常。', 'Deploy shop-api 1.9.0 to the k8s cluster (3 replicas) at shop.example.com and confirm /health is OK.')}</div>`));
    box.append(node(`<p class="a-who">${MARK}Opsyn</p>`));
    say(box, L('先看集群的现状。', 'Looking at the cluster first.'));
    ccLine(`<span class="tree">⎿</span> ${L('已开始。放到后台监听，有事它会叫我', 'Started. Watching in the background; it will call when needed')}`);
    bg.hidden = false;
    await r.wait(400);
    $('[data-tab]').textContent = 'api.md';
    scene.querySelector('.ed-tree .on').classList.remove('on');
    scene.querySelector('[data-file="api.md"]').classList.add('on');
    code.innerHTML = '';
    const docs = ccLine(`<span class="bul run">●</span> ${L('继续：更新', 'Meanwhile: update')} docs/api.md`);
    for (const t of ['## GET /orders', '', L('分页参数：page（从 1 开始）、size（默认 20，最多 100）', 'Query: page (from 1), size (default 20, max 100)'), L('返回：{ items, page, size, total }', 'Returns: { items, page, size, total }')]) {
      const l = code.appendChild(node('<span class="cl add">+ </span>'));
      await r.type(l, t, en() ? 9 : 18);
    }
    docs.querySelector('.bul').classList.remove('run');
    // Opsyn meanwhile.
    await step(r, box, L('检查集群', 'Check the cluster'), L('4 个节点 Ready', '4 nodes Ready'), 300);
    box.append(node(`<div class="card concern"><p class="card-h">${ico('warn')}${L('不同意见', 'Concern')}</p><p>${L('集群里还没有 Ingress 控制器，照现在的清单部署后，外面访问不到 shop.example.com。建议先装 ingress-nginx。', 'The cluster has no Ingress controller yet; deployed as is, shop.example.com won’t be reachable. Suggest installing ingress-nginx first.')}</p></div>`));
    setState(L('等 Claude Code 回应', 'Waiting for Claude Code'), 'warn');

    // 3. Concern → think → reply.
    await notify(L('不同意见：集群没有 Ingress 控制器，外面访问不到', 'concern: no Ingress controller, the site won’t be reachable'));
    await think(L('它说得对，清单里没有入口控制器。先装 ingress-nginx。', 'Right, the manifests have no ingress controller. Install ingress-nginx first.'));
    await reply(L('回复：同意，先装 ingress-nginx', 'Reply: agreed, install ingress-nginx first'), 'send_message');
    box.append(node(`<div class="a-user agent"><span class="a-from">Claude Code</span>${L('同意，先装 ingress-nginx。', 'Agreed, install ingress-nginx first.')}</div>`));
    const scope = box.appendChild(node(`<div class="card scope"><p class="card-h">${L('改动范围', 'Scope')} <span class="chip warn" data-sc>${L('等 Claude Code 认可', 'Waiting for Claude Code')}</span></p>
      <p><b>${L('会改', 'Will change')}</b>${L('安装 ingress-nginx · 新建命名空间 shop · 部署 shop-api 1.9.0（3 副本）· 配置对外入口', 'install ingress-nginx · namespace shop · deploy shop-api 1.9.0 (3 replicas) · public entry')}</p>
      <p><b>${L('不碰', 'Leaves alone')}</b>${L('kube-system 里已有的组件 · 节点上原有的服务', 'existing kube-system components · services already on the nodes')}</p></div>`));
    setState(L('等 Claude Code 认可', 'Waiting for Claude Code'), 'warn');
    await r.wait(600);

    // 4. Scope → think → agree.
    await notify(L('请认可改动范围', 'please agree the scope'), [L('会改：ingress-nginx、命名空间 shop、shop-api 1.9.0、对外入口', 'changes: ingress-nginx, namespace shop, shop-api 1.9.0, public entry'), L('不碰：kube-system 已有组件、节点上原有的服务', 'leaves alone: existing kube-system, services on the nodes')]);
    await think(L('范围只涉及 ingress 和 shop 命名空间，不碰已有的东西，和任务一致。', 'Only ingress and the shop namespace, nothing existing touched; matches the task.'));
    await reply(L('认可范围', 'Agree the scope'), 'decide · allow');
    const sc = scope.querySelector('[data-sc]');
    sc.textContent = L('Claude Code 已认可', 'Agreed by Claude Code'); sc.className = 'chip ok';
    setState(L('进行中', 'Working'));
    await step(r, box, L('安装 ingress-nginx', 'Install ingress-nginx'), L('18 秒', '18 s'), 200);
    const deploying = box.appendChild(stepRow(L('部署 shop-api 1.9.0', 'Deploy shop-api 1.9.0'), ''));
    scrollEnd(box, r);

    // 5. A look inside Opsyn while it works, then back to Claude Code.
    await r.wait(500);
    await press(r, scene, op);
    ow.classList.add('open'); opState('busy open');
    await r.wait(1600);
    deploying.classList.remove('run');
    deploying.querySelector('.a-meta').textContent = L('3/3 副本 Ready', '3/3 replicas Ready');
    const entry = box.appendChild(stepRow(L('配置对外入口', 'Set up the public entry'), ''));
    scrollEnd(box, r);
    await r.wait(1600);
    await press(r, scene, ed);
    ow.classList.remove('open'); opState('busy');
    await r.wait(400);
    await ccDo(L('补 3 个分页边界测试', 'Add 3 pagination edge-case tests'), '', 900);
    ccLine(`<span class="tree">⎿</span> <span class="ok">51 passed</span>`);

    // 6. A risky step outside the scope → think → deny with a reason.
    const ask1 = box.appendChild(node(`<div class="card approve"><p class="card-h">${ico('warn')}<span data-who>${L('等 Claude Code 决定', 'Waiting for Claude Code')}</span> <b>${L('停止 k8s-1 上的 nginx', 'Stop nginx on k8s-1')}</b></p>
      <p class="card-hosts"><span class="chip">k8s-1</span><span class="chip warn">${L('超出约定范围', 'outside the scope')}</span><span class="chip warn">${L('停止服务', 'stops a service')}</span></p>
      <p class="muted">${L('它占着 80 端口，Ingress 要用。', 'It holds port 80, which Ingress needs.')}</p><pre>systemctl stop nginx</pre></div>`));
    setState(L('等 Claude Code 决定', 'Waiting for Claude Code'), 'warn');
    await notify(L('请求批准：停止 k8s-1 上的 nginx（范围外、原有的服务）', 'approval: stop nginx on k8s-1 (outside the scope, already there)'), ['systemctl stop nginx']);
    await think(L('k8s-1 上的 nginx 还在给 docs 站点服务，停了会影响别的站点。不能停：让 Ingress 走 NodePort，再由现有 nginx 反代。', 'nginx on k8s-1 still serves the docs site; stopping it breaks that. No: put Ingress on a NodePort and proxy from the existing nginx.'));
    await reply(L('拒绝，附上理由和做法', 'Deny, with the reason and another way'), 'decide · deny', 600);
    ask1.classList.add('denied');
    ask1.querySelector('[data-who]').textContent = L('Claude Code 没有允许', 'Denied by Claude Code');
    box.append(node(`<div class="a-user agent"><span class="a-from">Claude Code</span>${L('不要停 nginx，它还在服务 docs 站点。Ingress 用 NodePort 30080，由现有 nginx 反代过去。', 'Don’t stop nginx; it still serves the docs site. Put Ingress on NodePort 30080 and proxy to it from the existing nginx.')}</div>`));
    setState(L('进行中', 'Working'));
    await step(r, box, L('Ingress 改用 NodePort 30080', 'Ingress on NodePort 30080'), '', 600);
    await step(r, box, L('在现有 nginx 里加一条反代（已备份配置）', 'Add a proxy to the existing nginx (config backed up)'), '', 600);
    entry.classList.remove('run');

    // 7. The safe version → think → allow.
    const ask2 = box.appendChild(node(`<div class="card approve"><p class="card-h">${ico('warn')}<span data-who>${L('等 Claude Code 决定', 'Waiting for Claude Code')}</span> <b>${L('重载 nginx，加载新的反代配置', 'Reload nginx with the new proxy')}</b></p>
      <p class="card-hosts"><span class="chip">k8s-1</span><span class="chip warn">${L('重载服务', 'reloads a service')}</span></p><pre>nginx -t &amp;&amp; nginx -s reload</pre></div>`));
    setState(L('等 Claude Code 决定', 'Waiting for Claude Code'), 'warn');
    await notify(L('请求批准：重载 nginx（配置已备份，可撤销）', 'approval: reload nginx (config backed up, can be undone)'), ['nginx -t && nginx -s reload']);
    await think(L('先检查配置再重载，不中断现有站点，可以撤销。允许。', 'Config is tested first, no downtime for the other site, and it can be undone. Allow.'));
    await reply(L('允许', 'Allow'), 'decide · allow', 500);
    ask2.classList.add('allowed');
    ask2.querySelector('[data-who]').textContent = L('Claude Code 已允许', 'Allowed by Claude Code');
    setState(L('进行中', 'Working'));
    await step(r, box, L('重载 nginx', 'Reload nginx'), '', 500);
    await step(r, box, L('验证 https://shop.example.com/health', 'Verify https://shop.example.com/health'), '200 · 1.9.0', 700);
    box.append(node(`<div class="card done"><p class="card-h">${ico('check')}${L('已完成', 'Done')}</p><p>${L('shop-api 1.9.0 在跑，3/3 副本 Ready，/health 返回 200；docs 站点不受影响。', 'shop-api 1.9.0 is running, 3/3 replicas Ready, /health returns 200; the docs site is untouched.')}</p></div>`));
    setState(L('已完成', 'Done'), 'ok');
    scrollEnd(box, r);

    // 8. The watch returns; Claude Code wraps up.
    opState('done');
    await r.wait(400);
    const fin = ccLine(`<span class="tree">⎿</span> <span class="ok">${L('Opsyn 完成', 'Opsyn done')}</span> ${L('1.9.0 在跑，3/3 副本 Ready，/health 200', '1.9.0 running, 3/3 replicas Ready, /health 200')}`);
    await fly(op, fin, 'back');
    bg.hidden = true;
    ccLine(`<span class="ok">✓</span> ${L('全部完成：分页已上线，文档和测试已更新，PR #142。', 'All done: pagination is live, docs and tests updated, PR #142.')}`);
    scene.querySelector('.solo-badge .dot').className = 'dot';
    await r.wait(1200);
    // One last look at Opsyn: the whole exchange on record.
    await press(r, scene, op);
    ow.classList.add('open');
    await r.wait(2600);
  }

  // ── Chapter 4: back to the hosts page, live ──────────────────────────────
  // Laid out like the app's hosts page: tabs, groups, three cards a row, rings, network, card actions.
  const HOSTS = [
    { name: 'k8s-1', group: 0, tag: 'warn', ip: '10.0.2.11', cpu: 34, mem: 58, disk: 41, down: 2.1, up: 860 },
    { name: 'k8s-2', group: 0, ip: '10.0.2.12', cpu: 27, mem: 46, disk: 33, down: 1.4, up: 512 },
    { name: 'k8s-3', group: 0, ip: '10.0.2.13', cpu: 24, mem: 44, disk: 32, down: 1.2, up: 466 },
    { name: 'k8s-4', group: 0, ip: '10.0.2.14', cpu: 19, mem: 38, disk: 27, down: 0.9, up: 301 },
    { name: 'shop-01', group: 1, tag: 'danger', ip: '10.0.1.21', cpu: 21, mem: 61, disk: 46, down: 3.2, up: 1.1 },
  ];
  const GROUPS = () => [L('集群', 'Cluster'), L('业务', 'Apps')];
  const tagText = t => t === 'warn' ? L('谨慎', 'Careful') : L('严格', 'Strict');
  const ring = (cls, label, v) => `<span class="ring ${cls}"><svg viewBox="0 0 36 36"><circle class="tr" cx="18" cy="18" r="14"/><circle class="fg" cx="18" cy="18" r="14" pathLength="100" stroke-dasharray="${v} 100" data-${cls}/></svg><span>${label}<b data-${cls}-v>${v}%</b></span></span>`;
  function hostsScene() {
    const card = h => `
      <div class="hc" data-host="${h.name}">
        <div class="hc-top"><i class="dot live"></i><b>${h.name}</b>${h.tag ? `<span class="chip ${h.tag}">${tagText(h.tag)}</span>` : ''}<span class="chip os">Ubuntu 24.04</span></div>
        <p class="hc-sub">root@${h.ip}</p>
        <div class="hc-cpu"><span class="c">CPU <b data-v>${h.cpu}%</b></span><span class="l">${L('负载', 'Load')} <span data-load>${(h.cpu / 24).toFixed(2)}</span><br><small>100%</small></span>
          <svg viewBox="0 0 200 44" preserveAspectRatio="none"><path class="base" d="M0,30 H200"/><path class="area" data-area/><polyline class="line" data-line/><circle class="tip" r="2.6" data-tip/></svg></div>
        <div class="hc-rings">${ring('mem', L('内存', 'Mem'), h.mem)}${ring('disk', L('磁盘', 'Disk'), h.disk)}
          <span class="net">↓ <span data-down>${h.down} MB/s</span><br>↑ <span data-up>${h.up} KB/s</span></span></div>
        <div class="hc-act">${ico('term')}${ico('files')}${ico('ai')}<span class="sp"></span>${ico('edit')}${ico('copy')}${ico('trash')}</div>
      </div>`;
    const groups = GROUPS();
    const section = g => {
      const hs = HOSTS.filter(h => h.group === g);
      return `<p class="h-group">${groups[g]} <span>${hs.length}</span></p><div class="h-grid">${hs.map(card).join('')}</div>`;
    };
    return node(`<div class="scene">${app('hosts', `
      <div class="hosts">
        <header class="h-head"><b>${L('主机', 'Hosts')}</b><span class="muted">${L('5 台', '5')}</span><span class="chip ok"><i class="dot live"></i>${L('5 台在线', '5 online')}</span>
          <span class="h-tools"><span class="seg"><i class="on">${ico('grid')}</i><i>${ico('list')}</i></span><span class="tb">${ico('imp')}</span><span class="add">${ico('plus')}</span></span></header>
        <nav class="h-tabs"><span class="on">${L('全部', 'All')} <b>5</b></span><span>${groups[0]} <b>4</b></span><span>${groups[1]} <b>1</b></span></nav>
        ${section(0)}${section(1)}
      </div>`)}</div>`);
  }
  function liveHosts(r, scene) {
    // History fills in from the right, as it does after a host connects.
    const N = 24;
    const series = new Map(HOSTS.map(h => [h.name, Array.from({ length: 13 }, (_, i) => h.cpu * (0.75 + 0.4 * Math.abs(Math.sin(i * 0.8 + h.cpu))))]));
    const draw = () => {
      for (const h of HOSTS) {
        const el = scene.querySelector(`[data-host="${h.name}"]`);
        if (!el) continue;
        const s = series.get(h.name);
        const v = s[s.length - 1];
        const pts = s.map((x, i) => [(N - s.length + i) * (200 / (N - 1)), 42 - x * 0.32]);
        const line = pts.map(p => p.map(n => n.toFixed(1)).join(',')).join(' ');
        el.querySelector('[data-line]').setAttribute('points', line);
        el.querySelector('[data-area]').setAttribute('d', `M${pts[0][0].toFixed(1)},44 L${line.replace(/ /g, ' L')} L200,44 Z`);
        const tip = pts[pts.length - 1];
        el.querySelector('[data-tip]').setAttribute('cx', tip[0]); el.querySelector('[data-tip]').setAttribute('cy', tip[1]);
        el.querySelector('[data-v]').textContent = `${Math.round(v)}%`;
        el.querySelector('[data-load]').textContent = (v / 24).toFixed(2);
        const mem = Math.round(h.mem + Math.sin(s.length + h.cpu) * 1.5);
        el.querySelector('[data-mem]').setAttribute('stroke-dasharray', `${mem} 100`);
        el.querySelector('[data-mem-v]').textContent = `${mem}%`;
        el.querySelector('[data-down]').textContent = `${(h.down * (0.7 + Math.random() * 0.6)).toFixed(1)} MB/s`;
        el.querySelector('[data-up]').textContent = `${Math.round(h.up * (0.7 + Math.random() * 0.6))} KB/s`;
      }
    };
    draw();
    r.every(1000, () => {
      for (const h of HOSTS) {
        const s = series.get(h.name);
        if (s.length >= N) s.shift();
        s.push(Math.max(3, Math.min(96, s[s.length - 1] + (Math.random() - 0.5) * 10 + (h.cpu - s[s.length - 1]) * 0.3)));
      }
      draw();
    });
  }
  async function chHosts(r) {
    show(hostsScene());
    liveHosts(r, canvas.querySelector('.scene:not(.leaving)'));
    await r.wait(4000);
  }

  // ── Chapter 5: palettes ──────────────────────────────────────────────────
  const PALETTES = [['clay', '陶土', 'Clay'], ['graphite', '石墨', 'Graphite'], ['moss', '苔原', 'Moss'], ['', '墨蓝', 'Ink']];
  async function chPalettes(r) {
    let scene = canvas.querySelector('.scene:not(.leaving)');
    if (!scene || !scene.querySelector('.hosts')) { scene = show(hostsScene()); liveHosts(r, scene); }
    const chip = scene.appendChild(node('<span class="pal-chip"><i></i><span></span></span>'));
    await r.wait(500);
    for (const [id, zh, e] of PALETTES) {
      if (id) html.dataset.palette = id; else delete html.dataset.palette;
      chip.querySelector('span').textContent = `${L('配色', 'Palette')} · ${L(zh, e)}`;
      chip.classList.add('on');
      await r.wait(id ? 1900 : 1200);
    }
    chip.classList.remove('on');
    await r.wait(400);
  }

  const CHAPTERS = [
    { run: chTerminal, zh: '终端里直接问', en: 'Ask in the terminal', ms: 22000 },
    { run: chCluster, zh: '多台机器一起做', en: 'Many hosts, one job', ms: 36000 },
    { run: chAgents, zh: '交给你的智能体', en: 'Hand it to your agent', ms: 57000 },
    { run: chHosts, zh: '一切都在掌控中', en: 'Everything in view', ms: 4000 },
    { run: chPalettes, zh: '换个配色', en: 'Palettes', ms: 7800 },
  ];

  // ── Controls ─────────────────────────────────────────────
  let current = -1, chapterStart = 0, userPaused = false, visible = false, started = false;
  function buildBar() {
    bar.innerHTML = `<div class="film-tabs" role="group" aria-label="${L('演示章节', 'Film chapters')}">${CHAPTERS.map((c, i) => `
      <button type="button" class="film-tab" data-ch="${i}" aria-label="${i + 1}. ${en() ? c.en : c.zh}"><span class="n">${i + 1}</span><span class="t">${en() ? c.en : c.zh}</span><i class="pg"></i></button>`).join('')}</div>
      ${reduce ? '' : `<button type="button" class="film-play" data-play></button>`}`;
    markTabs(); setPlayLabel();
  }
  function markTabs() {
    bar.querySelectorAll('.film-tab').forEach((t, i) => {
      t.classList.toggle('on', i === current);
      t.classList.toggle('past', i < current);
      if (i === current) t.setAttribute('aria-current', 'step'); else t.removeAttribute('aria-current');
    });
  }
  function progress() {
    const t = bar.querySelector('.film-tab.on .pg');
    if (t && current >= 0) t.style.transform = `scaleX(${Math.min(1, (now - chapterStart) / CHAPTERS[current].ms)})`;
  }
  function setPlayLabel() {
    const b = bar.querySelector('[data-play]');
    if (!b) return;
    const paused = userPaused || current >= CHAPTERS.length;
    b.innerHTML = paused
      ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>'
      : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14M16 5v14"/></svg>';
    const label = paused ? L('继续播放', 'Play') : L('暂停', 'Pause');
    b.setAttribute('aria-label', label); b.title = label;
  }
  function sync() { playing = started && visible && !userPaused && !document.hidden; }

  async function playFrom(i) {
    cancel();
    const r = runner(false);
    setEnd(false);
    replay.hidden = true;
    current = i; setPlayLabel();
    try {
      for (let k = i; k < CHAPTERS.length; k++) {
        current = k; chapterStart = now; markTabs();
        await CHAPTERS[k].run(r);
      }
      current = CHAPTERS.length; markTabs(); setPlayLabel();
      setEnd(true);
      await r.wait(1200);
      replay.hidden = false;
    } catch (e) { if (!(e instanceof Cancel)) throw e; }
  }
  // Reduced motion: each chapter shown in its finished state, no autoplay.
  async function stillOf(i, end) {
    cancel();
    const r = runner(true);
    try {
      current = i; markTabs();
      await CHAPTERS[i].run(r);
      setEnd(!!end);
      replay.hidden = true;
    } catch (e) { if (!(e instanceof Cancel)) throw e; }
  }

  bar.addEventListener('click', e => {
    const tab = e.target.closest('[data-ch]');
    if (tab) {
      const i = +tab.dataset.ch;
      if (reduce) { stillOf(i, false); return; }
      started = true; userPaused = false; setPlayLabel(); sync();
      playFrom(i);
      return;
    }
    if (e.target.closest('[data-play]')) {
      if (current >= CHAPTERS.length) { userPaused = false; setPlayLabel(); started = true; sync(); playFrom(0); return; }
      userPaused = !userPaused; setPlayLabel(); sync();
    }
  });
  replay.addEventListener('click', () => { userPaused = false; setPlayLabel(); started = true; sync(); playFrom(0); });
  document.addEventListener('visibilitychange', sync);
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; sync(); }, { threshold: 0.35 }).observe(frame);

  // Language switch: rebuild the bar and redo the current chapter in the new language.
  document.addEventListener('opsyn:lang', () => {
    buildBar(); describe();
    if (reduce) { stillOf(Math.max(0, Math.min(current, CHAPTERS.length - 1)), current >= CHAPTERS.length || current === 3); return; }
    if (started && current < CHAPTERS.length) playFrom(Math.max(0, current));
    else if (current >= CHAPTERS.length) { cancel(); const s = show(hostsScene()); liveHosts(runner(false), s); }
  });

  root.classList.add('ready');
  buildBar(); describe();
  fit();
  if (reduce) {
    current = 3; stillOf(3, true).then(() => { current = CHAPTERS.length; markTabs(); });
  } else {
    // Intro: the lockup draws large in the middle of the screen, settles into the top-left of the hero,
    // then the film fades in and starts.
    const html = document.documentElement;
    const lockup = document.querySelector('[data-lockup]');
    const place = () => {
      if (!html.classList.contains('intro') || !lockup) return;
      // Measure the settled position with the transition off, so measuring never starts the move.
      lockup.style.transition = 'none';
      lockup.style.transform = 'none';
      const b = lockup.getBoundingClientRect();
      lockup.style.transform = '';
      const top = document.querySelector('.top')?.offsetHeight || 0;
      const s = Math.min(1.8, (innerWidth * 0.86) / b.width);
      const cx = innerWidth / 2, cy = top + (innerHeight - top) * 0.42;
      lockup.style.setProperty('--ls', s);
      lockup.style.setProperty('--lx', `${cx - b.left - (b.width * s) / 2}px`);
      lockup.style.setProperty('--ly', `${cy - b.top - (b.height * s) / 2}px`);
      void lockup.offsetWidth;
      lockup.style.transition = '';
    };
    const settle = () => { html.classList.remove('intro'); removeEventListener('resize', place); };
    const begin = () => { if (started) return; started = true; sync(); playFrom(0); };
    if (scrollY > 40 || !html.classList.contains('intro')) { settle(); setTimeout(begin, 600); }
    else {
      place(); addEventListener('resize', place);
      setTimeout(settle, 2900);
      setTimeout(begin, 4300);
    }
  }
})();

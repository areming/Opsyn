// Opsyn intro page: Chinese / English switch, direct installer links from the latest GitHub release, copy button.
(() => {
  const REPO = 'areming/Opsyn';

  // Chinese lives in the HTML; English replaces it. The interface itself is Chinese, so the page says so.
  const EN = {
    skip: 'Skip to content',
    nav: 'Main navigation',
    'nav.agents': 'Agents',
    'nav.safety': 'Safety',
    'nav.download': 'Download',
    'nav.product': 'Product',
    'nav.p.agents': 'Work with agents',
    'nav.p.agents.d': 'Connect Claude Code, Codex or Cursor over MCP and hand server work to Opsyn',
    'nav.p.ask': 'Ask in the terminal',
    'nav.p.ask.d': 'Type # and a sentence; the assistant looks and acts in that terminal',
    'nav.p.hosts': 'Hosts, files, split view',
    'nav.p.hosts.d': 'Groups and live metrics, SFTP by drag and drop, two and four panes',
    'nav.p.safety': 'Safety',
    'nav.p.safety.d': 'Asks before anything risky, changes can be undone, keys stay on your machine',
    'nav.docs': 'Resources',
    'nav.d.guide': 'Guide',
    'nav.d.guide.d': 'Install, add hosts, set up a model, first conversation',
    'nav.d.mcp': 'MCP setup',
    'nav.d.mcp.d': 'Claude Code, Codex, Gemini CLI, Cursor and more',
    'nav.d.changelog': 'Changelog',
    'nav.d.changelog.d': 'What changed in each version',
    'nav.d.llms': 'For AI assistants',
    'nav.d.llms.d': 'One plain-text page for AI assistants and search engines',
    'nav.faq': 'FAQ',
    'nav.issues': 'Feedback',
    'nav.menu': 'Menu',
    'faq.title': 'Frequently asked questions',
    'faq.1.q': 'What is Opsyn?',
    'faq.1.a': 'Opsyn is an open-source desktop SSH client: terminal, SFTP file manager and host monitoring, plus a server assistant that follows rules. Say what you want done in one sentence; it checks the server, acts and verifies, and asks before anything risky. Over MCP it also works as the ops collaborator for coding agents such as Claude Code and Codex.',
    'faq.2.q': 'Is it free? Do I need an account?',
    'faq.2.a': 'Free and open source (MIT). No account, no cloud: hosts, passwords and conversations stay on your own computer, and the assistant uses the model API you configure.',
    'faq.3.q': 'How is it different from SSH clients like Termius, Xshell or FinalShell?',
    'faq.3.a': 'The basics are there: terminal, SFTP, jump hosts, host groups. The difference is a constrained server assistant and MCP access built in: it investigates, acts and verifies on one or several hosts by itself, every step visible, risky ones approved first, file changes undoable; and it can take server work from the agents you already use.',
    'faq.4.q': 'How do I let Claude Code or Codex work on my servers?',
    'faq.4.a': 'In Opsyn, turn on Settings → MCP and copy the install command, e.g. <code>claude mcp add --transport http opsyn &lt;link&gt;</code>. Work your agent starts is then carried out and verified by Opsyn on the server; risky steps go to the agent for approval, and you can take over at any time. Passwords and the first host-key confirmation stay with you, in Opsyn.',
    'faq.5.q': 'Will the assistant run dangerous commands on its own?',
    'faq.5.a': 'Deleting data, restarting services and changing the firewall always need confirmation, in every mode; each host can be standard, careful or strict. The assistant only touches the hosts chosen for the conversation, with the SSH account you picked; changed files can be undone, and when it finishes it asks whether to clean up what it left behind.',
    'faq.6.q': 'Which models does it support?',
    'faq.6.a': 'Any OpenAI-compatible API whose model supports tool calls: DeepSeek, OpenRouter, OpenAI, or a local Ollama, for example. Save several channels and switch with a click.',
    'faq.7.q': 'Are my passwords and keys safe?',
    'faq.7.a': 'SSH passwords, key passphrases and model keys are encrypted by the operating system and stay on your machine. Command output sent to the model has passwords, private keys and common tokens hidden first; connected agents never get any password.',
    'faq.8.q': 'Which systems does it run on?',
    'faq.8.a': 'The app runs on Windows 10 / 11 (x64); macOS is coming soon. The interface is in English and Chinese. Servers are reached over SSH, mainly Linux; live metrics need Linux /proc.',
    repo: 'GitHub repository',
    'hero.line': 'Ops partner for you &amp; agents',
    'hero.title': 'The ops partner<br>for you and your agents.',
    'hero.star': 'Star on GitHub',
    'star.aria': 'Star Opsyn on GitHub',
    'film.replay': 'Play again',
    'trust.label': 'Highlights',
    'trust.1': 'Open source · MIT',
    'trust.2': 'No account, no cloud',
    'trust.3': 'Keys stay on your machine',
    'trust.4': 'Works with Claude Code, Codex, Cursor and more',
    'dl.star': 'Opsyn is open source. If it saved you time, a star on GitHub helps more people find it.',
    'thanks.text': 'Your download has started. If you like it, give it a star on GitHub.',
    close: 'Close',
    'hero.lede': 'An SSH terminal and file manager with a server assistant that plays by the rules. Say what you need: it checks the server, does the work and verifies it. It speaks up when it disagrees, asks before anything risky, and keeps your keys on your machine.',
    'hero.download': 'Download',
    'hero.source': 'View source',
    'hero.meta': 'Windows · macOS coming soon · Free · Chinese interface',
    'dl.soon': 'Coming soon',
    'f1.title': 'Ask right in the terminal',
    'f2.title': 'Check, act, verify',
    'f3.title': 'Hand it to Claude Code, Codex and other agents',
    'f3.body': 'Your agent knows the project; Opsyn knows the servers. Connected over MCP, one piece of work is one conversation: Opsyn inspects, runs and verifies on its own, and raises it first when the facts don’t match or a request looks risky.',
    'f3.a.t': 'One command to connect',
    'f3.a.b': 'Settings → MCP: turn it on, copy the link or an install command. Listens on this machine only and needs a token.',
    'f3.a.h': 'Codex, Gemini CLI, Cursor, VS Code and Windsurf work too: <a href="https://github.com/areming/Opsyn/blob/main/docs/mcp.md">setup for each</a>',
    'f3.b.t': 'Whoever starts it, decides',
    'f3.b.b': 'Risky steps go to the agent it works with: what will happen, the exact command, the kind of risk and whether it can be undone. An approval covers that one command, its reason is kept, and you can take over at any time.',
    'f3.c.t': 'Passwords never pass through it',
    'f3.c.b': 'Agents can add hosts, pull more machines in and move files. Entering a password and confirming a server’s fingerprint the first time are yours alone, inside Opsyn.',
    copy: 'Copy command',
    'more.title': 'Handy every day',
    'f1.short': 'Type <code># a sentence</code> on the command line and press Enter: the assistant looks and acts right in that terminal. Esc gives the prompt back.',
    'f2.short': 'It checks, acts and verifies item by item. Risky steps show the exact command and wait for your OK; changed files can be undone.',
    'shots.note': 'The film above is rebuilt from the app’s interface; these three are app screenshots.',
    'more.1.t': 'Hosts',
    'more.1.b': 'Grouped, with live CPU, memory, disk and network on online hosts. Passwords, keys, multi-hop jump hosts, import from <code>~/.ssh/config</code>.',
    'more.2.t': 'Files',
    'more.2.b': 'Local and server side by side; drag across to upload or download, and choose overwrite, skip or keep both on conflicts.',
    'more.3.t': 'New computer',
    'more.3.b': 'Hosts, model channels, quick tasks, safety rules and settings: pick what to bring and export one file.',
    'more.4.t': 'Look',
    'more.4.b': 'Four palettes, each dark and light. Closing the window keeps it in the tray with terminals still connected.',
    'safety.title': 'Safety boundaries',
    'safety.1': 'The assistant works only on the hosts chosen for that conversation, with the rights of the SSH account you picked. It runs commands on its own connection and never types into your terminal.',
    'safety.2': 'Command output goes to the model service you configured; passwords, private keys and common tokens are hidden before sending.',
    'safety.3': 'Deleting data, restarting services, changing the firewall and similar steps always need a yes. Mark production hosts “careful” or “strict” for one more check.',
    'safety.4': 'SSH passwords, key passphrases and model keys are encrypted by the operating system and stay on this machine. No account, no cloud.',
    'safety.5': 'Connected agents never see a password; the first connection and fingerprint check are yours to make.',
    'safety.6': 'Undo covers files the assistant edited; for installed software or started services, use “clean up” or check yourself.',
    'dl.title': 'Download',
    'dl.meta': 'Free · latest version on GitHub Releases',
    'dl.win': 'Windows 10 / 11 · x64',
    'dl.arm': 'Apple Silicon (M1 and later)',
    'dl.unsigned': 'Installers are not signed yet, so the system will stop the first launch',
    'dl.u1': '<b>Windows</b> says “Windows protected your PC”: click “More info” → “Run anyway”.',
    'dl.u2': '<b>macOS 15 and later</b>: open it once, then go to System Settings → Privacy &amp; Security and click “Open Anyway” near the bottom.',
    'dl.u3': '<b>macOS 14 and earlier</b>: right-click Opsyn in Finder → Open.',
    'dl.u4': '<b>“is damaged”</b>: after dragging it to Applications, run <code>xattr -cr /Applications/Opsyn.app</code> in Terminal, then open it.',
    'foot.repo': 'Source',
    'foot.releases': 'All releases',
    'foot.changelog': 'Changelog',
    'foot.issues': 'Report an issue',
    'foot.license': 'MIT License',
    'alt.hosts': 'Hosts page: grouped host cards, online hosts showing live CPU, memory, disk and network',
    'alt.ask': 'Typing “# the disk is almost full” in the terminal; the assistant finds the logs taking the space and offers a fix',
    'alt.approval': 'The assistant found an old process holding the port and asks before stopping it and restarting the service',
    'alt.split': 'Four terminal panes, one host each',
    title: 'Opsyn · The ops partner for you and your agents',
  };

  // ── Installers ──────────────────────────────────────
  const platform = (() => {
    const ua = navigator.userAgent;
    if (/Windows/i.test(ua)) return 'win';
    if (/Macintosh|Mac OS X/i.test(ua)) return 'mac';
    return '';
  })();
  const PICK = {
    win: a => /Setup.*x64\.exe$/i.test(a.name),
    'mac-arm': a => /arm64\.dmg$/i.test(a.name),
    'mac-x64': a => /x64\.dmg$/i.test(a.name),
  };

  const nodes = [...document.querySelectorAll('[data-i18n],[data-i18n-alt],[data-i18n-aria],[data-i18n-title]')];
  const zh = new Map(nodes.map(n => [n, {
    html: n.dataset.i18n ? n.innerHTML : null,
    alt: n.getAttribute('alt'), aria: n.getAttribute('aria-label'), title: n.getAttribute('title'),
  }]));
  const zhTitle = document.title;
  const toggle = document.querySelector('[data-lang-toggle]');

  // ── Top menus: open on hover (mouse) or click; Esc, a click outside or following a link closes ──
  const top = document.querySelector('.top');
  const menuBtn = top.querySelector('.menu-btn');
  const menus = [...top.querySelectorAll('[data-menu]')].map(item => ({ item, btn: item.querySelector('.nav-btn'), panel: item.querySelector('.nav-panel') }));
  let hoverTimer = 0;
  const setMenu = (m, open) => { m.btn.setAttribute('aria-expanded', String(open)); m.panel.hidden = !open; };
  const closeMenus = except => { for (const m of menus) if (m !== except) setMenu(m, false); };
  const setSheet = open => { menuBtn.setAttribute('aria-expanded', String(open)); top.toggleAttribute('data-open', open); if (!open) closeMenus(); };
  const sheet = () => getComputedStyle(menuBtn).display !== 'none';
  for (const m of menus) {
    m.btn.addEventListener('click', () => { const open = m.panel.hidden; closeMenus(m); setMenu(m, open); });
    m.item.addEventListener('pointerenter', e => { if (e.pointerType !== 'mouse' || sheet()) return; clearTimeout(hoverTimer); closeMenus(m); setMenu(m, true); });
    m.item.addEventListener('pointerleave', e => { if (e.pointerType !== 'mouse' || sheet()) return; clearTimeout(hoverTimer); hoverTimer = setTimeout(() => setMenu(m, false), 160); });
  }
  menuBtn.addEventListener('click', () => setSheet(!top.hasAttribute('data-open')));
  document.addEventListener('click', e => {
    if (e.target.closest('.nav-card, .nav-link')) { closeMenus(); setSheet(false); return; }
    if (!e.target.closest('.top')) { closeMenus(); setSheet(false); }
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    const open = menus.find(m => !m.panel.hidden);
    if (open) { setMenu(open, false); open.btn.focus(); } else if (top.hasAttribute('data-open')) { setSheet(false); menuBtn.focus(); }
  });

  // ── Light / dark ────────────────────────────────────
  // Dark by default (set in the page head); the button's choice is remembered.
  const themeBtn = document.querySelector('[data-theme-toggle]');
  const sysLight = matchMedia('(prefers-color-scheme: light)');
  const isLight = () => (document.documentElement.dataset.theme || (sysLight.matches ? 'light' : 'dark')) === 'light';
  function themeLabel() {
    const en = document.documentElement.lang === 'en';
    const label = isLight() ? (en ? 'Switch to dark' : '切换到暗色') : (en ? 'Switch to light' : '切换到亮色');
    themeBtn.setAttribute('aria-label', label); themeBtn.title = label;
    for (const meta of document.querySelectorAll('meta[name="theme-color"]')) meta.content = isLight() ? '#eef2f6' : '#0f131a';
  }
  themeBtn.addEventListener('click', () => {
    const next = isLight() ? 'dark' : 'light';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('opsyn-theme', next); } catch {}
    themeLabel();
  });
  sysLight.addEventListener('change', themeLabel);
  themeLabel();
  let lang = 'zh';
  let release = null;

  function apply(next) {
    lang = next;
    const en = lang === 'en';
    document.documentElement.lang = en ? 'en' : 'zh-CN';
    document.title = en ? EN.title : zhTitle;
    for (const n of nodes) {
      const o = zh.get(n);
      if (n.dataset.i18n) n.innerHTML = en ? EN[n.dataset.i18n] ?? o.html : o.html;
      if (n.dataset.i18nAlt) n.setAttribute('alt', en ? EN[n.dataset.i18nAlt] ?? o.alt : o.alt);
      if (n.dataset.i18nAria) n.setAttribute('aria-label', en ? EN[n.dataset.i18nAria] ?? o.aria : o.aria);
      if (n.dataset.i18nTitle) n.setAttribute('title', en ? EN[n.dataset.i18nTitle] ?? o.title : o.title);
    }
    toggle.textContent = en ? '中文' : 'EN';
    themeLabel();
    toggle.setAttribute('aria-label', en ? '切换到中文' : 'Switch to English');
    toggle.title = toggle.getAttribute('aria-label');
    showRelease();
    document.dispatchEvent(new CustomEvent('opsyn:lang'));
  }

  toggle.addEventListener('click', () => {
    const next = lang === 'en' ? 'zh' : 'en';
    try { localStorage.setItem('opsyn-lang', next); } catch {}
    const url = new URL(location.href);
    if (next === 'zh') url.searchParams.set('lang', 'zh'); else url.searchParams.delete('lang');
    history.replaceState(null, '', url);
    apply(next);
  });

  let start = new URLSearchParams(location.search).get('lang');
  if (!start) { try { start = localStorage.getItem('opsyn-lang'); } catch {} }
  apply(start === 'zh' ? 'zh' : 'en');   // English unless Chinese was asked for
  document.documentElement.removeAttribute('data-boot');

  function showRelease() {
    const en = lang === 'en';
    const hero = document.querySelector('[data-download="auto"]');
    const label = hero.querySelector('[data-download-label]');
    const hasMac = !!document.querySelector('[data-download^="mac"]:not(.soon)');
    const names = { win: en ? 'Download for Windows' : '下载 Windows 版', mac: hasMac ? (en ? 'Download for macOS' : '下载 macOS 版') : (en ? 'macOS coming soon' : 'macOS 版即将提供') };
    if (platform) label.textContent = names[platform];
    if (platform === 'win') document.querySelector('[data-download="win"]').classList.add('suggested');
    if (!release) return;
    const version = release.tag_name.replace(/^v/, '');
    const date = release.published_at ? new Date(release.published_at) : null;
    const when = date ? date.toLocaleDateString(en ? 'en' : 'zh-CN', { year: 'numeric', month: 'short', day: 'numeric' }) : '';
    for (const el of document.querySelectorAll('[data-release-meta]')) {
      const mac = hasMac ? 'macOS' : (en ? 'macOS coming soon' : 'macOS 即将提供');
      el.textContent = en ? `Version ${version}${when ? ` · ${when}` : ''} · Windows · ${mac} · Free`
                          : `版本 ${version}${when ? ` · ${when}` : ''} · Windows · ${mac} · 免费`;
    }
  }

  function link(el, asset) {
    if (!asset) return;
    el.href = asset.browser_download_url;
    el.classList.remove('soon');
    el.removeAttribute('aria-disabled');
    el.querySelector('.dl-soon')?.remove();
    el.dataset.size = `${Math.round(asset.size / 1048576)} MB`;
  }

  fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } })
    .then(r => (r.ok ? r.json() : null))
    .then(data => {
      if (!data || !Array.isArray(data.assets)) return;
      release = data;
      const find = key => data.assets.find(PICK[key]);
      for (const key of Object.keys(PICK)) link(document.querySelector(`[data-download="${key}"]`), find(key));
      // The hero button: Windows gets the installer; on a Mac the CPU can't be told reliably, so it goes to the choices below.
      const hero = document.querySelector('[data-download="auto"]');
      if (platform === 'win') link(hero, find('win'));
      else hero.href = '#download';
      showRelease();
    })
    .catch(() => {});
  if (platform !== 'win') document.querySelector('[data-download="auto"]').href = '#download';

  // ── Stars: the live count next to every Star link; thanks after a download ──
  fetch(`https://api.github.com/repos/${REPO}`, { headers: { Accept: 'application/vnd.github+json' } })
    .then(r => (r.ok ? r.json() : null))
    .then(data => {
      const n = data?.stargazers_count;
      if (typeof n !== 'number' || n < 10) return;   // a tiny count reads as a reason not to
      const text = n >= 1000 ? `${(n / 1000).toFixed(1).replace(/.0$/, '')}k` : String(n);
      for (const el of document.querySelectorAll('[data-star-count]')) { el.textContent = text; el.hidden = false; }
    })
    .catch(() => {});

  const thanks = document.querySelector('[data-thanks]');
  let thanksTimer = 0;
  document.addEventListener('click', event => {
    const dl = event.target.closest('[data-download]');
    if (dl && !dl.classList.contains('soon') && /releases|.exe|.dmg/.test(dl.getAttribute('href') || '')) {
      thanks.hidden = false;
      clearTimeout(thanksTimer);
      thanksTimer = setTimeout(() => { thanks.hidden = true; }, 12000);
    }
    if (event.target.closest('[data-thanks-close]')) thanks.hidden = true;
  });

  // ── Dot field behind the hero: server nodes, a few of them lighting up ──
  const dots = document.querySelector('[data-dots]');
  if (dots) {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const ctx = dots.getContext('2d');
    const GAP = 28;
    let cols = 0, rows = 0, lit = [], base = '', accent = '', running = false, raf = 0;
    const colors = () => {
      const cs = getComputedStyle(document.documentElement);
      base = cs.getPropertyValue('--line-strong').trim();
      accent = cs.getPropertyValue('--accent').trim();
    };
    const size = () => {
      const dpr = Math.min(2, devicePixelRatio || 1);
      const { width, height } = dots.getBoundingClientRect();
      dots.width = width * dpr; dots.height = height * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cols = Math.ceil(width / GAP) + 1; rows = Math.ceil(height / GAP) + 1;
    };
    const draw = t => {
      ctx.clearRect(0, 0, dots.width, dots.height);
      ctx.fillStyle = base;
      ctx.globalAlpha = 0.55;
      for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) ctx.fillRect(x * GAP + 13, y * GAP + 13, 1.5, 1.5);
      ctx.fillStyle = accent;
      lit = lit.filter(d => t - d.t0 < d.life);
      for (const d of lit) {
        const k = (t - d.t0) / d.life, a = Math.sin(Math.PI * k);
        ctx.globalAlpha = a * 0.9;
        ctx.beginPath(); ctx.arc(d.x * GAP + 13.75, d.y * GAP + 13.75, 1.6 + a * 1.4, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = a * 0.18;
        ctx.beginPath(); ctx.arc(d.x * GAP + 13.75, d.y * GAP + 13.75, 6 + a * 4, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
    };
    const loop = t => {
      if (lit.length < 14 && Math.random() < 0.08) lit.push({ x: Math.floor(Math.random() * cols), y: Math.floor(Math.random() * rows), t0: t, life: 1800 + Math.random() * 2400 });
      draw(t);
      raf = running ? requestAnimationFrame(loop) : 0;
    };
    const start = () => { if (reduce || running) return; running = true; raf = requestAnimationFrame(loop); };
    const stop = () => { running = false; cancelAnimationFrame(raf); raf = 0; };
    colors(); size(); draw(0);
    new ResizeObserver(() => { size(); draw(performance.now()); }).observe(dots);
    // Palette or light/dark changes recolour the field.
    new MutationObserver(() => { colors(); if (!running) draw(performance.now()); }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-palette', 'data-theme'] });
    matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => { colors(); draw(performance.now()); });
    new IntersectionObserver(([e]) => (e.isIntersecting && !document.hidden ? start() : stop())).observe(dots);
    document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));
  }

  // ── Copy ────────────────────────────────────────────
  document.addEventListener('click', async event => {
    const button = event.target.closest('[data-copy]');
    if (!button) return;
    try {
      await navigator.clipboard.writeText(button.dataset.copy);
      const label = button.getAttribute('aria-label');
      button.classList.add('done');
      button.setAttribute('aria-label', lang === 'en' ? 'Copied' : '已复制');
      setTimeout(() => { button.classList.remove('done'); button.setAttribute('aria-label', label); }, 1500);
    } catch {}
  });

})();

// The top bar's logo hides while the hero lockup is on screen, so the mark is never shown twice.
(() => {
  const lockup = document.querySelector('[data-lockup]');
  if (!lockup || !('IntersectionObserver' in window)) return;
  new IntersectionObserver(([e]) => document.documentElement.classList.toggle('lockup-on', e.isIntersecting), { rootMargin: '-60px 0px 0px 0px' }).observe(lockup);
})();

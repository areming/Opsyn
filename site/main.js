// Opsyn intro page: Chinese / English switch, direct installer links from the latest GitHub release, copy button.
(() => {
  const REPO = 'areming/Opsyn';

  // Chinese lives in the HTML; English replaces it. The interface itself is Chinese, so the page says so.
  const EN = {
    skip: 'Skip to content',
    nav: 'Page',
    'nav.agents': 'Agents',
    'nav.safety': 'Safety',
    'nav.download': 'Download',
    repo: 'GitHub repository',
    'hero.eyebrow': 'SSH client · server assistant · MCP',
    'hero.title': 'The ops collaborator<br>for you and your agents.',
    'hero.lede': 'An SSH terminal and file manager with a server assistant that plays by the rules. Say what you need: it checks the server, does the work and verifies it. It speaks up when it disagrees, asks before anything risky, and keeps your keys on your machine.',
    'hero.download': 'Download',
    'hero.source': 'View source',
    'hero.meta': 'Windows · macOS coming soon · Free · Chinese interface',
    'dl.soon': 'Coming soon',
    'f1.title': 'Ask right in the terminal',
    'f1.body': 'Type <code># a question</code> at the prompt and press Enter. The assistant looks around and acts in that same terminal, and writes its answer there. Esc hands the prompt back.',
    'f1.p1': 'Tabs; one, two or four panes',
    'f1.p2': 'Prompts, paths, IPs and errors highlighted',
    'f1.p3': 'Live load of the host along the bottom',
    'f2.title': 'Check, act, verify',
    'f2.body': 'Describe the job. It inspects the server, makes the change, then verifies each goal for you. Deleting data, restarting services or touching the firewall stops first and shows the exact command; nothing runs until you allow it.',
    'f2.p1': 'Edited files are backed up and can be undone',
    'f2.p2': 'Say “clean up” to remove what the work left behind',
    'f2.p3': 'Any OpenAI-compatible API, with a fallback when rate-limited',
    'f3.title': 'Hand it to Claude Code, Codex and other agents',
    'f3.body': 'Your agent knows the project; Opsyn knows the servers. Connected over MCP, one piece of work is one conversation: Opsyn inspects, runs and verifies on its own, and raises it first when the facts don’t match or a request looks risky.',
    'demo.label': 'Example conversation',
    'demo.note': 'Example: Claude Code hands an upgrade to Opsyn over MCP',
    'demo.1': 'Upgrade the app on web-02 to 1.8.3 and make sure the service is healthy afterwards.',
    'demo.concern': 'Concern',
    'demo.2': 'Looked at web-02 first: the disk is 94% full and the new release needs 400 MB to unpack. Suggest trimming <code>/var/log/journal</code> to 500 MB first, which frees 5 GB.',
    'demo.3': 'Agreed. Clear the logs, then upgrade.',
    'demo.wait': 'Waiting for Claude Code',
    'demo.4': 'Restart the app to load the new version (stops / restarts a service):',
    'demo.5': 'Inside the maintenance window. Allowed.',
    'demo.done': 'Done',
    'demo.6': 'app 1.8.3 is running and <code>/health</code> returns 200; disk at 61%.',
    'f3.a.t': 'One command to connect',
    'f3.a.b': 'Settings → MCP: turn it on, copy the link or an install command. Listens on this machine only and needs a token.',
    'f3.a.h': 'Codex, Gemini CLI, Cursor, VS Code and Windsurf work too: <a href="https://github.com/areming/Opsyn/blob/main/docs/mcp.md">setup for each</a>',
    'f3.b.t': 'Whoever starts it, decides',
    'f3.b.b': 'Risky steps go to the agent it works with: what will happen, the exact command, the kind of risk and whether it can be undone. An approval covers that one command, its reason is kept, and you can take over at any time.',
    'f3.c.t': 'Passwords never pass through it',
    'f3.c.b': 'Agents can add hosts, pull more machines in and move files. Entering a password and confirming a server’s fingerprint the first time are yours alone, inside Opsyn.',
    copy: 'Copy command',
    'more.title': 'And the everyday things',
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
    'alt.result': 'After approval the assistant finishes the fix and both checks pass',
    'alt.delegated': 'An upgrade started by Claude Code, waiting for Claude Code to decide before restarting the service',
    'alt.split': 'Four terminal panes, one host each',
    title: 'Opsyn · The ops collaborator for you and your agents',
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
    toggle.setAttribute('aria-label', en ? '切换到中文' : 'Switch to English');
    toggle.title = toggle.getAttribute('aria-label');
    showRelease();
  }

  toggle.addEventListener('click', () => {
    const next = lang === 'en' ? 'zh' : 'en';
    try { localStorage.setItem('opsyn-lang', next); } catch {}
    const url = new URL(location.href);
    if (next === 'en') url.searchParams.set('lang', 'en'); else url.searchParams.delete('lang');
    history.replaceState(null, '', url);
    apply(next);
  });

  let start = new URLSearchParams(location.search).get('lang');
  if (!start) { try { start = localStorage.getItem('opsyn-lang'); } catch {} }
  apply(start === 'en' ? 'en' : 'zh');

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

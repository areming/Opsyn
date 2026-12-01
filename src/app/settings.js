// Settings: model, appearance, known hosts, other agents (delegation), moving to another computer, about.
import { api, html, raw, ico, render, $, on, confirm, toast, fail, message, selectable, copied, menu } from './ui.js';
import { TERMINAL_FONTS } from './terminal.js';
import { openHelp } from './guide.js';
import { exportConfig, importConfig } from './transfer.js';
import { PALETTES } from '../ui/palettes.cjs';

const PRESETS = [
  { label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1' },
  { label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1' },
  { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1' },
  { label: '本机 Ollama', baseUrl: 'http://127.0.0.1:11434/v1' },
];

export function createSettingsPage(element, app) {
  const hostOf = url => { try { return new URL(url).host; } catch { return url; } };
  const { store } = app;
  let settings = {};
  let known = [];
  let delegate = null;     // delegation endpoint (src/delegate.cjs info())
  let testing = '';        // id of the channel being tested
  let editing = null;      // null · 'new' · channel id

  async function load() {
    try {
      [settings, known, delegate] = await Promise.all([api.agentState().then(s => s.settings), api.knownHosts(), api.delegateInfo()]);
    } catch (error) { fail(error); }
    draw();
  }

  // Other agents (Claude Code and the like) hand server work to Opsyn over MCP.
  function delegateSection() {
    if (!delegate) return '';
    const d = delegate;
    return html`
      <section class="settings-section" aria-labelledby="s-delegate">
        <header><h2 class="title-lg" id="s-delegate" translate="no">MCP</h2><p class="text-muted">接入 Claude Code、Codex、Cursor 等智能体，Opsyn 就是它们的运维协作者：风险操作由它们批准，密码和第一次连接留给你</p></header>
        <div class="card settings-card">
          <div class="setting">
            <label class="setting-text" for="s-delegate-on"><span>开启</span><span class="text-xs ${d.error ? 'text-danger' : 'text-muted'}" aria-live="polite">${d.error || (d.running ? `正在本机 ${d.port} 端口等待连接，需要令牌` : '只在本机监听，需要令牌')}</span></label>
            <input class="switch" type="checkbox" role="switch" id="s-delegate-on" ${d.enabled ? raw('checked') : ''}>
          </div>
          ${d.enabled ? html`
            <div class="setting">
              <span class="setting-text"><span>主机</span><span class="text-xs text-muted">${d.hosts ? `${d.ready} / ${d.hosts} 台可以直接用${d.ready < d.hosts ? '（其余需要保存密码并连接一次）' : ''}${d.queued ? `，${d.queued} 个对话在排队` : ''}` : '还没有主机：可以在这里添加，也可以让智能体添加'}</span></span>
            </div>
            <div class="setting">
              <span class="setting-text"><span>接入</span><span class="text-xs text-muted mono truncate" translate="no" title="链接末尾是令牌">${d.url}/…</span></span>
              <div class="btn-group">
                <button class="btn btn-sm" type="button" data-action="delegate-copy" title="粘贴到任何支持 MCP 的智能体里（链接含令牌）">${ico('copy', 'sm')}复制链接</button>
                <button class="btn btn-sm" type="button" data-action="delegate-install" aria-haspopup="menu" title="Claude Code、Codex、Gemini CLI 的安装命令，VS Code、Cursor 一键添加">安装到…${ico('chevron-down', 'sm')}</button>
                <button class="btn btn-sm btn-ghost" type="button" data-action="delegate-rotate" title="旧令牌立即失效">${ico('refresh', 'sm')}更换令牌</button>
              </div>
            </div>` : ''}
        </div>
      </section>`;
  }

  function modelSection() {
    const channels = settings.channels || [];
    const others = channels.filter(c => c.id !== settings.activeId);
    return html`
      ${channels.length ? html`
        <ul class="list channel-list" aria-label="模型通道">${channels.map(c => {
          const active = c.id === settings.activeId;
          return html`
            <li class="row" aria-selected="${active}">
              <button class="row-button" type="button" data-use="${c.id}" ${active ? raw('aria-current="true"') : ''} title="${active ? '正在使用' : '使用这个通道'}">
                <span class="channel-mark" aria-hidden="true">${active ? ico('check', 'sm') : ''}</span>
                <span class="row-main"><span class="row-title">${c.name}<span class="visually-hidden">${active ? '（正在使用）' : '（点击使用）'}</span></span><span class="row-meta mono" translate="no">${c.model} · ${hostOf(c.baseUrl)}</span></span>
                ${c.keyBroken ? html`<span class="badge badge-warning">密钥需重填</span>` : ''}
                ${c.id === settings.fallbackId && !active ? html`<span class="badge badge-outline">备用</span>` : ''}
              </button>
              <div class="quick-actions">
                <button class="btn btn-icon btn-sm btn-ghost" type="button" data-test="${c.id}" aria-label="测试 ${c.name}" title="测试连接" ${testing ? raw('disabled') : ''} ${testing === c.id ? raw('aria-busy="true"') : ''}>${ico('activity', 'sm')}</button>
                <button class="btn btn-icon btn-sm btn-ghost" type="button" data-edit="${c.id}" aria-label="编辑 ${c.name}" title="编辑">${ico('edit', 'sm')}</button>
                <button class="btn btn-icon btn-sm btn-ghost" type="button" data-remove="${c.id}" aria-label="删除 ${c.name}" title="删除">${ico('trash', 'sm')}</button>
              </div>
            </li>`;
        })}</ul>` : ''}
      ${editing !== null || !channels.length ? channelForm(channels.find(c => c.id === editing)) : html`
        <div><button class="btn btn-sm btn-ghost" type="button" data-action="add-channel">${ico('plus', 'sm')}添加通道</button></div>`}
      ${channels.length ? html`
        <div class="card settings-card">
          <div class="setting">
            <span class="setting-text" id="s-fallback-label"><span>备用通道</span><span class="text-xs text-muted">正在使用的通道限流或额度用完时，这次对话改用它</span></span>
            <div class="chips" role="radiogroup" aria-labelledby="s-fallback-label" id="s-fallback">
              <button class="chip" type="button" role="radio" data-fallback="" aria-checked="${!others.some(c => c.id === settings.fallbackId)}">不用</button>
              ${others.map(c => html`<button class="chip" type="button" role="radio" data-fallback="${c.id}" aria-checked="${c.id === settings.fallbackId}" title="${c.name}"><span class="truncate">${c.name}</span></button>`)}
            </div>
          </div>
          <div class="setting">
            <label class="setting-text" for="m-rounds"><span>连续最多调用</span><span class="text-xs text-muted">从你上次发言算起，助手最多连续调用模型的次数；用到一半会先回顾进展</span></label>
            <input class="input mono num rounds-input" id="m-rounds" name="maxRounds" inputmode="numeric" autocomplete="off" value="${settings.maxRounds || 60}" pattern="[0-9]{1,3}">
          </div>
        </div>` : ''}`;
  }

  // channel: the one being edited, or undefined for a new one.
  function channelForm(channel) {
    const first = !(settings.channels || []).length;
    return html`
      <form class="card settings-card" data-form="channel" autocomplete="off">
        <div class="field-row channel-fields">
          <div class="field">
            <label class="field-label" for="m-base">接口地址</label>
            <input class="input mono" id="m-base" name="baseUrl" value="${channel?.baseUrl || ''}" placeholder="https://…/v1" required spellcheck="false">
            <div class="preset-row">${PRESETS.map(p => html`<button class="btn btn-sm btn-ghost" type="button" data-preset="${p.baseUrl}">${p.label}</button>`)}</div>
          </div>
          <div class="field field-name">
            <label class="field-label" for="m-name">名称<span class="optional">可选</span></label>
            <input class="input" id="m-name" name="name" value="${channel?.name || ''}" placeholder="按地址和模型自动起名…" maxlength="40">
          </div>
        </div>
        <div class="field">
          <label class="field-label" for="m-model">模型名称</label>
          <input class="input mono" id="m-model" name="model" value="${channel?.model || ''}" placeholder="例如 deepseek-chat…" required spellcheck="false">
        </div>
        <div class="field">
          <label class="field-label" for="m-key" title="用系统加密保存在本机；更换接口地址后需要重新填写">API 密钥<span class="optional">${channel?.keyBroken ? '' : channel?.hasKey ? '已保存，留空则不变' : '本机接口可以不填'}</span></label>
          <input class="input mono" id="m-key" name="apiKey" type="password" placeholder="${channel?.hasKey ? '••••••••' : 'sk-…'}" autocomplete="off">
          ${channel?.keyBroken ? html`<p class="field-error">${ico('status-warning', 'sm')}已保存的密钥无法在这台电脑上解密，请重新填写。</p>` : ''}
        </div>
        <div class="btn-group settings-actions">
          ${first ? '' : html`<button class="btn" type="button" data-action="cancel-channel">取消</button>`}
          <button class="btn btn-primary" type="submit">${channel ? '保存' : first ? '保存并使用' : '添加通道'}</button>
        </div>
      </form>`;
  }

  async function configure(input, done) {
    try { settings = await api.agentConfigure(input); if (done) toast(done, { tone: 'success' }); }
    catch (error) { fail(error); }
    draw();
  }

  // Security levels: which extra steps wait for the user on 谨慎 and 严格 hosts. 标准 is the basic rules only.
  function levelsSection() {
    const levels = settings.securityLevels || { careful: [], strict: [] };
    const rules = settings.securityRules || [];
    const count = level => store.get().hosts.filter(h => (h.securityLevel || 'standard') === level).length;
    const head = (level, label) => html`<th class="level-cell" scope="col">${label}<span class="levels-count">${count(level)} 台</span></th>`;
    return html`
      <section class="settings-section" id="settings-levels" aria-labelledby="s-levels">
        <header><h2 class="title-lg" id="s-levels">安全级别</h2><p class="text-muted">添加或编辑主机时选择级别；勾选的操作在这一级的主机上会先停下等你确认。</p></header>
        <div class="card settings-card">
          <table class="levels-table">
            <thead><tr><th scope="col">需要你确认的操作</th>${head('standard', '标准')}${head('careful', '谨慎')}${head('strict', '严格')}</tr></thead>
            <tbody>
              <tr class="rule-base"><td>删除文件、停止或重启服务、改防火墙、改账户或 SSH 配置等危险操作（始终确认）</td>${['standard', 'careful', 'strict'].map(() => html`<td class="level-cell">${ico('check', 'sm')}<span class="visually-hidden">始终确认</span></td>`)}</tr>
              ${rules.map(rule => html`
                <tr>
                  <td>${rule.label}</td>
                  <td class="level-cell"><span class="text-muted" aria-label="不确认">—</span></td>
                  ${['careful', 'strict'].map(level => html`<td class="level-cell"><input type="checkbox" data-level-rule="${rule.id}" data-level="${level}" aria-label="${level === 'careful' ? '谨慎' : '严格'}主机：${rule.label}" ${(levels[level] || []).includes(rule.id) ? raw('checked') : ''}></td>`)}
                </tr>`)}
            </tbody>
          </table>
        </div>
      </section>`;
  }

  function draw() {
    const { preferences, version, update } = store.get();
    const result = update?.result;
    const updateLine = update?.checking ? '正在检查…'
      : update?.error ? update.error
      : result?.newer ? `有新版本 ${result.latest}`
      : result ? '已是最新版本'
      : '';
    render(element, html`
      <div class="page settings-page">
        <section class="settings-section" id="settings-model" aria-labelledby="s-model">
          <header><h2 class="title-lg" id="s-model">模型</h2><p class="text-muted">OpenAI 兼容接口，模型需支持工具调用。配过的通道都会留着，点一下就切换</p></header>
          ${modelSection()}
          <p class="text-xs text-muted">使用助手时，命令输出会发给正在使用的通道。详见下方安全说明。</p>
        </section>

        <section class="settings-section" aria-labelledby="s-look">
          <header><h2 class="title-lg" id="s-look">外观</h2></header>
          <div class="card settings-card">
            <div class="setting">
              <span class="setting-text"><span>主题</span></span>
              <div class="segmented segmented-sm" role="radiogroup" aria-label="主题" id="s-theme">
                <button type="button" role="radio" data-theme-choice="dark" aria-checked="${preferences.theme !== 'light'}">暗色</button>
                <button type="button" role="radio" data-theme-choice="light" aria-checked="${preferences.theme === 'light'}">亮色</button>
              </div>
            </div>
            <div class="setting setting-palettes">
              <span class="setting-text"><span>配色</span><span class="text-xs text-muted">和暗色、亮色分开选，每套都有两种</span></span>
              <div class="palettes" role="radiogroup" aria-label="配色" id="s-palette">
                ${Object.entries(PALETTES).map(([id, p]) => html`
                  <button type="button" role="radio" class="palette" data-palette-choice="${id}" title="${p.note}" aria-checked="${(preferences.palette || 'opsyn') === id}">
                    <span class="palette-swatch" aria-hidden="true">${(preferences.theme === 'light' ? p.swatchLight : p.swatch).map(color => raw(`<span style="background:${color}"></span>`))}</span>
                    <span class="palette-name">${p.name}</span>
                  </button>`)}
              </div>
            </div>
            <div class="setting">
              <span class="setting-text"><span>终端字号</span><span class="text-xs text-muted">${preferences.terminalFontSize} px</span></span>
              <div class="btn-group">
                <button class="btn btn-icon btn-sm" type="button" data-font="-1" aria-label="减小终端字号" title="减小">−</button>
                <button class="btn btn-icon btn-sm" type="button" data-font="1" aria-label="增大终端字号" title="增大">${ico('plus', 'sm')}</button>
              </div>
            </div>
            <div class="setting">
              <span class="setting-text" id="s-font-label"><span>终端字体</span></span>
              <div class="segmented segmented-sm" role="radiogroup" aria-labelledby="s-font-label" id="s-font">
                ${Object.entries(TERMINAL_FONTS).map(([key, font]) => html`<button type="button" role="radio" data-font-choice="${key}" aria-checked="${(preferences.terminalFont || 'jetbrains') === key}" title="${font.label}" style="font-family: ${font.family}">${font.short}</button>`)}
              </div>
            </div>
            <div class="setting">
              <label class="setting-text" for="s-highlights"><span>终端高亮</span><span class="text-xs text-muted">给命令、地址、路径、错误和警告上色</span></label>
              <input class="switch" type="checkbox" role="switch" id="s-highlights" ${preferences.terminalHighlights !== false ? raw('checked') : ''}>
            </div>
            ${document.documentElement.dataset.platform !== 'darwin' ? html`
              <div class="setting">
                <label class="setting-text" for="s-tray"><span>关闭窗口时留在托盘</span><span class="text-xs text-muted">终端连接保持不断，右键托盘图标退出</span></label>
                <input class="switch" type="checkbox" role="switch" id="s-tray" ${preferences.closeToTray !== false ? raw('checked') : ''}>
              </div>` : ''}
          </div>
        </section>

        <section class="settings-section" aria-labelledby="s-known">
          <header><h2 class="title-lg" id="s-known">已知主机</h2><p class="text-muted">服务器重装或换了密钥，删掉旧记录再连接即可</p></header>
          ${known.length ? html`
            <ul class="list">${known.map(k => html`
              <li class="row">
                ${ico('shield', 'sm')}
                <div class="row-main"><span class="row-title mono">${k.address}:${k.port}</span><span class="row-meta mono truncate" translate="no">${k.fingerprint}</span></div>
                <div class="quick-actions"><button class="btn btn-icon btn-sm btn-ghost" type="button" data-forget="${k.key}" aria-label="删除 ${k.address} 的指纹" title="删除指纹">${ico('trash', 'sm')}</button></div>
              </li>`)}</ul>`
          : html`<p class="text-muted">还没有记录。</p>`}
        </section>

        ${levelsSection()}
        ${delegateSection()}
        <section class="settings-section" aria-labelledby="s-move">
          <header><h2 class="title-lg" id="s-move">迁移到其他电脑</h2><p class="text-muted">选好要带的内容导出成文件，在另一台电脑的 Opsyn 里导入</p></header>
          <div class="btn-group">
            <button class="btn" type="button" data-action="export-config">${ico('download', 'sm')}导出配置…</button>
            <button class="btn" type="button" data-action="import-config">${ico('import', 'sm')}导入配置…</button>
          </div>
        </section>

        <section class="settings-section" aria-labelledby="s-safety">
          <header><h2 class="title-lg" id="s-safety">安全说明</h2></header>
          <div class="card settings-card">
            <div class="setting">
              <span class="setting-text"><span>助手能做什么</span><span class="text-xs text-muted">拥有你所选 SSH 账户的权限，只能操作这次任务选中的主机。</span></span>
            </div>
            <div class="setting">
              <span class="setting-text"><span>什么会发给模型</span><span class="text-xs text-muted">对话内容、命令输出，以及你在终端里交给助手的屏幕内容。密码、私钥和常见令牌发送前会被隐藏；少于 8 个字符的密码无法可靠隐藏。</span></span>
            </div>
            <div class="setting">
              <span class="setting-text"><span>什么能撤销</span><span class="text-xs text-muted">助手用“修改文件”做的改动会自动备份、可以撤销；装的软件、起的服务、写的脚本等会列在对话末尾“留在服务器上的改动”里，可以按清单清理。</span></span>
            </div>
            <div class="setting">
              <span class="setting-text"><span>密钥保存在哪</span><span class="text-xs text-muted">SSH 密码、私钥口令和模型密钥用系统加密保存在这台电脑上，不上传。</span></span>
            </div>
          </div>
        </section>

        <section class="settings-section" aria-labelledby="s-about">
          <header><h2 class="title-lg" id="s-about">关于</h2></header>
          <div class="card settings-card settings-about">
            <div class="setting">
              <span class="setting-text"><span>Opsyn ${version}</span>${updateLine ? html`<span class="text-xs ${result?.newer ? 'text-accent' : 'text-muted'}" aria-live="polite">${updateLine}</span>` : ''}</span>
              <div class="btn-group">
                ${result?.newer ? html`<button class="btn btn-sm btn-primary" type="button" data-action="open-release">${ico('download', 'sm')}下载 ${result.latest}</button>` : ''}
                <button class="btn btn-sm" type="button" data-action="check-update" ${update?.checking ? raw('disabled aria-busy="true"') : ''}>${ico('refresh', 'sm')}检查更新</button>
              </div>
            </div>
            <div class="setting">
              <label class="setting-text" for="s-update"><span>自动检查更新</span><span class="text-xs text-muted">每天看两次 GitHub 上有没有新版本，有就提醒你；不会自动安装</span></label>
              <input class="switch" type="checkbox" role="switch" id="s-update" ${preferences.updateCheck !== false ? raw('checked') : ''}>
            </div>
            <p class="text-muted text-xs">本地优先：主机、密码和任务记录只保存在这台电脑上。<button class="link-button" type="button" data-action="help">使用说明</button></p>
          </div>
        </section>
      </div>`);
    const fallback = $('#s-fallback', element);
    if (fallback) selectable(fallback, '[role="radio"]', 'aria-checked', async chip => {
      const id = chip.dataset.fallback, focused = document.activeElement === chip;
      if (id === (settings.fallbackId || '')) return;
      await configure({ op: 'options', fallbackId: id });
      if (focused) $(`[data-fallback="${id}"]`, element)?.focus();   // keep the keyboard where it was after the redraw
    });
    selectable($('#s-theme', element), '[role="radio"]', 'aria-checked', button => app.setPreferences({ theme: button.dataset.themeChoice }).then(draw));
    selectable($('#s-palette', element), '[role="radio"]', 'aria-checked', button => app.setPreferences({ palette: button.dataset.paletteChoice }));
    selectable($('#s-font', element), '[role="radio"]', 'aria-checked', button => app.setPreferences({ terminalFont: button.dataset.fontChoice }));
  }

  element.addEventListener('submit', async event => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.target));
    const id = editing && editing !== 'new' ? editing : undefined;
    const channel = { id, name: data.name.trim(), baseUrl: data.baseUrl.trim(), model: data.model.trim(), ...(data.apiKey ? { apiKey: data.apiKey } : {}) };
    try {
      settings = await api.agentConfigure({ op: 'save', channel });
      toast(id ? '已保存通道' : (settings.channels.length === 1 ? '已保存，助手可以用了' : '已添加通道，点一下就能切换过去'), { tone: 'success' });
      editing = null;
     
    } catch (error) { fail(error); }
    draw();
  });
  on(element, 'click', '[data-preset]', (_e, button) => { $('#m-base', element).value = button.dataset.preset; $('#m-model', element).focus(); });
  on(element, 'click', '[data-use]', (_e, button) => {
    if (button.dataset.use === settings.activeId) return;
    const name = settings.channels.find(c => c.id === button.dataset.use)?.name;
    configure({ op: 'use', id: button.dataset.use }, `已切换到 ${name}，之后开始的对话用它`);
  });
  on(element, 'click', '[data-action="add-channel"]', () => { editing = 'new'; draw(); $('#m-base', element)?.focus(); });
  on(element, 'click', '[data-action="cancel-channel"]', () => { editing = null; draw(); });
  on(element, 'click', '[data-edit]', (_e, button) => { editing = button.dataset.edit; draw(); $('#m-model', element)?.focus(); });
  on(element, 'click', '[data-remove]', async (_e, button) => {
    const channel = settings.channels.find(c => c.id === button.dataset.remove);
    if (!(await confirm({ title: `删除通道「${channel.name}」？`, text: '保存的密钥也会一起删除。正在进行的对话不受影响。', action: '删除通道' }))) return;
    if (editing === channel.id) editing = null;
    configure({ op: 'remove', id: channel.id });
  });

  on(element, 'click', '[data-test]', async (_e, button) => {
    testing = button.dataset.test; draw();
    try {
      const result = await api.agentTest({ id: testing });
      toast(result.toolCalling ? '连接正常，模型支持工具调用' : '能连上，但模型没有调用工具，助手可能无法工作', { tone: result.toolCalling ? 'success' : 'warning', timeout: 6000 });
    } catch (error) { toast('连接失败：' + message(error), { tone: 'danger' }); }
    testing = ''; draw();
  });
  on(element, 'click', '[data-font]', (_e, button) => {
    const size = (store.get().preferences.terminalFontSize || 14) + Number(button.dataset.font);
    if (size >= 11 && size <= 22) app.setPreferences({ terminalFontSize: size }).then(draw);
  });
  element.addEventListener('change', async event => {
    if (event.target.id === 's-delegate-on') {
      try { delegate = await api.delegateEnable(event.target.checked); } catch (error) { fail(error); }
      return draw();
    }
    if (event.target.id === 'm-rounds') configure({ op: 'options', maxRounds: Number(event.target.value) }, '已保存');
    if (event.target.matches('[data-level-rule]')) {
      const levels = { careful: [], strict: [] };
      for (const box of element.querySelectorAll('[data-level-rule]:checked')) levels[box.dataset.level].push(box.dataset.levelRule);
      configure({ op: 'levels', levels }, '已保存');
    }
    if (event.target.id === 's-tray') app.setPreferences({ closeToTray: event.target.checked });
    if (event.target.id === 's-highlights') app.setPreferences({ terminalHighlights: event.target.checked });
    if (event.target.id === 's-update') app.setPreferences({ updateCheck: event.target.checked });
  });
  on(element, 'click', '[data-action="check-update"]', async () => {
    const pending = api.checkUpdate();
    store.set({ update: { ...store.get().update, checking: true } }); draw();
    try { await pending; } catch (error) { fail(error); }
    draw();
  });
  on(element, 'click', '[data-action="help"]', () => openHelp());
  on(element, 'click', '[data-action="delegate-copy"]', (_e, button) => api.writeClipboard(delegate.link).then(() => copied(button)).catch(fail));
  on(element, 'click', '[data-action="delegate-install"]', (_e, button) => menu(button, [
    { heading: '复制安装命令，在终端里运行' },
    ...delegate.commands.map(c => ({ label: c.name, meta: c.command.split(' ').slice(0, 3).join(' '), icon: 'copy', run: () => api.writeClipboard(c.command).then(() => toast(`已复制 ${c.name} 的安装命令`, { tone: 'success' })).catch(fail) })),
    'separator',
    ...[['vscode', 'VS Code'], ['cursor', 'Cursor']].map(([id, name]) => ({ label: `在 ${name} 里添加`, icon: 'external', run: () => api.delegateInstall(id).catch(fail) })),
  ]));
  on(element, 'click', '[data-action="delegate-rotate"]', async () => {
    if (!(await confirm({ title: '更换令牌？', text: '已经接入的智能体会连不上，需要用新的接入命令重新配置。', action: '更换令牌', tone: 'primary' }))) return;
    try { delegate = await api.delegateRotate(); draw(); toast('已更换令牌，重新复制接入命令', { tone: 'success' }); } catch (error) { fail(error); }
  });
  app.on('delegate', async () => { if (!element.closest('[hidden]') && element.isConnected) { try { delegate = await api.delegateInfo(); draw(); } catch {} } });
  on(element, 'click', '[data-action="export-config"]', () => exportConfig(app));
  on(element, 'click', '[data-action="import-config"]', () => importConfig(app, { onDone: load }));
  on(element, 'click', '[data-action="open-release"]', () => api.openRelease(store.get().update?.result?.url).catch(fail));
  app.on('update', () => { if (element.isConnected && !element.closest('[hidden]')) draw(); });
  on(element, 'click', '[data-forget]', async (_e, button) => {
    if (!(await confirm({ title: '删除这条指纹记录？', text: '下次连接这台服务器时需要重新确认它的身份。', action: '删除记录' }))) return;
    try { await api.forgetHostKey(button.dataset.forget); known = await api.knownHosts(); draw(); } catch (error) { fail(error); }
  });

  return {
    show(params) {
      load().then(() => { if (params?.section === 'model') $('#m-base', element)?.focus(); });
    },
  };
}

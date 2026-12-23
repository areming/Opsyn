// Settings: model, appearance, known hosts, other agents (delegation), moving to another computer, about.
import { tr, LANG } from './i18n.mjs';
import { api, html, raw, ico, render, $, on, confirm, dialog, toast, fail, message, selectable, copied, menu, bytes } from './ui.js';
import { TERMINAL_FONTS } from './terminal.js';
import { openHelp } from './guide.js';
import { canUpdateInApp, downloadBar, startUpdate, restartToUpdate } from './update.js';
import { exportConfig, importConfig } from './transfer.js';
import { createRemoteSection } from './remote-settings.js';
import { chooseOld, deleteOld, sayDeleted } from './old-conversations.js';
import { MAC } from './keys.mjs';
import { PALETTES } from '../ui/palettes.cjs';

const PRESETS = [
  { label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1' },
  { label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1' },
  { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1' },
  { label: tr('本机 Ollama'), baseUrl: 'http://127.0.0.1:11434/v1' },
];
// How hard a channel's model thinks (store.cjs EFFORTS); '' leaves it to the service.
const EFFORTS = [['', tr('默认')], ['low', tr('低')], ['medium', tr('中')], ['high', tr('高')], ['xhigh', tr('很高')], ['max', tr('最高')]];
const effortLabel = value => EFFORTS.find(([id]) => id === value)?.[1] || value;

// http:// to anything but this computer: the key and the conversation cross the network unencrypted.
function plainHttp(value) {
  try { const url = new URL(String(value || '').trim()); return url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname); } catch { return false; }
}

// Interface language: follow the system (default), Chinese or English. "中文" and "English" are written in
// their own language so either can be found whatever the current one. The window keeps its language until
// a restart, offered here when the choice differs from what is showing.
function languageSetting(preferences, language = {}) {
  const choice = ['zh', 'en'].includes(preferences.language) ? preferences.language : 'system';
  const system = language.system || LANG;
  const wanted = choice === 'system' ? system : choice;
  const option = (value, label, lang) => html`<button type="button" role="radio" data-language-choice="${value}" aria-checked="${choice === value}" lang="${lang}">${label}</button>`;
  return html`
            <div class="setting">
              <span class="setting-text"><span>${tr('语言')}</span><span class="text-xs text-muted">${wanted !== LANG ? tr('重启后生效') : choice === 'system' ? tr('跟随系统：{0}', system === 'en' ? 'English' : '中文') : ''}</span></span>
              <div class="setting-actions">
                ${wanted !== LANG ? html`<button class="btn btn-sm btn-primary" type="button" data-action="relaunch">${tr('立即重启')}</button>` : ''}
                <div class="segmented segmented-sm" role="radiogroup" aria-label="${tr('语言')}" id="s-language">
                  ${option('system', tr('跟随系统'), LANG === 'en' ? 'en' : 'zh-CN')}${option('zh', '中文', 'zh-CN')}${option('en', 'English', 'en')}
                </div>
              </div>
            </div>`;
}

// The page's sections, in order: its list on the left, and Ctrl K.
export const settingsSections = () => [
  ['look', tr('外观')], ['model', tr('模型')], ['delegate', 'MCP'], ['remote', tr('远程控制')], ['levels', tr('安全级别')], ['known', tr('已知主机')],
  ['safety', tr('安全说明')], ['storage', tr('占用与清理')], ['move', tr('迁移到其他电脑')], ['about', tr('关于')],
];

export function createSettingsPage(element, app) {
  const hostOf = url => { try { return new URL(url).host; } catch { return url; } };
  const { store } = app;
  let settings = {};
  let known = [];
  let delegate = null;     // delegation endpoint (src/delegate.cjs info())
  let testing = '';        // id of the channel being tested
  let editing = null;      // null · 'new' · channel id
  let effortPick = null;   // chosen in the open form, not saved yet: a redraw must not put it back
  const edit = value => { editing = value; effortPick = null; };
  let current = 'look';    // the section in view

  const remote = createRemoteSection(element, app, () => draw());

  // What Opsyn keeps, where and for how long, and getting rid of it.
  let storage = null, deleting = null;   // deleting: { done, total, stop } while old conversations go
  function storageSection() {
    if (!storage) return '';
    return html`
      <section class="settings-section" id="settings-storage" aria-labelledby="s-storage">
        <header><h2 class="title-lg" id="s-storage">${tr('占用与清理')}</h2></header>
        <div class="card settings-card">
          <div class="setting">
            <span class="setting-text"><span>${tr('对话记录')}</span><span class="text-xs text-muted update-line" aria-live="polite">${deleting ? tr('正在删除 {0} / {1}…', deleting.done, deleting.total) : tr('{0} 个，{1}，只保存在这台电脑上', storage.conversations, bytes(storage.bytes))}</span></span>
            ${deleting ? html`<button class="btn btn-sm" type="button" data-action="old-stop" ${deleting.stop ? raw('disabled') : ''}>${tr('停止')}</button>`
              : html`<button class="btn btn-sm" type="button" data-action="old-delete" ${storage.conversations ? '' : raw('disabled')}>${tr('清理旧对话…')}</button>`}
          </div>
          <div class="setting">
            <span class="setting-text"><span>${tr('这台电脑')}</span><span class="text-xs text-muted">${MAC ? tr('主机、密码、对话和设置都在一个文件夹里，移除 Opsyn 后可以手动删除') : tr('主机、密码、对话和设置都在一个文件夹里，卸载时可以选择一起删除')}</span></span>
            <button class="btn btn-sm" type="button" data-action="data-folder" data-tip="${storage.folder}">${tr('打开文件夹')}</button>
          </div>
          <div class="setting">
            <span class="setting-text"><span>${tr('服务器')}</span><span class="text-xs text-muted">${tr('不安装任何程序。撤销备份和改动记录保留 30 天，之后再次使用那台服务器时自动删除；删除对话时可以立即清理')}</span></span>
          </div>
        </div>
      </section>`;
  }

  // Sections: jump to one, and mark the one being read. At the end of the page the last ones are too
  // short to reach the top, so a jump marks its own until the person scrolls.
  const scroller = () => element.closest('.content');
  let jumped = false;
  function markSection(id) {
    if (id === current) return;
    current = id;
    for (const item of element.querySelectorAll('[data-settings]')) item.setAttribute('aria-current', String(item.dataset.settings === id));
  }
  function goTo(id) {
    const section = $('#settings-' + id, element);
    if (!section) return;
    jumped = true;
    section.scrollIntoView({ block: 'start' });
    markSection(id);
  }
  function follow() {
    if (element.hidden || jumped) return;
    const top = scroller().getBoundingClientRect().top, sections = [...element.querySelectorAll('.settings-section')];
    const atEnd = scroller().scrollTop > 0 && scroller().scrollTop + scroller().clientHeight >= scroller().scrollHeight - 2;
    const seen = atEnd ? sections.at(-1) : sections.filter(s => s.getBoundingClientRect().top - top <= 120).at(-1) || sections[0];
    if (seen) markSection(seen.id.replace('settings-', ''));
  }

  async function load() {
    try {
      [settings, known, delegate, storage] = await Promise.all([api.agentState().then(s => s.settings), api.knownHosts(), api.delegateInfo(), api.storage(), remote.load()]);
    } catch (error) { fail(error); }
    draw();
  }

  // Other agents (Claude Code and the like) hand server work to Opsyn over MCP.
  function delegateSection() {
    if (!delegate) return '';
    const d = delegate;
    return html`
      <section class="settings-section" id="settings-delegate" aria-labelledby="s-delegate">
        <header><h2 class="title-lg" id="s-delegate" translate="no">MCP</h2><p class="text-muted">${tr('接入 Claude Code、Codex、Cursor 等智能体，Opsyn 就是它们的运维协作者：风险操作由它们批准，密码和第一次连接留给你')}</p></header>
        <div class="card settings-card">
          <div class="setting">
            <label class="setting-text" for="s-delegate-on"><span>${tr('开启')}</span><span class="text-xs ${d.error ? 'text-danger' : 'text-muted'}" aria-live="polite">${d.error || (d.running ? tr('正在本机 {0} 端口等待连接，需要令牌', d.port) : tr('只在本机监听，需要令牌'))}</span></label>
            <input class="switch" type="checkbox" role="switch" id="s-delegate-on" ${d.enabled ? raw('checked') : ''}>
          </div>
          ${d.enabled ? html`
            <div class="setting">
              <span class="setting-text"><span>${tr('主机')}</span><span class="text-xs text-muted">${d.hosts ? tr('{0} / {1} 台可以直接用{2}{3}', d.ready, d.hosts, d.ready < d.hosts ? tr('（其余需要保存密码并连接一次）') : '', d.queued ? tr('，{0} 个对话在排队', d.queued) : '') : tr('还没有主机：可以在这里添加，也可以让智能体添加')}</span></span>
            </div>
            <div class="setting">
              <span class="setting-text"><span>${tr('接入')}</span><span class="text-xs text-muted mono truncate" translate="no" data-tip="${tr('链接末尾是令牌')}">${d.url}/…</span></span>
              <div class="btn-group">
                <button class="btn btn-sm" type="button" data-action="delegate-copy" data-tip="${tr('粘贴到任何支持 MCP 的智能体里（链接含令牌）')}">${ico('copy', 'sm')}${tr('复制链接')}</button>
                <button class="btn btn-sm" type="button" data-action="delegate-install" aria-haspopup="menu" data-tip="${tr('Claude Code、Codex、Gemini CLI 的安装命令，Claude 桌面版、VS Code、Cursor 一键添加')}">${tr('安装到…')}${ico('chevron-down', 'sm')}</button>
                <button class="btn btn-sm btn-ghost" type="button" data-action="delegate-rotate" data-tip="${tr('旧令牌立即失效')}">${ico('refresh', 'sm')}${tr('更换令牌')}</button>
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
        <ul class="list channel-list" aria-label="${tr('模型通道')}">${channels.map(c => {
          const active = c.id === settings.activeId;
          return html`
            <li class="row" aria-selected="${active}">
              <button class="row-button" type="button" data-use="${c.id}" ${active ? raw('aria-current="true"') : ''} data-tip="${active ? tr('正在使用') : tr('使用这个通道')}">
                <span class="channel-mark" aria-hidden="true">${active ? ico('check', 'sm') : ''}</span>
                <span class="row-main"><span class="row-title">${c.name}<span class="visually-hidden">${active ? tr('（正在使用）') : tr('（点击使用）')}</span></span><span class="row-meta mono" ><span translate="no">${c.model} · ${hostOf(c.baseUrl)}</span>${c.effort ? ' · ' + tr('思考强度：{0}', effortLabel(c.effort)) : ''}</span></span>
                ${c.keyBroken ? html`<span class="badge badge-warning">${tr('密钥需重填')}</span>` : ''}
                ${c.tags ? html`<span class="badge badge-outline channel-tags" data-tip="${c.tags}"><span class="truncate">${c.tags}</span></span>` : ''}
                ${c.id === settings.fallbackId && !active ? html`<span class="badge badge-outline">${tr('备用')}</span>` : ''}
              </button>
              <div class="quick-actions">
                <button class="btn btn-icon btn-sm btn-ghost" type="button" data-test="${c.id}" aria-label="${tr('测试 {0}', c.name)}" data-tip="${tr('测试连接')}" ${testing ? raw('disabled') : ''} ${testing === c.id ? raw('aria-busy="true"') : ''}>${ico('activity', 'sm')}</button>
                <button class="btn btn-icon btn-sm btn-ghost" type="button" data-edit="${c.id}" aria-label="${tr('编辑 {0}', c.name)}" data-tip="${tr('编辑')}">${ico('edit', 'sm')}</button>
                <button class="btn btn-icon btn-sm btn-ghost" type="button" data-remove="${c.id}" aria-label="${tr('删除 {0}', c.name)}" data-tip="${tr('删除')}">${ico('trash', 'sm')}</button>
              </div>
            </li>`;
        })}</ul>` : ''}
      ${editing !== null || !channels.length ? channelForm(channels.find(c => c.id === editing)) : html`
        <div><button class="btn btn-sm btn-ghost" type="button" data-action="add-channel">${ico('plus', 'sm')}${tr('添加通道')}</button></div>`}
      ${channels.length ? html`
        <div class="card settings-card">
          <div class="setting">
            <span class="setting-text" id="s-fallback-label"><span>${tr('备用通道')}</span><span class="text-xs text-muted">${tr('正在使用的通道限流或额度用完时，这次对话改用它')}</span></span>
            <div class="chips" role="radiogroup" aria-labelledby="s-fallback-label" id="s-fallback">
              <button class="chip" type="button" role="radio" data-fallback="" aria-checked="${!others.some(c => c.id === settings.fallbackId)}">${tr('不用')}</button>
              ${others.map(c => html`<button class="chip" type="button" role="radio" data-fallback="${c.id}" aria-checked="${c.id === settings.fallbackId}" data-tip="${c.name}"><span class="truncate">${c.name}</span></button>`)}
            </div>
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
            <label class="field-label" for="m-base" data-tip="${tr('地址以 /messages 结尾按 Anthropic 格式请求，以 /responses 结尾按 OpenAI Responses 格式请求，其余按 OpenAI 兼容格式')}">${tr('接口地址')}</label>
            <input class="input mono" id="m-base" name="baseUrl" value="${channel?.baseUrl || ''}" placeholder="https://…/v1" required spellcheck="false" aria-describedby="m-base-plain">
            <p class="field-help" id="m-base-plain" data-tone="warning" ${plainHttp(channel?.baseUrl) ? '' : raw('hidden')}>${tr('HTTP 不加密，API 密钥和对话内容会以明文传输，仅建议在内网使用')}</p>
            <div class="preset-row">${PRESETS.map(p => html`<button class="btn btn-sm btn-ghost" type="button" data-preset="${p.baseUrl}">${p.label}</button>`)}</div>
          </div>
          <div class="field field-name">
            <label class="field-label" for="m-name">${tr('名称')}<span class="optional">${tr('可选')}</span></label>
            <input class="input" id="m-name" name="name" value="${channel?.name || ''}" placeholder="${tr('按地址和模型自动起名…')}" maxlength="40">
          </div>
        </div>
        <div class="field">
          <label class="field-label" for="m-key" data-tip="${tr('用系统加密保存在本机；更换接口地址后需要重新填写')}">${tr('API 密钥')}<span class="optional">${channel?.keyBroken ? '' : channel?.hasKey ? tr('已保存，留空则不变') : tr('本机接口可以不填')}</span></label>
          <input class="input mono" id="m-key" name="apiKey" type="password" placeholder="${channel?.hasKey ? '••••••••' : 'sk-…'}" autocomplete="off">
          ${channel?.keyBroken ? html`<p class="field-error">${ico('status-warning', 'sm')}${tr('已保存的密钥无法在这台电脑上解密，请重新填写。')}</p>` : ''}
        </div>
        <div class="field">
          <label class="field-label" for="m-model">${tr('模型名称')}</label>
          <input class="input mono" id="m-model" name="model" value="${channel?.model || ''}" placeholder="${tr('例如 deepseek-chat…')}" required spellcheck="false" role="combobox" aria-autocomplete="list" aria-controls="m-model-list" aria-expanded="false" aria-describedby="m-model-note">
          <p class="field-help" id="m-model-note" aria-live="polite" hidden></p>
        </div>
        <div class="field">
          <span class="field-label" id="m-effort-label">${tr('思考强度')}</span>
          <div class="chips" id="m-effort" role="radiogroup" aria-labelledby="m-effort-label" aria-describedby="m-effort-help">
            ${EFFORTS.map(([value, label]) => html`<button class="chip" type="button" role="radio" data-effort="${value}" aria-checked="${value === (effortPick ?? channel?.effort ?? '')}">${label}</button>`)}
          </div>
          <input type="hidden" name="effort" value="${effortPick ?? channel?.effort ?? ''}">
          <p class="field-help" id="m-effort-help">${tr('越高思考越充分，也更慢、消耗更多 tokens。默认由服务决定')}</p>
        </div>
        <div class="field">
          <label class="field-label" for="m-tags">${tr('标签')}<span class="optional">${tr('可选')}</span></label>
          <input class="input" id="m-tags" name="tags" maxlength="60" autocomplete="off" value="${channel?.tags || ''}" placeholder="${tr('例如 便宜、适合日常巡检…')}" aria-describedby="m-tags-help">
          <p class="field-help" id="m-tags-help">${tr('接入的智能体为对话选择模型时参考')}</p>
        </div>
        <div class="field">
          <label class="field-label" for="m-output">${tr('单次输出上限')}<span class="optional">${tr('可选')}</span></label>
          <input class="input mono num" id="m-output" name="maxOutput" inputmode="numeric" autocomplete="off" value="${channel?.maxOutput || ''}" placeholder="${tr('自动')}" pattern="[0-9]*" aria-describedby="m-output-help">
          <p class="field-help" id="m-output-help">${tr('单位 tokens。留空由服务决定，回复被截断时自动调高并接着做；填写后每次都按这个值')}</p>
        </div>
        <div class="btn-group settings-actions">
          ${first ? '' : html`<button class="btn" type="button" data-action="cancel-channel">${tr('取消')}</button>`}
          <button class="btn btn-primary" type="submit">${channel ? tr('保存') : first ? tr('保存并使用') : tr('添加通道')}</button>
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
    const head = (level, label) => html`<th class="level-cell" scope="col">${label}<span class="levels-count">${tr('{0} 台', count(level))}</span></th>`;
    return html`
      <section class="settings-section" id="settings-levels" aria-labelledby="s-levels">
        <header><h2 class="title-lg" id="s-levels">${tr('安全级别')}</h2><p class="text-muted">${tr('添加或编辑主机时选择级别；勾选的操作在这一级的主机上会先停下等你确认。')}</p></header>
        <div class="card settings-card">
          <table class="levels-table">
            <thead><tr><th scope="col">${tr('需要你确认的操作')}</th>${head('standard', tr('标准'))}${head('careful', tr('谨慎'))}${head('strict', tr('严格'))}</tr></thead>
            <tbody>
              <tr class="rule-base"><td>${tr('删除文件、停止或重启服务、改防火墙、改账户或 SSH 配置等危险操作（始终确认）')}</td>${['standard', 'careful', 'strict'].map(() => html`<td class="level-cell">${ico('check', 'sm')}<span class="visually-hidden">${tr('始终确认')}</span></td>`)}</tr>
              ${rules.map(rule => html`
                <tr>
                  <td>${tr(rule.label)}</td>
                  <td class="level-cell"><span class="text-muted" aria-label="${tr('不确认')}">—</span></td>
                  ${['careful', 'strict'].map(level => html`<td class="level-cell"><input type="checkbox" data-level-rule="${rule.id}" data-level="${level}" aria-label="${tr('{0}主机：{1}', level === 'careful' ? tr('谨慎') : tr('严格'), tr(rule.label))}" ${(levels[level] || []).includes(rule.id) ? raw('checked') : ''}></td>`)}
                </tr>`)}
            </tbody>
          </table>
        </div>
      </section>`;
  }

  function draw() {
    const { preferences, version, update } = store.get();
    const result = update?.result;
    const download = update?.download;
    const inApp = canUpdateInApp(update);
    const updateLine = download?.state === 'downloading' && !download.received ? tr('正在连接 GitHub，准备下载 {0}…', download.version)
      : download?.state === 'downloading' ? tr('正在下载 {0}：{1} / {2}', download.version, bytes(download.received), bytes(download.total))
      : download?.state === 'installing' ? tr('正在安装 {0}…', download.version)
      : download?.state === 'ready' && download.error ? download.error
      : download?.state === 'ready' ? tr('{0} 已下载好，重启后完成更新', download.version)
      : download?.state === 'failed' ? tr('更新没有完成：{0}', download.error)
      : update?.checking ? tr('正在检查…')
      : update?.error ? update.error
      : result?.newer ? tr('有新版本 {0}', result.latest)
      : result ? tr('已是最新版本')
      : '';
    const updateTone = download?.state === 'failed' || download?.error ? 'text-danger' : result?.newer ? 'text-accent' : 'text-muted';
    const updateButton = download?.state === 'installing' ? ''
      : download?.state === 'downloading' ? html`<button class="btn btn-sm" type="button" data-action="cancel-update">${tr('取消下载')}</button>`
      : download?.state === 'ready' ? html`<button class="btn btn-sm btn-primary" type="button" data-action="install-update">${ico('refresh', 'sm')}${tr('重启并更新')}</button>`
      : inApp ? html`<button class="btn btn-sm btn-primary" type="button" data-action="start-update">${ico('download', 'sm')}${download?.state === 'failed' ? tr('重试') : tr('更新到 {0}', result.latest)}</button>`
      : result?.newer ? html`<button class="btn btn-sm btn-primary" type="button" data-action="open-release">${ico('download', 'sm')}${tr('下载')} ${result.latest}</button>`
      : '';
    render(element, html`
      <div class="page settings-page">
        <nav class="settings-nav" aria-label="${tr('设置分区')}">
          ${settingsSections().filter(([id]) => id !== 'delegate' || delegate).map(([id, label]) => html`<button class="settings-nav-item" type="button" data-settings="${id}" aria-current="${String(id === current)}">${label}</button>`)}
        </nav>
        <div class="settings-sections">
        <section class="settings-section" id="settings-look" aria-labelledby="s-look">
          <header><h2 class="title-lg" id="s-look">${tr('外观')}</h2></header>
          <div class="card settings-card">
            <div class="setting">
              <span class="setting-text"><span>${tr('主题')}</span></span>
              <div class="segmented segmented-sm" role="radiogroup" aria-label="${tr('主题')}" id="s-theme">
                <button type="button" role="radio" data-theme-choice="dark" aria-checked="${preferences.theme !== 'light'}">${tr('暗色')}</button>
                <button type="button" role="radio" data-theme-choice="light" aria-checked="${preferences.theme === 'light'}">${tr('亮色')}</button>
              </div>
            </div>
            ${languageSetting(preferences, store.get().language)}
            <div class="setting setting-palettes">
              <span class="setting-text"><span>${tr('配色')}</span><span class="text-xs text-muted">${tr('和暗色、亮色分开选，每套都有两种')}</span></span>
              <div class="palettes" role="radiogroup" aria-label="${tr('配色')}" id="s-palette">
                ${Object.entries(PALETTES).map(([id, p]) => html`
                  <button type="button" role="radio" class="palette" data-palette-choice="${id}" data-tip="${tr(p.note)}" aria-checked="${(preferences.palette || 'opsyn') === id}">
                    <span class="palette-swatch" aria-hidden="true">${(preferences.theme === 'light' ? p.swatchLight : p.swatch).map(color => raw(`<span style="background:${color}"></span>`))}</span>
                    <span class="palette-name">${tr(p.name)}</span>
                  </button>`)}
              </div>
            </div>
            <div class="setting">
              <span class="setting-text"><span>${tr('终端字号')}</span><span class="text-xs text-muted">${preferences.terminalFontSize} px</span></span>
              <div class="btn-group">
                <button class="btn btn-icon btn-sm" type="button" data-font="-1" aria-label="${tr('减小终端字号')}" data-tip="${tr('减小')}">−</button>
                <button class="btn btn-icon btn-sm" type="button" data-font="1" aria-label="${tr('增大终端字号')}" data-tip="${tr('增大')}">${ico('plus', 'sm')}</button>
              </div>
            </div>
            <div class="setting">
              <span class="setting-text" id="s-font-label"><span>${tr('终端字体')}</span></span>
              <div class="segmented segmented-sm" role="radiogroup" aria-labelledby="s-font-label" id="s-font">
                ${Object.entries(TERMINAL_FONTS).map(([key, font]) => html`<button type="button" role="radio" data-font-choice="${key}" aria-checked="${(preferences.terminalFont || 'jetbrains') === key}" data-tip="${font.label}" style="font-family: ${font.family}">${font.short}</button>`)}
              </div>
            </div>
            <div class="setting">
              <label class="setting-text" for="s-highlights"><span>${tr('终端高亮')}</span><span class="text-xs text-muted">${tr('给命令、路径、错误和警告等上色，服务器自带的颜色不变')}</span></label>
              <input class="switch" type="checkbox" role="switch" id="s-highlights" ${preferences.terminalHighlights !== false ? raw('checked') : ''}>
            </div>
            ${document.documentElement.dataset.platform !== 'darwin' ? html`
              <div class="setting">
                <label class="setting-text" for="s-tray"><span>${tr('关闭窗口时留在托盘')}</span><span class="text-xs text-muted">${tr('终端连接保持不断，右键托盘图标退出')}</span></label>
                <input class="switch" type="checkbox" role="switch" id="s-tray" ${preferences.closeToTray !== false ? raw('checked') : ''}>
              </div>` : ''}
          </div>
        </section>

        <section class="settings-section" id="settings-model" aria-labelledby="s-model">
          <header><h2 class="title-lg" id="s-model">${tr('模型')}</h2><p class="text-muted">${tr('支持 OpenAI 兼容、Anthropic 和 Responses 格式的接口，模型需支持工具调用。配过的通道点一下就切换')}</p></header>
          ${modelSection()}
          <p class="text-xs text-muted">${tr('使用助手时，命令输出会发给对话所用的通道。详见下方安全说明。')}</p>
        </section>

        ${delegateSection()}
        ${remote.section()}
        ${levelsSection()}
        <section class="settings-section" id="settings-known" aria-labelledby="s-known">
          <header><h2 class="title-lg" id="s-known">${tr('已知主机')}</h2><p class="text-muted">${tr('服务器重装或换了密钥，删掉旧记录再连接即可')}</p></header>
          ${known.length ? html`
            <ul class="list">${known.map(k => html`
              <li class="row">
                ${ico('shield', 'sm')}
                <div class="row-main"><span class="row-title mono">${k.address}:${k.port}</span><span class="row-meta mono truncate" translate="no">${k.fingerprint}</span></div>
                <div class="quick-actions"><button class="btn btn-icon btn-sm btn-ghost" type="button" data-forget="${k.key}" aria-label="${tr('删除 {0} 的指纹', k.address)}" data-tip="${tr('删除指纹')}">${ico('trash', 'sm')}</button></div>
              </li>`)}</ul>`
          : html`<p class="text-muted">${tr('还没有记录。')}</p>`}
        </section>

        <section class="settings-section" id="settings-safety" aria-labelledby="s-safety">
          <header><h2 class="title-lg" id="s-safety">${tr('安全说明')}</h2></header>
          <div class="card settings-card">
            <div class="setting">
              <span class="setting-text"><span>${tr('助手能做什么')}</span><span class="text-xs text-muted">${tr('拥有你所选 SSH 账户的权限，只能操作这次任务选中的主机。')}</span></span>
            </div>
            <div class="setting">
              <span class="setting-text"><span>${tr('风险由谁判定')}</span><span class="text-xs text-muted">${tr('由 Opsyn 自己的智能体内核按规则判定，不靠模型自觉：命令和它要运行的脚本内容都要过风险规则，看不清内容的执行一律先请你确认。换成哪个模型，规则都一样。')}</span></span>
            </div>
            <div class="setting">
              <span class="setting-text"><span>${tr('怎样才算完成')}</span><span class="text-xs text-muted">${tr('改过的每台服务器，改完之后要再看一次；进度清单里还有没做完的步骤时，也不能报告完成。')}</span></span>
            </div>
            <div class="setting">
              <span class="setting-text"><span>${tr('什么会发给模型')}</span><span class="text-xs text-muted">${tr('对话内容、命令输出，以及你在终端里交给助手的屏幕内容。密码、私钥和常见令牌发送前会被隐藏；少于 8 个字符的密码无法可靠隐藏。')}</span></span>
            </div>
            <div class="setting">
              <span class="setting-text"><span>${tr('什么能撤销')}</span><span class="text-xs text-muted">${tr('助手用“修改文件”做的改动会自动备份、可以撤销；装的软件、起的服务、写的脚本等会列在对话末尾“留在服务器上的改动”里，可以按清单清理。')}</span></span>
            </div>
            <div class="setting">
              <span class="setting-text"><span>${tr('密钥保存在哪')}</span><span class="text-xs text-muted">${tr('SSH 密码、私钥口令和模型密钥用系统加密保存在这台电脑上，不上传。')}</span></span>
            </div>
          </div>
        </section>

        ${storageSection()}
        <section class="settings-section" id="settings-move" aria-labelledby="s-move">
          <header><h2 class="title-lg" id="s-move">${tr('迁移到其他电脑')}</h2><p class="text-muted">${tr('选好要带的内容导出成文件，在另一台电脑的 Opsyn 里导入')}</p></header>
          <div class="btn-group">
            <button class="btn" type="button" data-action="export-config">${ico('download', 'sm')}${tr('导出配置…')}</button>
            <button class="btn" type="button" data-action="import-config">${ico('import', 'sm')}${tr('导入配置…')}</button>
          </div>
        </section>

        <section class="settings-section" id="settings-about" aria-labelledby="s-about">
          <header><h2 class="title-lg" id="s-about">${tr('关于')}</h2></header>
          <div class="card settings-card settings-about">
            <div class="setting">
              <span class="setting-text"><span>Opsyn ${version}</span>${updateLine ? html`<span class="text-xs update-line ${updateTone}" aria-live="${download?.state === 'downloading' ? 'off' : 'polite'}">${updateLine}</span>` : ''}${download?.state === 'downloading' ? html`<progress class="update-progress" max="100" ${downloadBar(download) === null ? '' : raw(`value="${downloadBar(download)}"`)} aria-label="${tr('下载进度')}"></progress>` : ''}</span>
              <div class="btn-group">
                ${updateButton}
                ${['downloading', 'ready', 'installing'].includes(download?.state) ? '' : html`<button class="btn btn-sm" type="button" data-action="check-update" ${update?.checking ? raw('disabled aria-busy="true"') : ''}>${ico('refresh', 'sm')}${tr('检查更新')}</button>`}
              </div>
            </div>
            <div class="setting">
              <label class="setting-text" for="s-update"><span>${tr('自动检查更新')}</span><span class="text-xs text-muted">${tr('每天看两次 GitHub 上有没有新版本，有就提醒你；点了更新才会下载')}</span></label>
              <input class="switch" type="checkbox" role="switch" id="s-update" ${preferences.updateCheck !== false ? raw('checked') : ''}>
            </div>
            <p class="text-muted text-xs">${tr('本地优先：主机、密码和任务记录只保存在这台电脑上。')}<button class="link-button" type="button" data-action="help">${tr('使用说明')}</button></p>
          </div>
        </section>
        </div>
      </div>`);
    const effort = $('#m-effort', element);
    if (effort) selectable(effort, '[role="radio"]', 'aria-checked', chip => { effortPick = chip.dataset.effort; $('input[name="effort"]', element).value = effortPick; });
    const fallback = $('#s-fallback', element);
    if (fallback) selectable(fallback, '[role="radio"]', 'aria-checked', async chip => {
      const id = chip.dataset.fallback, focused = document.activeElement === chip;
      if (id === (settings.fallbackId || '')) return;
      await configure({ op: 'options', fallbackId: id });
      if (focused) $(`[data-fallback="${id}"]`, element)?.focus();   // keep the keyboard where it was after the redraw
    });
    selectable($('#s-theme', element), '[role="radio"]', 'aria-checked', button => app.setPreferences({ theme: button.dataset.themeChoice }).then(draw));
    selectable($('#s-language', element), '[role="radio"]', 'aria-checked', button => app.setPreferences({ language: button.dataset.languageChoice }).then(draw));
    selectable($('#s-palette', element), '[role="radio"]', 'aria-checked', button => app.setPreferences({ palette: button.dataset.paletteChoice }));
    selectable($('#s-font', element), '[role="radio"]', 'aria-checked', button => app.setPreferences({ terminalFont: button.dataset.fontChoice }));
  }

  element.addEventListener('submit', async event => {
    if (event.target.dataset.form !== 'channel') return;
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.target));
    const id = editing && editing !== 'new' ? editing : undefined;
    const channel = { id, name: data.name.trim(), baseUrl: data.baseUrl.trim(), model: data.model.trim(), maxOutput: data.maxOutput.trim(), effort: data.effort, tags: data.tags.trim(), ...(data.apiKey ? { apiKey: data.apiKey } : {}) };
    try {
      settings = await api.agentConfigure({ op: 'save', channel });
      toast(id ? tr('已保存通道') : (settings.channels.length === 1 ? tr('已保存，助手可以用了') : tr('已添加通道，点一下就能切换过去')), { tone: 'success' });
      edit(null);
     
    } catch (error) { fail(error); }
    draw();
  });
  on(element, 'click', '[data-preset]', (_e, button) => { $('#m-base', element).value = button.dataset.preset; showPlain(); loadModels(); $('#m-model', element).focus(); });

  // ---- model names offered by the API (agent.models: GET …/models) ---------------------------------
  // Suggestions under the name field, filtered as it is typed: every word typed must appear in the
  // name (so "free" finds OpenRouter's :free ones). Ones known not to call tools come last, marked.
  // Only one offered (a self-hosted model, usually) and nothing typed yet: it is filled in. No list
  // (the API doesn't offer one, or a wrong key): a line under the field says why, and the name is typed by hand.
  const modelLists = new Map();   // address -> the names it offered (only lists that came back)
  const SHOWN = 60;
  let suggest = null, suggestActive = -1, suggestShown = [];
  const baseOf = () => ($('#m-base', element)?.value || '').trim().replace(/\/+$/, '');
  const loading = new Map();   // address -> the request on its way, so focus and change share one
  function modelNote(list, error) {
    const note = $('#m-model-note', element);
    if (!note) return;
    note.hidden = !list && !error;
    if (error) { note.dataset.tone = 'warning'; note.textContent = tr('没有拿到模型列表：{0}。也可以直接填写模型名称', error); }
    else if (list) { note.removeAttribute('data-tone'); note.textContent = list.length ? tr('接口提供 {0} 个模型，点输入框选择或输入筛选', list.length) : tr('正在获取模型列表…'); }
  }
  function loadModels() {
    const base = baseOf();
    if (!/^https?:\/\/./i.test(base)) { modelNote(); return Promise.resolve([]); }
    if (modelLists.has(base)) { modelNote(modelLists.get(base)); return Promise.resolve(modelLists.get(base)); }
    if (loading.has(base)) return loading.get(base);
    modelNote([]);
    const apiKey = ($('#m-key', element)?.value || '').trim();
    const request = api.agentModels({ baseUrl: base, apiKey, id: editing && editing !== 'new' ? editing : undefined })
      .catch(error => ({ models: [], error: message(error) }))
      .then(({ models: list = [], error } = {}) => {
        loading.delete(base);
        if (list.length) modelLists.set(base, list);
        if (baseOf() !== base) return list;
        modelNote(list.length ? list : null, list.length ? '' : error || tr('获取模型列表失败'));
        const box = $('#m-model', element);
        if (list.length === 1 && box && !box.value.trim()) box.value = list[0].id;
        return list;
      });
    loading.set(base, request);
    return request;
  }
  function closeSuggest() {
    suggest?.remove(); suggest = null; suggestActive = -1; suggestShown = [];
    const box = $('#m-model', element);
    box?.setAttribute('aria-expanded', 'false'); box?.removeAttribute('aria-activedescendant');
  }
  // typed: filter by what is in the field. Otherwise (the field just entered, or opened with the
  // arrow keys) everything is offered, the name already there first, so a saved channel can be changed.
  async function showSuggest(typed = false) {
    const box = $('#m-model', element);
    if (!box) return closeSuggest();
    const list = await loadModels();
    if (document.activeElement !== box) return;
    const current = box.value.trim();
    const words = typed ? box.value.toLowerCase().split(/\s+/).filter(Boolean) : [];
    const matched = list.filter(m => words.every(w => m.id.toLowerCase().includes(w)));
    const ordered = [...matched.filter(m => m.tools !== false), ...matched.filter(m => m.tools === false)];
    if (!typed) { const at = ordered.findIndex(m => m.id === current); if (at > 0) ordered.unshift(...ordered.splice(at, 1)); }
    if (!ordered.length || (typed && ordered.length === 1 && ordered[0].id === current)) return closeSuggest();
    suggestShown = ordered.slice(0, SHOWN);
    if (!suggest) {
      suggest = document.createElement('ul');
      suggest.className = 'menu model-suggest';
      suggest.id = 'm-model-list';
      suggest.setAttribute('role', 'listbox');
      suggest.setAttribute('aria-label', tr('接口提供的模型'));
      suggest.popover = 'manual';
      suggest.addEventListener('pointerdown', event => event.preventDefault());   // the field keeps focus
      suggest.addEventListener('click', event => { const item = event.target.closest('[data-pick]'); if (item) pickModel(Number(item.dataset.pick)); });
      document.body.append(suggest);
      suggest.showPopover?.();
    }
    suggestActive = -1;
    render(suggest, html`${suggestShown.map((m, i) => html`<li class="menu-item" role="option" id="m-model-${i}" data-pick="${i}" aria-selected="false"><span class="menu-text">${m.tools === false ? html`<span class="truncate mono" translate="no">${m.id}</span><span class="menu-meta">${tr('不支持工具调用')}</span>` : html`<span class="truncate mono" translate="no">${m.id}</span>`}</span>${m.id === current ? html`<span class="menu-check">${ico('check', 'sm')}</span>` : ''}</li>`)}
      ${ordered.length > SHOWN ? html`<li class="menu-label" role="presentation">${tr('还有 {0} 个，继续输入以筛选', ordered.length - SHOWN)}</li>` : ''}`);
    placeSuggest();
    box.setAttribute('aria-expanded', 'true');
    box.removeAttribute('aria-activedescendant');
  }
  // Under the field, or above it when there is no room; follows it when the page scrolls.
  function placeSuggest() {
    const box = $('#m-model', element);
    if (!suggest || !box) return;
    const rect = box.getBoundingClientRect();
    suggest.style.width = rect.width + 'px';
    suggest.style.left = rect.left + 'px';
    suggest.style.maxHeight = '320px';
    const below = innerHeight - rect.bottom - 8, height = Math.min(suggest.scrollHeight, 320);
    suggest.style.top = (below >= height || rect.top < height ? rect.bottom + 4 : rect.top - height - 4) + 'px';
  }
  function markSuggest(index) {
    const box = $('#m-model', element);
    if (!suggest || !box) return;
    suggestActive = (index + suggestShown.length) % suggestShown.length;
    for (const item of suggest.querySelectorAll('[data-pick]')) item.setAttribute('aria-selected', String(Number(item.dataset.pick) === suggestActive));
    const item = suggest.querySelector(`#m-model-${suggestActive}`);
    item?.scrollIntoView({ block: 'nearest' });
    box.setAttribute('aria-activedescendant', item.id);
  }
  function pickModel(index) {
    const box = $('#m-model', element), model = suggestShown[index];
    if (!box || !model) return;
    box.value = model.id;
    closeSuggest();
    box.focus();
  }
  element.addEventListener('change', event => { if (event.target.id === 'm-base' || event.target.id === 'm-key') { if (event.target.id === 'm-key') modelLists.delete(baseOf()); loadModels(); } });
  element.addEventListener('focusin', event => { if (event.target.id === 'm-model') showSuggest(); });
  element.addEventListener('input', event => { if (event.target.id === 'm-model') showSuggest(true); });
  element.addEventListener('focusout', event => { if (event.target.id === 'm-model') closeSuggest(); });
  element.addEventListener('keydown', event => {
    if (event.target.id !== 'm-model') return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!suggest) { showSuggest(); return event.preventDefault(); }
      event.preventDefault();
      markSuggest(suggestActive < 0 && event.key === 'ArrowUp' ? -1 : suggestActive + (event.key === 'ArrowDown' ? 1 : -1));
    } else if (event.key === 'Enter' && suggest && suggestActive >= 0) { event.preventDefault(); pickModel(suggestActive); }
    else if (event.key === 'Escape' && suggest) { event.preventDefault(); event.stopPropagation(); closeSuggest(); }
  });
  document.addEventListener('scroll', event => { if (suggest && event.target !== suggest) placeSuggest(); }, true);
  addEventListener('resize', () => placeSuggest());
  // A self-hosted model may be plain http://IP:port; said once under the address when it leaves this computer.
  const showPlain = () => { const box = $('#m-base', element), note = $('#m-base-plain', element); if (box && note) note.hidden = !plainHttp(box.value); };
  element.addEventListener('input', event => { if (event.target.id === 'm-base') showPlain(); });
  on(element, 'click', '[data-use]', (_e, button) => {
    if (button.dataset.use === settings.activeId) return;
    const name = settings.channels.find(c => c.id === button.dataset.use)?.name;
    configure({ op: 'use', id: button.dataset.use }, tr('已切换到 {0}，之后开始的对话用它', name));
  });
  on(element, 'click', '[data-action="add-channel"]', () => { edit('new'); draw(); $('#m-base', element)?.focus(); });
  on(element, 'click', '[data-action="cancel-channel"]', () => { edit(null); draw(); });
  on(element, 'click', '[data-edit]', (_e, button) => { edit(button.dataset.edit); draw(); $('#m-model', element)?.focus(); });
  on(element, 'click', '[data-remove]', async (_e, button) => {
    const channel = settings.channels.find(c => c.id === button.dataset.remove);
    if (!(await confirm({ title: tr('删除通道「{0}」？', channel.name), text: tr('保存的密钥也会一起删除。正在进行的对话不受影响。'), action: tr('删除通道') }))) return;
    if (editing === channel.id) edit(null);
    configure({ op: 'remove', id: channel.id });
  });

  on(element, 'click', '[data-test]', async (_e, button) => {
    testing = button.dataset.test; draw();
    try {
      const result = await api.agentTest({ id: testing });
      // The address does not offer its format; the same service's OpenAI-compatible one works: the person chooses.
      if (result.format) {
        const { channelId, from, to, message: problem } = result.format;
        testing = ''; draw();
        const accept = await confirm({
          icon: 'link', title: tr('改用 OpenAI 兼容地址？'), action: tr('改用这个地址'), tone: 'primary',
          text: tr('{0}。同一服务的 OpenAI 兼容地址 {1} 测试可用，流式输出和工具调用都正常。改用后这个通道按 OpenAI 兼容格式请求，密钥不变。', problem, to),
        });
        if (accept) {
          try { settings = await api.agentMoveChannel({ id: channelId, from, to }); toast(tr('已改用 {0}', to), { tone: 'success' }); }
          catch (error) { toast(message(error), { tone: 'danger' }); }
        } else toast(tr('地址没有更改，这个通道现在无法使用'), { tone: 'warning', timeout: 6000 });
        return draw();
      }
      if (result.toolCalling && result.effortRefused) toast(tr('连接正常，但这个模型不支持所选的思考强度，将按服务的默认强度运行'), { tone: 'warning', timeout: 6000 });
      else toast(result.toolCalling ? tr('连接正常：地址、密钥和模型可用，流式输出和工具调用都正常') : tr('地址、密钥和模型可用，但模型没有按要求调用工具，助手可能无法正常工作'), { tone: result.toolCalling ? 'success' : 'warning', timeout: 6000 });
    } catch (error) { toast(tr('连接失败：') + message(error), { tone: 'danger' }); }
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
    if (event.target.matches('[data-level-rule]')) {
      const levels = { careful: [], strict: [] };
      for (const box of element.querySelectorAll('[data-level-rule]:checked')) levels[box.dataset.level].push(box.dataset.levelRule);
      configure({ op: 'levels', levels }, tr('已保存'));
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
  on(element, 'click', '[data-settings]', (_e, item) => goTo(item.dataset.settings));
  scroller().addEventListener('scroll', follow, { passive: true });
  for (const type of ['wheel', 'pointerdown', 'keydown']) scroller().addEventListener(type, event => { if (!event.target.closest?.('[data-settings]')) jumped = false; }, { passive: true });
  on(element, 'click', '[data-action="help"]', () => openHelp());
  on(element, 'click', '[data-action="data-folder"]', () => api.openDataFolder().then(problem => { if (problem) toast(problem, { tone: 'danger' }); }).catch(fail));
  on(element, 'click', '[data-action="old-stop"]', () => { deleting.stop = true; draw(); });
  on(element, 'click', '[data-action="old-delete"]', async () => {
    const chosen = await chooseOld();
    if (!chosen || deleting) return;
    deleting = { done: 0, total: chosen.tasks.length, stop: false };
    draw();
    let shown = Date.now();
    const result = await deleteOld(chosen, { secrets: app.credentialsFor, onProgress: done => {
      deleting.done = done;
      if (Date.now() - shown > 300) { shown = Date.now(); draw(); }
      return !deleting.stop;
    } });
    deleting = null;
    sayDeleted(result);
    await load();
  });
  on(element, 'click', '[data-action="delegate-copy"]', (_e, button) => api.writeClipboard(delegate.link).then(() => copied(button)).catch(fail));
  // Claude Desktop shows its own install dialog for the file Opsyn makes; not found, the file can be added by hand.
  const addToClaude = async () => {
    try {
      const made = await api.delegateInstall('claude');
      if (made.opened) return toast(tr('已交给 Claude 桌面版，在它的窗口里点“安装”'), { tone: 'success', timeout: 8000 });
      const { value } = await dialog({
        icon: 'external', title: tr('没有找到 Claude 桌面版'),
        body: html`<p>${tr('还没安装的话，先下载安装，再回来添加。已经安装时，可以在 Claude 的 设置 → 扩展 → 高级设置 里点“安装扩展”，选择 Opsyn 生成的文件。')}</p><p class="text-xs text-muted">${tr('文件里含有访问令牌，不要发给别人；退出 Opsyn 时会自动删除。')}</p>`,
        actions: [{ label: tr('取消'), value: 'cancel' }, { label: tr('打开下载页'), value: 'get' }, { label: tr('显示文件'), value: 'show', tone: 'primary' }],
      });
      if (value === 'get') await api.delegateInstall('claude-download');
      if (value === 'show') await api.showInFolder(made.file);
    } catch (error) { fail(error); }
  };
  on(element, 'click', '[data-action="delegate-install"]', (_e, button) => menu(button, [
    { heading: tr('复制安装命令，在终端里运行') },
    ...delegate.commands.map(c => ({ label: c.name, meta: c.command.split(' ').slice(0, 3).join(' '), icon: 'copy', run: () => api.writeClipboard(c.command).then(() => toast(tr('已复制 {0} 的安装命令', c.name), { tone: 'success' })).catch(fail) })),
    'separator',
    { label: tr('在 Claude 桌面版里添加'), icon: 'external', run: addToClaude },
    ...[['vscode', 'VS Code'], ['cursor', 'Cursor']].map(([id, name]) => ({ label: tr('在 {0} 里添加', name), icon: 'external', run: () => api.delegateInstall(id).catch(fail) })),
  ]));
  on(element, 'click', '[data-action="delegate-rotate"]', async () => {
    if (!(await confirm({ icon: 'key', title: tr('更换令牌？'), text: tr('已经接入的智能体会连不上，需要用新的接入命令重新配置。'), action: tr('更换令牌'), tone: 'primary' }))) return;
    try { delegate = await api.delegateRotate(); draw(); toast(tr('已更换令牌，重新复制接入命令'), { tone: 'success' }); } catch (error) { fail(error); }
  });
  app.on('delegate', async () => { if (!element.closest('[hidden]') && element.isConnected) { try { delegate = await api.delegateInfo(); draw(); } catch {} } });
  on(element, 'click', '[data-action="export-config"]', () => exportConfig(app));
  on(element, 'click', '[data-action="import-config"]', () => importConfig(app, { onDone: load }));
  on(element, 'click', '[data-action="relaunch"]', async () => {
    if (!await confirm({ icon: 'refresh', title: tr('重启 Opsyn？'), text: tr('重启后换成新的语言。打开的终端和文件连接会关闭，正在运行的助手对话会中断。'), action: tr('重启'), tone: 'primary' })) return;
    api.relaunch().catch(fail);
  });
  on(element, 'click', '[data-action="open-release"]', () => api.openRelease(store.get().update?.result?.url).catch(fail));
  on(element, 'click', '[data-action="start-update"]', () => startUpdate());
  on(element, 'click', '[data-action="cancel-update"]', () => api.cancelUpdate().catch(fail));
  on(element, 'click', '[data-action="install-update"]', () => restartToUpdate(store.get().update?.download));
  app.on('update', () => { if (element.isConnected && !element.closest('[hidden]')) draw(); });
  on(element, 'click', '[data-forget]', async (_e, button) => {
    if (!(await confirm({ title: tr('删除这条指纹记录？'), text: tr('下次连接这台服务器时需要重新确认它的身份。'), action: tr('删除记录') }))) return;
    try { await api.forgetHostKey(button.dataset.forget); known = await api.knownHosts(); draw(); } catch (error) { fail(error); }
  });

  return {
    show(params) {
      load().then(() => {
        jumped = false;
        if (params?.section) goTo(params.section); else follow();
        if (params?.section === 'model') $('#m-base', element)?.focus({ preventScroll: true });
      });
    },
  };
}

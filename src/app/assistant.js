// Assistant (2.2): one conversation per session, sessions listed on the left by host.
// Commands sit in the conversation as expandable rows. Only decisions are cards — plan,
// question, approval (risk gate), recovery, result. Everything else is one line.
import { tr, LANG, LOCALE } from './i18n.mjs';
import { api, html, raw, ico, render, $, on, dialog, confirm, toast, fail, menu, contextMenu, duration, when, escape, sectionRows, bytes, copied, selectable, uid } from './ui.js';
import { LONG_WAIT, visible } from './term-text.mjs';
import { groupHosts } from './host-order.mjs';
import { openPin } from './pin.js';
import { keyLabel, mod } from './keys.mjs';
import { quickTasks, moveQuickTask, DEFAULT_QUICK_TASKS, QUICK_TASK_ICONS, QUICK_TASK_LIMITS } from './quick-tasks.mjs';

const STATUS = {
  running: [tr('执行中'), 'running'], awaiting_input: [tr('等你回答'), 'warning'], awaiting_approval: [tr('等你确认'), 'warning'], plan_ready: [tr('方案待确认'), 'accent'],
  awaiting_reply: [tr('等你回复'), 'accent'], needs_input: [tr('需要补充'), 'warning'], completed: [tr('已完成'), 'success'],
  failed: [tr('失败'), 'danger'], paused: [tr('已暂停'), ''], idle: [tr('未开始'), ''],
};

// Minimal, safe markdown for model output: fenced code, tables, lists, headings,
// paragraphs, inline code and bold. Everything is escaped first; no raw HTML passes.
const inline = text => escape(text)
  .replace(/`([^`\n]+)`/g, '<code>$1</code>')
  .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
const cells = line => line.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

function markdownBlock(block) {
  const lines = block.split('\n');
  const out = [];
  let paragraph = [];
  const flush = () => { if (paragraph.length) out.push('<p>' + paragraph.map(inline).join('<br>') + '</p>'); paragraph = []; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) { flush(); continue; }
    if (line.trim().startsWith('|') && TABLE_RULE.test(lines[i + 1] || '')) {
      flush();
      const head = cells(line);
      const rows = [];
      for (i += 2; i < lines.length && lines[i].trim().startsWith('|'); i++) rows.push(cells(lines[i]));
      i--;
      out.push(`<div class="md-table"><table><thead><tr>${head.map(c => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    const list = line.match(/^\s*([-*]|\d+[.)])\s+(.*)$/);
    if (list) {
      flush();
      const ordered = /\d/.test(list[1]);
      const items = [];
      for (; i < lines.length; i++) {
        const m = lines[i].match(/^\s*([-*]|\d+[.)])\s+(.*)$/);
        if (!m || /\d/.test(m[1]) !== ordered) break;
        items.push(`<li>${inline(m[2])}</li>`);
      }
      i--;
      out.push(`<${ordered ? 'ol' : 'ul'} class="md-list">${items.join('')}</${ordered ? 'ol' : 'ul'}>`);
      continue;
    }
    const heading = line.match(/^#{1,6}\s+(.*)$/);
    if (heading) { flush(); out.push(`<p class="md-heading">${inline(heading[1])}</p>`); continue; }
    paragraph.push(line.trim());
  }
  flush();
  return out.join('');
}

function prose(text) {
  const blocks = String(text || '').split(/```[\w-]*\n?/);
  return raw(blocks.map((block, i) => i % 2
    ? `<pre class="code" translate="no"><code>${escape(block.replace(/\n$/, ''))}</code></pre>`
    : markdownBlock(block)).join(''));
}

const basename = path => String(path || '').split('/').filter(Boolean).pop() || path;
const shorten = (text, n = 60) => { const line = String(text || '').trim().split('\n')[0]; return line.length > n ? line.slice(0, n - 1) + '…' : line; };

// Human label for an execution-console row.
// One line of where a conversation is: the step it is on, waits at or ended with (a pinned card's
// strip shows it, next to its state).
// What waits for you comes first; text being written shows its newest line.
function activityOf(t) {
  const [label] = STATUS[t.status] || [''];
  const newest = text => String(text || '').split('\n').map(l => l.trim()).filter(Boolean).pop() || '';
  const pending = t.interaction?.status === 'pending' ? t.interaction : null;
  if (t.status === 'awaiting_approval' && pending) {
    const r = (t.events || []).findLast(e => e.type === 'approval-request' && e.request?.id === pending.id)?.request;
    const what = r && (r.purpose || r.command || r.path);
    if (what) return shorten(what, 120);
  }
  if (pending?.questions?.length) return shorten(pending.questions[0].question, 120);
  let what = '';
  for (const e of [...(t.events || [])].reverse()) {
    if (e.type === 'result' && e.report?.headline) what = e.report.headline;
    else if (e.type === 'tool' && toolLabel(e)) what = toolLabel(e);
    else if (e.type === 'assistant' && !e.superseded && e.content) what = newest(e.content);
    else if (e.type === 'notice') what = e.content;
    if (what) break;
  }
  return shorten(what, 120) || label;
}

function toolLabel(event) {
  const a = event.args || {};
  switch (event.name) {
    case 'run': return a.purpose ? shorten(a.purpose, 48) : tr('运行 {0}', shorten(a.command, 48));
    case 'inspect': return { overview: tr('检查系统概况'), docker: tr('查看 Docker 容器'), service: tr('检查服务 {0}', a.target || ''), process: tr('查找进程 {0}', a.target || '') }[a.topic] || tr('只读检查');
    case 'read_file': return tr('读取 {0}', basename(a.path));
    case 'edit_file':
    case 'write_file': return tr('{0}（可撤销）', a.purpose ? shorten(a.purpose, 40) : tr('修改 ') + basename(a.path));
    case 'upload': return tr('上传附件');
    case 'wait': return tr('等待后台命令 {0}', a.id || '');
    case 'cancel': return tr('停止后台命令 {0}', a.id || '');
    case 'web': return a.query ? tr('搜索 {0}', shorten(a.query, 40)) : tr('读取网页 {0}', shorten(a.url, 40));
    default: return null;   // ask / plan / finish show up as cards instead
  }
}

// What an edit_file step replaced, as removed and added lines.
const editLines = edits => (edits || []).map(e => [['-', e.old], ['+', e.new]]
  .flatMap(([mark, text]) => (text ? String(text).replace(/\r?\n$/, '').split(/\r?\n/).map(line => mark + ' ' + line) : [])).join('\n')).join('\n\n');

const CONSOLE_STATE = { completed: 'success', failed: 'failed', timeout: 'failed', interrupted: 'failed', running: 'running', awaiting_approval: 'waiting', refused: 'skipped' };

export function createAssistantPage(element, app) {
  const { store } = app;
  let state = { settings: {}, tasks: [], activeId: null };
  let task = null;            // full detail of the open task
  let currentId = null;
  let composing = null;       // { hostIds, attachments }: a new conversation being written
  let unsent = null;          // the one left to look at another conversation, to come back to
  let archivedView = false;   // the sidebar lists archived conversations instead
  let refreshTimer = null;
  const thinking = new Map(); // taskId -> { events, text }: live preview of the model's reasoning, cleared by the next event
  // Conversations pinned out to small windows (pin.js): taskId -> { handle, root, task, draft, ime }.
  // Each is a second view of the conversation, drawn by the same code as the page.
  const pins = new Map();
  // Text not sent yet, per conversation ('': the new one): it neither follows into another nor gets lost.
  const drafts = new Map();
  const draftOf = () => (composing || !task ? '' : task.id);   // whose box is on screen
  const sending = new Set();  // conversations a message is on its way to ('': a new one is starting)
  let streamOf = null;        // the conversation drawn last: another one opens at its newest
  let imeComposing = false;   // an input method is composing in the message box (see draw)

  render(element, html`<div class="assistant-page" id="assistant-root"></div>`);
  const root = $('#assistant-root', element);

  // ---- data ---------------------------------------------------------------------------
  async function refresh() {
    try {
      state = await api.agentState();
      if (currentId && state.tasks.some(t => t.id === currentId)) {
        const id = currentId, detail = await api.agentTask(id);
        if (currentId !== id) return;   // another conversation was opened meanwhile: its own refresh draws it
        task = detail;
      } else if (currentId) { currentId = null; task = null; }
      // A wrong password typed for this session must be asked again next time.
      if (task?.status === 'failed' && /认证|登录|authentication/i.test(task.notice || '')) app.forgetCredentials(task.hostIds);
      for (const [id, p] of pins) {
        if (!state.tasks.some(t => t.id === id)) { unpinTask(id); continue; }   // deleted
        if (!p.root) continue;
        p.task = id === currentId && task ? task : await api.agentTask(id);
        drawPin(p);
      }
      draw();
    } catch (error) { fail(error); }
  }
  function scheduleRefresh() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(refresh, 120);
  }

  function openTask(id) {
    if (composing && (drafts.get('') || composing.attachments.length)) unsent = composing;
    currentId = id;
    composing = null;
    refresh();
  }

  // ---- layout -----------------------------------------------------------------------------
  function draw() {
    if (element.hidden && root.childElementCount) return;
    const keepFocus = document.activeElement?.id === 'assistant-input';
    const caret = keepFocus ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null;
    const before = $('.stream', root);
    const atEnd = !before || before.scrollHeight - before.scrollTop - before.clientHeight < 48;
    let main;
    if (!state.settings.baseUrl || !state.settings.model || state.settings.keyBroken) main = setupView();
    // A task is being opened but its detail has not arrived yet: don't fall back to the
    // new-conversation view, which would recreate `composing` and keep the page there.
    else if (currentId && !task && !composing) main = html`<div class="files-state"><span class="spinner"></span></div>`;
    else if (composing || !task) main = composeView();
    else main = taskView();
    const ready = state.settings.baseUrl && state.settings.model && !state.settings.keyBroken && !listPref('sessionsHidden');
    root.style.setProperty('--sessions-width', listWidth() + 'px');
    render(root, html`${ready ? sidebar() : ''}<section class="assistant-main" aria-label="${tr('对话')}">${main}</section>`);
    root.dataset.sidebar = String(!!ready);
    // The newest in sight, except for someone who scrolled back to read: new steps do not pull them down.
    const stream = $('.stream', root);
    if (stream && (atEnd || stream !== before || streamOf !== task?.id)) stream.scrollTop = stream.scrollHeight;
    streamOf = stream ? task?.id : null;
    const input = $('#assistant-input', root);
    // The page redraws on every streamed update. The box the user is typing in is left alone: its
    // text is only set when it differs, never during an input-method composition (setting it then
    // throws away the half-typed 拼音), and focus is only restored if a redraw really took it away.
    if (input && !imeComposing) {
      const text = drafts.get(draftOf()) || '';
      if (input.value !== text) input.value = text;
      if (keepFocus && document.activeElement !== input) { input.focus(); input.setSelectionRange(caret[0], caret[1]); }
    }
  }

  function header() {
    const shown = composing ? null : task;   // a new conversation being written has no title yet
    const [ownLabel, tone] = STATUS[shown?.status] || ['', ''];
    // A delegated task waits on the agent that sent it, not on the person here.
    const waiting = ['awaiting_approval', 'awaiting_input', 'plan_ready', 'awaiting_reply'].includes(shown?.status);
    const label = shown?.origin?.kind === 'agent' && waiting ? tr('等 {0}', shown.origin.name) : ownLabel;
    return html`
      <div class="assistant-header">
        ${listPref('sessionsHidden') ? listOpener() : ''}
        <h2 class="assistant-title truncate" data-tip="${shown?.prompt || ''}">${shown ? shown.title : tr('新对话')}</h2>
        ${shown ? html`<span class="badge ${tone ? 'badge-' + tone : ''}">${label}</span>` : ''}
        ${shown?.origin?.kind === 'agent' ? html`<span class="badge badge-outline" data-tip="${tr('{0} 发起的对话：提问、方案、不同意见和风险操作由它回应，你也可以随时接管', shown.origin.name)}">${tr('来自 {0}', shown.origin.name)}</span>` : ''}
        <span class="toolbar-spacer"></span>
        ${shown ? usageMeter(shown) : ''}
        ${shown ? html`<button class="btn btn-icon btn-sm btn-ghost assistant-pin" type="button" data-action="pin" aria-pressed="${String(pins.has(shown.id))}" aria-label="${pins.has(shown.id) ? tr('放回主窗口') : tr('钉到小窗')}" data-tip="${pins.has(shown.id) ? tr('放回主窗口') : tr('钉到小窗：始终在最上层，可以边做别的边看')}">${ico('pin', 'sm')}</button>` : ''}
        ${shown ? html`<button class="btn btn-icon btn-sm btn-ghost" type="button" data-action="task-more" aria-label="${tr('对话操作')}" data-tip="${tr('更多')}">${ico('more', 'sm')}</button>` : ''}
      </div>`;
  }

  // Model usage of this conversation (kernel: meter() in service.cjs). One line to decide whether
  // to keep going; the details open below it. Older conversations only know calls and tokens.
  const compact = new Intl.NumberFormat(LOCALE, { notation: 'compact', maximumFractionDigits: 1 });
  const count = new Intl.NumberFormat(LOCALE);
  // The details close when you click elsewhere or press Esc, like a menu.
  document.addEventListener('click', event => { for (const d of document.querySelectorAll('.usage-meter[open]')) if (!d.contains(event.target)) d.open = false; });
  document.addEventListener('keydown', event => { if (event.key === 'Escape') for (const d of document.querySelectorAll('.usage-meter[open]')) { d.open = false; d.querySelector('summary').focus(); } });
  function usageMeter(t) {
    const u = t.usage;
    const calls = u?.calls ?? t.rounds ?? 0;
    const tokens = u?.tokens || t.tokens || 0;
    if (!calls && !tokens) return '';
    const streak = t.streak?.rounds || 0;
    const share = (part, whole) => whole ? ` · ${Math.round(part / whole * 100)}%` : '';
    const rows = [
      [tr('模型调用'), tr('{0} 次{1}', count.format(calls), u?.failed ? tr('（另有 {0} 次失败重试）', u.failed) : '')],
      ...(streak ? [[tr('你上次发言后'), tr('{0} 次{1}', count.format(streak), '')]] : []),
      [tr('tokens 合计'), count.format(tokens)],
      ...(u?.prompt || u?.completion ? [
        [tr('输入'), `${count.format(u.prompt)}${u.cached ? tr('，缓存命中 {0}{1}', count.format(u.cached), share(u.cached, u.prompt)) : ''}`],
        [tr('输出'), count.format(u.completion)],
      ] : []),
      ...(u ? [
        ...(u.lastPrompt ? [[tr('当前上下文'), tr('{0} tokens（下一次请求从这里起步）', count.format(u.lastPrompt))]] : []),
        ...(u.ms ? [[tr('模型耗时'), `${duration(u.ms)}${calls ? tr('，平均每次 {0}', duration(u.ms / calls)) : ''}`]] : []),
        ...(Object.keys(u.models || {}).length ? [[tr('用过的模型'), Object.entries(u.models).map(([m, n]) => `${m} × ${n}${u.modelTokens?.[m] && Object.keys(u.models).length > 1 ? ` · ${compact.format(u.modelTokens[m])} tokens` : ''}`).join('；')]] : []),
      ] : []),
    ];
    return html`
      <details class="usage-meter" data-key="usage">
        <summary data-tip="${tr('这个对话的模型用量')}">${ico('activity', 'sm')}<span class="num">${tr('{0} 轮 · {1}', count.format(calls), compact.format(tokens))}</span></summary>
        <dl class="usage-panel">${rows.map(([k, v]) => html`<dt>${k}</dt><dd translate="no">${v}</dd>`)}</dl>
      </details>`;
  }

  // ---- the conversation list: how it is shown (kept in the preferences) ---------------------
  const LIST = { min: 220, max: 420, usual: LANG === 'en' ? 300 : 272, hide: 160 };   // dragged below hide: put away
  const ROWS = 30, MORE_ROWS = 100;   // conversations drawn of one group
  const listChanges = {};   // applied at once, saved behind
  const listPref = name => listChanges[name] ?? store.get().preferences[name];
  const listWidth = () => Math.min(LIST.max, Math.max(LIST.min, listPref('sessionsWidth') || LIST.usual));
  function setList(patch) { Object.assign(listChanges, patch); draw(); app.setPreferences(patch); }
  function toggleList(hidden = !listPref('sessionsHidden')) {
    const at = document.activeElement, moves = !!at?.closest('.sessions, .list-opener');   // typing in the message box goes on
    setList({ sessionsHidden: hidden });
    if (moves) $(hidden ? '[data-action="list-show"]' : '[data-action="list-hide"]', root)?.focus();
  }
  // In the header while the list is put away. The dot: another conversation is working meanwhile.
  function listOpener() {
    const busy = state.tasks.some(t => t.status === 'running' && (composing || t.id !== currentId));
    const label = busy ? tr('展开对话列表，有对话在执行') : tr('展开对话列表');
    return html`
      <button class="btn btn-icon btn-sm btn-ghost list-opener" type="button" data-action="list-show" aria-expanded="false" aria-label="${label}" data-tip="${label} · ${keyLabel('Ctrl B')}">${ico('sidebar', 'sm')}${busy ? html`<span class="session-dot" data-tone="running" aria-hidden="true"></span>` : ''}</button>
      <button class="btn btn-icon btn-sm btn-ghost" type="button" data-action="new" aria-label="${tr('新对话')}" data-tip="${tr('新对话')}">${ico('plus', 'sm')}</button>`;
  }

  // Who gave the work: you here, you in a terminal, or another agent through MCP.
  function sender(t) {
    if (t.origin?.kind === 'agent') return { icon: 'agent', name: t.origin.name };
    if (t.origin?.kind === 'remote') return { icon: 'remote', name: tr('你 · {0}', t.origin.name) };
    return t.origin === 'terminal' ? { icon: 'terminal', name: tr('你 · 终端') } : { icon: 'user', name: tr('你') };
  }
  // The word beside a title, only for what is under way, stuck on an answer, or failed.
  function stateWord(t) {
    if (t.status === 'running' || t.status === 'failed') return STATUS[t.status][0];
    if (!['awaiting_approval', 'awaiting_input', 'plan_ready', 'needs_input'].includes(t.status)) return '';
    return t.origin?.kind === 'agent' ? tr('等它回应') : STATUS[t.status][0];
  }
  const DAY = new Intl.DateTimeFormat(LOCALE, { month: 'numeric', day: 'numeric' }), CLOCK = new Intl.DateTimeFormat(LOCALE, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  function shortWhen(value) {
    const date = new Date(value), today = new Date();
    if (!value || Number.isNaN(date.getTime())) return '';
    return date.toDateString() === today.toDateString() ? CLOCK.format(date) : DAY.format(date);
  }
  function sessionRow(t, key) {
    const by = sender(t), word = stateWord(t), tone = STATUS[t.status]?.[1] || '';
    const calls = t.usage?.calls ?? t.rounds ?? 0, tokens = t.usage?.tokens || t.tokens || 0;
    const model = Object.entries(t.usage?.models || {}).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
    const hosts = key === '*' ? t.hostIds.map(app.hostLabel).join('、') : '';
    const tip = t.title + '\n' + [hosts, tr('{0} 发起', by.name), calls ? tr('{0} 轮', count.format(calls)) : '', tokens ? tr('{0} tokens', count.format(tokens)) : '', model, when(t.updatedAt)].filter(Boolean).join(' · ');
    return html`
      <button class="session" type="button" data-task="${t.id}" ${t.id === currentId && !composing ? raw('aria-current="true"') : ''} data-tip="${tip}">
        <span class="session-by" aria-hidden="true">${ico(by.icon, 'sm')}<span class="session-dot" data-tone="${tone}"></span></span>
        <span class="session-body">
          <span class="session-line"><span class="session-title truncate">${t.title}</span>${word ? html`<span class="session-state" data-tone="${tone}">${word}</span>` : html`<span class="visually-hidden">${STATUS[t.status]?.[0] || ''}</span>`}</span>
          ${hosts ? html`<span class="session-hosts truncate">${hosts}</span>` : ''}
          <span class="session-line session-meta">
            <span class="session-who truncate" translate="no">${by.name}</span>
            ${calls ? html`<span class="session-use">${tr('{0} 轮 · {1}', count.format(calls), compact.format(tokens))}<span class="session-unit"> tokens</span></span>` : ''}
            ${model ? html`<span class="session-model truncate" translate="no">${model}</span>` : ''}
            <span class="session-time">${shortWhen(t.updatedAt)}</span>
          </span>
        </span>
      </button>`;
  }

  // Of a long group only the latest are drawn, with what is under way and the open one; more on demand.
  const rowsOf = new Map();   // group -> how many
  function latest(list, key) {
    const most = rowsOf.get(key) || ROWS;
    if (list.length <= most) return list;
    const recent = new Set([...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, most));
    return list.filter(t => recent.has(t) || t.status === 'running' || t.id === currentId);
  }

  // Sessions, grouped by the host they work on (most recent first).
  function sidebar() {
    const groups = new Map();
    const archived = state.tasks.filter(t => t.archived);
    if (!archived.length) archivedView = false;
    const shown = state.tasks.filter(t => !!t.archived === archivedView);
    for (const t of shown) {
      const one = t.hostIds.length === 1 && t.hostIds[0];
      const key = one ? (store.get().hosts.some(h => h.id === one) ? one : '?') : t.hostIds.length ? '*' : '-';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(t);
    }
    const groupName = key => key === '*' ? tr('多台主机') : key === '-' ? tr('未选主机') : app.hostLabel(key);   // '?': deleted hosts, together
    const foldedKeys = listPref('sessionsFolded') || [];
    return html`
      <aside class="sessions" aria-label="${tr('对话列表')}">
        <div class="sessions-head">
          ${archivedView
            ? html`<button class="btn btn-icon btn-sm btn-ghost" type="button" data-action="archived-close" aria-label="${tr('返回对话列表')}" data-tip="${tr('返回')}">${ico('chevron-left', 'sm')}</button><span class="sessions-title">${tr('已归档')}</span>`
            : html`<span class="sessions-title">${tr('对话')}</span>
              <button class="btn btn-icon btn-sm" type="button" data-action="new" aria-label="${tr('新对话')}" data-tip="${tr('新对话')}">${ico('plus', 'sm')}</button>`}
          <button class="btn btn-icon btn-sm btn-ghost" type="button" data-action="list-hide" aria-expanded="true" aria-label="${tr('收起对话列表')}" data-tip="${tr('收起对话列表')} · ${keyLabel('Ctrl B')}">${ico('sidebar', 'sm')}</button>
        </div>
        <div class="sessions-list">
          ${shown.length ? [...groups].map(([key, list]) => {
            const folded = foldedKeys.includes(key), busy = folded && list.some(t => t.status === 'running'), rows = folded ? [] : latest(list, key);
            return html`
            <div class="sessions-group" data-key="${key}">
              <button class="sessions-group-title" type="button" data-fold="${key}" aria-expanded="${String(!folded)}">${ico('chevron-down', 'sm')}<span class="truncate">${groupName(key)}</span>${busy ? html`<span class="session-dot" data-tone="running" aria-hidden="true"></span><span class="visually-hidden">${tr('执行中')}</span>` : ''}<span class="count">${list.length}</span></button>
              ${rows.map(t => sessionRow(t, key))}
              ${!folded && list.length > rows.length ? html`<button class="sessions-more" type="button" data-more="${key}">${tr('更早的 {0} 个', list.length - rows.length)}</button>` : ''}
            </div>`; })
            : html`<p class="sessions-empty">${tr('还没有对话')}</p>`}
        </div>
        ${archived.length && !archivedView ? html`<button class="sessions-archive" type="button" data-action="archived-open">${ico('folder', 'sm')}<span>${tr('已归档')}</span><span class="session-time">${archived.length}</span></button>` : ''}
        <div class="sessions-resize" role="separator" tabindex="0" aria-orientation="vertical" aria-label="${tr('对话列表宽度')}" aria-valuemin="${LIST.min}" aria-valuemax="${LIST.max}" aria-valuenow="${listWidth()}"></div>
      </aside>`;
  }

  function setupView() {
    return html`
      <div class="page">
        <div class="card empty empty-page">
          <span class="empty-icon">${ico('assistant', 'lg')}</span>
          <h2 class="empty-title">${tr('先连接一个模型')}</h2>
          <p class="empty-text">${state.settings.keyBroken ? tr('保存的密钥在这台电脑上解不开，请重新填写') : tr('支持工具调用的模型都可以：OpenAI 兼容、Anthropic 或 OpenAI Responses 格式')}</p>
          <button class="btn btn-primary" type="button" data-action="settings">${ico('settings')}${tr('设置模型')}</button>
        </div>
      </div>`;
  }

  // Quick tasks under the box (the user's own list; see quick-tasks.mjs). One click starts the
  // conversation, or fills the box for tasks that still need a detail.
  // The built-in tasks are shared with the main process in Chinese; shown (and sent) in the interface language.
  const quickList = () => quickTasks(store.get().preferences).map(q => ({ ...q, label: tr(q.label), text: tr(q.text) }));
  function quickTasksRow() {
    const list = quickList();
    return html`<div class="suggestions" role="group" aria-label="${tr('常用任务')}">${list.map(t => html`
      <button class="suggestion" type="button" data-quick="${t.id}" data-tip="${t.send ? tr('点一下直接开始') : tr('点一下填入输入框')}：${t.text}">${ico(t.icon, 'sm')}<span>${t.label}</span></button>`)}
      <button class="suggestion suggestion-manage" type="button" data-action="quick-manage" aria-label="${tr('管理常用任务')}" data-tip="${tr('添加、修改、排序常用任务')}">${ico(list.length ? 'edit' : 'plus', 'sm')}${list.length ? '' : html`<span>${tr('添加常用任务')}</span>`}</button>
    </div>`;
  }

  function composeView() {
    composing ||= { hostIds: [], attachments: [] };
    const hosts = store.get().hosts.slice().sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
    return html`
      ${header()}
      <div class="compose">
        <div class="compose-main">
          <h2 class="compose-title"><span class="compose-mark" aria-hidden="true">${ico('assistant')}</span>${tr('要在服务器上做什么？')}</h2>
          <p class="compose-hint">${tr('问问题、排查、动手都行；复杂的改动会先给你方案')}</p>
          <form class="composer composer-large" data-form="start">
            <label class="visually-hidden" for="assistant-input">${tr('任务目标')}</label>
            <textarea id="assistant-input" name="prompt" rows="4" placeholder="${tr('例如：nginx 为什么 502？／用 Docker 部署 nginx，把 80 端口指向 /srv/site…')}" required></textarea>
            <div class="composer-bar">
              <button class="btn btn-sm btn-ghost" type="button" data-action="pick-hosts" aria-haspopup="menu">${ico('host', 'sm')}${composing.hostIds.length ? composing.hostIds.map(app.hostLabel).join('、') : tr('选择主机')}</button>
              ${composing.attachments.map(a => html`<span class="badge badge-outline">${ico('attach', 'sm')}${a.name}<button class="btn btn-icon btn-sm btn-ghost chip-remove" type="button" data-drop="${a.id}" aria-label="${tr('移除附件 {0}', a.name)}" data-tip="${tr('移除')}">${ico('close', 'sm')}</button></span>`)}
              <span class="toolbar-spacer"></span>
              ${channelSwitch()}
              <button class="btn btn-icon btn-sm btn-ghost" type="button" data-action="attach" aria-label="${tr('添加附件')}" data-tip="${tr('添加附件')}">${ico('attach', 'sm')}</button>
              <button class="btn btn-primary btn-sm" type="submit" ${!hosts.length ? raw('disabled') : ''}>${ico('send', 'sm')}${tr('发送')}</button>
            </div>
          </form>
          ${!hosts.length ? html`<p class="text-muted">${tr('还没有主机，')}<a href="#hosts" data-action="add-host">${tr('先添加一台')}</a></p>`
            : quickTasksRow()}
        </div>
      </div>`;
  }

  // Which saved model channel new conversations use; one click to switch. Shown once there are two.
  // A conversation with a channel of its own (an agent chose it) shows and changes that one instead.
  const ownChannel = () => (state.settings.channels || []).find(c => c.id === task?.channelId);
  function channelSwitch() {
    const { channels = [], activeId } = state.settings;
    if (channels.length < 2) return '';
    const own = ownChannel();
    if (own) return html`<button class="btn btn-sm btn-ghost channel-switch" type="button" data-action="pick-channel" aria-haspopup="menu" data-tip="${tr('这个对话单独使用：{0}', `${own.name}（${own.model}）`)}">${ico('assistant', 'sm')}<span class="truncate">${own.name}</span>${ico('chevron-down', 'sm')}</button>`;
    const active = channels.find(c => c.id === activeId);
    return html`<button class="btn btn-sm btn-ghost channel-switch" type="button" data-action="pick-channel" aria-haspopup="menu" data-tip="${tr('模型通道：{0}。切换后，之后开始的对话用它', active ? `${active.name}（${active.model}）` : tr('未选择'))}">${ico('assistant', 'sm')}<span class="truncate">${active?.name || tr('选择通道')}</span>${ico('chevron-down', 'sm')}</button>`;
  }

  function pickChannel(button) {
    const { channels = [], activeId } = state.settings;
    const own = ownChannel();
    if (own) {
      const id = task.id;
      const set = async channelId => {
        try { await api.agentSetChannel({ id, channelId }); toast(channelId ? tr('这个对话已换用 {0}', channels.find(c => c.id === channelId).name) : tr('这个对话已改用默认通道'), { tone: 'success' }); }
        catch (error) { fail(error); }
      };
      return menu(button, [
        ...channels.map(c => ({ label: c.name, meta: c.model, title: `${c.name}（${c.model}）`, checked: c.id === own.id, run: () => c.id === own.id ? undefined : set(c.id) })),
        'separator',
        { label: tr('跟随默认通道'), run: () => set('') },
        { label: tr('管理通道…'), icon: 'settings', run: () => app.navigate('settings', { section: 'model' }) },
      ]);
    }
    menu(button, [
      ...channels.map(c => ({ label: c.name, meta: c.model, title: `${c.name}（${c.model}）`, checked: c.id === activeId, run: async () => {
        if (c.id === activeId) return;
        try { state.settings = await api.agentConfigure({ op: 'use', id: c.id }); toast(tr('已切换到 {0}{1}', c.name, task?.status === 'running' ? tr('，这次运行仍用原来的') : ''), { tone: 'success' }); draw(); }
        catch (error) { fail(error); }
      } })),
      'separator',
      { label: tr('管理通道…'), icon: 'settings', run: () => app.navigate('settings', { section: 'model' }) },
    ]);
  }

  function taskView() {
    // Pinned, the conversation is on its card (one place to work in it): here, where it went.
    if (pins.has(task.id)) return html`
      ${header()}
      <div class="assistant">
        <div class="pinned-away">
          <span class="empty-icon">${ico('pin', 'lg')}</span>
          <p class="pinned-away-text">${tr('这个对话已钉到小窗，在小窗里继续')}</p>
          <div class="pinned-away-actions">
            <button class="btn btn-sm" type="button" data-action="pin-show">${tr('显示小窗')}</button>
            <button class="btn btn-sm" type="button" data-action="pin">${tr('放回这里')}</button>
          </div>
        </div>
      </div>`;
    return html`
      ${header()}
      <div class="assistant">
        <div class="conversation">
          <div class="stream" aria-live="polite">${streamBody()}</div>
          ${composerForm()}
        </div>
      </div>`;
  }

  // The conversation's stream: messages, steps and the cards that wait for the person.
  function streamBody() {
    const running = task.status === 'running';
    const runningTool = running ? [...task.events].reverse().find(e => e.type === 'tool' && e.status === 'running') : null;
    return html`
            ${streamItems(running)}
            ${running && !runningTool && !task.events.at(-1)?.streaming ? thinkingStep() : ''}
            ${footprintFold(running)}
            ${!running && task.status === 'completed' && task.cleanupOffer?.status === 'pending' ? cleanupCard() : ''}
            ${!running && task.formatOffer?.status === 'pending' ? formatCard() : ''}
            ${task.recovery ? recoveryCard() : ''}
            ${task.notice && !running && task.status !== 'completed' && task.formatOffer?.status !== 'pending' && !task.events.some(e => (e.type === 'notice' && e.content === task.notice) || (e.type === 'result' && e.report?.headline === task.notice)) ? html`<p class="msg-step" data-tone="warning">${ico('status-warning')}${task.notice}</p>` : ''}`;
  }

  // The box under it. compact (a pinned window): no hosts, no channel, one line to start with.
  function composerForm({ compact = false } = {}) {
    const running = task.status === 'running';
    const placeholder = running ? tr('补充要求，例如 不要重启数据库…（立即生效）')
      : task.status === 'awaiting_input' ? tr('也可以直接写回答…')
      : task.status === 'awaiting_approval' ? tr('也可以直接说怎么做…')
      : task.status === 'plan_ready' ? tr('想改方案就直接说…')
      : tr('继续对话…');
    return html`
          <form class="composer" data-form="${running ? 'followup' : 'resume'}">
            <label class="visually-hidden" for="assistant-input">${tr('给助手的消息')}</label>
            <textarea id="assistant-input" name="message" rows="${compact ? 1 : 2}" placeholder="${placeholder}"></textarea>
            <div class="composer-bar">
              ${compact ? '' : html`${task.hostIds.map(id => html`<span class="badge badge-outline">${ico('host', 'sm')}${app.hostLabel(id)}</span>`)}
              ${(task.pendingHostIds || []).map(id => html`<span class="badge badge-outline" data-tip="${tr('下一轮开始时加入')}">${ico('clock', 'sm')}${app.hostLabel(id)}</span>`)}
              <button class="btn btn-icon btn-sm btn-ghost" type="button" data-action="add-hosts" aria-label="${tr('给这个对话加主机')}" data-tip="${tr('加主机')}">${ico('plus', 'sm')}</button>`}
              <span class="toolbar-spacer"></span>
              ${compact ? '' : channelSwitch()}
              ${running
                ? html`<button class="btn btn-sm" type="button" data-action="pause">${ico('stop', 'sm')}${tr('暂停')}</button>
                       <button class="btn btn-primary btn-sm" type="submit">${ico('send', 'sm')}${tr('补充')}</button>`
                : html`<button class="btn btn-primary btn-sm" type="submit">${ico('send', 'sm')}${task.status === 'paused' ? tr('继续') : tr('发送')}</button>`}
            </div>
          </form>`;
  }

  // Messages and cards in order; consecutive commands form one block. A finished block of more
  // than three steps folds into one line ("6 步 · 全部成功"), the live one stays open.
  // Each assistant turn (everything after one of your messages) opens with a small name line, so
  // the stream reads as a conversation between two parties.
  function streamItems(running) {
    const out = [];
    let group = [], head = true;
    const turn = () => { if (head) { out.push(html`<div class="turn-head" aria-hidden="true"><span class="turn-mark">${ico('assistant', 'sm')}</span>Opsyn</div>`); head = false; } };
    const flush = live => {
      if (!group.length) return;
      turn();
      const rows = html`<ul class="cmd-list">${group.map(stepRow)}</ul>`;
      if (live || group.length <= 3) out.push(html`<div class="cmd-block">${rows}</div>`);
      else {
        const failed = group.filter(e => (CONSOLE_STATE[e.status] || '') === 'failed').length;
        out.push(html`<details class="cmd-block cmd-fold"><summary>${ico('terminal', 'sm')}<span>${tr('{0} 步', group.length)}</span><span class="text-muted">${failed ? tr('{0} 步失败', failed) : tr('全部成功')}</span>${ico('chevron-right', 'sm')}</summary>${rows}</details>`);
      }
      group = [];
    };
    for (const event of task.events) {
      if (event.type === 'tool') { if (toolLabel(event)) group.push(event); continue; }
      flush(false);
      const item = streamItem(event);
      if (event.type === 'user' || event.type === 'answer') head = true;
      else if (item) turn();
      out.push(item);
    }
    flush(running);
    return out;
  }

  function streamItem(event) {
    switch (event.type) {
      case 'user': return html`<div class="msg msg-user">${prose(event.content)}${event.by ? html`<p class="text-xs text-muted">${tr('来自 {0}', event.by)}</p>` : ''}${event.attachments?.length ? html`<p class="text-xs">${ico('attach', 'sm')}${event.attachments.map(a => a.name).join('、')}</p>` : ''}</div>`;
      case 'answer': return html`<div class="msg msg-user">${prose(event.content.replace(/^用户回答：\n/, ''))}</div>`;
      case 'assistant':
        if (event.superseded || (!event.content && !event.streaming)) return '';
        return html`<div class="msg msg-assistant" data-event="${event.id}">${prose(event.content)}${event.streaming ? html`<span class="caret" aria-hidden="true"></span>` : ''}</div>`;
      case 'notice': return html`<p class="msg-step" data-tone="warning">${ico('status-info')}${event.content}</p>`;
      case 'approval': return event.revision ? '' : html`<p class="msg-step" data-tone="success">${ico('play')}${event.content}</p>`;   // plan approvals show on the plan itself
      case 'approval-request': return approvalCard(event);
      case 'question': return questionCard(event);
      case 'proposal': return planCard(event);
      case 'result': return resultCard(event);
      case 'progress': return progressItem(event);
      case 'verify': return verifyItem(event);
      default: return '';
    }
  }

  // The independent completion check (P49 R3): one line while it runs; then a fold with its verdict,
  // what it found and what it looked at.
  function verifyItem(event) {
    const steps = event.steps || [];
    if (event.status === 'running') {
      return html`<p class="msg-step"><span class="glyph-spinner" aria-hidden="true"></span><span class="shimmer">${tr('独立核验中…')}</span>${steps.length ? html`<span class="text-muted">${tr('已查看 {0} 次', steps.length)}</span>` : ''}</p>`;
    }
    const tone = { passed: 'success', failed: 'danger' }[event.status] || 'warning';
    const said = { passed: tr('独立核验：通过'), failed: tr('独立核验：没有通过'), unclear: tr('独立核验：无法判断') }[event.status] || tr('独立核验');
    return html`
      <details class="cmd-block cmd-fold verify-fold" data-tone="${tone}">
        <summary>${ico({ success: 'status-success', danger: 'status-error' }[tone] || 'status-warning', 'sm')}<span>${said}</span><span class="text-muted">${tr('查看 {0} 次', steps.length)}</span>${ico('chevron-right', 'sm')}</summary>
        <div class="verify-detail">
          ${(event.findings || []).length ? html`<ul class="verify-findings">${event.findings.map(f => html`<li>${f}</li>`)}</ul>` : ''}
          <ul class="cmd-list">${steps.map(s => html`<li class="msg-step" data-tone="${s.ok ? 'success' : 'danger'}">${ico(s.ok ? 'check' : 'close', 'sm')}<span translate="no">${s.label}</span></li>`)}</ul>
        </div>
      </details>`;
  }

  // The assistant's own progress list (P49): the newest one in full, earlier ones as one line each.
  function progressItem(event) {
    const items = event.items || [];
    const finished = items.filter(i => i.status === 'done' || i.status === 'dropped').length;
    if (event !== task.events.findLast(e => e.type === 'progress')) {
      return html`<p class="msg-step">${ico('plan', 'sm')}${tr('更新进度：{0}/{1}', finished, items.length)}</p>`;
    }
    const running = task.status === 'running';
    const mark = status => status === 'done' ? ico('check', 'sm')
      : status === 'dropped' ? ico('close', 'sm')
      : status === 'doing' && running ? html`<span class="glyph-spinner" aria-hidden="true"></span>`
      : html`<span class="progress-dot"></span>`;
    const said = { todo: tr('待做'), doing: tr('进行中'), done: tr('已完成'), dropped: tr('不做了') };
    return html`
      <div class="progress-block">
        <p class="progress-head">${ico('plan', 'sm')}<span>${tr('进度')}</span><span class="progress-count">${finished}/${items.length}</span></p>
        <ul class="progress-list" aria-label="${tr('进度')}">
          ${items.map(item => html`
            <li data-status="${item.status}">
              <span class="progress-mark" role="img" aria-label="${said[item.status]}">${mark(item.status)}</span>
              <span class="progress-step">${item.status === 'dropped' ? html`<span class="progress-dropped">${item.step}</span>${item.reason ? html`<span class="progress-reason">${item.reason}</span>` : ''}` : item.step}</span>
            </li>`)}
        </ul>
      </div>`;
  }

  function stepRow(event) {
    let state = CONSOLE_STATE[event.status] || (event.result?.error ? 'failed' : 'success');
    if (state === 'waiting' && task.status !== 'awaiting_approval') state = 'skipped';
    const r = event.result || {};
    const elapsed = event.finishedAt ? duration(new Date(event.finishedAt) - new Date(event.at)) : '';
    const command = event.name === 'run' ? event.args?.command
      : event.name === 'read_file' || event.name === 'write_file' || event.name === 'edit_file' ? event.args?.path
      : event.name === 'web' ? (event.args?.query || event.args?.url) : event.name === 'inspect' ? `inspect ${event.args?.topic || ''} ${event.args?.target || ''}` : '';
    const output = state === 'waiting' ? '' : r.error ? r.error : state === 'skipped' ? '' : event.name === 'edit_file' && event.args?.edits ? editLines(event.args.edits).slice(0, 4000) : r.output ?? (r.content ? r.content.slice(0, 4000) : r.sha256 ? `sha256 ${r.sha256}` : JSON.stringify(r, null, 2).slice(0, 2000));
    return html`
      <li>
        <details class="console-row" data-state="${state}">
          <summary>
            <span class="row-state">${state === 'running' ? html`<span class="glyph-spinner" aria-hidden="true"></span>` : ico({ success: 'check', waiting: 'status-warning', skipped: 'stop' }[state] || 'close', 'sm')}</span>
            ${state === 'running'
              ? html`<span class="console-label" data-since="${Date.parse(event.at)}" data-long="${long(Date.parse(event.at))}"><span class="shimmer">${toolLabel(event)}</span></span>`
              : html`<span class="console-label">${toolLabel(event)}</span>`}
            <span class="console-meta">${state === 'running' ? tr('运行中') : state === 'waiting' ? (task.origin?.kind === 'agent' ? tr('等 {0} 决定', task.origin.name) : tr('等你确认')) : state === 'skipped' ? (event.refusal === 'scope' ? tr('先对齐范围') : tr('未执行')) : r.exitCode !== undefined && r.exitCode !== 0 ? tr('退出码 {0}', r.exitCode) : elapsed}</span>
            ${ico('chevron-right', 'sm')}
          </summary>
          <div class="console-detail">
            ${command ? html`<div class="console-command"><span>$</span><code translate="no">${command}</code><button class="btn btn-icon btn-sm btn-ghost" type="button" data-copy="${command}" aria-label="${tr('复制命令')}" data-tip="${tr('复制命令')}">${ico('copy', 'sm')}</button></div>` : ''}
            ${output ? html`<pre class="output" translate="no">${output}</pre>` : ''}
          </div>
        </details>
      </li>`;
  }

  function questionCard(event) {
    const request = event.request;
    const live = task.interaction?.id === request.id && task.interaction.status === 'pending' && task.status !== 'running';
    const concern = request.concern;
    if (!live) return html`<p class="msg-step">${ico(concern ? 'status-warning' : 'question')}${event.content}：${concern ? concern.about : request.questions.map(q => q.question).join('；')}</p>`;
    return html`
      <form class="decision" data-kind="${concern ? 'concern' : 'question'}" data-form="answer" data-request="${request.id}">
        <header class="decision-header">${ico(concern ? 'status-warning' : 'question', 'sm')}<span class="decision-kind">${concern ? tr('不同意见') : tr('提问')}</span><h3 class="decision-title">${concern ? concern.about : request.questions.length === 1 ? request.questions[0].question : tr('需要你确认几件事')}</h3></header>
        <div class="decision-body">
          ${concern ? html`<dl class="concern"><dt>${tr('看到的情况')}</dt><dd>${concern.evidence}</dd><dt>${tr('建议')}</dt><dd>${concern.suggestion}</dd></dl>` : ''}
          ${request.questions.map((q, qi) => html`
            <fieldset class="question" data-question="${q.id}">
              ${request.questions.length > 1 || concern ? html`<legend class="field-label">${q.question}</legend>` : html`<legend class="visually-hidden">${q.question}</legend>`}
              ${q.options.length ? html`
                <div class="choices">
                  ${q.options.map((o, oi) => html`<label class="choice"><input type="radio" name="q-${q.id}" value="${oi}" ${q.recommendedOption === oi ? raw('checked') : ''} required><span class="choice-text"><span>${o.label}${q.recommendedOption === oi ? html` <span class="badge badge-accent">${tr('推荐')}</span>` : ''}</span><span class="choice-detail">${o.description}</span></span></label>`)}
                </div>
                <input class="input" name="t-${q.id}" placeholder="${tr('补充说明（可选）…')}" aria-label="${tr('补充说明')}" autocomplete="off">`
              : html`<textarea class="textarea" name="t-${q.id}" rows="2" required aria-label="${q.question}" placeholder="${tr('写下你的回答…')}"></textarea>`}
            </fieldset>`)}
        </div>
        <footer class="decision-footer"><button class="btn btn-primary" type="submit">${tr('提交回答')}</button></footer>
      </form>`;
  }

  function planCard(event) {
    const p = event.proposal;
    const latest = task.proposal?.revision === p.revision && task.status === 'plan_ready';
    const executed = task.events.some(e => e.type === 'approval' && e.revision === p.revision);
    if (executed) return html`
      <details class="cmd-block cmd-fold plan-fold">
        <summary>${ico('plan', 'sm')}<span>${tr('方案：{0}', p.title)}</span><span class="badge badge-success">${tr('已执行')}</span>${ico('chevron-right', 'sm')}</summary>
        <div class="plan-fold-body"><ol class="steps">${p.steps.map(s => html`<li><div>${s}</div></li>`)}</ol>
          ${p.checks.length ? html`<ul class="checks">${p.checks.map(c => html`<li>${ico('check')}<span>${c}</span></li>`)}</ul>` : ''}</div>
      </details>`;
    if (!latest) return html`<p class="msg-step">${ico('plan')}${tr('方案 v{0}：{1}（已被新版本替代）', p.revision, p.title)}</p>`;
    return html`
      <article class="decision" data-kind="plan">
        <header class="decision-header">${ico('plan', 'sm')}<span class="decision-kind">${tr('方案')}</span><h3 class="decision-title">${p.title}</h3><span class="badge">v${p.revision}</span></header>
        <div class="decision-body">
          <p>${p.summary}</p>
          <ol class="steps">${p.steps.map(s => html`<li><div>${s}</div></li>`)}</ol>
          ${p.checks.length ? html`<h4 class="section-title">${tr('验收标准')}</h4><ul class="checks">${p.checks.map(c => html`<li>${ico('check')}<span>${c}</span></li>`)}</ul>` : ''}
          ${p.risks.length ? html`<h4 class="section-title">${tr('影响和风险')}</h4><ul class="checks" data-tone="warning">${p.risks.map(r => html`<li>${ico('status-warning')}<span>${r}</span></li>`)}</ul>` : ''}
          ${p.questions.length ? html`<p class="field-error">${ico('question', 'sm')}${tr('还有 {0} 个问题待明确，回答后助手会更新方案。', p.questions.length)}</p>` : ''}
        </div>
        <footer class="decision-footer">
          <span class="hint" data-tip="${tr('改过的文件都可以撤销')}">${tr('确认后助手会自己做完，危险操作仍会先问你')}</span>
          <button class="btn" type="button" data-action="revise">${tr('修改方案')}</button>
          <button class="btn btn-primary" type="button" data-action="execute" data-revision="${p.revision}" ${p.questions.length ? raw('disabled') : ''}>${ico('play', 'sm')}${tr('执行方案')}</button>
        </footer>
      </article>`;
  }

  // Risk gate: the exact command (or file) waits for 允许 / 拒绝. The title is the model's own
  // description of the step; the risk category beside it comes from the command itself (risk.cjs),
  // so a description that does not match the command cannot hide what is being allowed.
  function approvalCard(event) {
    const r = event.request;
    const live = task.interaction?.id === r.id && task.interaction.status === 'pending' && task.status === 'awaiting_approval';
    if (!live) return '';
    if (r.tool === 'scope') return scopeCard(r);
    const target = visible(r.command || r.path);   // what is approved is shown as it is, nothing hidden in it
    const lines = String(target).split('\n').length;
    const fold = r.purpose && r.command && (lines > 1 || target.length > 100);
    const code = html`<pre class="code" translate="no"><code>${target}</code></pre>`;
    return html`
      <article class="decision" data-kind="approval">
        <header class="decision-header">${ico('status-warning', 'sm')}<span class="decision-kind">${task.origin?.kind === 'agent' ? tr('等 {0} 决定', task.origin.name) : tr('需要你确认')}</span><h3 class="decision-title">${r.purpose || r.reason}</h3></header>
        <div class="decision-body">
          <p class="approval-target">${ico('host', 'sm')}${app.hostLabel(r.hostId)}${r.purpose ? html`<span class="badge badge-warning" data-tip="${tr('由命令内容判定')}">${r.reason}</span>` : ''}<span class="text-muted">${r.command ? tr('将执行') : tr('将改写')}</span></p>
          ${fold ? html`<details class="disclosure approval-command"><summary>${tr('查看命令（{0} 行）', lines)}</summary>${code}</details>` : code}
          ${r.changes ? html`<pre class="code" translate="no" aria-label="${tr('改动内容')}"><code>${visible(r.changes)}</code></pre>` : ''}
          ${(r.scripts || []).map(s => html`
            <p class="approval-script">${ico('file', 'sm')}<span translate="no">${s.path}</span></p>
            ${s.problem ? html`<p class="field-help">${s.problem}</p>` : html`<pre class="code" translate="no" aria-label="${tr('脚本 {0} 的内容', s.path)}"><code>${visible(s.content)}</code></pre>`}`)}
        </div>
        <footer class="decision-footer">
          <span class="hint">${tr('只允许这一次')}</span>
          <button class="btn" type="button" data-action="deny">${tr('不执行')}</button>
          <button class="btn btn-warning" type="button" data-action="allow" data-request="${r.id}">${ico('play', 'sm')}${tr('允许执行')}</button>
        </footer>
      </article>`;
  }

  // Delegated change work, before its first change: what it will change and what it leaves alone.
  // Agreed once; inside it the assistant works on its own, outside it asks again.
  function scopeCard(r) {
    const s = r.scope || { summary: '', change: [], keep: [] };
    return html`
      <article class="decision" data-kind="approval">
        <header class="decision-header">${ico('status-warning', 'sm')}<span class="decision-kind">${task.origin?.kind === 'agent' ? tr('等 {0} 认可', task.origin.name) : tr('需要你认可')}</span><h3 class="decision-title">${tr('要动手了：改动范围')}</h3></header>
        <div class="decision-body">
          ${s.summary ? prose(s.summary) : ''}
          <h4 class="section-title">${tr('会改动')}</h4>
          ${s.change.length ? html`<ul class="checks scope-list">${s.change.map(p => html`<li>${ico('edit')}<span class="mono" translate="no">${p}</span></li>`)}</ul>` : html`<p class="text-xs text-muted">${tr('不改动服务器上的文件')}</p>`}
          ${s.keep.length ? html`<h4 class="section-title">${tr('不碰')}</h4><ul class="checks scope-list">${s.keep.map(p => html`<li>${ico('lock')}<span>${p}</span></li>`)}</ul>` : ''}
        </div>
        <footer class="decision-footer">
          <span class="hint">${tr('范围内自己做完，越出范围会再问')}</span>
          <button class="btn" type="button" data-action="deny">${tr('不认可')}</button>
          <button class="btn btn-primary" type="button" data-action="allow" data-request="${r.id}">${ico('check', 'sm')}${tr('认可范围')}</button>
        </footer>
      </article>`;
  }

  function resultCard(event) {
    const r = event.report;
    const done = r.outcome === 'completed';
    return html`
      <article class="decision" data-kind="result" data-outcome="${done ? 'done' : 'incomplete'}">
        <header class="decision-header">${ico(done ? 'status-success' : 'status-warning', 'sm')}<span class="decision-kind">${tr('结果')}</span><h3 class="decision-title">${r.headline}</h3><span class="badge ${done ? 'badge-success' : 'badge-warning'}">${done ? tr('已完成') : tr('需要补充')}</span></header>
        <div class="decision-body">
          ${r.checks.length ? html`<ul class="checks">${r.checks.map(c => html`<li ${c.status !== 'passed' ? raw(`data-state="fail"`) : ''}>${ico(c.status === 'passed' ? 'check' : c.status === 'failed' ? 'close' : 'question')}<span>${c.label}</span></li>`)}</ul>` : ''}
          ${r.artifacts?.map(a => html`<div class="deliverable">${ico('link', 'sm')}<span class="deliverable-label">${a.label}</span><span class="mono truncate" translate="no">${a.value}</span><button class="btn btn-icon btn-sm btn-ghost" type="button" data-copy="${a.value}" aria-label="${tr('复制 {0}', a.label)}" data-tip="${tr('复制')}">${ico('copy', 'sm')}</button></div>`)}
          <details class="disclosure"><summary>${tr('完整报告')}</summary>${prose(r.summary)}</details>
        </div>
      </article>`;
  }

  // What this conversation left on its servers (src/agent/footprint.cjs): counted by Opsyn before
  // and after the changes, not reported by the model. A record to read, folded by default.
  function footprintFold(running) {
    const records = Object.entries(task.footprint || {}).filter(([hostId]) => task.hostIds.includes(hostId));
    if (!records.length) return '';
    const total = { packages: 0, services: 0, cron: 0, ports: 0, docker: 0, users: 0, files: 0, processes: 0 };
    let work = 0, scanned = false;
    for (const [, record] of records) {
      const r = record.result;
      if (!r) continue;
      scanned = true;
      const n = list => list?.added.length || 0;
      total.packages += n(r.packages) + n(r.pip) + n(r.npm);
      total.services += n(r.units) + n(r.enabled) + n(r.running);
      total.cron += n(r.cron); total.ports += n(r.ports); total.users += n(r.users);
      total.docker += n(r.containers) + n(r.images) + n(r.volumes);
      total.files += r.files.length + r.dirs.length; total.processes += r.processes.length;
      work += r.workdir?.kib || 0;
    }
    const names = { packages: tr('软件包'), services: tr('服务'), cron: tr('定时任务'), ports: tr('list::端口'), docker: 'Docker', users: tr('账户'), files: tr('文件'), processes: tr('后台进程') };
    const parts = Object.entries(total).filter(([, v]) => v).map(([k, v]) => tr('{0} 个{1}', v, names[k]));
    if (work) parts.push(tr('工作目录 {0}', bytes(work * 1024)));
    const latest = records.map(([, record]) => record.scannedAt).filter(Boolean).sort().at(-1);
    const summary = !scanned ? (running ? tr('执行完会统计') : tr('还没有统计结果')) : parts.length ? parts.join(' · ') : tr('没有发现改动');
    return html`
      <details class="cmd-block cmd-fold footprint" data-key="footprint">
        <summary>${ico('clipboard', 'sm')}<span>${tr('留在服务器上的改动')}</span><span class="footprint-summary truncate">${summary}</span>${ico('chevron-right', 'sm')}</summary>
        <div class="footprint-body">
          ${records.map(([hostId, record]) => footprintHost(hostId, record, records.length > 1))}
          <p class="footprint-note">${latest ? tr('统计于 {0} · ', when(latest)) : ''}${tr('Opsyn 对比第一次改动前后得出；对不上这个对话命令的改动另列，不算它留下的')}</p>
          ${scanned && !running && parts.length && task.cleanupOffer?.status !== 'pending' ? html`<div class="footprint-actions"><button class="btn btn-sm" type="button" data-action="cleanup" data-tip="${tr('助手按这份记录删掉临时的东西，保留你要的结果')}">${ico('trash', 'sm')}${tr('让助手清理')}</button></div>` : ''}
        </div>
      </details>`;
  }

  // The work is done and left things on the servers: ask once whether to clean up the temporary
  // ones. The assistant decides what was temporary from the record; the person only says yes or no.
  // The model's address does not offer its protocol; its OpenAI-compatible one was tried and works.
  function formatCard() {
    const offer = task.formatOffer;
    const by = task.origin?.kind === 'agent' ? task.origin.name : '';
    return html`
      <article class="decision" data-kind="format">
        <header class="decision-header">${ico('link', 'sm')}<span class="decision-kind">${by ? tr('{0} 也可以决定', by) : tr('已停下')}</span><h3 class="decision-title">${tr('改用 OpenAI 兼容地址继续？')}</h3></header>
        <div class="decision-body">
          <p>${tr('改用后，这个模型通道的地址改为')} <span class="mono" translate="no">${offer.to}</span>${tr('，密钥不变；用这个通道的其他对话也会使用新地址。')}</p>
        </div>
        <footer class="decision-footer">
          <button class="btn" type="button" data-action="format-keep">${tr('先停在这里')}</button>
          <button class="btn btn-primary" type="button" data-action="format-accept">${ico('link', 'sm')}${tr('改用兼容地址继续')}</button>
        </footer>
      </article>`;
  }

  function cleanupCard() {
    const by = task.origin?.kind === 'agent' ? task.origin.name : '';
    const hosts = task.cleanupOffer?.hostIds || [];
    const temporary = [...new Set([
      ...hosts.flatMap(hostId => task.footprint?.[hostId]?.temporary || []),
      ...(task.report?.temporary || []).map(t => t.item),
    ])];
    return html`
      <article class="decision" data-kind="cleanup">
        <header class="decision-header">${ico('trash', 'sm')}<span class="decision-kind">${by ? tr('等 {0} 决定', by) : tr('做完了')}</span><h3 class="decision-title">${tr('清理这次留下的临时东西？')}</h3></header>
        <div class="decision-body">
          ${temporary.length ? html`<ul class="footprint-items">${temporary.slice(0, 8).map(item => html`<li class="mono" translate="no">${item}</li>`)}${temporary.length > 8 ? html`<li class="footprint-note">${tr('另有 {0} 项', temporary.length - 8)}</li>` : ''}</ul>` : ''}
          <p class="text-xs text-muted">${tr('助手按上面的记录删掉为这次工作临时建的东西，保留结果和别人的改动。')}</p>
        </div>
        <footer class="decision-footer">
          <button class="btn" type="button" data-action="cleanup-keep">${tr('保留')}</button>
          <button class="btn btn-primary" type="button" data-action="cleanup-accept">${ico('trash', 'sm')}${tr('清理')}</button>
        </footer>
      </article>`;
  }

  function footprintHost(hostId, record, named) {
    const r = record.result;
    const list = (label, items) => items?.length ? html`<div class="footprint-row"><span class="footprint-label">${label}</span><ul class="footprint-items">${items.slice(0, 30).map(item => html`<li class="mono" translate="no">${item}</li>`)}${items.length > 30 ? html`<li class="footprint-note">${tr('另有 {0} 项', items.length - 30)}</li>` : ''}</ul></div>` : '';
    const both = (label, entry) => html`${list(label, entry?.added)}${list(label + tr('（已移除）'), entry?.removed)}`;
    const merge = (...entries) => ({ added: entries.flatMap(e => e?.added || []), removed: entries.flatMap(e => e?.removed || []) });
    const notes = [
      record.error && html`<p class="msg-step" data-tone="warning">${ico('status-warning')}${record.error}</p>`,
      record.missing && html`<p class="msg-step" data-tone="warning">${ico('status-warning')}${tr('改动前的记录已不在服务器上（可能重启过），这次没法对比。')}</p>`,
      record.restarted && html`<p class="footprint-note">${tr('改动前的记录丢失过，从 {0} 起重新记录。', when(record.restarted))}</p>`,
    ].filter(Boolean);
    return html`
      <section class="footprint-host">
        ${named ? html`<h4 class="section-title">${ico('host', 'sm')}${app.hostLabel(hostId)}</h4>` : ''}
        ${notes}
        ${r ? html`
          ${both(tr('软件包'), merge(r.packages, r.pip, r.npm))}
          ${list(tr('新服务'), r.units.added)}${list(tr('开机自启'), r.enabled.added)}${list(tr('新运行的服务'), r.running.added)}${list(tr('停止的服务'), r.running.removed)}
          ${both(tr('定时任务'), r.cron)}
          ${both(tr('监听端口'), r.ports)}
          ${both('Docker', merge(r.containers, r.images, r.volumes))}
          ${both(tr('账户'), r.users)}
          ${list(tr('新文件夹'), r.dirs.map(d => `${d.path}  ${bytes(d.kib * 1024)}`))}
          ${r.existing ? html`${list(tr('新建的文件'), r.files.filter(f => !r.existing.includes(f) && !r.uncertain?.includes(f)))}${list(tr('改过的已有文件'), r.existing)}${list(tr('改过的文件'), r.uncertain)}` : list(tr('改过的文件'), r.files)}
          ${r.moreFiles ? html`<p class="footprint-note">${tr('文件太多，只列出前 {0} 个', r.files.length)}</p>` : ''}
          ${list(tr('后台进程'), r.processes.map(p => `${p.command}  (pid ${p.pid})`))}
          ${r.workdir?.files ? list(tr('工作目录'), [tr('{0} 个文件 · {1}', r.workdir.files, bytes(r.workdir.kib * 1024))]) : ''}` : ''}
        ${others(record.others)}
      </section>`;
  }

  // Changes in the same period that match none of this conversation's commands: there to see,
  // never counted as what it left nor offered for clean-up. Folded, one list.
  function others(o) {
    if (!o) return '';
    const items = [
      ...['packages', 'pip', 'npm', 'units', 'enabled', 'running', 'cron', 'ports', 'containers', 'images', 'volumes', 'users'].flatMap(name => o[name]?.added || []),
      ...(o.dirs || []).map(d => d.path), ...(o.files || []), ...(o.processes || []).map(p => `${p.command}  (pid ${p.pid})`),
    ];
    if (!items.length) return '';
    return html`
      <details class="footprint-others" data-key="footprint-others">
        <summary class="footprint-label">${tr('同期其他改动 {0} 项', items.length)}<span class="footprint-note">${tr('别的程序或人做的，不算这次留下的')}</span></summary>
        <ul class="footprint-items">${items.slice(0, 30).map(item => html`<li class="mono" translate="no">${item}</li>`)}${items.length > 30 ? html`<li class="footprint-note">${tr('另有 {0} 项', items.length - 30)}</li>` : ''}</ul>
      </details>`;
  }

  function recoveryCard() {
    return html`
      <article class="decision" data-kind="recovery">
        <header class="decision-header">${ico('status-warning', 'sm')}<span class="decision-kind">${tr('恢复')}</span><h3 class="decision-title">${task.status === 'failed' ? tr('任务出错，已停止') : tr('任务已停止')}</h3></header>
        <div class="decision-body"><p class="text-muted">${tr('本次任务改过 {0} 个文件或暂存目录。可以撤销这些改动，回到执行前的状态；通过命令做的其他改动（安装软件、启动服务等）不在撤销范围内。', task.recovery.count)}</p></div>
        <footer class="decision-footer">
          <button class="btn" type="button" data-action="keep">${tr('保持现状')}</button>
          <button class="btn" type="button" data-action="undo">${ico('undo', 'sm')}${tr('撤销改动')}</button>
          <button class="btn btn-primary" type="button" data-action="continue">${tr('继续排查')}</button>
        </footer>
      </article>`;
  }

  const secrets = app.credentialsFor;

  // ---- actions ------------------------------------------------------------------------------
  async function start(form) { return begin(form.prompt.value.trim()); }
  async function begin(prompt) {
    if (!prompt || sending.has('')) return;
    if (!composing.hostIds.length) { toast(tr('请先选择主机'), { tone: 'warning' }); return $('[data-action="pick-hosts"]', root)?.focus(); }
    sending.add('');
    try {
      const credentials = await secrets(composing.hostIds);
      if (!credentials) return;
      const { id } = await api.agentStart({ prompt, hostIds: composing.hostIds, attachmentIds: composing.attachments.map(a => a.id), credentials });
      drafts.delete('');
      composing = null;
      openTask(id);
    } catch (error) { fail(error); } finally { sending.delete(''); }
  }

  // t: the conversation the form is in (the page's, or a pinned one). True once sent.
  async function send(form, t) {
    if (sending.has(t.id)) return false;   // Enter twice is one message
    const text = form.message.value.trim();
    sending.add(t.id);
    try {
      if (form.dataset.form === 'followup') {
        if (!text) return false;
        await api.agentFollowup({ id: t.id, message: text });
      } else {
        const credentials = await secrets(t.hostIds);
        if (!credentials) return false;
        await api.agentResume({ id: t.id, message: text, credentials });
      }
      if (t.id === currentId) streamOf = null;   // your own message is shown, wherever you had scrolled to
      scheduleRefresh();
      return true;
    } catch (error) { fail(error); return false; } finally { sending.delete(t.id); }
  }

  async function answer(form, task) {
    const request = task.interaction;
    const answers = request.questions.map(q => {
      const choice = form.querySelector(`input[name="q-${q.id}"]:checked`);
      const text = form.querySelector(`[name="t-${q.id}"]`)?.value.trim() || '';
      return { questionId: q.id, ...(choice ? { optionIndex: Number(choice.value) } : {}), ...(text ? { text } : {}) };
    });
    const credentials = await secrets(task.hostIds);
    if (!credentials) return;
    try { await api.agentAnswer({ id: task.id, requestId: request.id, answers, credentials }); scheduleRefresh(); }
    catch (error) { fail(error); }
  }

  async function pickHosts(button) {
    const { hosts, preferences } = store.get();
    const { value, form } = await dialog({
      icon: 'host', title: tr('选择主机'),
      body: html`<p class="text-muted">${tr('助手只能操作这里选中的主机。')}</p><ul class="list import-list">${sectionRows(groupHosts(hosts, preferences.hostOrder, preferences.groupOrder), h => html`
        <li class="row"><label class="check import-check"><input type="checkbox" name="host" value="${h.id}" ${composing.hostIds.includes(h.id) ? raw('checked') : ''}><span class="row-main"><span class="row-title">${h.name}</span><span class="row-meta mono">${h.username}@${h.address}</span></span></label></li>`)}</ul>`,
      actions: [{ label: tr('取消'), value: 'cancel' }, { label: tr('确定'), value: 'ok', tone: 'primary' }],
    });
    if (value !== 'ok') return false;
    composing.hostIds = [...form.querySelectorAll('input[name="host"]:checked')].map(i => i.value);
    draw();
    return composing.hostIds.length > 0;
  }

  // ---- quick tasks ----------------------------------------------------------------------------
  async function runQuick(id) {
    const t = quickList().find(q => q.id === id);
    const input = $('#assistant-input', root);
    if (!t || !input) return;
    if (!t.send) {
      input.value = t.text;
      drafts.set(draftOf(), t.text);
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
      return;
    }
    if (!composing.hostIds.length && !(await pickHosts($('[data-action="pick-hosts"]', root)))) return;
    await begin(t.text);
  }

  async function saveQuick(list) {
    try {
      const preferences = await api.savePreferences({ quickTasks: list });
      store.set({ preferences });
      draw();
    } catch (error) { fail(error); }
  }

  const ICON_NAMES = { activity: tr('状况'), shield: tr('安全'), link: tr('网络'), 'status-warning': tr('故障'), trash: tr('清理'), search: tr('查找'), eye: tr('查看'), clock: tr('定时'), key: tr('密钥'), file: tr('文件'), terminal: tr('命令'), refresh: tr('更新'), download: tr('下载'), play: tr('运行') };
  // Add (no task given) or edit one quick task. Resolves true when something was saved.
  async function editQuick(task) {
    const v = task || { icon: 'activity', label: '', text: '', send: true };
    const { value, form } = await dialog({
      icon: 'clock', title: task ? tr('修改常用任务') : tr('添加常用任务'),
      body: html`
        <div class="field">
          <label class="field-label" for="q-label">${tr('名称')}</label>
          <input class="input" id="q-label" name="label" value="${v.label}" maxlength="${QUICK_TASK_LIMITS.label}" placeholder="${tr('例如 IP 纯净度…')}" autocomplete="off" required>
        </div>
        <div class="field">
          <label class="field-label" for="q-text">${tr('让助手做什么')}</label>
          <textarea class="textarea" id="q-text" name="text" rows="4" maxlength="${QUICK_TASK_LIMITS.text}" placeholder="${tr('例如：检查这台服务器出口 IP 是否在常见黑名单上，给出结论…')}" required>${v.text}</textarea>
        </div>
        <div class="field">
          <span class="field-label" id="q-icon-label">${tr('图标')}</span>
          <div class="chips" role="radiogroup" aria-labelledby="q-icon-label" id="q-icon">${QUICK_TASK_ICONS.map(name => html`
            <button class="chip chip-icon" type="button" role="radio" data-icon="${name}" aria-checked="${v.icon === name}" aria-label="${ICON_NAMES[name] || name}" data-tip="${ICON_NAMES[name] || name}">${ico(name, 'sm')}</button>`)}</div>
          <input type="hidden" name="icon" value="${v.icon}">
        </div>
        <label class="check"><input type="checkbox" name="send" ${v.send ? raw('checked') : ''}><span>${tr('点一下直接开始')}</span></label>
        <p class="field-help">${tr('不勾则只填入输入框，适合还要补一句的任务。')}</p>`,
      actions: [{ label: tr('取消'), value: 'cancel' }, { label: task ? tr('保存') : tr('添加'), value: 'ok', tone: 'primary' }],
      onOpen(element) {
        selectable($('#q-icon', element), '[role="radio"]', 'aria-checked', chip => { $('input[name="icon"]', element).value = chip.dataset.icon; });
        $('#q-label', element).focus();
      },
    });
    if (value !== 'ok') return false;
    const next = { id: task?.id || uid('q'), icon: form.icon.value, label: form.label.value.trim(), text: form.text.value.trim(), send: form.send.checked };
    if (!next.label || !next.text) return false;
    const list = quickList();
    await saveQuick(task ? list.map(q => (q.id === task.id ? next : q)) : [...list, next]);
    return true;
  }

  // Removed at once, with a way back (the old list is kept for the undo).
  async function removeQuick(task) {
    const before = quickList();
    await saveQuick(before.filter(q => q.id !== task.id));
    toast(tr('已删除“{0}”', task.label), { action: tr('撤销'), onAction: () => saveQuick(before), timeout: 6000 });
  }

  function quickMenu(event, task) {
    const list = quickList();
    const index = list.findIndex(q => q.id === task.id);
    contextMenu(event, [
      { label: tr('修改…'), icon: 'edit', run: () => editQuick(task) },
      ...(index > 0 ? [{ label: tr('往前移'), icon: 'chevron-left', run: () => saveQuick(moveQuickTask(list, task.id, -1)) }] : []),
      ...(index < list.length - 1 ? [{ label: tr('往后移'), icon: 'chevron-right', run: () => saveQuick(moveQuickTask(list, task.id, 1)) }] : []),
      'separator',
      { label: tr('删除'), icon: 'trash', danger: true, run: () => removeQuick(task) },
    ]);
  }

  // The whole list in one place: edit, reorder, remove, add, back to the defaults. Changes save at once.
  async function manageQuick() {
    const body = element => {
      const list = quickList();
      render($('#q-list', element), html`${list.length ? html`<ul class="list quick-list">${list.map((t, i) => html`
        <li class="row" data-id="${t.id}">
          <span class="quick-icon">${ico(t.icon, 'sm')}</span>
          <span class="row-main"><span class="row-title">${t.label}</span><span class="row-meta truncate" data-tip="${t.text}">${t.send ? tr('直接开始') : tr('填入输入框')} · ${t.text}</span></span>
          <span class="quick-actions">
            <button class="btn btn-icon btn-sm btn-ghost" type="button" data-q="edit" data-id="${t.id}" aria-label="${tr('修改 {0}', t.label)}" data-tip="${tr('修改')}">${ico('edit', 'sm')}</button>
            <button class="btn btn-icon btn-sm btn-ghost" type="button" data-q="up" data-id="${t.id}" aria-label="${tr('往前移 {0}', t.label)}" data-tip="${tr('往前移')}" ${i === 0 ? raw('disabled') : ''}>${ico('chevron-up', 'sm')}</button>
            <button class="btn btn-icon btn-sm btn-ghost" type="button" data-q="down" data-id="${t.id}" aria-label="${tr('往后移 {0}', t.label)}" data-tip="${tr('往后移')}" ${i === list.length - 1 ? raw('disabled') : ''}>${ico('chevron-down', 'sm')}</button>
            <button class="btn btn-icon btn-sm btn-ghost" type="button" data-q="remove" data-id="${t.id}" aria-label="${tr('删除 {0}', t.label)}" data-tip="${tr('删除')}">${ico('trash', 'sm')}</button>
          </span>
        </li>`)}</ul>` : html`<p class="text-muted">${tr('还没有常用任务。')}</p>`}
        <div class="quick-manage-bar">
          <button class="btn btn-sm" type="button" data-q="add" ${list.length >= QUICK_TASK_LIMITS.count ? raw('disabled') : ''}>${ico('plus', 'sm')}${tr('添加')}</button>
          <span class="toolbar-spacer"></span>
          <button class="btn btn-sm btn-ghost" type="button" data-q="reset">${tr('恢复默认')}</button>
        </div>`);
    };
    await dialog({
      icon: 'clock', title: tr('常用任务'),
      wide: true,
      body: html`<p class="field-help">${tr('显示在助手输入框下方。右键某个任务也能修改、移动、删除。')}</p><div id="q-list"></div>`,
      actions: [{ label: tr('完成'), value: 'ok', tone: 'primary' }],
      onOpen(element) {
        body(element);
        on(element, 'click', '[data-q]', async (_e, button) => {
          const list = quickList();
          const task = list.find(q => q.id === button.dataset.id);
          const action = button.dataset.q;
          if (action === 'add') await editQuick();
          else if (action === 'edit' && task) await editQuick(task);
          else if (action === 'up' || action === 'down') await saveQuick(moveQuickTask(list, task.id, action === 'up' ? -1 : 1));
          else if (action === 'remove' && task) await removeQuick(task);
          else if (action === 'reset') {
            if (!await confirm({ icon: 'undo', title: tr('恢复默认的常用任务？'), text: tr('你添加和修改过的常用任务会被替换成内置的几项。'), action: tr('恢复默认') })) return;
            await saveQuick(DEFAULT_QUICK_TASKS);
          }
          body(element);
          (element.querySelector(`[data-q="${action}"][data-id="${button.dataset.id}"]:not(:disabled)`) || element.querySelector('[data-q="add"]'))?.focus();
        });
      },
    });
  }

  // Hosts join a conversation; they are never taken out of it.
  async function addHosts() {
    const taken = new Set([...task.hostIds, ...(task.pendingHostIds || [])]);
    const hosts = store.get().hosts.filter(h => !taken.has(h.id));
    if (!hosts.length) return toast(tr('所有主机都已在这个对话里'));
    const { value, form } = await dialog({
      icon: 'host', title: tr('给这个对话加主机'),
      body: html`<p class="text-muted">${tr('加入后助手也能操作它们。已在对话里的主机不会被移除。')}</p><ul class="list import-list">${sectionRows(groupHosts(hosts, store.get().preferences.hostOrder, store.get().preferences.groupOrder), h => html`
        <li class="row"><label class="check import-check"><input type="checkbox" name="host" value="${h.id}"><span class="row-main"><span class="row-title">${h.name}</span><span class="row-meta mono">${h.username}@${h.address}</span></span></label></li>`)}</ul>`,
      actions: [{ label: tr('取消'), value: 'cancel' }, { label: tr('加入对话'), value: 'ok', tone: 'primary' }],
    });
    if (value !== 'ok') return;
    const hostIds = [...form.querySelectorAll('input[name="host"]:checked')].map(i => i.value);
    if (!hostIds.length) return;
    try {
      const result = await api.agentAddHosts({ id: task.id, hostIds });
      toast(result.pending ? tr('已加入，下一轮开始时生效') : tr('已加入 {0} 台主机', result.added.length), { tone: 'success' });
    } catch (error) { fail(error); }
    scheduleRefresh();
  }

  async function archiveTask(id, archived) {
    try {
      state = await api.agentArchive({ id, archived });
      toast(archived ? tr('已归档，可以在列表底部的"已归档"里找回') : tr('已移回对话列表'), { tone: 'success' });
      if (archived && id === currentId) newConversation(unsent ? null : []);
      else draw();
    } catch (error) { fail(error); }
  }

  // Clean what the conversation left: an ordinary request. The assistant has the record (footprint)
  // in its state and decides itself; the user is asked only where the risk gate asks anyway.
  async function cleanupTask(requestId) {
    const credentials = await secrets(task.hostIds);
    if (!credentials) return;
    await api.agentCleanup({ id: task.id, credentials, ...(requestId ? { requestId } : {}) });
    scheduleRefresh();
  }

  async function exportTask(id) {
    const { value, data } = await dialog({
      icon: 'download', title: tr('导出对话'),
      body: html`
        <p>${tr('包含你的要求、执行过的命令、确认记录、改动和结论。密码、私钥和常见令牌会隐藏；主机名、路径等信息会保留，分享前请先检查文件内容。')}</p>
        <label class="check"><input type="checkbox" name="output"><span>${tr('包含命令输出')}</span></label>`,
      actions: [{ label: tr('取消'), value: 'cancel' }, { label: tr('选择保存位置…'), value: 'ok', tone: 'primary' }],
    });
    if (value !== 'ok') return;
    try {
      const saved = await api.agentExport({ id, output: !!data?.output });
      if (saved) toast(tr('已导出对话'), { tone: 'success', action: tr('在文件夹中显示'), onAction: () => api.showInFolder(saved.path), timeout: 8000 });
    } catch (error) { fail(error); }
  }

  async function removeTask(id) {
    const summary = state.tasks.find(t => t.id === id);
    if (!summary) return false;
    let clean = false;
    if (summary.recoverable || summary.traces) {
      const { value } = await dialog({
        icon: 'trash', tone: 'danger', title: tr('删除「{0}」？', summary.title),
        body: html`
          <p>${summary.recoverable && summary.traces ? tr('这个对话在服务器上还留有 {0} 项撤销备份或附件暂存文件，以及 Opsyn 的工作目录和改动记录。', summary.recoverable) : summary.recoverable ? tr('这个对话在服务器上还留有 {0} 项撤销备份或附件暂存文件。', summary.recoverable) : tr('这个对话在服务器上还留有 Opsyn 的工作目录和改动记录。')}</p>
          <p class="text-muted">${tr('清理只删掉这些 Opsyn 自己的文件，任务做过的改动保持不变（之后不能再撤销）；只删除记录则服务器上原样保留。')}</p>`,
        actions: [
          { label: tr('取消'), value: 'cancel' },
          { label: tr('只删除记录'), value: 'local' },
          { label: tr('清理服务器并删除'), value: 'clean', tone: 'primary' },
        ],
      });
      if (value !== 'clean' && value !== 'local') return false;
      clean = value === 'clean';
    } else if (!(await confirm({ title: tr('删除「{0}」？', summary.title), text: tr('只删除本机上的对话记录，不影响服务器。'), action: tr('删除对话') }))) return false;
    const credentials = clean ? await secrets(summary.hostIds) : {};
    if (!credentials) return false;
    try {
      const result = await api.agentRemove({ id, clean, credentials });
      toast(clean ? tr('已清理 {0} 项并删除对话', result.cleaned) : tr('已删除对话'), { tone: 'success' });
      drafts.delete(id);
      if (id === currentId) { currentId = null; task = null; }
      await refresh();
      return true;
    } catch (error) { fail(error); refresh(); return false; }
  }

  // hostIds: begun for these hosts. Without: the one left unsent, as it was, or one for the hosts on screen.
  function newConversation(hostIds = null) {
    if (hostIds || !(composing || unsent)) drafts.delete('');
    composing = hostIds ? { hostIds: [...hostIds], attachments: [] } : composing || unsent || { hostIds: [...(task?.hostIds || [])], attachments: [] };
    unsent = null;
    draw();
    $('#assistant-input', root)?.focus();
  }

  // ---- events ------------------------------------------------------------------------------
  root.addEventListener('input', event => { if (event.target.id === 'assistant-input') drafts.set(draftOf(), event.target.value); });
  root.addEventListener('compositionstart', event => { if (event.target.id === 'assistant-input') imeComposing = true; });
  root.addEventListener('compositionend', event => { if (event.target.id === 'assistant-input') { imeComposing = false; drafts.set(draftOf(), event.target.value); } });
  root.addEventListener('keydown', event => {
    // Enter sends, Shift+Enter starts a new line; never while an input method is composing.
    if (event.target.id === 'assistant-input' && event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      event.target.form.requestSubmit();
    }
  });
  root.addEventListener('submit', event => {
    event.preventDefault();
    const form = event.target;
    if (form.dataset.form === 'start') start(form);
    else if (form.dataset.form === 'answer') answer(form, task);
    else { const { id } = task; send(form, task).then(sent => { if (sent) drafts.delete(id); }); }
  });
  on(root, 'click', '[data-task]', (_e, button) => openTask(button.dataset.task));
  on(root, 'click', '[data-more]', (_e, button) => { const { more } = button.dataset; rowsOf.set(more, (rowsOf.get(more) || ROWS) + MORE_ROWS); draw(); });
  on(root, 'click', '[data-fold]', (_e, button) => {
    const key = button.dataset.fold, folded = listPref('sessionsFolded') || [];
    setList({ sessionsFolded: folded.includes(key) ? folded.filter(k => k !== key) : [...folded, key] });
  });
  // The list's right edge: drag it, or arrow keys; double-click for the usual width; far left puts it away.
  root.addEventListener('pointerdown', event => {
    const edge = event.target.closest('.sessions-resize');
    if (!edge || event.button !== 0) return;
    event.preventDefault();
    edge.setPointerCapture(event.pointerId);
    edge.dataset.active = 'true';
    const left = root.getBoundingClientRect().left, from = listWidth();
    let wanted = null;
    const move = e => {
      wanted = Math.round(e.clientX - left);
      listChanges.sessionsWidth = Math.min(LIST.max, Math.max(LIST.min, wanted));   // a redraw meanwhile keeps it
      root.style.setProperty('--sessions-width', listWidth() + 'px');
    };
    const end = e => {
      edge.removeEventListener('pointermove', move);
      for (const type of ['pointerup', 'pointercancel']) edge.removeEventListener(type, end);
      delete edge.dataset.active;
      if (wanted === null) return;
      if (e.type === 'pointercancel') setList({ sessionsWidth: from });
      else if (wanted < LIST.hide) { listChanges.sessionsWidth = from; toggleList(true); }
      else setList({ sessionsWidth: listWidth() });
    };
    edge.addEventListener('pointermove', move);
    for (const type of ['pointerup', 'pointercancel']) edge.addEventListener(type, end);
  });
  on(root, 'dblclick', '.sessions-resize', () => setList({ sessionsWidth: LIST.usual }));
  on(root, 'keydown', '.sessions-resize', event => {
    const to = { ArrowLeft: listWidth() - 16, ArrowRight: listWidth() + 16, Home: LIST.min, End: LIST.max }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    setList({ sessionsWidth: Math.min(LIST.max, Math.max(LIST.min, to)) });
  });
  document.addEventListener('keydown', event => {
    if (element.hidden || event.shiftKey || !mod(event) || event.key.toLowerCase() !== 'b' || document.querySelector('dialog[open]')) return;
    if (!state.settings.baseUrl || !state.settings.model || state.settings.keyBroken) return;   // no list yet
    event.preventDefault();
    toggleList();
  });
  root.addEventListener('contextmenu', event => {
    const button = event.target.closest('[data-task]');
    if (!button) return;
    const id = button.dataset.task;
    const summary = state.tasks.find(t => t.id === id);
    contextMenu(event, [
      { label: tr('打开'), icon: 'assistant', run: () => openTask(id) },
      { label: tr('在新对话里继续这台主机'), icon: 'plus', run: () => newConversation(summary?.hostIds || []) },
      pinItem(id),
      { label: tr('导出为 Markdown…'), icon: 'download', run: () => exportTask(id) },
      'separator',
      ...(state.runningIds?.includes(id) ? [] : [summary?.archived
        ? { label: tr('移回对话列表'), icon: 'undo', run: () => archiveTask(id, false) }
        : { label: tr('归档'), icon: 'folder', run: () => archiveTask(id, true) }]),
      { label: tr('删除对话…'), icon: 'trash', danger: true, run: () => removeTask(id) },
    ]);
  });
  // Drop files on the new-task composer to attach them.
  root.addEventListener('dragover', event => {
    if (!composing || !event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    $('.composer', root)?.setAttribute('data-drop', 'true');
  });
  root.addEventListener('dragleave', event => { if (!root.contains(event.relatedTarget)) $('.composer', root)?.removeAttribute('data-drop'); });
  root.addEventListener('drop', async event => {
    if (!composing) return;
    event.preventDefault();
    $('.composer', root)?.removeAttribute('data-drop');
    const paths = [...(event.dataTransfer?.files || [])].map(file => api.pathForFile(file)).filter(Boolean);
    if (!paths.length) return;
    try { composing.attachments.push(...await api.agentAddAttachments(paths)); draw(); } catch (error) { fail(error); }
  });
  on(root, 'click', '[data-drop]', (_e, button) => { api.agentDropAttachment(button.dataset.drop).catch(() => {}); composing.attachments = composing.attachments.filter(a => a.id !== button.dataset.drop); draw(); });
  on(root, 'click', '[data-quick]', (_e, button) => runQuick(button.dataset.quick));
  root.addEventListener('contextmenu', event => {
    const button = event.target.closest('[data-quick]');
    const task = button && quickList().find(q => q.id === button.dataset.quick);
    if (task) quickMenu(event, task);
  });
  on(root, 'click', '[data-copy]', (_e, button) => api.writeClipboard(button.dataset.copy).then(() => copied(button)).catch(fail));
  on(root, 'click', '[data-action]', async (event, button) => {
    const action = button.dataset.action;
    if (action === 'settings') return app.navigate('settings', { section: 'model' });
    if (action === 'add-host') { event.preventDefault(); return app.navigate('hosts', { add: true }); }
    if (action === 'new') return newConversation();
    if (action === 'list-hide' || action === 'list-show') return toggleList(action === 'list-hide');
    if (action === 'pick-hosts') return pickHosts(button);
    if (action === 'pick-channel') return pickChannel(button);
    if (action === 'quick-manage') return manageQuick();
    if (action === 'archived-open') { archivedView = true; return draw(); }
    if (action === 'archived-close') { archivedView = false; return draw(); }
    if (action === 'add-hosts' && task) return addHosts();
    if (action === 'attach') {
      try { const files = await api.agentPickAttachments(); composing.attachments.push(...files); draw(); } catch (error) { fail(error); }
      return;
    }
    if (!task) return;
    if (action === 'pin') return pins.has(task.id) ? unpinTask(task.id) : pinTask(task.id);
    if (action === 'pin-show') return pins.get(task.id)?.handle?.focus();
    if (action === 'task-more') {
      return menu(button, [
        { label: tr('在新对话里继续这台主机'), icon: 'plus', run: () => newConversation(task?.hostIds || []) },
        { label: tr('复制第一句话'), icon: 'copy', run: () => api.writeClipboard(task.prompt).then(() => toast(tr('已复制'))).catch(fail) },
        { label: tr('加主机…'), icon: 'host', run: addHosts },
        pinItem(task.id),
        { label: tr('导出为 Markdown…'), icon: 'download', run: () => exportTask(task.id) },
        'separator',
        ...(task.status === 'running' ? [] : [task.archived
          ? { label: tr('移回对话列表'), icon: 'undo', run: () => archiveTask(task.id, false) }
          : { label: tr('归档'), icon: 'folder', run: () => archiveTask(task.id, true) }]),
        { label: tr('删除对话…'), icon: 'trash', danger: true, run: () => removeTask(task.id) },
      ]);
    }
    return act(action, button, task, root);
  });

  // What the buttons in a conversation do. task: the conversation they are in (the page's or a
  // pinned one); scope: where its box is.
  async function act(action, button, task, scope) {
    try {
      if (action === 'pause') { await api.agentPause(task.id); return scheduleRefresh(); }
      if (action === 'allow' || action === 'deny') {
        const request = task.interaction;
        if (request?.kind !== 'approval') return;
        const credentials = await secrets(task.hostIds);
        if (!credentials) return;
        await api.agentApprove({ id: task.id, requestId: request.id, allow: action === 'allow', credentials });
        return scheduleRefresh();
      }
      if (action === 'execute') {
        const credentials = await secrets(task.hostIds);
        if (!credentials) return;
        await api.agentExecutePlan({ id: task.id, revision: Number(button.dataset.revision), credentials });
        return scheduleRefresh();
      }
      if (action === 'revise') { $('#assistant-input', scope)?.focus(); return; }
      if (action === 'keep') { await api.agentRecover({ id: task.id, action: 'keep' }); return scheduleRefresh(); }
      if (action === 'continue') {
        const credentials = await secrets(task.hostIds);
        if (!credentials) return;
        await api.agentResume({ id: task.id, message: '', credentials });   // the kernel sends "继续完成原目标。" and looks at the hosts itself
        return scheduleRefresh();
      }
      if (action === 'cleanup') return cleanupTask();
      if (action === 'cleanup-accept') return cleanupTask(task.cleanupOffer?.id);
      if (action === 'format-accept') {
        const credentials = await secrets(task.hostIds);
        if (!credentials) return;
        await api.agentChooseFormat({ id: task.id, requestId: task.formatOffer?.id, accept: true, credentials });
        return scheduleRefresh();
      }
      if (action === 'format-keep') { await api.agentChooseFormat({ id: task.id, requestId: task.formatOffer?.id, accept: false }); return scheduleRefresh(); }
      if (action === 'cleanup-keep') { await api.agentDeclineCleanup({ id: task.id, requestId: task.cleanupOffer?.id }); return scheduleRefresh(); }
      if (action === 'undo') {
        if (scope !== root) api.showWindow();   // the question is asked in the main window
        if (!(await confirm({ icon: 'undo', title: tr('撤销本任务的文件改动？'), text: tr('被修改过的文件会恢复成任务开始前的内容；如果文件在任务之后又被改过，会跳过它并告诉你。'), action: tr('撤销改动'), tone: 'primary' }))) return;
        const credentials = await secrets(task.hostIds);
        if (!credentials) return;
        const result = await api.agentRecover({ id: task.id, action: 'undo', credentials });
        toast(result.failed ? tr('已撤销 {0} 项，{1} 项未能撤销', result.restored, result.failed) : tr('已撤销 {0} 项', result.restored), { tone: result.failed ? 'warning' : 'success' });
        return scheduleRefresh();
      }
    } catch (error) { fail(error); scheduleRefresh(); }
  }

  app.on('agent', event => { if (!event.taskId || event.taskId === currentId || pins.has(event.taskId) || !element.hidden) scheduleRefresh(); });
  // "思考中… 12 秒" with the latest line of the model's reasoning, updated in place.
  function thinkingStep() {
    const since = Date.parse(task.events.at(-1)?.at || '') || Date.now();
    const live = thinking.get(task.id);
    const preview = live?.events === task.events.length ? live.text : '';
    return html`<div class="msg-step thinking-step" data-thinking data-since="${since}" data-long="${long(since)}">
      <span class="glyph-spinner" aria-hidden="true"></span><span><span class="shimmer">${tr('思考中…')}</span><span class="text-muted" data-elapsed>${elapsed(since)}</span></span>
      <span class="thinking-preview text-muted truncate" data-thinking-preview>${preview}</span>
    </div>`;
  }
  // A step that takes long gets a light passing over its label (as in the terminal: waitLabel).
  const longWait = since => Date.now() - since >= LONG_WAIT;
  const long = since => (longWait(since) ? 'true' : 'false');   // html`` writes a bare false as nothing
  const elapsed = since => { const s = Math.floor((Date.now() - since) / 1000); return s >= 3 ? tr(' {0} 秒', s) : ''; };
  setInterval(() => {
    for (const scope of [root, ...[...pins.values()].map(p => p.root).filter(Boolean)]) {
      const step = $('[data-thinking]', scope);
      if (step) $('[data-elapsed]', step).textContent = elapsed(Number(step.dataset.since));
      for (const waiting of scope.querySelectorAll('[data-long="false"]')) if (longWait(Number(waiting.dataset.since))) waiting.dataset.long = 'true';
    }
  }, 1000);
  app.on('agent-thinking', event => {
    const shown = event.taskId === currentId ? task : pins.get(event.taskId)?.task;
    if (!shown) return;
    thinking.set(shown.id, { events: shown.events.length, text: event.preview });
    for (const scope of views(event.taskId)) {
      const target = $('[data-thinking-preview]', scope);
      if (target) target.textContent = event.preview;
    }
  });

  // Where a conversation is on screen: the page (when it is the open one) and its pinned window.
  const views = id => [...(id === currentId ? [root] : []), ...(pins.get(id)?.root ? [pins.get(id).root] : [])];
  app.on('agent-delta', event => {
    for (const scope of views(event.taskId)) {
      const target = $(`[data-event="${event.eventId}"]`, scope);
      if (!target) { scheduleRefresh(); continue; }
      // Append streamed text to the last paragraph without re-rendering the page.
      const caret = $('.caret', target);
      const paragraph = target.querySelector('p:last-of-type') || target.appendChild(target.ownerDocument.createElement('p'));
      paragraph.append(target.ownerDocument.createTextNode(event.text));
      if (caret) paragraph.append(caret);
      const stream = $('.stream', scope);
      if (stream && stream.scrollHeight - stream.scrollTop - stream.clientHeight < 120) stream.scrollTop = stream.scrollHeight;
    }
  });

  // ---- pinned out to a small window (pin.js) ------------------------------------------------
  // The page's drawing works on `task`; a pinned view is drawn with its own conversation in its
  // place (synchronously, so nothing else sees the swap).
  function withTask(t, draw) {
    const saved = task;
    task = t;
    try { return draw(); } finally { task = saved; }
  }
  const pinItem = id => (pins.has(id)
    ? { label: tr('放回主窗口'), icon: 'pin', run: () => unpinTask(id) }
    : { label: tr('钉到小窗'), icon: 'pin', run: () => pinTask(id) });

  async function pinTask(id) {
    const existing = pins.get(id);
    if (existing) return existing.handle?.focus();
    const p = { id, handle: null, root: null, task: null, draft: '', ime: false };
    pins.set(id, p);
    draw();
    try {
      p.task = id === currentId && task ? task : await api.agentTask(id);
      p.handle = await openPin({
        app, kind: 'a', key: id, onBack: () => unpinTask(id),
        onOpen: () => $('#assistant-input', p.root)?.focus(),
      });
    } catch (error) { pins.delete(id); draw(); return fail(error); }
    if (pins.get(id) !== p) return p.handle.close();   // put back while it opened
    p.root = p.handle.body;
    p.root.classList.add('pin-conversation');
    listen(p);
    drawPin(p);
    p.handle.focus();
    $('#assistant-input', p.root)?.focus();
  }

  function unpinTask(id) {
    const p = pins.get(id);
    if (!p) return;
    pins.delete(id);
    p.handle?.close();
    draw();
  }

  function drawPin(p) {
    if (!p.root || !p.task) return;
    const doc = p.root.ownerDocument;
    const before = $('#assistant-input', p.root);
    const keepFocus = before && doc.activeElement === before;
    const caret = keepFocus ? [before.selectionStart, before.selectionEnd] : null;
    // Scrolled back to read (on the card, or in its preview): new steps do not pull it down.
    const old = $('.stream', p.root);
    const atEnd = !old || old.scrollHeight - old.scrollTop - old.clientHeight < 48;
    render(p.root, withTask(p.task, () => html`
      <div class="conversation">
        <div class="stream" aria-live="polite">${streamBody()}</div>
        ${composerForm({ compact: true })}
      </div>`));
    const stream = $('.stream', p.root);
    if (stream && atEnd) stream.scrollTop = stream.scrollHeight;
    const input = $('#assistant-input', p.root);
    if (input && !p.ime) {
      if (input.value !== p.draft) input.value = p.draft;
      if (keepFocus && doc.activeElement !== input) { input.focus(); input.setSelectionRange(caret[0], caret[1]); }
    }
    const t = p.task;
    const [label, tone] = STATUS[t.status] || ['', ''];
    // Waiting for the person here (not for an agent that sent the work): the card says so.
    const waiting = ['awaiting_approval', 'awaiting_input', 'plan_ready', 'awaiting_reply', 'needs_input'].includes(t.status) && t.origin?.kind !== 'agent';
    const state = t.status === 'running' ? 'running' : tone === 'success' ? 'success' : tone === 'danger' ? 'failed' : waiting ? 'connecting' : 'disconnected';
    p.handle.set({ name: t.title, state, label, attention: waiting, activity: activityOf(t), busy: t.status === 'running' });
  }

  // The pinned window's own events, the same as the page's for a conversation.
  function listen(p) {
    const box = event => event.target.id === 'assistant-input';
    p.root.addEventListener('input', event => { if (box(event)) p.draft = event.target.value; });
    p.root.addEventListener('compositionstart', event => { if (box(event)) p.ime = true; });
    p.root.addEventListener('compositionend', event => { if (box(event)) { p.ime = false; p.draft = event.target.value; } });
    p.root.addEventListener('keydown', event => {
      if (box(event) && event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault();
        event.target.form.requestSubmit();
      }
    });
    p.root.addEventListener('submit', event => {
      event.preventDefault();
      const form = event.target;
      if (form.dataset.form === 'answer') answer(form, p.task);
      else send(form, p.task).then(sent => { if (sent) { p.draft = ''; drawPin(p); } });
    });
    on(p.root, 'click', '[data-copy]', (_e, button) => api.writeClipboard(button.dataset.copy).then(() => copied(button)).catch(fail));
    on(p.root, 'click', '[data-action]', (_e, button) => act(button.dataset.action, button, p.task, p.root));
  }
  // The page going (reload): its pinned windows have nothing left to show.
  window.addEventListener('beforeunload', () => { for (const p of pins.values()) p.handle?.close(); });

  refresh();
  return {
    async show(params) {
      // Settings (the model) and the conversation list may have changed while away.
      try { state = await api.agentState(); } catch (error) { fail(error); }
      if (params?.taskId) { openTask(params.taskId); return; }
      // From a host: continue that host's latest conversation (a new one if it has none).
      if (params?.hostIds?.length && !params.prompt && !params.compose) {
        const ids = params.hostIds;
        const latest = state.tasks.find(t => !t.archived && t.hostIds.length === ids.length && ids.every(id => t.hostIds.includes(id)));
        if (latest) { openTask(latest.id); return; }
      }
      if (params?.hostIds || params?.prompt || params?.compose) {
        newConversation(params.hostIds || []);
        if (params.prompt) drafts.set('', params.prompt);
        draw();
        $('#assistant-input', root)?.focus();
        return;
      }
      if (!currentId && state.activeId) currentId = state.activeId;
      refresh();
    },
  };
}

// Files: this computer on the left, the server on the right; drag between them to transfer.
// The local pane only browses and receives (no delete or rename on this computer). On the server,
// while an operation is on its way (slow networks) the list is marked busy and takes no clicks,
// so nothing is done twice. Server rows can be dragged onto a server folder to move them there.
import { tr } from './i18n.mjs';
import { api, html, raw, ico, render, $, $$, on, dialog, confirm, toast, fail, menu, contextMenu, message, bytes, when, uid, sectionItems, hostLauncher, authFailed } from './ui.js';
import { keyLabel, mod } from './keys.mjs';
import { groupHosts } from './host-order.mjs';
import { findAll, lineAt, lineStart, matchFrom } from './text-find.mjs';
import { letters, nextSort, octal, sortFiles, sortOf } from './file-view.mjs';


export function createFilesPage(element, app) {
  const { store } = app;
  let current = null;            // { id, hostId, path, files, status }
  let local = null;              // { path, parent, crumbs, files, error } — '' path: the drive list
  const transfers = new Map();   // transferId -> { name, direction, state, bytesDone, bytesTotal, ... }
  const localShown = () => store.get().preferences.filesLocal !== false;

  function publish() {
    const others = (store.get().sessions || []).filter(s => s.kind !== 'sftp');
    store.set({ sessions: current ? [...others, { id: current.id, hostId: current.hostId, kind: 'sftp', status: current.status }] : others });
  }

  function draw() {
    if (!current) return drawPicker();
    const split = localShown();
    if (split && !local) loadLocal();
    render(element, html`
      <div class="files-page">
        <div class="files-panes" data-split="${split}">
          ${split ? localPane() : ''}
          ${remotePane(split)}
        </div>
        ${transfers.size ? html`
          <section class="transfer-queue" aria-label="${tr('传输')}">
            ${[...transfers.entries()].map(([id, t]) => transferRow(id, t))}
          </section>` : ''}
      </div>`);
    fitPaths();
  }

  // A path too long for its bar gives up whole folders from the left, behind an "…" that lists them.
  function fitPaths() {
    for (const bar of $$('.files-path', element)) {
      const more = $('.path-more', bar), items = [...bar.children].filter(li => li !== more), last = items.at(-1);
      const root = more && more.previousElementSibling;   // "/" on the server stays
      for (const li of items) li.hidden = false;
      if (!more || !last) continue;
      more.hidden = true;
      for (const li of items.filter(li => li !== root && li !== last)) {
        if (last.scrollWidth <= last.clientWidth + 1 && bar.scrollWidth <= bar.clientWidth + 1) break;
        li.hidden = true;
        more.hidden = false;
      }
    }
  }
  new ResizeObserver(() => { if (!element.hidden) fitPaths(); }).observe(element);

  const sort = () => sortOf(store.get().preferences.filesSort);   // one order for both panes
  // The column names above a list order it.
  function columns(modes = false) {
    const now = sort();
    const column = (by, label, extra = '') => html`<button class="files-column ${extra}" type="button" data-sort="${by}" aria-pressed="${String(now.by === by)}" data-tip="${now.by !== by ? tr('按{0}排序', label) : now.down ? tr('改为升序') : tr('改为降序')}">${label}${now.by === by ? ico(now.down ? 'chevron-down' : 'chevron-up', 'sm') : ''}${now.by === by ? html`<span class="visually-hidden">${now.down ? tr('降序') : tr('升序')}</span>` : ''}</button>`;
    return html`<div class="files-columns" role="group" aria-label="${tr('排序')}">${column('name', tr('名称'), 'files-column-name')}${modes ? html`<span class="files-column files-column-mode">${tr('权限')}</span>` : ''}${column('size', tr('大小'), 'row-aside')}${column('modified', tr('修改时间'), 'row-aside row-when')}</div>`;
  }
  const more = html`<li class="path-more" hidden><button class="link-button" type="button" data-path-more aria-label="${tr('显示前面的文件夹')}" data-tip="${tr('显示前面的文件夹')}" aria-haspopup="menu">…</button></li>`;

  function localPane() {
    const { path = '', parent = null, crumbs = [], error } = local || {}, files = sortFiles(local?.files || [], sort());
    const loading = !local;
    return html`
      <section class="files-pane" data-side="local" aria-label="${tr('本机文件')}">
        <div class="toolbar files-toolbar">
          <a class="pane-label" href="#" data-local-go="" data-tip="${navigator.platform.startsWith('Win') ? tr('所有磁盘') : tr('根目录')}">${ico('laptop', 'sm')}${tr('本机')}</a>
          <ol class="breadcrumb files-path" aria-label="${tr('本机当前文件夹')}">
            ${more}
            ${crumbs.map((c, i) => i === crumbs.length - 1
              ? html`<li aria-current="page" translate="no">${c.name}</li>`
              : html`<li><a href="#" data-local-go="${c.path}" translate="no">${c.name}</a></li>`)}
          </ol>
          <span class="toolbar-spacer"></span>
          <button class="btn btn-icon btn-sm btn-ghost" type="button" data-local-action="refresh" aria-label="${tr('刷新本机文件')}" data-tip="${tr('刷新')}">${ico('refresh', 'sm')}</button>
          ${path ? html`<button class="btn btn-icon btn-sm btn-ghost" type="button" data-local-action="reveal" aria-label="${tr('在系统文件管理器中打开')}" data-tip="${tr('在系统文件管理器中打开')}">${ico('external', 'sm')}</button>` : ''}
          <button class="btn btn-icon btn-sm btn-ghost" type="button" data-local-action="hide" aria-label="${tr('收起本机栏')}" data-tip="${tr('收起本机栏')}">${ico('close', 'sm')}</button>
        </div>
        <div class="files-body" data-drop="${path ? 'download' : ''}">
          ${loading ? html`<div class="files-state"><span class="spinner"></span>${tr('正在打开…')}</div>`
            : error ? html`<div class="files-state"><p class="field-error">${ico('status-error', 'sm')}${error}</p><button class="btn" type="button" data-local-go="${path}">${tr('返回 {0}', path || tr('磁盘列表'))}</button></div>`
            : html`
              ${files.length && path ? columns() : ''}
              <ul class="list files-list" aria-label="${tr('{0} 中的文件', path || tr('本机'))}">
                ${parent !== null ? html`<li class="row" data-path="${parent}" data-dir="1"><button class="row-button" type="button" data-local-open>${ico('folder', 'sm')}<span class="row-main"><span class="row-title">..</span></span></button></li>` : ''}
                ${files.map(f => html`
                  <li class="row" data-path="${f.path}" data-dir="${f.directory ? 1 : 0}" data-name="${f.name}">
                    ${f.directory
                      ? html`<button class="row-button" type="button" data-local-open data-tip="${tr('打开')} ${f.name}${path ? tr('（拖到右侧上传）') : ''}" ${path ? raw('draggable="true"') : ''}>${localRowBody(f)}</button>`
                      : html`<button class="row-button" type="button" data-local-edit draggable="true" data-tip="${tr('编辑 {0}（拖到右侧上传）', f.name)}">${localRowBody(f)}</button>`}
                    ${path ? html`<div class="quick-actions">
                      <button class="btn btn-icon btn-sm btn-ghost" type="button" data-local-action="upload" aria-label="${tr('上传 {0} 到服务器 {1}', f.name, current.path)}" data-tip="${tr('上传到服务器 {0}', current.path)}">${ico('upload', 'sm')}</button>
                    </div>` : ''}
                  </li>`)}
                ${!files.length ? html`<li class="row"><span class="text-muted files-empty">${tr('空文件夹，把服务器上的文件拖进来即可下载')}</span></li>` : ''}
              </ul>`}
          <div class="drop-hint" hidden>${ico('download', 'lg')}<span>${tr('松开下载到')} <span class="mono drop-target-label">${path}</span></span></div>
        </div>
      </section>`;
  }

  function localRowBody(f) {
    return html`
      <span class="${f.directory ? '' : 'text-muted'}">${ico(f.drive ? 'host' : f.directory ? 'folder' : f.symlink ? 'link' : 'file', 'sm')}</span>
      <span class="row-main"><span class="row-title" translate="no">${f.name}</span></span>
      <span class="row-aside num">${f.directory ? '' : bytes(f.size)}</span>
      <span class="row-aside row-when">${f.drive ? '' : when(f.modified)}</span>`;
  }

  function remotePane(split) {
    const { path = '', status, error } = current, files = sortFiles(current.files || [], sort());
    const segments = path.split('/').filter(Boolean);
    return html`
      <section class="files-pane" data-side="remote" aria-label="${tr('服务器文件')}">
        <div class="toolbar files-toolbar">
          ${split ? '' : html`<button class="btn btn-icon btn-sm btn-ghost" type="button" data-local-action="show" aria-label="${tr('显示本机栏')}" data-tip="${tr('显示本机栏，拖动即可传输')}">${ico('columns', 'sm')}</button>`}
          <button class="btn btn-sm" type="button" data-action="switch" data-tip="${tr('切换主机')}">${ico('host', 'sm')}<span class="truncate">${app.hostLabel(current.hostId)}</span>${ico('chevron-down', 'sm')}</button>
          <button class="btn btn-icon btn-sm btn-ghost" type="button" data-action="disconnect" aria-label="${tr('断开 {0} 的文件连接', app.hostLabel(current.hostId))}" data-tip="${tr('断开连接')}">${ico('power', 'sm')}</button>
          <ol class="breadcrumb files-path" aria-label="${tr('当前目录')}">
            <li><a href="#" data-go="/">/</a></li>
            ${more}
            ${segments.map((segment, i) => i === segments.length - 1
              ? html`<li aria-current="page">${segment}</li>`
              : html`<li><a href="#" data-go="${'/' + segments.slice(0, i + 1).join('/')}">${segment}</a></li>`)}
          </ol>
          <span class="files-busy" role="status" ${current.busy ? '' : raw('hidden')}><span class="spinner"></span>${current.busy || ''}</span>
          <span class="toolbar-spacer"></span>
          <button class="btn btn-icon btn-sm btn-ghost" type="button" data-action="goto" aria-label="${tr('前往路径')}" data-tip="${tr('前往路径')}">${ico('arrow-right', 'sm')}</button>
          <button class="btn btn-icon btn-sm btn-ghost" type="button" data-action="refresh" aria-label="${tr('刷新')}" data-tip="${tr('刷新')}">${ico('refresh', 'sm')}</button>
          <span class="toolbar-line" aria-hidden="true"></span>
          <button class="btn btn-icon btn-sm btn-ghost" type="button" data-action="new" aria-label="${tr('新建文件或文件夹')}" data-tip="${tr('新建')}" aria-haspopup="menu">${ico('plus', 'sm')}</button>
          <span class="toolbar-line" aria-hidden="true"></span>
          <button class="btn btn-icon btn-sm btn-ghost" type="button" data-action="upload-folder" aria-label="${tr('上传文件夹')}" data-tip="${tr('上传文件夹')}">${ico('folder-upload', 'sm')}</button>
          <button class="btn btn-sm btn-primary" type="button" data-action="upload" aria-label="${tr('上传文件')}" data-tip="${tr('上传文件')}">${ico('upload', 'sm')}<span class="btn-text">${tr('上传')}</span></button>
        </div>
        <div class="files-body" id="files-drop" data-drop="upload" aria-busy="${!!current.busy}">
          ${status === 'connecting' ? html`<div class="files-state"><span class="spinner"></span>${tr('正在连接 {0}…', app.hostLabel(current.hostId))}</div>`
            : status === 'failed' ? html`<div class="files-state"><p class="field-error">${ico('status-error', 'sm')}${error}</p><button class="btn" type="button" data-action="reconnect">${tr('重新连接')}</button></div>`
            : status === 'closed' ? html`<div class="files-state"><p class="text-muted">${tr('连接已断开。')}</p><button class="btn" type="button" data-action="reconnect">${tr('重新连接')}</button></div>`
            : html`
              ${files.length ? columns(files.some(f => f.mode !== undefined)) : ''}
              <ul class="list files-list" aria-label="${tr('{0} 中的文件', path)}">
                ${path !== '/' ? html`<li class="row" data-path="${parent(path)}" data-dir="1"><button class="row-button" type="button" data-open>${ico('folder', 'sm')}<span class="row-main"><span class="row-title">..</span></span></button></li>` : ''}
                ${files.map(f => html`
                  <li class="row" data-path="${f.path}" data-dir="${f.directory ? 1 : 0}" data-name="${f.name}">
                    <button class="row-button" type="button" data-open data-tip="${f.directory ? tr('打开') : tr('编辑')} ${f.name}${tr('（拖到文件夹上可移动）')}" draggable="true">
                      <span class="${f.directory ? '' : 'text-muted'}">${ico(f.directory ? 'folder' : f.symlink ? 'link' : 'file', 'sm')}</span>
                      <span class="row-main"><span class="row-title" translate="no">${f.name}</span></span>
                      ${f.mode === undefined ? '' : html`<span class="row-mode num" data-tip="${letters(f.mode)}">${octal(f.mode)}</span>`}
                      <span class="row-aside num">${f.directory ? '' : bytes(f.size)}</span>
                      <span class="row-aside row-when">${when(f.modified)}</span>
                    </button>
                    <div class="quick-actions">
                      <button class="btn btn-icon btn-sm btn-ghost" type="button" data-action="download" aria-label="${tr('下载')} ${f.name}${localTarget() ? tr(' 到本机 {0}', local.path) : ''}" data-tip="${localTarget() ? tr('下载到本机 {0}', local.path) : tr('下载')}">${ico('download', 'sm')}</button>
                      <button class="btn btn-icon btn-sm btn-ghost" type="button" data-action="rename" aria-label="${tr('重命名 {0}', f.name)}" data-tip="${tr('重命名')}">${ico('edit', 'sm')}</button>
                      <button class="btn btn-icon btn-sm btn-ghost btn-danger-ghost" type="button" data-action="delete" aria-label="${tr('删除 {0}', f.name)}" data-tip="${tr('删除')}">${ico('trash', 'sm')}</button>
                    </div>
                  </li>`)}
                ${!files.length ? html`<li class="row"><span class="text-muted files-empty">${tr('空文件夹，把文件拖进来即可上传')}</span></li>` : ''}
              </ul>`}
          <div class="drop-hint" hidden>${ico('upload', 'lg')}<span>${tr('松开上传到')} <span class="mono drop-target-label">${path}</span></span></div>
        </div>
      </section>`;
  }

  function transferRow(id, t) {
    const percent = t.bytesTotal ? Math.min(100, Math.round(t.bytesDone / t.bytesTotal * 100)) : 0;
    const label = t.direction === 'upload' ? tr('上传') : tr('下载');
    const state = {
      started: tr('准备中…'), running: `${percent}% · ${bytes(t.bytesDone)} / ${bytes(t.bytesTotal)}${t.filesTotal > 1 ? tr(' · {0}/{1} 个文件', t.filesDone, t.filesTotal) : ''}`,
      conflict: tr('等待你决定'), done: tr('完成 · {0} 个文件{1}', t.files, (t.skipped ? tr('，跳过 {0} 个', t.skipped) : '') + (t.renamedCount ? tr('，改名 {0} 个', t.renamedCount) : '')), failed: tr('失败：{0}', t.message), cancelled: tr('已取消'),
    }[t.state];
    return html`
      <div class="transfer-row" data-state="${t.state}">
        ${ico(t.direction === 'upload' ? 'upload' : 'download', 'sm')}
        <div class="transfer-main">
          <span class="transfer-title"><span class="truncate">${label} ${t.name || ''}</span>${t.by ? html`<span class="badge badge-outline" data-tip="${tr('{0} 通过 Opsyn 传的文件，你可以取消', t.by)}">${tr('来自')} <span translate="no">${t.by}</span></span>` : ''}</span>
          <span class="text-xs text-muted">${state}</span>
          ${t.state === 'done' ? transferNotes(t).map(note => html`<span class="text-xs text-muted transfer-note" translate="no">${note}</span>`) : ''}
          ${t.state === 'running' ? html`<progress max="100" value="${percent}" aria-label="${tr('{0}进度', label)}"></progress>` : ''}
        </div>
        ${['started', 'running', 'conflict'].includes(t.state)
          ? html`<button class="btn btn-sm btn-ghost" type="button" data-cancel="${id}" ${t.by ? raw('data-delegated="1"') : ''}>${tr('取消')}</button>`
          : html`<button class="btn btn-icon btn-sm btn-ghost" type="button" data-dismiss="${id}" aria-label="${tr('移除')}" data-tip="${tr('移除')}">${ico('close', 'sm')}</button>`}
      </div>`;
  }

  // What did not come along and why, and what has another name now: a few by name, the rest counted.
  function transferNotes(t) {
    const name = path => String(path).split(/[\\/]/).pop(), few = (list, one, all) => list.slice(0, 3).map(one).join(tr('、')) + (all > 3 ? tr(' 等 {0} 个', all) : '');
    return [
      t.left?.length ? tr('没有传输：{0}', few(t.left, s => tr('{0}（{1}）', name(s.path), s.why), t.left.length)) : '',
      t.renamed?.length ? tr('这台电脑不支持原文件名，已改名：{0}', few(t.renamed, r => `${name(r.path)} → ${r.name}`, t.renamedCount)) : '',
      t.ownerChanged?.length ? tr('登录用户无权保留原来的属主或属组：{0}', few(t.ownerChanged, name, t.ownerChangedCount)) : '',
    ].filter(Boolean);
  }

  function drawPicker() {
    const { hosts, preferences } = store.get();
    render(element, html`
      <div class="page">
        <div class="card empty empty-page">
          <span class="empty-icon">${ico('folder', 'lg')}</span>
          <h2 class="empty-title">${tr('浏览服务器文件')}</h2>
          ${hosts.length ? html`

            ${hostLauncher(groupHosts(hosts, preferences.hostOrder, preferences.groupOrder), { attr: 'host', online: id => app.telemetry.online(id) })}`
          : html`<button class="btn btn-primary" type="button" data-add>${ico('plus')}${tr('添加主机')}</button>`}
        </div>
      </div>`);
  }

  const parent = path => path === '/' ? '/' : path.replace(/\/[^/]+\/?$/, '') || '/';
  const join = (dir, name) => (dir.endsWith('/') ? dir : dir + '/') + name;

  // ---- editor --------------------------------------------------------------------------------
  // A text file from either side in a dialog: Ctrl+S saves and keeps it open, 保存 saves and
  // closes. The main process refuses a save when the file changed since it was opened; then the
  // user decides whether to overwrite. Binary / non-UTF-8 / large files are refused up front.
  async function editFile(side, file) {
    const mine = current;
    let opened;
    try { opened = await api.openText(side, side === 'remote' ? mine.id : null, file.path); }
    catch (error) {
      const text = message(error);
      return toast(text, side === 'remote' && !/已失效|no longer valid/.test(text) ? { tone: 'warning', action: tr('下载'), onAction: () => download(file) } : { tone: 'warning' });
    }
    let saved = opened.text, saving = false;
    const where = side === 'remote' ? `${app.hostLabel(mine.hostId)}:${file.path}` : file.path;
    await dialog({
      icon: 'file', title: tr('编辑 {0}', file.name),
      wide: true,
      body: html`
        <div class="editor">
          <div class="editor-meta">
            <span class="mono truncate" translate="no" data-tip="${where}">${where}</span>
            <span class="editor-state" role="status"></span>
            <button class="link-button editor-line" type="button" data-editor="goto" data-tip="${tr('跳到行')} (${keyLabel('Ctrl G')})"></button>
            <button class="btn btn-icon btn-sm btn-ghost" type="button" data-editor="find" aria-label="${tr('查找')}" data-tip="${tr('查找')} (${keyLabel('Ctrl F')})">${ico('search', 'sm')}</button>
            <span class="editor-format">UTF-8${opened.bom ? ' BOM' : ''} · ${opened.eol === '\r\n' ? 'CRLF' : 'LF'}</span>
          </div>
          <div class="editor-find" hidden>
            <div class="input-group">${ico('search', 'sm')}<input class="input" id="editor-query" type="text" placeholder="${tr('在文件中查找…')}" aria-label="${tr('在文件中查找')}" autocomplete="off" spellcheck="false"></div>
            <span class="editor-count" role="status"></span>
            <button class="btn btn-icon btn-sm btn-ghost" type="button" data-editor="prev" aria-label="${tr('上一个')}" data-tip="${tr('上一个 (Shift+Enter)')}">${ico('chevron-up', 'sm')}</button>
            <button class="btn btn-icon btn-sm btn-ghost" type="button" data-editor="next" aria-label="${tr('下一个')}" data-tip="${tr('下一个 (Enter)')}">${ico('chevron-down', 'sm')}</button>
            <button class="btn btn-icon btn-sm btn-ghost" type="button" data-editor="close" aria-label="${tr('关闭查找')}" data-tip="${tr('关闭查找 (Esc)')}">${ico('close', 'sm')}</button>
          </div>
          <label class="visually-hidden" for="editor-text">${tr('{0} 的内容', file.name)}</label>
          <div class="editor-frame">
            <div class="editor-lines" aria-hidden="true"></div>
            <div class="editor-area">
              <div class="editor-mark" aria-hidden="true" hidden><span></span><mark></mark></div>
              <textarea class="editor-text" id="editor-text" spellcheck="false" autocomplete="off" wrap="off" autocapitalize="off"></textarea>
            </div>
          </div>
          <p class="field-help">${keyLabel(tr('Ctrl+S 保存并继续编辑'))}</p>
        </div>`,
      actions: [{ label: tr('关闭'), value: 'cancel' }, { label: tr('保存并关闭'), value: 'save', tone: 'primary' }],
      onOpen: element => {
        const area = $('#editor-text', element), state = $('.editor-state', element), form = $('form', element);
        area.value = opened.text;   // set as a value: an HTML textarea would drop a leading newline
        area.focus();
        area.setSelectionRange(0, 0);
        const tools = editorTools(element, area);
        const dirty = () => area.value !== saved;
        const show = text => { state.textContent = text ?? (dirty() ? tr('未保存') : ''); state.dataset.dirty = String(dirty()); };
        area.addEventListener('input', () => show());
        async function save(force = false) {
          if (saving) return false;
          saving = true;
          show(tr('正在保存…'));
          try {
            await api.saveText(opened.editId, area.value, { force });
            saved = area.value;
            show(tr('已保存'));
            if (side === 'local' && local?.path) loadLocal(local.path); else if (side === 'remote' && current?.status === 'ready') work(tr('正在刷新…'), on => load(on, on.path));
            return true;
          } catch (error) {
            const text = message(error);
            saving = false;
            if (/编辑期间被修改过|changed while you were editing/.test(text)) {
              show(tr('文件已被别处修改'));
              const overwrite = await confirm({ icon: 'status-warning', title: tr('{0} 在你编辑期间被修改过', file.name), text: tr('覆盖会丢掉别处做的修改。不覆盖的话，可以先复制你的内容，关闭后重新打开文件。'), action: tr('仍然覆盖') });
              return overwrite ? save(true) : false;
            }
            show(tr('保存失败'));
            fail(error);
            return false;
          } finally { saving = false; }
        }
        area.addEventListener('keydown', event => {
          if (mod(event) && event.key.toLowerCase() === 's') { event.preventDefault(); save(); }
        });
        element.addEventListener('keydown', event => tools.key(event));
        // 保存并关闭: stay open when the save fails. 关闭 / Esc with changes: ask first.
        form.addEventListener('submit', async event => {
          const value = event.submitter?.value;
          if (value === 'save') { event.preventDefault(); if (await save()) { element.returnValue = 'save'; element.close(); } return; }
          if (value === 'cancel' && dirty()) { event.preventDefault(); if (await discard()) { element.returnValue = 'cancel'; element.close(); } }
        });
        element.addEventListener('cancel', async event => { if (!dirty()) return; event.preventDefault(); if (await discard()) element.close(); });
        const discard = () => confirm({ icon: 'status-warning', title: tr('放弃未保存的修改？'), text: tr('{0} 的修改还没有保存。', file.name), action: tr('放弃修改') });
      },
    });
    api.closeText(opened.editId).catch(() => {});
  }

  // Line numbers beside the text, finding in it, and going to a line. The text stays a plain text
  // field (undo, input methods, screen readers as everywhere); a match is shown by a marked copy of
  // its line lying exactly under it.
  function editorTools(element, area) {
    const lines = $('.editor-lines', element), mark = $('.editor-mark', element), bar = $('.editor-find', element), query = $('#editor-query', element), count = $('.editor-count', element), where = $('.editor-line', element);
    const lineHeight = () => parseFloat(getComputedStyle(area).lineHeight);
    let total = 0, shown = null;   // shown: { line } of the match marked
    const place = () => {
      lines.scrollTop = area.scrollTop;
      if (shown) mark.style.transform = `translate(${-area.scrollLeft}px, ${(shown.line - 1) * lineHeight() - area.scrollTop}px)`;
    };
    const caret = () => { where.textContent = tr('第 {0} 行，共 {1} 行', lineAt(area.value, area.selectionStart), total); };
    function number() {
      const now = area.value.split('\n').length;
      if (now !== total) { total = now; lines.textContent = Array.from({ length: total }, (_, i) => i + 1).join('\n'); }
      place(); caret();
    }
    const unmark = () => { shown = null; mark.hidden = true; };
    // Selects a stretch and brings it into view; marked too, as the selection only shows while the text has the focus.
    function reveal(from, to, marked) {
      const text = area.value, line = lineAt(text, from), height = lineHeight(), start = lineStart(text, line);
      area.setSelectionRange(from, to);
      unmark();
      const top = (line - 1) * height;
      if (top < area.scrollTop + height || top > area.scrollTop + area.clientHeight - 3 * height) area.scrollTop = top - area.clientHeight / 2;
      if (marked) {
        shown = { line };
        mark.hidden = false;
        mark.firstElementChild.textContent = text.slice(start, from);
        mark.lastElementChild.textContent = text.slice(from, to);
        const left = mark.lastElementChild.offsetLeft, right = left + mark.lastElementChild.offsetWidth;
        if (left < area.scrollLeft || right > area.scrollLeft + area.clientWidth - 24) area.scrollLeft = Math.max(0, right - area.clientWidth / 2);
      } else area.scrollLeft = 0;
      place(); caret();
    }
    function find(back = false, from = back ? area.selectionStart : area.selectionEnd) {
      const found = findAll(area.value, query.value), at = matchFrom(found, from, back);
      count.textContent = !query.value ? '' : found.length ? `${at + 1} / ${found.length}` : tr('没有找到');
      if (at < 0) return unmark();
      reveal(found[at], found[at] + query.value.length, true);
    }
    function openFind() {
      const picked = area.value.slice(area.selectionStart, area.selectionEnd);
      if (picked && !picked.includes('\n') && document.activeElement === area) query.value = picked;
      bar.hidden = false;
      query.focus(); query.select();
      if (query.value) find(false, area.selectionStart);
    }
    function closeFind() { bar.hidden = true; unmark(); area.focus(); }
    async function goto() {
      const { value, data } = await dialog({
        icon: 'arrow-right', title: tr('跳到行'),
        body: html`<div class="field"><label class="field-label" for="editor-goto">${tr('行号（1 到 {0}）', total)}</label><input class="input mono" id="editor-goto" name="line" type="number" min="1" max="${total}" value="${lineAt(area.value, area.selectionStart)}" required autocomplete="off" autofocus></div>`,
        actions: [{ label: tr('取消'), value: 'cancel' }, { label: tr('跳转'), value: 'ok', tone: 'primary' }],
        onOpen: el => $('#editor-goto', el).select(),
      });
      area.focus();
      if (value === 'ok') { const at = lineStart(area.value, Number(data.line)); reveal(at, at, false); }
    }
    area.addEventListener('scroll', place, { passive: true });
    area.addEventListener('input', () => { unmark(); number(); });
    for (const type of ['keyup', 'click', 'select']) area.addEventListener(type, caret);
    query.addEventListener('input', () => find(false, area.selectionStart));
    query.addEventListener('keydown', event => {
      if (event.isComposing) return;
      if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); find(event.shiftKey); }
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeFind(); }
    });
    on(element, 'click', '[data-editor]', (_e, button) => ({ find: openFind, close: closeFind, goto, next: () => find(), prev: () => find(true) })[button.dataset.editor]());
    number();
    return {
      key(event) {
        const key = event.key.toLowerCase();
        if (mod(event) && !event.shiftKey && key === 'f') { event.preventDefault(); openFind(); }
        if (mod(event) && !event.shiftKey && key === 'g') { event.preventDefault(); goto(); }
        if (event.key === 'F3' && query.value) { event.preventDefault(); find(event.shiftKey); }
      },
    };
  }

  // ---- connection -----------------------------------------------------------------------
  async function open(hostId, options = {}) {
    if (current?.hostId === hostId && current.status === 'ready' && !options.force) return list(current.path);
    if (current) api.disconnect(current.id).catch(() => {});
    // Another host may be picked before this one is through: what comes back late is not its business.
    const mine = current = { id: uid('f'), hostId, path: '', files: [], status: 'connecting' };
    draw(); publish();
    const credentials = await app.credentials(hostId, options);
    if (mine !== current) return;
    if (!credentials) { current = null; publish(); return draw(); }
    try {
      await api.connectFiles(mine.id, hostId, credentials);
      if (mine !== current) return;
      mine.status = 'ready';
      publish();
      await list('.');
    } catch (error) {
      if (mine !== current) return;
      const text = message(error);
      if (authFailed(text)) return open(hostId, { force: true, reason: tr('登录失败，请检查后重试。') });
      mine.status = 'failed';
      mine.error = text;
      publish(); draw();
    }
  }

  // One operation at a time: shown in the toolbar, the list takes no clicks until it is done. The
  // action gets the connection it was started on (the user may switch hosts before it is over).
  async function work(label, action) {
    if (!current || current.status !== 'ready' || current.busy) return;
    const mine = current;
    mine.busy = label;
    draw();
    try { return await action(mine); }
    catch (error) { if (mine === current) fail(error); }
    finally { mine.busy = ''; if (mine === current && !element.hidden) draw(); }
  }

  async function list(path) {
    return work(tr('正在打开…'), mine => load(mine, path));
  }
  async function load(mine, path) {
    const result = await api.listRemote(mine.id, path);
    mine.path = result.path;
    mine.files = result.files;
  }

  // Local pane. A failed folder keeps its path so "回到上一层" and the breadcrumb still work.
  let localTurn = 0;
  async function loadLocal(path) {
    const turn = ++localTurn;   // a slow folder (a network drive) does not replace the one opened after it
    let next;
    try { next = await api.listLocal(path); }
    catch (error) { next = { ...(local || { crumbs: [] }), files: [], parent: local?.parent ?? null, error: message(error), path: local?.path ?? '' }; }
    if (turn !== localTurn) return;
    local = next;
    if (!element.hidden && current) draw();
  }
  // Where a download lands without asking: the folder open in the local pane (not the drive list).
  const localTarget = () => (localShown() && local?.path && !local.error ? local.path : null);
  async function setLocalShown(shown) {
    await app.setPreferences({ filesLocal: shown });
    if (shown && !local) loadLocal();
    draw();
    $(`[data-local-action="${shown ? 'hide' : 'show'}"]`, element)?.focus();   // keep focus on the toggle's new place
  }

  // ---- actions -----------------------------------------------------------------------------
  async function upload(paths, directory = current?.path) {
    const mine = current;
    if (!mine) return;
    try { await api.upload(mine.id, directory, paths); }
    catch (error) { fail(error); }
    if (mine === current) list(mine.path);
  }

  async function uploadFolder(directory = current?.path) {
    const mine = current;
    if (!mine) return;
    try { await api.uploadFolder(mine.id, directory); } catch (error) { fail(error); }
    if (mine === current) list(mine.path);
  }

  // ask: pick a folder now even when the local pane is open.
  async function download(file, { ask = false, into = ask ? null : localTarget() } = {}) {
    try {
      const result = await api.download(current.id, [file.path], into ?? undefined);
      if (result?.cancelled) return;
      if (into) { if (local?.path === into) loadLocal(into); return; }   // the pane shows it; the queue said "完成"
      if (result?.directory) toast(tr('已下载到 {0}', result.directory), { tone: 'success', action: tr('打开文件夹'), onAction: () => api.showInFolder(result.directory) });
    } catch (error) { fail(error); }
  }

  async function rename(file) {
    const { value, data } = await dialog({
      icon: 'edit', title: tr('重命名 {0}', file.name),
      body: html`<div class="field"><label class="field-label" for="rename-input">${tr('新名称')}</label><input class="input mono" id="rename-input" name="name" value="${file.name}" required pattern="[^\\/]+" autocomplete="off" autofocus></div>`,
      actions: [{ label: tr('取消'), value: 'cancel' }, { label: tr('重命名'), value: 'ok', tone: 'primary' }],
      onOpen: el => { const input = $('#rename-input', el); const dot = file.name.lastIndexOf('.'); input.setSelectionRange(0, dot > 0 && !file.directory ? dot : file.name.length); },
    });
    if (value !== 'ok' || data.name === file.name) return;
    await work(tr('正在重命名…'), async mine => { await api.renameRemote(mine.id, file.path, join(parent(file.path), data.name)); await load(mine, mine.path); });
  }

  // Drag a row onto a folder (or "..") to move it there. Moving never replaces an existing name.
  async function move(from, folder) {
    const name = from.split('/').pop();
    const to = join(folder, name);
    if (to === from || folder === from || folder.startsWith(from + '/')) return;
    await work(tr('正在移动…'), async mine => { await api.renameRemote(mine.id, from, to); toast(tr('已移动 {0} 到 {1}', name, folder)); await load(mine, mine.path); });
  }

  // The keyboard way to move (dragging a row onto a folder does the same).
  async function moveTo(file) {
    const { value, data } = await dialog({
      icon: 'arrow-right', title: tr('移动 {0}', file.name),
      body: html`<div class="field"><label class="field-label" for="move-input">${tr('移到文件夹')}</label><input class="input mono" id="move-input" name="path" value="${current.path}" required pattern="/.*" autocomplete="off" spellcheck="false" autofocus></div>`,
      actions: [{ label: tr('取消'), value: 'cancel' }, { label: tr('移动'), value: 'ok', tone: 'primary' }],
    });
    if (value === 'ok') move(file.path, data.path.trim().replace(/(.)\/+$/, '$1'));
  }

  // Permissions of one entry: ticked, or typed as a number; each follows the other.
  async function permissions(file) {
    const mode = file.mode & 0o777, who = [tr('所有者'), tr('所属组'), tr('其他人')], what = [tr('读'), tr('写'), file.directory ? tr('进入') : tr('执行')];
    const { value, data } = await dialog({
      icon: 'key', title: tr('{0} 的权限', file.name),
      body: html`
        <table class="levels-table mode-table">
          <thead><tr><th scope="col"><span class="visually-hidden">${tr('谁')}</span></th>${what.map(w => html`<th class="level-cell" scope="col">${w}</th>`)}</tr></thead>
          <tbody>${who.map((w, i) => html`<tr><th scope="row">${w}</th>${what.map((x, j) => { const bit = 0o400 >> (i * 3 + j); return html`<td class="level-cell"><input type="checkbox" data-bit="${bit}" aria-label="${w} ${x}" ${mode & bit ? raw('checked') : ''}></td>`; })}</tr>`)}</tbody>
        </table>
        <div class="field"><label class="field-label" for="mode-input">${tr('数字写法')}</label><input class="input mono mode-input" id="mode-input" name="mode" value="${octal(mode)}" required pattern="[0-7]{3}" maxlength="3" inputmode="numeric" autocomplete="off" spellcheck="false" autofocus>
        <p class="field-help">${file.directory ? tr('只改这个文件夹本身，里面的内容不变') : tr('网站文件常用 644，脚本常用 755，私钥用 600')}</p></div>`,
      actions: [{ label: tr('取消'), value: 'cancel' }, { label: tr('修改权限'), value: 'ok', tone: 'primary' }],
      onOpen: el => {
        const input = $('#mode-input', el), boxes = $$('[data-bit]', el);
        input.select();
        input.addEventListener('input', () => { if (/^[0-7]{3}$/.test(input.value)) for (const box of boxes) box.checked = !!(parseInt(input.value, 8) & box.dataset.bit); });
        for (const box of boxes) box.addEventListener('change', () => { input.value = octal(boxes.reduce((sum, b) => sum + (b.checked ? Number(b.dataset.bit) : 0), 0)); });
      },
    });
    const next = parseInt(data?.mode, 8);
    if (value !== 'ok' || next === mode) return;
    await work(tr('正在修改权限…'), async mine => { await api.setRemoteMode(mine.id, file.path, next); await load(mine, mine.path); toast(tr('{0} 的权限已改为 {1}', file.name, octal(next)), { tone: 'success' }); });
  }

  async function remove(file) {
    if (!file.directory && !(await confirm({ title: tr('删除 {0}？', file.name), text: tr('{0}\n删除后无法恢复。', file.path), action: tr('删除文件') }))) return;
    await work(tr('正在删除…'), async mine => {
      const result = await api.removeRemote(mine.id, file.path, file.directory);
      if (!result?.cancelled) toast(tr('已删除 {0}', file.name));
      await load(mine, mine.path);
    });
  }

  async function mkdir(directory = current.path) {
    const { value, data } = await dialog({
      icon: 'folder-plus', title: tr('新建文件夹'),
      body: html`<div class="field"><label class="field-label" for="mkdir-input">${tr('名称')}</label><input class="input mono" id="mkdir-input" name="name" required pattern="[^\\/]+" autocomplete="off" autofocus></div>`,
      actions: [{ label: tr('取消'), value: 'cancel' }, { label: tr('新建'), value: 'ok', tone: 'primary' }],
    });
    if (value !== 'ok') return;
    await work(tr('正在新建…'), async mine => { await api.mkdirRemote(mine.id, join(directory, data.name)); await load(mine, mine.path); });
  }

  async function createFile(directory = current.path) {
    const { value, data } = await dialog({
      icon: 'file', title: tr('新建文件'),
      body: html`<div class="field"><label class="field-label" for="touch-input">${tr('文件名')}</label><input class="input mono" id="touch-input" name="name" required pattern="[^\\/]+" placeholder="${tr('例如 notes.txt…')}" autocomplete="off" spellcheck="false" autofocus></div>`,
      actions: [{ label: tr('取消'), value: 'cancel' }, { label: tr('新建文件'), value: 'ok', tone: 'primary' }],
    });
    if (value !== 'ok') return;
    await work(tr('正在新建…'), async mine => { await api.createRemote(mine.id, join(directory, data.name)); await load(mine, mine.path); });
  }

  function disconnect() {
    if (!current) return;
    api.disconnect(current.id).catch(() => {});
    toast(tr('已断开 {0} 的文件连接', app.hostLabel(current.hostId)));
    current = null;
    publish();
    draw();
  }

  async function goto() {
    const { value, data } = await dialog({
      icon: 'folder', title: tr('前往路径'),
      body: html`<div class="field"><label class="field-label" for="goto-input">${tr('绝对路径')}</label><input class="input mono" id="goto-input" name="path" value="${current.path}" required pattern="/.*" autocomplete="off" autofocus></div>`,
      actions: [{ label: tr('取消'), value: 'cancel' }, { label: tr('前往'), value: 'ok', tone: 'primary' }],
    });
    if (value === 'ok') list(data.path.trim());
  }

  async function resolveConflict(event) {
    const { value, data } = await dialog({
      icon: 'status-warning', tone: 'warning', title: tr('{0} 已存在', event.name),
      body: html`
        <p>${event.conflictType === 'directory' ? tr('目标位置已经有同名文件夹。') : tr('目标位置已经有同名文件。')}</p>
        ${event.existing && event.incoming ? html`<p class="text-muted text-xs">${tr('现有：{0} · {1}', bytes(event.existing.size), when(event.existing.modified))}<br>${tr('新的：{0} · {1}', bytes(event.incoming.size), when(event.incoming.modified))}</p>` : ''}
        <label class="check"><input type="checkbox" name="all">${tr('后续冲突都这样处理')}</label>`,
      actions: [
        { label: tr('取消传输'), value: 'cancel' },
        { label: tr('跳过'), value: 'skip' },
        { label: tr('保留两者'), value: 'rename' },
        { label: event.conflictType === 'directory' ? tr('合并') : tr('覆盖'), value: 'overwrite', tone: 'primary' },
      ],
    });
    api.answerConflict(event.conflictId, value === 'cancel' ? 'cancel' : { policy: value, applyToAll: !!data.all });
  }

  // ---- events -------------------------------------------------------------------------------
  // Local pane: open folders, show / hide, upload with the keyboard (dragging does the same).
  on(element, 'click', '[data-local-go]', (event, link) => { event.preventDefault(); loadLocal(link.dataset.localGo); });
  on(element, 'click', '[data-local-open]', (_e, button) => loadLocal(button.closest('[data-path]').dataset.path));
  on(element, 'click', '[data-local-edit]', (_e, button) => { const row = button.closest('[data-path]'); editFile('local', { path: row.dataset.path, name: row.dataset.name }); });
  on(element, 'click', '[data-local-action]', (_e, button) => {
    const action = button.dataset.localAction;
    if (action === 'show') return setLocalShown(true);
    if (action === 'hide') return setLocalShown(false);
    if (action === 'refresh') return loadLocal(local?.path ?? undefined);
    if (action === 'reveal') return api.showInFolder(local.path);
    if (action === 'upload') return upload([button.closest('[data-path]').dataset.path]);
  });

  const fileOf = target => {
    const row = target.closest('[data-path]');
    if (!row) return null;
    const known = row.closest('[data-side="remote"]') && current?.files.find(f => f.path === row.dataset.path);
    return { path: row.dataset.path, name: row.dataset.name || '..', directory: row.dataset.dir === '1', mode: known?.mode, symlink: known?.symlink };
  };
  on(element, 'click', '[data-sort]', async (_e, button) => {
    const by = button.dataset.sort, side = button.closest('[data-side]').dataset.side;
    await app.setPreferences({ filesSort: nextSort(sort(), by) });
    draw();
    $(`[data-side="${side}"] [data-sort="${by}"]`, element)?.focus();
  });
  on(element, 'click', '[data-path-more]', (_e, button) => menu(button, [...button.closest('.files-path').children].filter(li => li.hidden && li.querySelector('a')).map(li => {
    const link = li.querySelector('a');
    return { label: link.textContent, icon: 'folder', run: () => (link.dataset.go !== undefined ? list(link.dataset.go) : loadLocal(link.dataset.localGo)) };
  })));
  on(element, 'click', '[data-host]', (_e, button) => open(button.dataset.host));
  on(element, 'click', '[data-add]', () => app.navigate('hosts', { add: true }));
  on(element, 'click', '[data-go]', (event, link) => { event.preventDefault(); list(link.dataset.go); });
  on(element, 'click', '[data-open]', (_e, button) => { const file = fileOf(button); if (file.directory) list(file.path); else editFile('remote', file); });
  on(element, 'click', '[data-cancel]', (_e, button) => (button.dataset.delegated ? api.delegateCancelTransfer(button.dataset.cancel) : api.cancelTransfer(button.dataset.cancel)).catch(fail));
  on(element, 'click', '[data-dismiss]', (_e, button) => { transfers.delete(button.dataset.dismiss); draw(); });
  on(element, 'click', '[data-action]', (_e, button) => {
    const action = button.dataset.action;
    const file = fileOf(button);
    if (action === 'refresh') return list(current.path);
    if (action === 'upload') return upload();
    if (action === 'upload-folder') return uploadFolder();
    if (action === 'mkdir') return mkdir();
    if (action === 'new') return menu(button, [
      { label: tr('新建文件…'), icon: 'file', run: () => createFile() },
      { label: tr('新建文件夹…'), icon: 'folder-plus', run: () => mkdir() },
    ]);
    if (action === 'disconnect') return disconnect();
    if (action === 'goto') return goto();
    if (action === 'reconnect') return open(current.hostId, { force: false });
    if (action === 'download') return download(file);
    if (action === 'rename') return rename(file);
    if (action === 'delete') return remove(file);
    if (action === 'switch') {
      const { hosts, preferences } = store.get();
      return menu(button, sectionItems(groupHosts(hosts, preferences.hostOrder, preferences.groupOrder), h => ({ label: h.name, icon: 'host', run: () => open(h.id) })));
    }
  });

  // Right-click: everything you can do with a file, or with the folder you are in.
  const copy = (text, note) => api.writeClipboard(text).then(() => toast(note)).catch(fail);
  element.addEventListener('contextmenu', event => {
    if (event.target.closest('[data-side="local"] .files-body')) return localMenu(event);
    if (!current || current.status !== 'ready' || current.busy || !event.target.closest('.files-body')) return;
    const row = event.target.closest('[data-path]');
    const file = row && row.dataset.name ? fileOf(row) : null;
    if (file) {
      return contextMenu(event, [
        ...(file.directory ? [] : [{ label: tr('编辑…'), icon: 'edit', run: () => editFile('remote', file) }]),
        file.directory
          ? { label: tr('打开'), icon: 'folder', run: () => list(file.path) }
          : localTarget() ? { label: tr('下载到本机当前文件夹'), icon: 'download', run: () => download(file) } : { label: tr('下载…'), icon: 'download', run: () => download(file) },
        ...(!file.directory && localTarget() ? [{ label: tr('下载到…'), icon: 'download', run: () => download(file, { ask: true }) }] : []),
        ...(file.directory ? [
          ...(localTarget() ? [{ label: tr('下载文件夹到本机当前文件夹'), icon: 'download', run: () => download(file) }] : []),
          { label: tr('下载文件夹到…'), icon: 'download', run: () => download(file, { ask: true }) },
          { label: tr('上传文件到这里…'), icon: 'upload', run: () => upload(undefined, file.path) },
          { label: tr('上传文件夹到这里…'), icon: 'folder-upload', run: () => uploadFolder(file.path) },
          { label: tr('在这里新建文件…'), icon: 'file', run: () => createFile(file.path) },
          { label: tr('在这里新建文件夹…'), icon: 'folder-plus', run: () => mkdir(file.path) },
        ] : []),
        'separator',
        { label: tr('重命名…'), icon: 'edit', run: () => rename(file) },
        { label: tr('移动到…'), icon: 'arrow-right', run: () => moveTo(file) },
        ...(file.mode === undefined || file.symlink ? [] : [{ label: tr('权限…'), icon: 'key', hint: octal(file.mode), run: () => permissions(file) }]),
        { label: tr('复制路径'), icon: 'copy', run: () => copy(file.path, tr('已复制路径')) },
        { label: tr('复制名称'), icon: 'copy', run: () => copy(file.name, tr('已复制名称')) },
        'separator',
        { label: file.directory ? tr('删除文件夹…') : tr('删除…'), icon: 'trash', danger: true, run: () => remove(file) },
      ], row.querySelector('[data-open]'));
    }
    contextMenu(event, [
      { label: tr('上传文件…'), icon: 'upload', run: () => upload() },
      { label: tr('上传文件夹…'), icon: 'folder-upload', run: () => uploadFolder() },
      { label: tr('新建文件…'), icon: 'file', run: () => createFile() },
      { label: tr('新建文件夹…'), icon: 'folder-plus', run: () => mkdir() },
      'separator',
      { label: tr('刷新'), icon: 'refresh', run: () => list(current.path) },
      { label: tr('复制当前路径'), icon: 'copy', run: () => copy(current.path, tr('已复制路径')) },
      { label: tr('前往路径…'), icon: 'arrow-right', run: goto },
    ]);
  });

  // Right-click in the local pane: send to the server, or look at it in the system file manager.
  function localMenu(event) {
    if (!local?.path) return;   // the drive list has nothing to do
    const row = event.target.closest('[data-path]');
    const file = row?.dataset.name ? { path: row.dataset.path, name: row.dataset.name, directory: row.dataset.dir === '1' } : null;
    const ready = current?.status === 'ready';
    if (file) {
      return contextMenu(event, [
        ...(file.directory ? [{ label: tr('打开'), icon: 'folder', run: () => loadLocal(file.path) }] : [{ label: tr('编辑…'), icon: 'edit', run: () => editFile('local', file) }]),
        ...(ready ? [{ label: tr('上传到服务器 {0}', current.path), icon: 'upload', run: () => upload([file.path]) }] : []),
        'separator',
        { label: tr('复制路径'), icon: 'copy', run: () => copy(file.path, tr('已复制路径')) },
        ...(file.directory ? [{ label: tr('在系统文件管理器中打开'), icon: 'external', run: () => api.showInFolder(file.path) }] : []),
      ], row.querySelector('[data-local-open], [data-local-edit]'));
    }
    contextMenu(event, [
      { label: tr('刷新'), icon: 'refresh', run: () => loadLocal(local.path) },
      { label: tr('复制当前路径'), icon: 'copy', run: () => copy(local.path, tr('已复制路径')) },
      { label: tr('在系统文件管理器中打开'), icon: 'external', run: () => api.showInFolder(local.path) },
    ]);
  }

  // Dragging rows. Server row → server folder: move. Local row → server: upload.
  // Server row → local pane: download. Files from the system → server: upload.
  const MOVE = 'application/x-opsyn-path';
  let drag = null;   // { side: 'local' | 'remote', path }
  element.addEventListener('dragstart', event => {
    const row = event.target.closest?.('.files-list [data-name]');
    const side = row?.closest('[data-side]')?.dataset.side;
    if (!row || (side === 'remote' && current?.busy) || (side === 'local' && !local?.path)) return;
    drag = { side, path: row.dataset.path };
    event.dataTransfer.setData(MOVE, drag.path);
    event.dataTransfer.effectAllowed = 'copyMove';
    row.classList.add('dragging');
  });
  const clearTarget = () => { for (const row of $$('.drop-target', element)) row.classList.remove('drop-target'); };
  const hideHints = () => { for (const hint of $$('.drop-hint', element)) hint.hidden = true; };
  element.addEventListener('dragend', () => { drag = null; for (const row of $$('.dragging', element)) row.classList.remove('dragging'); clearTarget(); hideHints(); });

  // What a drop at this point would do: { kind, body, folder } or null (not allowed here).
  function dropAt(event) {
    const body = event.target.closest?.('.files-body[data-drop]');
    const side = body?.closest('[data-side]')?.dataset.side;
    if (!side) return null;
    const folderRow = up => event.target.closest?.(`.files-list [data-dir="1"]${up ? '' : '[data-name]'}`) || null;
    if (side === 'remote') {
      if (current?.status !== 'ready' || current.busy) return null;
      if (drag?.side === 'remote') {   // a move: only onto another folder ("..": up one level), never into itself
        const folder = folderRow(true);
        return folder && folder.dataset.path !== drag.path && !folder.dataset.path.startsWith(drag.path + '/') ? { kind: 'move', body, folder } : null;
      }
      if (drag?.side === 'local' || event.dataTransfer?.types.includes('Files')) return { kind: 'upload', body, folder: folderRow(false) };
      return null;
    }
    if (drag?.side === 'remote' && local?.path && !local.error) return { kind: 'download', body, folder: folderRow(false) };
    return null;
  }

  element.addEventListener('dragover', event => {
    const target = dropAt(event);
    if (!target) { clearTarget(); hideHints(); return; }
    event.preventDefault();
    event.dataTransfer.dropEffect = target.kind === 'move' ? 'move' : 'copy';
    if (target.folder?.classList.contains('drop-target')) return;
    clearTarget();
    target.folder?.classList.add('drop-target');
    if (target.kind === 'move') return;
    for (const hint of $$('.drop-hint', element)) hint.hidden = !target.body.contains(hint);
    const hint = $('.drop-hint', target.body);
    if (!hint) return;
    hint.dataset.mode = target.folder ? 'folder' : 'here';   // over a folder: a small label, so the row stays visible
    $('.drop-target-label', hint).textContent = target.folder ? target.folder.dataset.path : target.kind === 'upload' ? current.path : local.path;
  });
  element.addEventListener('dragleave', event => { if (!element.contains(event.relatedTarget)) { clearTarget(); hideHints(); } });
  element.addEventListener('drop', event => {
    event.preventDefault();
    const target = dropAt(event), from = drag;
    drag = null;
    clearTarget();
    hideHints();
    if (!target) return;
    if (target.kind === 'move') return move(from.path, target.folder.dataset.path);
    if (target.kind === 'download') return download({ path: from.path }, { into: target.folder ? target.folder.dataset.path : local.path });
    const into = target.folder ? target.folder.dataset.path : current.path;
    if (from?.side === 'local') return upload([from.path], into);
    const paths = [...(event.dataTransfer?.files || [])].map(file => api.pathForFile(file)).filter(Boolean);
    if (paths.length) upload(paths, into);
  });

  app.on('transfer', event => {
    // One begun on a host since left still says how it ended (it would stay "running" for good).
    if (event.id !== current?.id && !transfers.has(event.transferId)) return;
    const entry = { ...(transfers.get(event.transferId) || {}), ...event };
    transfers.set(event.transferId, entry);
    if (event.state === 'conflict') resolveConflict(event);
    if (event.state === 'done' && !event.left?.length && !event.renamedCount && !event.ownerChangedCount) setTimeout(() => { if (transfers.get(event.transferId)?.state === 'done') { transfers.delete(event.transferId); if (!element.hidden) draw(); } }, 6000);
    if (!element.hidden) draw();
  });
  // Files another agent moves on this host (MCP): same queue, marked with who asked.
  app.on('delegate-transfer', event => {
    if (event.hostId !== current?.hostId) return;
    const before = transfers.get(event.transferId)?.state;
    transfers.set(event.transferId, { ...(transfers.get(event.transferId) || {}), ...event });
    if (event.direction === 'upload' && event.state === 'done' && before !== 'done' && current.status === 'ready') list(current.path);   // show what arrived
    if (event.state === 'done' && !event.left?.length && !event.renamedCount && !event.ownerChangedCount) setTimeout(() => { if (transfers.get(event.transferId)?.state === 'done') { transfers.delete(event.transferId); if (!element.hidden) draw(); } }, 6000);
    if (!element.hidden) draw();
  });
  app.on('status', event => {
    if (event.id !== current?.id || event.status !== 'closed') return;
    current.status = 'closed';
    publish();
    if (!element.hidden) draw();
  });

  return {
    show(params) {
      if (params?.hostId) open(params.hostId);
      else draw();
    },
  };
}

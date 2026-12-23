// Hosts: grouped cards or list, quick actions, add/edit, ~/.ssh/config import.
import { tr } from './i18n.mjs';
import { api, html, raw, ico, render, $, $$, on, dialog, confirm, toast, fail, menu, contextMenu, selectable, bytes, sectionItems } from './ui.js';
import { view } from './telemetry.js';
import { orderHosts, moveHost, groupHosts, moveGroup, renameInOrder, UNGROUPED } from './host-order.mjs';

// The "all hosts" tab: a marker no group name can be (names are trimmed). UNGROUPED is data shared with
// the main process; both are shown translated.
const ALL = ' all';
const groupName = name => (name === UNGROUPED ? tr('未分组') : name);
import { guideFacts, guideSteps, welcome, strip, openHelp } from './guide.js';
import { openForwards, forwardsOn } from './forwards.js';
import { exportConfig, importConfig as importConfigFile } from './transfer.js';

const OS_LABEL = host => host.operatingSystem?.name || '';

export function createHostsPage(element, app) {
  const { store } = app;
  let group = ALL;
  let shownOnline = new Set();   // hosts drawn as online in the last render
  let facts = null;              // model configured / asked in a terminal: read when the page shows

  function connectedIds() {
    return new Set(store.get().hosts.map(h => h.id).filter(id => app.telemetry.online(id)));
  }

  // [name, count] per group, in the order every host picker uses (ungrouped last).
  function groups(hosts) {
    return groupHosts(hosts, [], store.get().preferences.groupOrder).map(s => [s.name ?? UNGROUPED, s.hosts.length]);
  }

  function visible(hosts) {
    const q = (store.get().hostQuery || '').trim().toLowerCase();   // typed in the top search box
    return orderHosts(hosts, store.get().preferences.hostOrder)
      .filter(h => group === ALL || (h.group || UNGROUPED) === group)
      .filter(h => !q || [h.name, h.address, h.username, h.group, h.tags].join(' ').toLowerCase().includes(q));
  }

  // Hardware facts learned on a previous connection, shown while a host is offline.
  function specs(host) {
    const s = host.specifications || {};
    const parts = [
      s.cpuCount ? tr('{0} 核', s.cpuCount) : '',
      s.memoryTotal ? tr('{0} 内存', bytes(s.memoryTotal)) : '',
      s.rootTotal ? tr('{0} 磁盘', bytes(s.rootTotal)) : '',
    ].filter(Boolean);
    return parts;
  }

  // Every action is one click: the three ways to work with a host, then three tools.
  function actions(host) {
    return html`
      <div class="host-actions" role="group" aria-label="${tr('{0} 的操作', host.name)}">
        <button class="host-action" type="button" data-action="terminal" aria-label="${tr('打开 {0} 的终端', host.name)}" data-tip="${tr('终端')}">${ico('terminal', 'sm')}</button>
        <button class="host-action" type="button" data-action="files" aria-label="${tr('浏览 {0} 的文件', host.name)}" data-tip="${tr('文件')}">${ico('folder', 'sm')}</button>
        <button class="host-action" type="button" data-action="assistant" aria-label="${tr('把 {0} 交给助手', host.name)}" data-tip="${tr('助手')}">${ico('assistant', 'sm')}</button>
      </div>
      <div class="host-tools">
        <button class="btn btn-icon btn-sm btn-ghost" type="button" data-action="forwards" aria-label="${tr('{0} 的端口转发', host.name)}" data-tip="${tr('端口转发')}">${ico('forward', 'sm')}</button>
        <button class="btn btn-icon btn-sm btn-ghost" type="button" data-action="edit" aria-label="${tr('编辑 {0}', host.name)}" data-tip="${tr('编辑')}">${ico('edit', 'sm')}</button>
        <button class="btn btn-icon btn-sm btn-ghost" type="button" data-action="copy" aria-label="${tr('复制 {0} 的地址', host.name)}" data-tip="${tr('复制地址')}">${ico('copy', 'sm')}</button>
        <button class="btn btn-icon btn-sm btn-ghost btn-danger-ghost" type="button" data-action="delete" aria-label="${tr('删除 {0}', host.name)}" data-tip="${tr('删除主机')}">${ico('trash', 'sm')}</button>
      </div>`;
  }

  // Live hosts can be switched off from the card: this closes the host's terminals.
  function disconnect(host) {
    const count = (store.get().sessions || []).filter(t => t.kind === 'terminal' && t.hostId === host.id).length;
    const label = count > 1 ? tr('关闭 {0} 个终端', count) : tr('关闭终端');
    return html`<button class="live-off" type="button" data-action="disconnect" aria-label="${label}（${host.name}）" data-tip="${label}">${ico('power', 'sm')}</button>`;
  }
  const targetOf = host => `${host.username}@${host.address}${host.port !== 22 ? ':' + host.port : ''}`;
  // Jump hosts in connection order (outermost first), up to 4 levels.
  function jumps(host) {
    const { hosts } = store.get(), chain = [];
    let id = host.jumpHostId;
    while (id && chain.length < 5 && !chain.some(h => h.id === id)) {
      const next = hosts.find(h => h.id === id);
      if (!next) break;
      chain.unshift(next); id = next.jumpHostId;
    }
    return chain;
  }
  function via(host) {
    const chain = jumps(host);
    if (!chain.length) return '';
    const names = chain.map(h => h.name);
    return html`<span class="via-chip" data-tip="${[tr('本机'), ...names, host.name].join(' → ')}">${ico('jump', 'sm')}<span class="truncate">${names.join(' › ')}</span></span>`;
  }
  // Port forwards that are on: how many, and one click to them.
  function forwarding(host) {
    const count = forwardsOn(store.get(), host.id);
    return count ? html`<button class="via-chip forward-chip" type="button" data-action="forwards" aria-label="${tr('{0} 个端口转发已开启', count)}" data-tip="${tr('{0} 个端口转发已开启', count)}">${ico('forward', 'sm')}<span class="num">${count}</span></button>` : '';
  }
  // A small tile with the system's initial; lit when the host is online.
  function glyph(host) {
    const os = OS_LABEL(host);
    return html`<span class="host-glyph" data-light="${host.id}" aria-hidden="true">${os ? os.trim()[0].toUpperCase() : ico('host', 'sm')}</span>`;
  }

  // 谨慎 / 严格 hosts carry a tag; 标准 (the default) shows nothing.
  const LEVEL_TAG = { careful: [tr('谨慎'), 'badge-warning'], strict: [tr('严格'), 'badge-danger'] };
  function levelTag(host) {
    const tag = LEVEL_TAG[host.securityLevel];
    return tag ? html`<span class="badge ${tag[1]} level-tag" data-tip="${tr('安全级别：{0}（设置 → 安全级别）', tag[0])}">${tag[0]}</span>` : '';
  }

  // A terminal on its way (one click on the card): the status light turns while it connects.
  const connecting = (host, online) => !online && (store.get().sessions || []).some(s => s.kind === 'terminal' && s.hostId === host.id && s.status === 'connecting');

  function card(host, online) {
    const target = targetOf(host);
    const facts = specs(host);
    const telemetry = app.telemetry;
    return html`
      <article class="host-card" data-host="${host.id}" data-online="${online}" data-connecting="${connecting(host, online)}" aria-busy="${connecting(host, online)}" draggable="true" style="view-transition-name: host-${host.id}">
        <header class="host-card-head">
          <span class="host-pulse" data-light="${host.id}" aria-hidden="true"></span>
          <div class="host-card-main">
            <h3 class="host-card-title"><a class="card-link truncate" href="#terminal" data-action="connect" data-tip="${tr('单击连接，双击打开终端')}" draggable="false">${host.name}</a>${levelTag(host)}</h3>
            <p class="host-card-target"><span class="mono truncate" translate="no">${target}</span>${via(host)}${forwarding(host)}</p>
          </div>
          ${OS_LABEL(host) ? html`<span class="host-os truncate" data-tip="${OS_LABEL(host)}">${OS_LABEL(host).replace(/ LTS$/, '')}</span>` : ''}
        </header>
        ${online
          ? html`<div class="host-live"><div class="host-telemetry" data-telemetry="${host.id}" data-variant="card">${view('card', telemetry.get(host.id), telemetry.history(host.id))}</div>${disconnect(host)}</div>`
          : facts.length ? html`<div class="host-idle" data-tip="${tr('打开终端后显示实时状态')}"><span class="host-facts">${facts.map(f => html`<span>${f}</span>`)}</span></div>` : ''}
        <footer class="host-card-foot">
          ${actions(host)}
        </footer>
      </article>`;
  }

  function row(host, online) {
    const facts = specs(host);
    return html`
      <li class="host-line" data-host="${host.id}" data-online="${online}" data-connecting="${connecting(host, online)}" aria-busy="${connecting(host, online)}" draggable="true" style="view-transition-name: host-${host.id}">
        ${glyph(host)}
        <div class="host-line-main">
          <span class="host-line-head"><a class="host-line-name card-link truncate" href="#terminal" data-action="connect" draggable="false" data-tip="${tr('单击连接，双击打开终端')}">${host.name}</a>${levelTag(host)}</span>
          <span class="host-line-target"><span class="mono truncate" translate="no">${targetOf(host)}</span>${via(host)}${forwarding(host)}</span>
        </div>
        ${online
          ? html`<div class="host-line-live"><div class="host-line-signal" data-telemetry="${host.id}" data-variant="line">${view('line', app.telemetry.get(host.id), app.telemetry.history(host.id))}</div>${disconnect(host)}</div>`
          : html`<div class="host-line-signal host-line-facts">${facts.map(f => html`<span>${f}</span>`)}</div>`}
        <div class="host-line-actions">${actions(host)}</div>
      </li>`;
  }

  // With "全部" selected and several groups, cards and lines are sectioned by group; dragging a
  // host into another section (or onto a group tab) moves it to that group.
  function hostsView(list, connected, view) {
    const item = h => (view === 'list' ? row(h, connected.has(h.id)) : card(h, connected.has(h.id)));
    const wrap = items => (view === 'list' ? html`<ul class="host-lines">${items}</ul>` : html`<div class="host-grid">${items}</div>`);
    const { preferences } = store.get();
    const sections = group === ALL ? groupHosts(list, preferences.hostOrder, preferences.groupOrder) : [];
    if (sections.length < 2) return wrap(list.map(item));
    return html`<div class="host-sections">${sections.map(s => html`
      <section class="host-section" data-section="${s.name}">
        <h3 class="host-section-title">${groupName(s.name)}<span class="count">${s.hosts.length}</span></h3>
        ${wrap(s.hosts.map(item))}
      </section>`)}</div>`;
  }

  function draw() {
    const { hosts, preferences } = store.get();
    const view = preferences.hostView || 'grid';
    const steps = guideSteps(store.get(), facts);
    if (!hosts.length) { render(element, welcome(steps, hosts)); return; }
    const guideLeft = facts && !preferences.guideDone && steps.some(s => !s.done);
    if (facts && !preferences.guideDone && !guideLeft) app.setPreferences({ guideDone: true });   // all three done: never again
    const connected = connectedIds();
    shownOnline = connected;
    const groupList = groups(hosts);
    if (group !== ALL && !groupList.some(([name]) => name === group)) group = ALL;
    const list = visible(hosts);
    render(element, html`
      <div class="page">
        <div class="page-header">
          <h2 class="page-title">${tr('主机')}<span class="count">${tr('{0} 台', hosts.length)}</span>${connected.size ? html`<span class="online-count"><span class="dot" data-light="*"></span>${tr('{0} 台在线', connected.size)}</span>` : ''}</h2>
          <div class="segmented" role="radiogroup" aria-label="${tr('显示方式')}" id="host-view">
            <button type="button" role="radio" data-view="grid" aria-checked="${view === 'grid'}" aria-label="${tr('卡片')}" data-tip="${tr('卡片')}">${ico('view-grid', 'sm')}</button>
            <button type="button" role="radio" data-view="list" aria-checked="${view === 'list'}" aria-label="${tr('列表')}" data-tip="${tr('列表')}">${ico('view-list', 'sm')}</button>
          </div>
          <button class="btn btn-icon" type="button" data-action="transfer" aria-label="${tr('导入、导出')}" data-tip="${tr('导入主机，或导入、导出配置')}" aria-haspopup="menu">${ico('import', 'sm')}</button>
          <button class="btn btn-primary btn-icon btn-round" type="button" data-action="add" aria-label="${tr('添加主机')}" data-tip="${tr('添加主机')}">${ico('plus')}</button>
        </div>
        ${guideLeft ? strip(steps, hosts) : ''}
        ${groupList.length > 1 || groupList[0]?.[0] !== UNGROUPED ? html`
          <div class="host-groups-bar">
            <div class="tabs" role="tablist" aria-label="${tr('主机分组')}" id="host-groups">
              <button class="tab" type="button" role="tab" data-group="${ALL}" aria-selected="${group === ALL}">${tr('全部')}<span class="count">${hosts.length}</span></button>
              ${groupList.map(([name, count]) => html`<button class="tab" type="button" role="tab" data-group="${name}" aria-selected="${group === name}" ${name === UNGROUPED ? '' : html`draggable="true" data-tip="${tr('拖动调整分组顺序；把主机拖到这里即移入该分组')}"`}>${groupName(name)}<span class="count">${count}</span></button>`)}
            </div>
            ${group !== ALL && group !== UNGROUPED ? html`<button class="btn btn-sm btn-ghost" type="button" data-action="group-menu" data-tip="${tr('重命名或解散分组“{0}”', group)}">${ico('more', 'sm')}${tr('管理分组')}</button>` : ''}
          </div>` : ''}
        ${!list.length ? html`<p class="text-muted empty-inline">${tr('没有匹配“{0}”的主机', store.get().hostQuery || '')}</p>`
          : view === 'list' ? html`<div class="host-list">${hostsView(list, connected, 'list')}</div>`
          : hostsView(list, connected, 'grid')}
      </div>`);
    const tabs = $('#host-groups', element);
    if (tabs) selectable(tabs, '[role="tab"]', 'aria-selected', tab => { group = tab.dataset.group; draw(); $(`[data-group="${CSS.escape(group)}"]`, element)?.focus(); });
    selectable($('#host-view', element), '[role="radio"]', 'aria-checked', button => app.setPreferences({ hostView: button.dataset.view }));
  }

  // ---- add / edit ---------------------------------------------------------------------
  async function edit(host, draftValues) {
    const { hosts } = store.get();
    // A host can't jump through itself or through a host that already routes through it,
    // and a route has at most 4 jump hosts.
    const jumpCandidates = hosts.filter(h => h.id !== host?.id && !jumps(h).some(j => j.id === host?.id) && jumps(h).length < 4);
    const routeNames = id => { const jump = hosts.find(h => h.id === id); return jump ? [...jumps(jump), jump].map(h => h.name) : []; };
    const groupNames = [...new Set(hosts.map(h => h.group).filter(g => g && g !== UNGROUPED))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
    const currentGroup = (host?.group || draftValues?.group || '') === UNGROUPED ? '' : (draftValues?.group ?? host?.group ?? '');
    const jumpLabel = id => {
      const jump = hosts.find(h => h.id === id);
      return jump
        ? html`${ico('jump', 'sm')}<span class="picker-label">${jump.name}</span><span class="picker-meta mono truncate">${jump.address}</span>${ico('chevron-down', 'sm')}`
        : html`${ico('arrow-right', 'sm')}<span class="picker-label">${tr('直接连接')}</span><span class="picker-meta"></span>${ico('chevron-down', 'sm')}`;
    };
    // 本机 › bastion › gateway › this host — shown once there is at least one jump.
    const targetName = () => document.querySelector('#h-name')?.value.trim() || document.querySelector('#h-address')?.value.trim() || host?.name || tr('这台主机');
    const routeLine = id => {
      const names = routeNames(id);
      if (!names.length) return '';
      return html`<span>${tr('本机')}</span>${names.map(n => html`${ico('chevron-right', 'sm')}<span>${n}</span>`)}${ico('chevron-right', 'sm')}<span class="route-target">${targetName()}</span>`;
    };
    const v = { ...(host || {}), ...(draftValues || {}) };
    const auth = ['key', 'agent'].includes(v.auth) ? v.auth : 'password', isKey = auth === 'key';
    const { value, data, form } = await dialog({
      icon: 'host', title: host ? tr('编辑 {0}', host.name) : tr('添加主机'),
      wide: true,
      body: html`
        <div class="field-row">
          <div class="field">
            <label class="field-label" for="h-address">${tr('地址')}</label>
            <input class="input mono" id="h-address" name="address" value="${v.address || ''}" placeholder="${tr('IP 或域名…')}" required spellcheck="false" autocomplete="off" autofocus>
          </div>
          <div class="field field-port">
            <label class="field-label" for="h-port">${tr('端口')}</label>
            <input class="input mono num" id="h-port" name="port" inputmode="numeric" value="${v.port || 22}" required pattern="[0-9]{1,5}">
          </div>
        </div>
        <div class="field-row">
          <div class="field">
            <label class="field-label" for="h-user">${tr('用户名')}</label>
            <input class="input mono" id="h-user" name="username" value="${v.username || 'root'}" required spellcheck="false" autocomplete="off">
          </div>
          <div class="field">
            <label class="field-label" for="h-name">${tr('名称')}<span class="optional">${tr('可选')}</span></label>
            <input class="input" id="h-name" name="name" value="${v.name || ''}" placeholder="${tr('默认使用地址…')}" autocomplete="off">
          </div>
        </div>
        <div class="field">
          <span class="field-label" id="h-auth-label">${tr('登录方式')}</span>
          <div class="segmented" role="radiogroup" aria-labelledby="h-auth-label" id="h-auth">
            <button type="button" role="radio" data-auth="password" aria-checked="${auth === 'password'}">${tr('密码')}</button>
            <button type="button" role="radio" data-auth="key" aria-checked="${isKey}">${tr('私钥')}</button>
            <button type="button" role="radio" data-auth="agent" aria-checked="${auth === 'agent'}" translate="no">ssh-agent</button>
          </div>
          <input type="hidden" name="auth" value="${auth}">
          <p class="field-help" data-for="agent" ${auth === 'agent' ? '' : raw('hidden')}>${tr('使用已用 ssh-add 添加到本机 ssh-agent 的密钥，Opsyn 不读取也不保存私钥')}</p>
        </div>
        <div class="field" data-for="password" ${auth === 'password' ? '' : raw('hidden')}>
          <label class="field-label" for="h-password">${tr('密码')}${host?.hasPassword ? raw(tr('<span class="optional">已保存</span>')) : ''}</label>
          <input class="input" id="h-password" name="password" type="password" autocomplete="new-password" placeholder="${host?.hasPassword ? tr('留空保持不变') : tr('留空则连接时再问')}">
          <p class="field-note" id="h-pw-note" aria-live="polite" hidden>${ico('status-warning', 'sm')}<span>${tr('密码少于 8 位：出现在命令输出里时，助手无法先把它隐藏再发给模型')}</span></p>
          <label class="check"><input type="checkbox" name="rememberPassword" ${!host || host.hasPassword ? raw('checked') : ''}><span data-tip="${tr('用系统加密保存在本机，不会上传')}">${tr('记住密码')}</span></label>
        </div>
        <div class="field" data-for="key" ${isKey ? '' : raw('hidden')}>
          <label class="field-label" for="h-key">${tr('私钥文件')}</label>
          <div class="input-with-button">
            <input class="input mono" id="h-key" name="keyPath" value="${v.keyPath && v.keyPath !== '__OPSYN_KEY_REQUIRED__' ? v.keyPath : ''}" placeholder="~/.ssh/id_ed25519…" spellcheck="false" autocomplete="off">
            <button class="btn" type="button" data-pick-key>${tr('选择…')}</button>
          </div>
        </div>
        <details class="disclosure host-more">
          <summary>${tr('更多')}<span class="more-now" data-more></span></summary>
          <div class="field">
            <span class="field-label" id="h-level-label">${tr('安全级别')}</span>
            <div class="segmented" role="radiogroup" aria-labelledby="h-level-label" id="h-level">
              ${[['standard', tr('标准'), tr('只有删除、停服务、改防火墙等危险操作需要你确认')], ['careful', tr('谨慎'), tr('再加上设置 → 安全级别里为“谨慎”勾选的操作')], ['strict', tr('严格'), tr('再加上设置 → 安全级别里为“严格”勾选的操作')]].map(([key, label, tip]) => html`<button type="button" role="radio" data-level="${key}" data-tip="${tip}" aria-checked="${(v.securityLevel || 'standard') === key}">${label}</button>`)}
            </div>
            <input type="hidden" name="securityLevel" value="${v.securityLevel || 'standard'}">
          </div>
          <div class="field">
            <span class="field-label" id="h-group-label">${tr('分组')}</span>
            <div class="chips" role="radiogroup" aria-labelledby="h-group-label" id="h-group">
              <button class="chip" type="button" role="radio" data-group="" aria-checked="${!currentGroup}">${tr('不分组')}</button>
              ${groupNames.map(g => html`<button class="chip" type="button" role="radio" data-group="${g}" aria-checked="${currentGroup === g}">${g}</button>`)}
              <input class="chip chip-input" id="h-group-new" value="${currentGroup && !groupNames.includes(currentGroup) ? currentGroup : ''}" placeholder="${tr('+ 新分组')}" aria-label="${tr('新分组名称')}" maxlength="200" autocomplete="off">
            </div>
            <input type="hidden" name="group" value="${currentGroup}">
          </div>
          ${jumpCandidates.length ? html`
            <div class="field">
              <span class="field-label" id="h-jump-label">${tr('跳板机')}</span>
              <button class="picker" type="button" id="h-jump" aria-labelledby="h-jump-label" aria-haspopup="menu">${jumpLabel(v.jumpHostId)}</button>
              <input type="hidden" name="jumpHostId" value="${v.jumpHostId || ''}">
              <p class="route-line" id="h-route" aria-live="polite">${routeLine(v.jumpHostId)}</p>
            </div>` : ''}
        </details>`,
      actions: [{ label: tr('取消'), value: 'cancel' }, { label: host ? tr('保存') : tr('添加主机'), value: 'ok', tone: 'primary' }],
      onOpen(dialogElement) {
        // Folded away, "更多" still says what is set in it.
        const more = $('.host-more', dialogElement), set = name => $(`input[name="${name}"]`, dialogElement)?.value || '';
        const showMore = () => { const jump = hosts.find(h => h.id === set('jumpHostId')); $('[data-more]', more).textContent = [tr('安全级别：{0}', $('#h-level [aria-checked="true"]', more).textContent), set('group') ? tr('分组：{0}', set('group')) : tr('不分组'), jump ? tr('经 {0}', jump.name) : ''].filter(Boolean).join(' · '); };
        showMore();
        more.addEventListener('toggle', () => { if (!more.open) showMore(); else more.scrollIntoView({ block: 'nearest' }); });
        const authInput = $('input[name="auth"]', dialogElement);
        selectable($('#h-auth', dialogElement), '[role="radio"]', 'aria-checked', button => {
          authInput.value = button.dataset.auth;
          for (const part of $$('[data-for]', dialogElement)) part.hidden = part.dataset.for !== button.dataset.auth;
          $('#h-key', dialogElement).required = button.dataset.auth === 'key';
        });
        $('#h-key', dialogElement).required = isKey;
        selectable($('#h-level', dialogElement), '[role="radio"]', 'aria-checked', button => { $('input[name="securityLevel"]', dialogElement).value = button.dataset.level; });
        const pw = $('#h-password', dialogElement), pwNote = $('#h-pw-note', dialogElement);
        pw.addEventListener('input', () => { pwNote.hidden = !(pw.value.length > 0 && pw.value.length < 8); });
        // Group: one click on a chip, or type a new name.
        const groupInput = $('input[name="group"]', dialogElement);
        const chips = $('#h-group', dialogElement);
        const newGroup = $('#h-group-new', dialogElement);
        selectable(chips, '[role="radio"]', 'aria-checked', chip => { groupInput.value = chip.dataset.group; newGroup.value = ''; });
        newGroup.addEventListener('input', () => {
          const name = newGroup.value.trim();
          const match = [...chips.querySelectorAll('[role="radio"]')].find(c => c.dataset.group === name);
          for (const c of chips.querySelectorAll('[role="radio"]')) c.setAttribute('aria-checked', String(c === match || (!name && !c.dataset.group)));
          groupInput.value = name;
        });
        // Jump host: a dropdown that shows name and address.
        const jumpButton = $('#h-jump', dialogElement);
        const jumpInput = $('input[name="jumpHostId"]', dialogElement);
        jumpButton?.addEventListener('click', () => menu(jumpButton, [
          { label: tr('直接连接'), icon: 'arrow-right', checked: !jumpInput.value, run: () => pick('') },
          'separator',
          ...sectionItems(groupHosts(jumpCandidates, store.get().preferences.hostOrder, store.get().preferences.groupOrder), h => ({ label: h.name, meta: [...jumps(h).map(j => j.name), h.address].join(' › '), icon: 'jump', checked: jumpInput.value === h.id, run: () => pick(h.id) })),
        ], { match: true }));
        for (const field of ['#h-name', '#h-address']) $(field, dialogElement).addEventListener('input', () => { const t = $('#h-route .route-target', dialogElement); if (t) t.textContent = targetName(); });
        function pick(id) { jumpInput.value = id; render(jumpButton, jumpLabel(id)); render($('#h-route', dialogElement), routeLine(id)); }
        $('[data-pick-key]', dialogElement).addEventListener('click', async () => {
          const file = await api.pickKey();
          if (file) $('#h-key', dialogElement).value = file;
        });
      },
    });
    if (value !== 'ok') return;
    const input = {
      ...(host ? { id: host.id } : {}),
      name: data.name.trim() || data.address.trim(),
      address: data.address.trim(),
      port: Number(data.port),
      username: data.username.trim(),
      auth: data.auth,
      keyPath: data.auth === 'key' ? data.keyPath.trim() : '',
      group: (data.group || '').trim(),
      jumpHostId: data.jumpHostId || '',
      securityLevel: data.securityLevel || 'standard',
      tags: host?.tags || '',
      ...(data.password ? { password: data.password, rememberPassword: !!data.rememberPassword } : {}),
      ...(host?.hasPassword && !data.rememberPassword ? { clearPassword: true } : {}),
    };
    try {
      const hosts = await api.saveHost(input);
      store.set({ hosts });
      if (host) app.forgetCredentials([host.id]);   // a password typed for the old settings
      if (!host) toast(tr('已添加 {0}', input.name), { tone: 'success' });   // an edit shows on the card itself
    } catch (error) {
      fail(error);
      if (form) edit(host, input);
    }
  }

  // ---- groups ------------------------------------------------------------------------
  // Ask for a group name; existing names are offered. Returns the trimmed name, '' for 未分组, or null.
  async function askGroup({ title, value = '', action, help, allowEmpty = false }) {
    const names = groups(store.get().hosts).map(([name]) => name).filter(name => name !== UNGROUPED && name !== value);
    const { value: choice, form } = await dialog({
      icon: 'folder', title,
      body: html`
        <div class="field">
          <label class="field-label" for="g-name">${tr('分组名称')}</label>
          <input class="input" id="g-name" name="group" value="${value}" maxlength="200" placeholder="${tr('例如 生产环境…')}" autocomplete="off" ${allowEmpty ? '' : raw('required')}>
          ${names.length ? html`<div class="preset-row">${names.map(name => html`<button class="btn btn-sm btn-ghost" type="button" data-group="${name}">${name}</button>`)}</div>` : ''}
          ${help ? html`<p class="field-help">${help}</p>` : ''}
        </div>`,
      actions: [{ label: tr('取消'), value: 'cancel' }, { label: action, value: 'ok', tone: 'primary' }],
      onOpen: element => {
        const input = $('#g-name', element);
        on(element, 'click', '[data-group]', (_e, button) => { input.value = button.dataset.group; input.focus(); });
        input.select();
      },
    });
    return choice === 'ok' ? form.group.value.trim() : null;
  }

  async function moveHosts(ids, name, message) {
    try {
      store.set({ hosts: await api.setHostGroup(ids, name) });
      toast(message, { tone: 'success' });
    } catch (error) { fail(error); }
  }

  function groupMenu(anchor) {
    const name = group;
    const ids = store.get().hosts.filter(h => (h.group || UNGROUPED) === name).map(h => h.id);
    const names = groupNames();
    const index = names.indexOf(name);
    menu(anchor, [
      { label: tr('重命名分组…'), icon: 'edit', run: async () => {
        const next = await askGroup({ title: tr('重命名分组“{0}”', name), value: name, action: tr('重命名'), help: tr('填已有的分组名会把两个分组合并。') });
        if (!next || next === name) return;
        // Hosts first: a render while the new name has no hosts yet would drop the selection to 全部.
        group = next;
        await moveHosts(ids, next, tr('已重命名为“{0}”', next));
        saveGroupOrder(renameInOrder(names, name, next));
      } },
      // The keyboard way to reorder groups (dragging the tabs does the same).
      ...(index > 0 ? [{ label: tr('往前移'), icon: 'chevron-left', run: () => saveGroupOrder(moveGroup(names, name, names[index - 1])) }] : []),
      ...(index >= 0 && index < names.length - 1 ? [{ label: tr('往后移'), icon: 'chevron-right', run: () => saveGroupOrder(moveGroup(names, name, names[index + 1], true)) }] : []),
      'separator',
      { label: tr('解散分组'), icon: 'trash', danger: true, run: async () => {
        const ok = await confirm({ icon: 'folder', title: tr('解散分组“{0}”？', name), text: tr('其中 {0} 台主机会移到“未分组”，主机本身不会删除。', ids.length), action: tr('解散分组') });
        if (!ok) return;
        group = ALL;
        saveGroupOrder(renameInOrder(names, name, ''));
        await moveHosts(ids, '', tr('已解散分组“{0}”', name));
      } },
    ]);
  }

  // Group names in display order, without "未分组" (always last, never moved).
  const groupNames = () => groups(store.get().hosts).map(([name]) => name).filter(name => name !== UNGROUPED);
  function saveGroupOrder(groupOrder) {
    const apply = () => store.set({ preferences: { ...store.get().preferences, groupOrder } });
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (document.startViewTransition && !calm) document.startViewTransition(apply); else apply();
    api.savePreferences({ groupOrder }).catch(fail);
  }

  async function remove(host) {
    const ok = await confirm({ title: tr('删除主机 {0}？', host.name), text: forwardsOn(store.get(), host.id) ? tr('主机配置和保存的密码会从本机删除，正在使用的端口转发会断开，服务器上的内容不受影响。') : tr('主机配置和保存的密码会从本机删除，服务器上的内容不受影响。'), action: tr('删除主机') });
    if (!ok) return;
    try {
      const hosts = await api.deleteHost(host.id);
      store.set({ hosts });
      toast(tr('已删除 {0}', host.name));
    } catch (error) { fail(error); }
  }

  async function importConfig() {
    let preview;
    try { preview = await api.previewSshConfig(); } catch (error) { return fail(error); }
    const candidates = preview.hosts.filter(h => !h.id.includes('|via:'));   // a jump host reached through another: comes along with the host using it
    if (!candidates.length) {
      return dialog({ icon: 'import', title: tr('导入 ~/.ssh/config'), body: html`<p>${tr('没有在 ~/.ssh/config 里找到可以导入的主机。')}</p>`, actions: [{ label: tr('知道了'), value: 'ok', tone: 'primary' }] });
    }
    const { value, form } = await dialog({
      icon: 'import', title: tr('从 ~/.ssh/config 导入'),
      wide: true,
      body: html`
        <p class="text-muted">${tr('密码不会导入，第一次连接时再输入。跳板机会一起导入。')}</p>
        <ul class="list import-list">
          ${candidates.map(h => html`
            <li class="row">
              <label class="check import-check">
                <input type="checkbox" name="host" value="${h.id}" ${h.duplicate ? raw('disabled') : raw('checked')}>
                <span class="row-main"><span class="row-title">${h.name}</span><span class="row-meta mono" translate="no">${h.username}@${h.address}${h.port !== 22 ? ':' + h.port : ''}</span></span>
              </label>
              ${h.duplicate ? html`<span class="badge">${tr('已存在')}</span>` : ''}
            </li>`)}
        </ul>
        ${preview.warnings.length ? html`<details class="disclosure"><summary>${tr('{0} 条提示', preview.warnings.length)}</summary><ul class="warning-list">${preview.warnings.map(w => html`<li>${w.message}</li>`)}</ul></details>` : ''}`,
      actions: [{ label: tr('取消'), value: 'cancel' }, { label: tr('导入所选主机'), value: 'ok', tone: 'primary' }],
    });
    if (value !== 'ok') return;
    const ids = [...form.querySelectorAll('input[name="host"]:checked')].map(input => input.value);
    if (!ids.length) return;
    try {
      const result = await api.importSshConfig(ids);
      store.set({ hosts: result.hosts });
      toast(result.imported ? tr('已导入 {0} 台主机', result.imported) : tr('这些主机都已存在'), { tone: 'success' });
    } catch (error) { fail(error); }
  }

  // ---- to another computer: a sealed .opsyn file (transfer.js) -------------------------------
  function transferMenu(anchor) {
    const hosts = store.get().hosts;
    menu(anchor, [
      { label: tr('从 ~/.ssh/config 导入…'), icon: 'import', run: importConfig },
      { label: tr('从 Opsyn 配置文件导入…'), icon: 'file', run: () => importConfigFile(app) },
      ...(hosts.length ? ['separator', { label: tr('导出配置…'), icon: 'download', run: () => exportConfig(app) }] : []),
    ]);
  }

  // ---- events -------------------------------------------------------------------------
  on(element, 'click', '[data-guide]', (event, target) => {
    event.preventDefault();
    const what = target.dataset.guide;
    if (what === 'model') return app.navigate('settings', { section: 'model' });
    if (what === 'terminal') {
      const first = orderHosts(store.get().hosts, store.get().preferences.hostOrder)[0];
      return first && app.navigate('terminal', { hostId: first.id });
    }
    if (what === 'help') return openHelp();
    if (what === 'dismiss') return app.setPreferences({ guideDone: true }).then(draw);
  });
  on(element, 'click', '[data-action]', (event, target) => {
    const action = target.dataset.action;
    const hostId = target.closest('[data-host]')?.dataset.host;
    const host = store.get().hosts.find(h => h.id === hostId);
    event.preventDefault();
    if (action === 'add') return edit(null);
    if (action === 'import') return importConfig();
    if (action === 'transfer') return transferMenu(target);
    if (action === 'group-menu') return groupMenu(target);
    if (!host) return;
    if (action === 'connect') return;   // the card's own click and double click below
    if (action === 'terminal') return app.navigate('terminal', { hostId });
    if (action === 'files') return app.navigate('files', { hostId });
    if (action === 'assistant') return app.navigate('assistant', { hostIds: [hostId] });
    if (action === 'disconnect') return app.closeTerminals(hostId);
    if (action === 'forwards') return openForwards(app, hostId);
    if (action === 'edit') return edit(host);
    if (action === 'copy') return copyAddress(host);
    if (action === 'delete') return remove(host);
  });

  // One click on a host (its name or the card itself): connect here, the page stays. A double click:
  // its terminal tab. Buttons, menus and fields in the card keep their own clicks.
  const SKIP = 'button, input, select, textarea, label, [data-action]:not([data-action="connect"]), .live-off';
  on(element, 'click', '.host-card, .host-line', (event, item) => {
    if (event.target.closest(SKIP) || event.detail > 1) return;
    app.connectHost(item.dataset.host);
  });
  on(element, 'dblclick', '.host-card, .host-line', (event, item) => {
    if (event.target.closest(SKIP)) return;
    app.navigate('terminal', { hostId: item.dataset.host, reuse: true });
  });
  // A double click would select the card's text.
  on(element, 'mousedown', '.host-card, .host-line', event => { if (event.detail > 1 && !event.target.closest(SKIP)) event.preventDefault(); });

  const copyAddress = host => api.writeClipboard(`${host.username}@${host.address}`).then(() => toast(tr('已复制地址'))).catch(fail);
  async function moveTo(host) {
    const next = await askGroup({ title: tr('把 {0} 移到分组', host.name), value: host.group === UNGROUPED ? '' : host.group, action: tr('移动'), help: tr('输入新名称会新建分组；留空则移到“未分组”。'), allowEmpty: true });
    if (next !== null) await moveHosts([host.id], next, tr('已移到“{0}”', next || tr('未分组')));
  }
  // ---- drag: reorder hosts, move hosts between groups, reorder groups ----------------------
  // A host dropped on a host: placed before / after it (and joins its group). On a section or a
  // group tab: joins that group. A group tab dropped on another tab: the groups swap places.
  const DRAG_TYPE = 'application/x-opsyn-host';
  const GROUP_TYPE = 'application/x-opsyn-group';
  let dragged = null;        // host id
  let draggedGroup = null;   // group name
  const clearMarks = () => { for (const el of $$('[data-drop]', element)) delete el.dataset.drop; };
  // Grid: left or right half of a card or tab; list: top or bottom half of a line.
  const isAfter = (target, event) => {
    const box = target.getBoundingClientRect();
    return target.classList.contains('host-line') ? event.clientY > box.top + box.height / 2 : event.clientX > box.left + box.width / 2;
  };
  const groupOf = id => { const host = store.get().hosts.find(h => h.id === id); return host?.group && host.group !== UNGROUPED ? host.group : UNGROUPED; };
  const animate = apply => (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches ? document.startViewTransition(apply) : apply());

  element.addEventListener('dragstart', event => {
    const tab = event.target.closest?.('#host-groups [role="tab"][draggable="true"]');
    if (tab) {
      draggedGroup = tab.dataset.group;
      event.dataTransfer.setData(GROUP_TYPE, draggedGroup);
      event.dataTransfer.effectAllowed = 'move';
      requestAnimationFrame(() => tab.classList.add('is-dragging'));
      return;
    }
    const item = event.target.closest?.('[data-host][draggable="true"]');
    if (!item) return;
    dragged = item.dataset.host;
    event.dataTransfer.setData(DRAG_TYPE, dragged);
    event.dataTransfer.effectAllowed = 'move';
    requestAnimationFrame(() => item.classList.add('is-dragging'));
  });

  // Where a drop here would go: { kind: 'host' | 'group' | 'reorder-group', target, after, name } or null.
  function dropTarget(event) {
    if (draggedGroup) {
      const tab = event.target.closest('#host-groups [role="tab"][draggable="true"]');
      return tab && tab.dataset.group !== draggedGroup ? { kind: 'reorder-group', target: tab, after: isAfter(tab, event), name: tab.dataset.group } : null;
    }
    if (!dragged) return null;
    const tab = event.target.closest('#host-groups [role="tab"]');
    if (tab) return tab.dataset.group !== ALL && tab.dataset.group !== groupOf(dragged) ? { kind: 'group', target: tab, name: tab.dataset.group } : null;
    const host = event.target.closest('[data-host][draggable="true"]');
    if (host) return host.dataset.host === dragged ? null : { kind: 'host', target: host, after: isAfter(host, event) };
    const section = event.target.closest('[data-section]');
    if (section && section.dataset.section !== groupOf(dragged)) return { kind: 'group', target: section, name: section.dataset.section };
    return null;
  }

  element.addEventListener('dragover', event => {
    const types = event.dataTransfer.types;
    if (!(dragged && types.includes(DRAG_TYPE)) && !(draggedGroup && types.includes(GROUP_TYPE))) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const drop = dropTarget(event);
    const mark = !drop ? null : drop.kind === 'group' ? 'into' : drop.after ? 'after' : 'before';
    if (!drop) return clearMarks();
    if (drop.target.dataset.drop === mark) return;
    clearMarks();
    drop.target.dataset.drop = mark;
  });

  element.addEventListener('drop', async event => {
    const drop = dropTarget(event);
    const host = dragged, moved = draggedGroup;
    clearMarks();
    if (!drop) return;
    event.preventDefault();
    if (drop.kind === 'reorder-group') return saveGroupOrder(moveGroup(groupNames(), moved, drop.name, drop.after));
    const name = drop.kind === 'group' ? drop.name : groupOf(drop.target.dataset.host);
    const { hosts, preferences } = store.get();
    if (drop.kind === 'host') {
      const hostOrder = moveHost(hosts, preferences.hostOrder, host, drop.target.dataset.host, drop.after);
      animate(() => store.set({ preferences: { ...preferences, hostOrder } }));
      api.savePreferences({ hostOrder }).catch(fail);
    }
    if (name !== groupOf(host)) await moveHosts([host], name === UNGROUPED ? '' : name, tr('已移到“{0}”', groupName(name)));
  });

  element.addEventListener('dragend', () => {
    dragged = null;
    draggedGroup = null;
    clearMarks();
    for (const el of $$('.is-dragging', element)) el.classList.remove('is-dragging');
  });

  element.addEventListener('contextmenu', event => {
    const hostId = event.target.closest('[data-host]')?.dataset.host;
    const host = store.get().hosts.find(h => h.id === hostId);
    if (!host) return;
    contextMenu(event, [
      { label: tr('打开终端'), icon: 'terminal', run: () => app.navigate('terminal', { hostId }) },
      { label: tr('浏览文件'), icon: 'folder', run: () => app.navigate('files', { hostId }) },
      { label: tr('交给助手'), icon: 'assistant', run: () => app.navigate('assistant', { hostIds: [hostId] }) },
      'separator',
      { label: tr('端口转发…'), icon: 'forward', run: () => openForwards(app, hostId) },
      { label: tr('编辑…'), icon: 'edit', run: () => edit(host) },
      { label: tr('移到分组…'), icon: 'folder', run: () => moveTo(host) },
      { label: tr('复制地址'), icon: 'copy', run: () => copyAddress(host) },
      'separator',
      { label: tr('删除主机…'), icon: 'trash', danger: true, run: () => remove(host) },
    ], event.target.closest('[data-host]').querySelector('.card-link'));
  });
  store.subscribe(() => { if (!element.hidden) draw(); });
  // A host going online or offline changes the card's shape; a new sample only patches numbers.
  app.telemetry.subscribe(hostId => {
    if (element.hidden) return;
    if (app.telemetry.online(hostId) !== shownOnline.has(hostId)) return draw();
    app.telemetry.patch(element, hostId);
  });

  return {
    show(params) {
      draw();
      if (params?.add) edit(null);
      guideFacts().then(next => { facts = next; if (element.isConnected && !element.hidden) draw(); });
    },
  };
}

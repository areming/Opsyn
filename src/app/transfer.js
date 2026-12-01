// Moving Opsyn to another computer: export the parts the user picks into a .opsyn file, import the
// parts the user picks from one. The file is built and read in the main process (src/config-export.cjs);
// passwords and API keys never reach this page.
import { api, html, raw, ico, $, dialog, toast, fail, sectionRows } from './ui.js';
import { groupHosts } from './host-order.mjs';
import { quickTasks } from './quick-tasks.mjs';

const address = h => `${h.username}@${h.address}${h.port !== 22 ? ':' + h.port : ''}`;

// One part of the file: a checkbox row, with an optional fold for picking hosts.
const part = (name, label, meta, { checked = true, disabled = false, extra = '' } = {}) => html`
  <li class="transfer-part">
    <label class="check"><input type="checkbox" name="part" value="${name}" ${disabled ? raw('disabled') : checked ? raw('checked') : ''}><span class="row-main"><span class="row-title">${label}</span><span class="row-meta">${meta}</span></span></label>
    ${extra}
  </li>`;

export async function exportConfig(app) {
  const { hosts, preferences } = app.store.get();
  let settings;
  try { settings = (await api.agentState()).settings; } catch (error) { return fail(error); }
  const channels = settings.channels || [];
  const tasks = quickTasks(preferences);
  const secrets = hosts.filter(h => h.hasPassword).length + channels.filter(c => c.hasKey).length;
  const { value, form } = await dialog({
    title: '导出配置',
    wide: true,
    body: html`
      <p class="field-help">生成一个只有 Opsyn 能打开的文件，改动过就无法导入。对话记录和主机指纹不导出。</p>
      <ul class="transfer-parts">
        ${part('hosts', '主机', hosts.length ? `${hosts.length} 台，跳板机自动带上；私钥只记路径` : '还没有主机', { disabled: !hosts.length, extra: hosts.length ? html`
          <details class="disclosure transfer-hosts"><summary>选择主机</summary>
            <ul class="list import-list">${sectionRows(groupHosts(hosts, preferences.hostOrder, preferences.groupOrder), h => html`
              <li class="row"><label class="check import-check"><input type="checkbox" name="host" value="${h.id}" checked><span class="row-main"><span class="row-title">${h.name}</span><span class="row-meta mono" translate="no">${address(h)}</span></span></label>${h.hasPassword ? html`<span class="badge">已存密码</span>` : ''}</li>`)}</ul>
          </details>` : '' })}
        ${part('channels', '模型通道', channels.length ? channels.map(c => c.name).join('、') : '还没有通道', { disabled: !channels.length })}
        ${part('quickTasks', '常用任务', tasks.length ? `${tasks.length} 项` : '没有常用任务', { disabled: !tasks.length })}
        ${part('security', '安全级别规则', '谨慎、严格主机上额外确认哪些操作')}
        ${part('settings', '软件设置', '主题、配色、终端字体和字号、高亮、分屏、托盘、更新检查')}
      </ul>
      ${secrets ? html`
        <label class="check"><input type="checkbox" name="withSecrets" id="x-with"><span>同时导出主机密码和 API 密钥（${secrets} 个）</span></label>
        <div class="field" id="x-secret" hidden>
          <label class="field-label" for="x-password">导出密码</label>
          <input class="input" id="x-password" name="exportPassword" type="password" minlength="8" autocomplete="new-password" placeholder="至少 8 位，导入时要输入…">
          <p class="field-help">密码和密钥用它再加密一层。忘了它就只能导入其余内容。</p>
        </div>` : ''}`,
    actions: [{ label: '取消', value: 'cancel', tone: 'ghost' }, { label: '导出', value: 'ok', tone: 'primary' }],
    onOpen(element) {
      const box = $('#x-with', element);
      box?.addEventListener('change', () => {
        $('#x-secret', element).hidden = !box.checked;
        $('#x-password', element).required = box.checked;
        if (box.checked) $('#x-password', element).focus();
      });
    },
  });
  if (value !== 'ok') return;
  const chosen = new Set([...form.querySelectorAll('input[name="part"]:checked')].map(i => i.value));
  const parts = {
    hosts: chosen.has('hosts') ? [...form.querySelectorAll('input[name="host"]:checked')].map(i => i.value) : [],
    channels: chosen.has('channels'), quickTasks: chosen.has('quickTasks'), security: chosen.has('security'), settings: chosen.has('settings'),
  };
  if (!parts.hosts.length && !parts.channels && !parts.quickTasks && !parts.security && !parts.settings) return toast('没有选择要导出的内容', { tone: 'warning' });
  try {
    const result = await api.exportConfig({ parts, exportPassword: form.withSecrets?.checked ? form.exportPassword.value : '' });
    if (!result) return;
    const said = ['已导出'];
    if (result.hosts) said.push(`${result.hosts} 台主机`);
    if (result.channels) said.push(`${result.channels} 个模型通道`);
    if (result.secrets) said.push(`${result.secrets} 个密码和密钥`);
    const text = said.length > 1 ? `${said[0]} ${said.slice(1).join('、')}` : '已导出配置';
    toast(result.unreadable ? `${text}；${result.unreadable} 个在本机解不开，没有导出` : text, { tone: result.unreadable ? 'warning' : 'success', action: '打开文件夹', onAction: () => api.showInFolder(result.path) });
  } catch (error) { fail(error); }
}

// onDone: called after something was imported (pages that show settings reload).
export async function importConfig(app, { onDone } = {}) {
  let preview;
  try { preview = await api.openConfigFile(); } catch (error) { return fail(error); }
  if (!preview) return;
  const freshHosts = preview.hosts.filter(h => !h.duplicate);
  const freshChannels = preview.channels.filter(c => !c.duplicate);
  let password = '';
  let picked = null;   // what the user chose last time round (a wrong password asks again)
  for (;;) {
    const on = name => !picked || picked.parts.includes(name);
    const { value, form } = await dialog({
      title: `导入配置 · ${preview.file}`,
      wide: true,
      body: html`
        <p class="field-help">${preview.exportedAt ? `导出于 ${new Date(preview.exportedAt).toLocaleString('zh-CN')}。` : ''}这台电脑上已有的主机和通道会跳过。</p>
        <ul class="transfer-parts">
          ${preview.hosts.length ? part('hosts', '主机', `${preview.hosts.length} 台${preview.hosts.length - freshHosts.length ? `，其中 ${preview.hosts.length - freshHosts.length} 台已存在` : ''}`, { checked: on('hosts'), disabled: !freshHosts.length, extra: html`
            <details class="disclosure transfer-hosts"><summary>选择主机</summary>
              <ul class="list import-list">${preview.hosts.map(h => html`
                <li class="row">
                  <label class="check import-check"><input type="checkbox" name="host" value="${h.id}" ${h.duplicate ? raw('disabled') : (!picked || picked.hosts.includes(h.id)) ? raw('checked') : ''}><span class="row-main"><span class="row-title">${h.name}</span><span class="row-meta mono" translate="no">${address(h)}</span></span></label>
                  ${h.duplicate ? html`<span class="badge">已存在</span>` : h.group && h.group !== '未分组' ? html`<span class="badge badge-outline">${h.group}</span>` : ''}
                </li>`)}</ul>
            </details>` }) : ''}
          ${preview.channels.length ? part('channels', '模型通道', preview.channels.map(c => c.duplicate ? `${c.name}（已存在）` : c.name).join('、'), { checked: on('channels'), disabled: !freshChannels.length }) : ''}
          ${preview.quickTasks ? part('quickTasks', '常用任务', `${preview.quickTasks} 项，加到现有的后面`, { checked: on('quickTasks') }) : ''}
          ${preview.security ? part('security', '安全级别规则', '替换这台电脑上的设置', { checked: on('security') }) : ''}
          ${preview.settings.length ? part('settings', '软件设置', '替换这台电脑上的主题、配色、终端等', { checked: on('settings') }) : ''}
        </ul>
        ${preview.hasSecrets ? html`
          <div class="field">
            <label class="field-label" for="i-password">导出密码</label>
            <input class="input" id="i-password" name="exportPassword" type="password" autocomplete="off" value="${password}" placeholder="导出时设的密码；留空则不导入密码和密钥…">
          </div>` : ''}`,
      actions: [{ label: '取消', value: 'cancel', tone: 'ghost' }, { label: '导入', value: 'ok', tone: 'primary' }],
      onOpen: element => $('#i-password', element)?.focus(),
    });
    if (value !== 'ok') return;
    picked = {
      parts: [...form.querySelectorAll('input[name="part"]:checked')].map(i => i.value),
      hosts: [...form.querySelectorAll('input[name="host"]:checked')].map(i => i.value),
    };
    password = form.exportPassword?.value || '';
    const parts = {
      hosts: picked.parts.includes('hosts') ? picked.hosts : [],
      channels: picked.parts.includes('channels'), quickTasks: picked.parts.includes('quickTasks'),
      security: picked.parts.includes('security'), settings: picked.parts.includes('settings'),
    };
    if (!parts.hosts.length && !parts.channels && !parts.quickTasks && !parts.security && !parts.settings) return;
    try {
      const r = await api.importConfigFile({ parts, exportPassword: password });
      app.store.set({ hosts: r.hostList });
      await app.setPreferences({});   // picks up the imported settings and repaints the theme
      const said = [];
      if (r.hosts) said.push(`${r.hosts} 台主机${r.passwords ? `（带 ${r.passwords} 个密码）` : ''}`);
      if (r.channels) said.push(`${r.channels} 个模型通道${r.keys ? `（带 ${r.keys} 个密钥）` : ''}`);
      if (r.quickTasks) said.push(`${r.quickTasks} 项常用任务`);
      if (r.security) said.push('安全级别规则');
      if (r.settings) said.push('软件设置');
      let text = said.length ? `已导入 ${said.join('、')}` : '没有新内容，都已存在';
      if (r.needKey) text += `；${r.needKey} 台主机要在连接时重新选择私钥`;
      if (r.failed.length) text += `；${r.failed.length} 项失败：${r.failed[0]}`;
      toast(text, { tone: r.failed.length ? 'warning' : 'success', timeout: 8000 });
      onDone?.();
      return;
    } catch (error) {
      if (/导出密码不对/.test(error.message)) { toast('导出密码不对，再试一次，或留空只导入其余内容', { tone: 'warning' }); password = ''; continue; }
      return fail(error);
    }
  }
}

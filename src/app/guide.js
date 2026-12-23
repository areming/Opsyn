// Getting started and 使用说明.
// - First run (no hosts): the hosts page is a welcome with three steps.
// - Hosts added but steps left: a slim "上手 n/3" strip on the hosts page until all three are done
//   or the user closes it. Each step ticks itself off from real state, nothing to click through.
// - 使用说明: one dialog, opened from the top bar, Settings → 关于 or the search box.
import { tr } from './i18n.mjs';
import { keyLabel } from './keys.mjs';
import { api, html, raw, ico, dialog, brandMark, trHtml } from './ui.js';

const LOCAL_MODEL = /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?\//i;

// Facts the steps depend on that are not in the shared store: read when the hosts page shows.
export async function guideFacts() {
  try {
    const { settings, tasks } = await api.agentState();
    return {
      model: !!settings.model && (settings.hasKey || LOCAL_MODEL.test(settings.baseUrl || '')),
      askedInTerminal: tasks.some(t => t.origin === 'terminal'),
    };
  } catch { return { model: false, askedInTerminal: false }; }
}

export function guideSteps({ hosts, preferences }, facts) {
  return [
    { id: 'host', icon: 'host', done: hosts.length > 0, title: tr('添加服务器'), text: tr('密码、私钥、跳板机都行，也可以从 ~/.ssh/config 导入') },
    { id: 'model', icon: 'assistant', done: !!facts?.model, title: tr('连接模型'), text: tr('助手用它思考；OpenAI 兼容接口、Anthropic 格式都可以，本机 Ollama 也行') },
    { id: 'ask', icon: 'terminal', done: !!(facts?.askedInTerminal || preferences.askedInTerminal), title: tr('在终端里问一句'), text: raw(tr('命令行输入 <code># 这台机器为什么这么慢</code> 回车，助手就在终端里查看、回答')) },
  ];
}

function stepAction(step, hosts) {
  if (step.id === 'host') return html`<div class="btn-group"><button class="btn btn-primary" type="button" data-action="add">${ico('plus', 'sm')}${tr('添加主机')}</button><button class="btn" type="button" data-action="transfer" data-tip="${tr('从 ~/.ssh/config 或 Opsyn 配置文件导入')}" aria-haspopup="menu">${tr('导入')}</button></div>`;
  if (step.id === 'model') return html`<button class="btn" type="button" data-guide="model">${tr('设置模型')}</button>`;
  return hosts.length ? html`<button class="btn" type="button" data-guide="terminal">${tr('打开终端')}</button>` : '';
}

const mark = (step, i) => html`<span class="guide-mark" data-done="${step.done}" aria-hidden="true">${step.done ? ico('check', 'sm') : i + 1}</span>`;

// The empty hosts page.
export function welcome(steps, hosts) {
  return html`
    <div class="page">
      <div class="welcome">
        <span class="welcome-logo">${brandMark(64)}</span>
        <h2 class="welcome-title">${tr('欢迎使用 Opsyn')}</h2>
        <p class="welcome-text">${tr('SSH 终端、文件，加一个守规矩的服务器助手')}</p>
        <ol class="guide-steps card">
          ${steps.map((step, i) => html`
            <li class="guide-step" data-done="${step.done}">
              ${mark(step, i)}
              <span class="guide-step-text"><span class="guide-step-title">${step.title}</span><span class="text-xs text-muted">${step.text}</span></span>
              ${step.done ? '' : stepAction(step, hosts)}
            </li>`)}
        </ol>
        <button class="btn btn-ghost btn-sm" type="button" data-guide="help">${ico('question', 'sm')}${tr('使用说明')}</button>
      </div>
    </div>`;
}

// The slim strip above the host grid while steps are left.
export function strip(steps, hosts) {
  const left = steps.filter(s => !s.done);
  return html`
    <section class="guide-strip card" aria-label="${tr('上手')}">
      <span class="guide-progress" data-tip="${tr('上手进度')}">${steps.length - left.length}/${steps.length}</span>
      <ul class="guide-strip-steps">
        ${left.map((step, i) => html`
          <li class="guide-strip-step">
            ${ico(step.icon, 'sm')}
            <span class="guide-step-text"><span class="guide-step-title">${step.title}</span><span class="text-xs text-muted">${step.text}</span></span>
            ${stepAction(step, hosts)}
          </li>`)}
      </ul>
      <button class="btn btn-icon btn-sm btn-ghost" type="button" data-guide="dismiss" aria-label="${tr('不再显示上手提示')}" data-tip="${tr('不再显示')}">${ico('close', 'sm')}</button>
    </section>`;
}

// ---- 使用说明 -----------------------------------------------------------------------------
const kbd = keys => html`${keyLabel(keys).split(' ').map(k => html`<kbd class="kbd">${k}</kbd>`)}`;
// The keys, and only what no button or hint on the screen says. More than this is not read.
const KEYS = [
  [tr('全局'), [[kbd('Ctrl K'), tr('搜索主机和操作')]]],
  [tr('终端'), [
    [kbd('Ctrl F'), tr('查找')],
    [html`${kbd('Ctrl Shift C')} / ${kbd('Ctrl Shift V')}`, tr('复制 / 粘贴')],
    [html`${kbd('Ctrl Shift T')} / ${kbd('Ctrl Shift W')}`, tr('新建 / 关闭标签')],
    [kbd('Ctrl Tab'), tr('切换标签')],
  ]],
  [tr('终端里的助手'), [
    [html`<code>${tr('# 一句话')}</code> ${kbd('Enter')}`, tr('提问或交办，助手就在这个终端里做')],
    [html`${kbd('↑ ↓')} ${kbd('Enter')}`, tr('要你决定时：选择并确认')],
    [kbd('Esc'), tr('执行中：中断；回答后：回到命令行')],
  ]],
  [tr('助手页'), [
    [html`${kbd('Enter')} / ${kbd('Shift Enter')}`, tr('发送 / 换行')],
    [kbd('Ctrl B'), tr('收起或展开对话列表')],
  ]],
  [tr('编辑文件'), [
    [html`${kbd('Ctrl F')} / ${kbd('Ctrl G')}`, tr('查找 / 跳到行')],
    [kbd('Ctrl S'), tr('保存并继续编辑')],
  ]],
];
const POINTS = [
  tr('主机卡片：右键看全部操作，拖动排序'),
  tr('选中终端里的一段输出，右键“问 AI”，交给助手看'),
  tr('把本机文件拖进文件页就是上传；重命名、权限等在右键菜单里'),
  tr('删数据、停服务、改防火墙等操作，助手先给出确切命令，你允许才执行；它改过的文件有备份，可以撤销'),
  tr('命令输出会发给你配置的模型；密码、私钥和常见令牌在发送前隐藏'),
];

export function openHelp() {
  return dialog({
    icon: 'question', title: tr('使用说明'),
    wide: true,
    body: html`
      <div class="help-keys">
        ${KEYS.map(([title, rows]) => html`
          <section>
            <h3 class="help-title">${title}</h3>
            <dl class="help-table">${rows.map(([keys, what]) => html`<div><dt>${keys}</dt><dd>${what}</dd></div>`)}</dl>
          </section>`)}
        <section>
          <h3 class="help-title">${tr('值得知道')}</h3>
          <ul class="help-list">${POINTS.map(item => html`<li>${item}</li>`)}</ul>
        </section>
      </div>`,
    actions: [{ label: tr('知道了'), value: 'ok', tone: 'primary' }],
  });
}

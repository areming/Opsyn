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
const SECTIONS = [
  { icon: 'host', title: tr('主机'), items: [
    tr('卡片上直接开终端、文件或助手；右键看全部操作'),
    tr('拖动卡片排序；在线的主机显示实时 CPU、内存、磁盘和网速'),
    tr('端口转发：把服务器上的数据库、后台接到这台电脑，只有本机能访问'),
    tr('首次连接会让你核对服务器指纹，之后指纹变了会拒绝连接'),
  ] },
  { icon: 'terminal', title: tr('终端'), items: [
    trHtml('{0} 查找，{1} / {2} 复制粘贴', kbd('Ctrl F'), kbd('Ctrl Shift C'), kbd('Ctrl Shift V')),
    trHtml('{0} 新建，{1} 关闭，{2} 切换标签', kbd('Ctrl Shift T'), kbd('Ctrl Shift W'), kbd('Ctrl Tab')),
    tr('意外断线会自动重连几次，也可以按 Enter 重连；底部状态栏是这台主机的实时负载'),
    tr('字号、字体和高亮在设置里调'),
  ] },
  { icon: 'assistant', title: tr('终端里的助手'), items: [
    html`${tr('命令行输入')} <code>${tr('# 一句话')}</code> ${tr('回车，助手在这个终端里查看、动手、回答')}`,
    trHtml('要你决定时：{0} 选择，{1} 确认，也可以按数字', kbd('↑ ↓'), kbd('Enter')),
    trHtml('回答后直接接着问；{0} 回到命令行，执行中按 {1} 中断', kbd('Esc'), kbd('Esc')),
    tr('选中一段输出，右键"问 AI"，把它交给助手看'),
  ] },
  { icon: 'folder', title: tr('文件'), items: [
    tr('把本机文件拖进来就上传，拖到文件夹上就传进那个文件夹'),
    tr('新建、重命名、删除、下载都在右键菜单里'),
    tr('同名文件会问你：覆盖、跳过，还是两个都留'),
  ] },
  { icon: 'plan', title: tr('助手页'), items: [
    tr('查看类的问题直接回答；改动大的先给方案，点"执行方案"后自己做完并逐项验证'),
    trHtml('{0} 发送，{1} 换行；最多 4 个对话同时进行', kbd('Enter'), kbd('Shift Enter')),
    trHtml('左侧列表写明每个对话由谁发起、用了多少；拖右边缘调宽，{0} 收起或展开', kbd('Ctrl B')),
    tr('多步骤的工作有进度清单；工作中插话，已计划的改动会停下，查看照常完成'),
    tr('助手改过的文件会自动备份，可以一键撤销'),
  ] },
  { icon: 'shield', title: tr('安全'), items: [
    tr('删数据、停服务、重启、改防火墙或账户等操作，会先给出确切命令，你允许才执行'),
    tr('风险和完成由程序判定，不靠模型自觉：脚本按内容判断，改过的服务器改完必须再看一次'),
    tr('命令输出会发给你配置的模型；密码、私钥和常见令牌发送前会被隐藏'),
    tr('密码和密钥用系统加密保存在本机，不上传'),
  ] },
];

export function openHelp() {
  return dialog({
    icon: 'question', title: tr('使用说明'),
    wide: true,
    body: html`
      <div class="help-grid">
        ${SECTIONS.map(s => html`
          <section class="help-section">
            <h3 class="help-title">${ico(s.icon, 'sm')}${s.title}</h3>
            <ul class="help-list">${s.items.map(item => html`<li>${item}</li>`)}</ul>
          </section>`)}
      </div>
      <p class="text-xs text-muted help-foot">${trHtml('{0} 随时搜索主机和操作。', kbd('Ctrl K'))}</p>`,
    actions: [{ label: tr('知道了'), value: 'ok', tone: 'primary' }],
  });
}

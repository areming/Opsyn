// In-app update, shared by the notices (main.js) and Settings → 关于: start the background download,
// and restart into the new version once it is ready.
import { tr } from './i18n.mjs';
import { api, confirm, toast, fail } from './ui.js';

// Can this release be installed from inside the app (Windows installed copy or a replaceable macOS
// app, and the release has this computer's installer)?
export function canUpdateInApp(update) {
  return !!(update?.selfUpdate && update.result?.newer && update.result.installer);
}

export function downloadPercent(download) {
  return download?.total ? Math.min(100, Math.floor(download.received / download.total * 100)) : 0;
}

// Where the bar stands, in tenths of a percent; null (a bar that keeps moving) until the first percent
// is in: on a slow connection that takes a while, and a bar standing at 0 looks stuck.
export function downloadBar(download) {
  const share = download?.total ? download.received / download.total * 100 : 0;
  return share >= 1 ? Math.min(100, Math.floor(share * 10) / 10) : null;
}

export function startUpdate() {
  toast(tr('正在后台下载新版本，下载时可以照常使用'), { timeout: 4000 });
  return api.downloadUpdate().catch(fail);
}

// download: the ready download ({ version, elevate }).
export async function restartToUpdate(download) {
  if (!download) return;
  if (!await confirm({
    icon: 'refresh', title: tr('重启并更新到 {0}？', download.version),
    text: tr('打开的终端和文件连接会关闭，正在运行的助手对话会中断。安装完成后 Opsyn 会自动打开。')
      + (download.elevate ? tr('Opsyn 装给了所有用户，Windows 会先请求管理员权限，选“是”后继续。') : ''),
    action: tr('重启并更新'),
    tone: 'primary',
  })) return;
  toast(tr('正在准备安装，Opsyn 即将关闭…'), { timeout: 60000 });
  api.installUpdate({ tokens: lookTokens() }).catch(fail);
}

// The install window (shown while Opsyn is closed) takes the current palette and theme.
const LOOK = ['bg', 'sidebar-bg', 'panel', 'line', 'text', 'text-strong', 'hint', 'accent', 'accent-ink', 'danger'];
function lookTokens() {
  const style = getComputedStyle(document.documentElement);
  return Object.fromEntries(LOOK.map(name => [name, style.getPropertyValue(`--${name}`).trim()]));
}

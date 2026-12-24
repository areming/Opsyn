// Opsyn 2.0 main process: hosts, terminals, files, assistant, settings.
const { tr, setLanguage } = require('./i18n.cjs');
const { app, BrowserWindow, ipcMain, dialog, safeStorage, clipboard, Menu, shell, Tray, nativeImage, net, session: electronSession, systemPreferences, screen } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { Store } = require('./store.cjs');
const { openHosts } = require('./start.cjs');
const { SSHSession } = require('./ssh.cjs');
const { AgentService } = require('./agent/service.cjs');
const { PromptBroker } = require('./prompt-broker.cjs');
const { groupHosts } = require('./app/host-order.mjs');   // ESM, loaded synchronously (no top-level await)
const { cleanQuickTasks, quickTasks, QUICK_TASK_LIMITS } = require('./app/quick-tasks.mjs');
const { writeVerified, readRetrying } = require('./clipboard.cjs');
const localFiles = require('./local-files.cjs');
const { MAX_EDIT_BYTES, digest, decodeText, encodeText, EditSessions } = require('./text-edit.cjs');
const edits = new EditSessions();   // files open in the editor dialog
const { readSshConfig } = require('./ssh-config.cjs');
const configExport = require('./config-export.cjs');
const { Delegation } = require('./delegate.cjs');
const { RemoteControl } = require('./remote.cjs');
const { Telegram, apiBase } = require('./telegram.cjs');
const { migrate } = require('./migrate.cjs');
const { identityKey, probeInventory } = require('./host-os.cjs');
const atomicFile = require('./atomic-file.cjs');
const { readJson, writeJson } = require('./json-file.cjs');
const { iconFile, trayFrameFile, taskbarIdentity, pinnedDir, withDot } = require('./app-icon.cjs');
const { OwnActivity } = require('./own-activity.cjs');
const { conversationMarkdown } = require('./agent/export.cjs');
const { claudeExtension } = require('./claude-desktop.cjs');
const { leftOut } = require('./delegate-files.cjs');
const { useProxy } = require('./agent/proxy.cjs');
const { Partials, HERE } = require('./partials.cjs');
const { createRedactor } = require('./agent/redact.cjs');
const { macMenu } = require('./app-menu.cjs');
const { isPinName, pinKind, validSaved, pinWindowOptions, inside, dockEdge, stripBounds, dockedWindow, cardBounds, PIN_MIN, PIN_STRIP, PIN_PAD } = require('./pin.cjs');
const { HostMonitor } = require('./host-monitor.cjs');
const { PortForwards } = require('./forwards.cjs');
const { checkForUpdate, releaseUrl } = require('./update-check.cjs');
const { downloadInstaller, cleanDownloads, canSelfUpdate, needsElevation, runInstaller, startInstallWindow, lowDiskSpace, macBundle, prepareMac, swapMac } = require('./updater.cjs');

app.setName('Opsyn');
const root = path.join(__dirname, '..');
// userData is the data directory itself, so Electron's key for saved passwords lives with the data.
// Must run before app ready.
const dataPath = process.env.OPSYN_DATA_DIR || (app.isPackaged ? path.join(app.getPath('appData'), 'Opsyn') : path.join(root, 'data'));
app.setPath('userData', dataPath);

const indexUrl = pathToFileURL(path.join(root, 'dist/index.html')).href;
const connections = new Map();   // id -> SSHSession (terminal or sftp)
const transfers = new Map();     // id -> { controller }
const conflicts = new Map();     // id -> resolve
let partials;                    // partial files a transfer could not take back (partials.cjs)
let connectQuietly;              // hostId -> a session of its own, asking nothing (set when ready)
let window, store, agent, prompts, migration, preferences, delegation, remote;

function send(message) {
  if (window && !window.isDestroyed()) window.webContents.send('opsyn:event', message);
}

function trusted(event) {
  return window && event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame && event.senderFrame.url.split('#')[0] === indexUrl;
}

function handle(name, action) {
  ipcMain.handle('opsyn:' + name, async (event, ...args) => {
    if (!trusted(event)) throw new Error(tr('拒绝未授权请求'));
    return action(...args);
  });
}

function session(id) {
  const ssh = connections.get(id);
  if (!ssh) throw new Error(tr('连接已关闭'));
  return ssh;
}

// ---- preferences (theme, terminal) ------------------------------------------
// Window-button strip (Windows / Linux): the top bar's --bg and --muted tokens, one per theme.
const { PALETTES } = require('./ui/palettes.cjs');
const titleColors = (theme, palette) => (PALETTES[palette] || PALETTES.opsyn).title[theme === 'light' ? 'light' : 'dark'];
const titleBarOverlay = (theme, palette) => ({ ...titleColors(theme, palette), height: 47 });
// Tray and taskbar icons in the palette's colours, dark or light (app-icon.cjs). The installer, exe
// and shortcuts keep the default.
const fitTray = icon => (process.platform === 'win32' || icon.isEmpty() ? icon : icon.resize({ width: 22, height: 22 }));   // .ico carries its own sizes
const trayImage = look => fitTray(nativeImage.createFromPath(iconFile(look)));
// Installed on Windows, the taskbar button shows the window's icon only under an identity of its own
// (app-icon.cjs). Call after the window's icon is set. No relaunch icon: it would win over the
// window's; pinning the button makes a shortcut from the relaunch command, with the exe's icon.
function showTaskbarIcon(look) {
  if (process.platform !== 'win32' || !app.isPackaged || !window || window.isDestroyed()) return;
  const appId = taskbarIdentity(look, { dir: pinnedDir(app.getPath('appData')), exe: process.execPath, readLink: file => shell.readShortcutLink(file) });
  if (!appId) return;
  window.setAppDetails({ appId, relaunchCommand: `"${process.execPath}"`, relaunchDisplayName: 'Opsyn' });
  showBusy();   // a new identity is a new button
}
let windowIcon = '';
// Window buttons, window icon and tray follow the theme and palette as soon as they change.
function applyLook(look) {
  const { theme, palette } = look;
  if (process.platform === 'darwin') return;
  window?.setTitleBarOverlay?.(titleBarOverlay(theme, palette));
  if (windowIcon !== iconFile(look)) {   // every saved preference comes through here
    windowIcon = iconFile(look);
    window?.setIcon?.(windowIcon);
    showTaskbarIcon(look);
  }
  if (!trayTimer) tray?.setImage(stillTray(look));   // while animating, the next frame takes the new look
  else if (trayTimer === 'still') tray?.setImage(trayFrameImage(look, 4));
}
const PREFERENCE_DEFAULTS = { language: 'system', theme: 'dark', terminalFontSize: 14, terminalFont: 'jetbrains', terminalHighlights: true, hostView: 'grid' };
// Interface language: the saved choice, or the system's (Chinese for any zh-* locale, English otherwise).
// The window keeps the language it was opened with; changing it takes a restart (Settings offers one).
function systemLanguage() {
  const locale = (app.getPreferredSystemLanguages?.()[0] || app.getLocale() || '').toLowerCase();
  return locale.startsWith('zh') ? 'zh' : 'en';
}
const uiLanguage = () => (['zh', 'en'].includes(preferences.language) ? preferences.language : systemLanguage());
let windowLanguage = null;

function loadPreferences() {
  return { ...PREFERENCE_DEFAULTS, ...readJson(path.join(dataPath, 'preferences.json'), {}) };
}
function savePreferences(input) {
  const next = { ...preferences };
  if (['dark', 'light'].includes(input.theme)) next.theme = input.theme;
  if (['system', 'zh', 'en'].includes(input.language)) next.language = input.language;
  const palette = input.palette;
  if (typeof palette === 'string' && Object.hasOwn(PALETTES, palette)) next.palette = palette;
  if (Number.isInteger(input.terminalFontSize) && input.terminalFontSize >= 11 && input.terminalFontSize <= 22) next.terminalFontSize = input.terminalFontSize;
  if (['grid', 'list'].includes(input.hostView)) next.hostView = input.hostView;
  if ([1, 2, 4].includes(input.terminalLayout)) next.terminalLayout = input.terminalLayout;   // 整屏 / 两屏 / 四屏
  if (['jetbrains', 'cascadia', 'system'].includes(input.terminalFont)) next.terminalFont = input.terminalFont;
  if (typeof input.terminalHighlights === 'boolean') next.terminalHighlights = input.terminalHighlights;
  if (typeof input.closeToTray === 'boolean') next.closeToTray = input.closeToTray;
  if (typeof input.filesLocal === 'boolean') next.filesLocal = input.filesLocal;
  if (['name', 'size', 'modified'].includes(input.filesSort?.by)) next.filesSort = { by: input.filesSort.by, down: input.filesSort.down === true };
  // The assistant's conversation list: hidden, its width, the hosts folded away in it.
  if (typeof input.sessionsHidden === 'boolean') next.sessionsHidden = input.sessionsHidden;
  if (Number.isInteger(input.sessionsWidth) && input.sessionsWidth >= 220 && input.sessionsWidth <= 420) next.sessionsWidth = input.sessionsWidth;
  if (Array.isArray(input.sessionsFolded) && input.sessionsFolded.length <= 500 && input.sessionsFolded.every(id => typeof id === 'string' && id.length <= 100)) next.sessionsFolded = [...new Set(input.sessionsFolded)];
  // Where pinned windows were last left, per kind (src/pin.cjs).
  if (validSaved(input.pinBounds)) next.pinBounds = Object.fromEntries(Object.entries(input.pinBounds).map(([k, b]) => [k, { x: b.x, y: b.y, width: b.width, height: b.height }]));
  // Host groups folded away in lists (pickers).
  if (Array.isArray(input.collapsedGroups) && input.collapsedGroups.length <= 500 && input.collapsedGroups.every(name => typeof name === 'string' && name.length <= 100)) next.collapsedGroups = [...new Set(input.collapsedGroups)];
  // Group order the user dragged into place: names only (hosts keep their own group field).
  if (Array.isArray(input.groupOrder) && input.groupOrder.length <= 500 && input.groupOrder.every(name => typeof name === 'string' && name.length <= 100)) next.groupOrder = [...new Set(input.groupOrder)];
  // The assistant's quick-task tags, edited by the user (absent = the built-in defaults).
  if (Object.hasOwn(input, 'quickTasks')) { const list = cleanQuickTasks(input.quickTasks); if (list) next.quickTasks = list; }
  if (typeof input.trayHintShown === 'boolean') next.trayHintShown = input.trayHintShown;
  if (typeof input.updateCheck === 'boolean') next.updateCheck = input.updateCheck;
  if (typeof input.guideDone === 'boolean') next.guideDone = input.guideDone;
  if (typeof input.askedInTerminal === 'boolean') next.askedInTerminal = input.askedInTerminal;
  if (typeof input.updateSeen === 'string' && /^[\w.-]{1,40}$/.test(input.updateSeen)) next.updateSeen = input.updateSeen;
  // Card order the user dragged into place: host ids only; unknown ids are harmless and skipped.
  if (Array.isArray(input.hostOrder) && input.hostOrder.length <= 2000 && input.hostOrder.every(id => typeof id === 'string' && /^[\w-]{1,100}$/.test(id))) next.hostOrder = [...new Set(input.hostOrder)];
  writeJson(path.join(dataPath, 'preferences.json'), next, { indent: 2 });
  preferences = next;
  return preferences;
}

// ---- host key verification --------------------------------------------------
// again: a terminal reopening itself (nobody asked just now): only the key already trusted, no question.
function verifier({ quiet = false, again = false } = {}) {
  return async (host, fingerprint) => {
    const previous = store.known(host);
    if (previous === fingerprint) return true;
    if (again) throw new Error(tr('服务器指纹和记录的不一致，没有自动重连'));
    if (previous) {
      if (!quiet) await prompts.ask({ type: 'error', message: tr('服务器指纹变了，已拒绝连接'), detail: tr('{0} · {1}:{2}\n\n原指纹：{3}\n现指纹：{4}\n\n如果确认服务器换过密钥，请到"设置 → 已知主机"删除旧记录后重新连接。', host.name, host.address, host.port, previous, fingerprint), buttons: [tr('知道了')] });
      return false;
    }
    const { response } = await prompts.ask({ type: 'question', message: tr('第一次连接，请确认服务器身份'), detail: tr('{0} · {1}:{2}\n\n{3}\n\n请和服务器管理员提供的指纹核对。', host.name, host.address, host.port, fingerprint), buttons: [tr('取消'), tr('信任并连接')] });
    if (response !== 1) return false;
    const current = store.known(host);
    if (current && current !== fingerprint) return false;
    store.trust(host, fingerprint);
    return true;
  };
}

// A server's sign-in questions (a one-time code), put to the person in the window. Only for connections
// the person opens: other agents' work and a terminal reopening itself never bring up a dialog.
async function askSignIn(host, { title, text, questions, again }, ssh) {
  const gone = new AbortController();
  const closed = () => gone.abort();
  ssh.client.once('close', closed);
  try { return await prompts.askText({ host: { name: host.name, address: host.address, port: host.port, username: host.username }, title, text, questions, again }, { signal: gone.signal }); }
  finally { ssh.client.off('close', closed); }
}
const noAskAgain = () => { throw new Error(tr('重新登录需要输入验证码，没有自动重连')); };

// Everything saved here that must not appear in text that leaves this computer.
function savedSecrets() {
  const secrets = [];
  for (const host of store.data.hosts) if (host.encryptedPassword) try { secrets.push(store.password(host.id)); } catch { /* unreadable here: it was never used either */ }
  for (const channel of agent.store.config.channels) if (channel.encryptedKey) try { secrets.push(agent.store.key(channel.id)); } catch { /* the same */ }
  return secrets;
}

function credentialsFor(route, supplied = {}) {
  return Object.fromEntries(route.map(host => {
    const input = supplied[host.id] || {};
    return [host.id, host.auth === 'agent' ? {} : host.auth === 'key' ? { passphrase: String(input.passphrase || '') } : { password: input.password ?? store.password(host.id) }];
  }));
}

// Learn the OS of a host once connected (shown on host cards, given to the assistant).
const probed = new Map();
// Live metrics ride on the terminals the user opened: a terminal open means "online". File
// sessions linger in the background and the assistant's have no kind, so neither is sampled.
const monitor = new HostMonitor({ notify: message => send(message), seen: () => !window || window.isDestroyed() || (window.isVisible() && !window.isMinimized()) });
SSHSession.observe = (hostId, ssh) => {
  if (ssh.kind === 'terminal') monitor.attach(hostId, ssh);
  let key;
  try { key = identityKey(store.get(hostId)); } catch { return; }
  if (Date.now() - (probed.get(hostId + key) || 0) < 60000) return;
  probed.set(hostId + key, Date.now());
  probeInventory(ssh).then(info => {
    if (info && store.cacheInventory(hostId, info, key)) send({ type: 'hosts', hosts: store.list() });
  }).catch(() => {});
};

// again: a terminal reopening itself after its connection was lost. A failure is then an answer
// ({ message, retry }), retry saying whether another try may work.
async function openConnection(id, hostId, credentials, kind, size = {}, again = false) {
  if (typeof id !== 'string' || !/^[\w-]{1,100}$/.test(id) || connections.has(id)) throw new Error(tr('连接标识无效'));
  if (connections.size >= 24) throw new Error(tr('最多同时打开 24 个连接'));
  const route = store.route(hostId);
  const ssh = new SSHSession();
  ssh.kind = kind;
  ssh.hostId = hostId;   // from the start: a host being connected to cannot be deleted either
  connections.set(id, ssh);
  ssh.on('data', data => send({ type: 'data', id, data }));
  ssh.on('fault', message => send({ type: 'fault', id, message }));
  ssh.on('stage', message => send({ type: 'stage', id, message }));
  ssh.on('status', status => {
    send({ type: 'status', id, status, ...(ssh.ended ? { ended: true } : {}) });
    if (status === 'closed') connections.delete(id);   // a file being edited stays open: saving connects again
  });
  try {
    await ssh.connectRoute(route, credentialsFor(route, credentials), verifier({ again }), again ? noAskAgain : askSignIn);
    if (ssh.closed) throw new Error(tr('连接已取消'));
    if (kind === 'sftp') {
      const channel = await ssh.sftp();
      channel.on('close', () => ssh.close());
      ssh.emit('status', 'ready');
      delegation?.files.tidy(hostId, channel).catch(() => {});   // what earlier transfers left on this server
    } else {
      const cols = Number.isInteger(size.cols) ? Math.max(2, Math.min(size.cols, 500)) : 100;
      const rows = Number.isInteger(size.rows) ? Math.max(2, Math.min(size.rows, 500)) : 30;
      await ssh.shell(cols, rows, { paced: true });
    }
    return true;
  } catch (error) {
    ssh.close();
    connections.delete(id);
    if (again) return { message: error.message, retry: error.lost === true };
    throw error;
  }
}

// ---- port forwarding (forwards.cjs): turned on by the person in this window, never by an assistant ----
const forwards = new PortForwards({
  notify: state => send({ type: 'forwards', forwards: state }),
  connect: async (hostId, credentials, onSession) => {
    const route = store.route(hostId), ssh = new SSHSession();
    ssh.kind = 'forward';
    ssh.on('fault', () => {});   // the connection ends with it, and the forwards say so
    onSession(ssh);
    try { await ssh.connectRoute(route, credentialsFor(route, credentials), verifier(), askSignIn); return ssh; }
    catch (error) { ssh.close(); throw error; }
  },
});

// ---- transfers ----------------------------------------------------------------
async function runTransfer(id, direction, name, run) {
  const transferId = randomUUID();
  const controller = new AbortController();
  let asked = null;   // the conflict waiting for an answer
  const parts = partials.track(direction === 'upload' ? session(id).hostId : HERE);
  transfers.set(transferId, { controller });
  const notify = data => send({ type: 'transfer', id, transferId, direction, name, ...data });
  notify({ state: 'started' });
  try {
    const result = await run({
      signal: controller.signal, onPartial: parts.onPartial,
      onProgress: progress => notify({ state: 'running', ...progress }),
      conflict: 'ask',
      resolveConflict: info => new Promise(resolve => {
        const conflictId = asked = randomUUID();
        conflicts.set(conflictId, resolve);
        notify({ state: 'conflict', conflictId, name: info.name, conflictType: info.type, incoming: info.incoming, existing: info.existing });
      }),
    });
    notify({ state: 'done', files: result.files, bytes: result.bytes, ...leftOut(result) });
    return result;
  } catch (error) {
    notify({ state: error.name === 'AbortError' ? 'cancelled' : 'failed', message: error.message });
    if (error.name !== 'AbortError') throw error;
    return { cancelled: true };
  } finally {
    parts.end();
    transfers.delete(transferId);
    conflicts.delete(asked);   // cancelled while it was being asked
  }
}

// ---- update check ---------------------------------------------------------------
// Installed builds look for a newer release on GitHub shortly after start and twice a day; the
// user is told. On Windows (installed copy) and macOS (an Opsyn.app this user can replace) the user
// can update in place: the installer downloads in the background, and a restart installs it
// (updater.cjs). Elsewhere: the release page.
// Can be turned off in Settings.
const updateDir = path.join(process.env.LOCALAPPDATA || app.getPath('temp'), 'opsyn-updater');
const selfUpdate = canSelfUpdate({ platform: process.platform, packaged: app.isPackaged, execPath: process.execPath });
// download: { state: 'downloading' | 'ready' | 'failed', version, received, total, error }
let update = { checking: false, result: null, error: '', checkedAt: 0, selfUpdate, download: null };
let updateFile = '', downloadAbort = null, installing = false;
function publishUpdate(patch) {
  update = { ...update, ...patch };
  send({ type: 'update', update });
  return update;
}
async function runUpdateCheck() {
  if (update.checking) return update;
  publishUpdate({ checking: true });
  try {
    return publishUpdate({ checking: false, result: await checkForUpdate({ current: app.getVersion(), fetch: net.fetch }), error: '', checkedAt: Date.now() });
  } catch (error) {
    return publishUpdate({ checking: false, error: error.message, checkedAt: Date.now() });
  }
}
// Each download gets its own session: no HTTP cache (the installer is kept in updateDir) and, above
// all, its own connection. GitHub's downloads are HTTP/2, so a cancelled download's connection would
// be reused; when that one crawls, the next download waits behind it and receives nothing.
function downloadSession() {
  const own = electronSession.fromPartition(`opsyn-update-${Date.now()}`, { cache: false });
  return { fetch: (url, options) => own.fetch(url, options), close: () => own.closeAllConnections().catch(() => {}) };
}
async function downloadUpdate() {
  const result = update.result;
  if (!selfUpdate) throw new Error(tr('这个版本不能在应用内更新，请到发布页下载'));
  if (!result?.newer || !result.installer) throw new Error(tr('这个版本没有适用于本机的安装包，请到发布页下载'));
  if (update.download?.state === 'downloading' || (update.download?.state === 'ready' && update.download.version === result.latest)) return update;
  const version = result.latest;
  const abort = downloadAbort = new AbortController();
  const connection = downloadSession();
  publishUpdate({ download: { state: 'downloading', version, received: 0, total: result.installer.size, error: '' } });
  try {
    updateFile = await downloadInstaller({
      fetch: connection.fetch, installer: result.installer, dir: updateDir, signal: abort.signal,
      onProgress: ({ received, total }) => publishUpdate({ download: { state: 'downloading', version, received, total, error: '' } }),
    });
    const elevate = process.platform === 'win32' && needsElevation(path.dirname(process.execPath));   // installed for all users: Windows asks (UAC)
    return publishUpdate({ download: { state: 'ready', version, received: result.installer.size, total: result.installer.size, error: '', elevate } });
  } catch (error) {
    updateFile = '';
    if (abort.signal.aborted) return publishUpdate({ download: null });   // cancelled: back to "can update"
    return publishUpdate({ download: { state: 'failed', version, received: 0, total: result.installer.size, error: error.message } });
  } finally {
    downloadAbort = null;
    connection.close();
  }
}
// macOS: the new app is checked and copied in while Opsyn is open (the settings show it), then put in
// place once Opsyn has quit, and opened. A problem before that leaves this version as it is.
async function installMacUpdate() {
  const bundle = macBundle(process.execPath), download = update.download;
  const low = lowDiskSpace([path.dirname(bundle)]);
  if (low) throw new Error(tr('磁盘空间不足，更新未开始：{0} 剩余 {1} MB，安装约需 1 GB', low.drive, Math.floor(low.free / 1048576)));
  installing = true;
  publishUpdate({ download: { ...download, state: 'installing', error: '' } });
  try {
    const staged = await prepareMac({ file: updateFile, bundle, version: download.version, dir: updateDir });
    swapMac({ pid: process.pid, bundle, staged, reopen: true, dir: updateDir });
  } catch (error) {
    installing = false;
    publishUpdate({ download: { ...download, state: 'ready', error: error.message } });
    throw error;
  }
  updateFile = '';
  quitting = true;
  app.quit();
}
function scheduleUpdateChecks() {
  if (!app.isPackaged) return;   // development and test runs never reach out on their own
  // Not at the very start: right after an update the install window still has files of its own open there.
  const tick = () => {
    if (selfUpdate && !installing && update.download?.state !== 'downloading') try { cleanDownloads(updateDir, app.getVersion()); } catch {}
    if (preferences.updateCheck !== false) runUpdateCheck();
  };
  setTimeout(tick, 15000).unref?.();
  setInterval(tick, 12 * 60 * 60 * 1000).unref?.();
}

// ---- IPC ----------------------------------------------------------------------
function installHandlers() {
  handle('init', () => ({
    hosts: store.list(),
    preferences,
    migration,
    platform: process.platform,
    version: app.getVersion(),
    language: { window: windowLanguage, system: systemLanguage() },
    metrics: monitor.snapshot(),
    forwards: forwards.state(),
    update,
  }));
  handle('checkUpdate', () => runUpdateCheck());
  handle('downloadUpdate', () => downloadUpdate());
  handle('cancelUpdate', () => { downloadAbort?.abort(); return update; });
  // Restart into the new version: the install window comes up, Opsyn quits, the window runs the
  // installer and closes when the new version is open. Without the window: the installer as before.
  handle('installUpdate', async look => {
    if (update.download?.state !== 'ready' || !updateFile || installing) throw new Error(tr('新版本还没下载好'));
    if (process.platform === 'darwin') return installMacUpdate();
    const low = lowDiskSpace([path.dirname(process.execPath), app.getPath('temp')]);
    if (low) throw new Error(tr('磁盘空间不足，更新未开始：{0} 剩余 {1} MB，安装约需 1 GB', low.drive, Math.floor(low.free / 1048576)));
    installing = true;
    const file = updateFile;
    let shown = false;
    try {
      shown = await startInstallWindow({
        file, exe: process.execPath, pid: process.pid, version: update.download.version, current: app.getVersion(),
        elevate: !!update.download.elevate, tokens: look?.tokens, theme: preferences.theme,
        bounds: window && !window.isDestroyed() && !window.isMinimized() ? window.getBounds() : null,
        icon: iconFile(preferences),
      }, { dir: updateDir, script: path.join(__dirname, 'update-progress.ps1'), powershell: path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') });
    } catch {}
    // Without a window the installer is started here: when that fails (removed or blocked by an
    // antivirus program), Opsyn stays open, says so and can download it again.
    if (!shown) try { await runInstaller(file, { reopen: true }); }
    catch (error) {
      installing = false;
      updateFile = '';
      publishUpdate({ download: { ...update.download, state: 'failed', received: 0, error: tr('安装程序没能启动：{0}', error.message) } });
      return;
    }
    updateFile = '';
    quitting = true;
    app.quit();
  });
  handle('openRelease', url => {
    const safe = releaseUrl(url);
    if (!safe) throw new Error(tr('只能打开 Opsyn 的发布页'));
    return shell.openExternal(safe);
  });
  handle('savePreferences', input => {
    const saved = savePreferences(input || {});
    applyLook(saved);
    return saved;
  });
  handle('answerPrompt', (id, response) => prompts.answer(id, response));
  handle('answerQuestion', (id, answers) => prompts.answerText(id, answers));

  // hosts
  handle('saveHost', input => store.save(input));
  handle('setHostGroup', (ids, group) => store.setGroup(ids, group));
  handle('deleteHost', id => {
    if ([...connections.values()].some(ssh => ssh.hostId === id)) throw new Error(tr('请先关闭这台主机的终端和文件连接'));
    store.remove(id);
    forwards.stopHost(id);
    return store.list();
  });
  handle('pickKey', async () => {
    const result = await dialog.showOpenDialog(window, { title: tr('选择 SSH 私钥'), defaultPath: path.join(os.homedir(), '.ssh'), properties: ['openFile', 'showHiddenFiles'] });
    return result.canceled ? null : result.filePaths[0];
  });
  handle('previewSshConfig', () => {
    const { hosts, warnings } = readSshConfig({ homeDir: os.homedir() });
    const existing = store.list();
    return {
      hosts: hosts.map(host => ({
        ...host,
        duplicate: existing.some(h => h.address === host.address && Number(h.port) === Number(host.port) && h.username === host.username),
      })),
      warnings: warnings.slice(0, 20),
    };
  });
  handle('importSshConfig', ids => {
    if (!Array.isArray(ids)) throw new Error(tr('导入列表无效'));
    const { hosts } = readSshConfig({ homeDir: os.homedir() });
    const wanted = new Set(ids);
    // Jump hosts are listed before the hosts using them; keep that order and remap ids.
    const mapping = new Map();
    const needed = new Set();
    const mark = id => { if (!id || needed.has(id)) return; needed.add(id); mark(hosts.find(h => h.id === id)?.jumpHostId); };
    for (const id of wanted) mark(id);
    let imported = 0;
    for (const host of hosts) {
      if (!needed.has(host.id)) continue;
      const { id, ...input } = host;
      const duplicate = store.list().find(h => h.address === input.address && Number(h.port) === Number(input.port) && h.username === input.username && (h.jumpHostId || '') === (mapping.get(input.jumpHostId) || ''));
      if (duplicate) { mapping.set(id, duplicate.id); continue; }
      const before = new Set(store.list().map(h => h.id));
      const after = store.save({ ...input, jumpHostId: mapping.get(input.jumpHostId) || '', needsKeyFile: input.auth === 'key' && !input.keyPath });
      mapping.set(id, after.find(h => !before.has(h.id)).id);
      imported++;
    }
    return { hosts: store.list(), imported };
  });

  // To another computer: a sealed .opsyn file with the parts the user picks (src/config-export.cjs).
  // Secrets (host passwords, API keys) leave this process only inside the file, locked with the
  // export password; the page never sees them, only counts.
  const settingsHere = () => agent.store.config;
  handle('exportConfig', async ({ parts = {}, exportPassword } = {}) => {
    const data = {};
    const secrets = { hosts: new Map(), channels: new Map() };
    let unreadable = 0;
    if (Array.isArray(parts.hosts) && parts.hosts.length) {
      data.hosts = configExport.withJumpHosts(store.data.hosts, parts.hosts);
      if (exportPassword) for (const host of data.hosts) {
        if (!host.encryptedPassword) continue;
        try { secrets.hosts.set(host.id, store.password(host.id)); } catch { unreadable++; }
      }
    }
    if (parts.channels) {
      const { channels, activeId, fallbackId } = settingsHere();
      data.channels = { list: channels, activeId, fallbackId };
      if (exportPassword) for (const channel of channels) {
        if (!channel.encryptedKey) continue;
        try { secrets.channels.set(channel.id, agent.store.key(channel.id)); } catch { unreadable++; }
      }
    }
    if (parts.quickTasks) data.quickTasks = quickTasks(preferences);
    if (parts.security) data.security = agent.store.publicSettings().securityLevels;
    if (parts.settings) data.settings = { ...preferences };
    const text = configExport.buildExport(data, { secrets, exportPassword });
    const stamp = new Date().toISOString().slice(0, 10);
    const result = await dialog.showSaveDialog(window, {
      title: tr('导出配置'), defaultPath: path.join(app.getPath('documents'), tr('Opsyn-配置-{0}.opsyn', stamp)),
      filters: [{ name: tr('Opsyn 配置文件'), extensions: ['opsyn'] }],
    });
    if (result.canceled || !result.filePath) return null;
    fs.writeFileSync(result.filePath, text, { mode: 0o600 });
    return { path: result.filePath, hosts: data.hosts?.length || 0, channels: data.channels?.list.length || 0, secrets: secrets.hosts.size + secrets.channels.size, unreadable };
  });
  let pendingImport = null;   // the opened file, until it is imported or another one is opened
  handle('openConfigFile', async () => {
    const result = await dialog.showOpenDialog(window, { title: tr('导入配置'), properties: ['openFile'], filters: [{ name: tr('Opsyn 配置文件'), extensions: ['opsyn'] }, { name: tr('所有文件'), extensions: ['*'] }] });
    if (result.canceled || !result.filePaths[0]) return null;
    const file = result.filePaths[0];
    if (fs.statSync(file).size > 5 * 1024 * 1024) throw new Error(tr(configExport.BROKEN));
    const opened = configExport.readExport(fs.readFileSync(file, 'utf8'));
    pendingImport = opened;
    const existing = store.list();
    const channelsHere = settingsHere().channels;
    return {
      file: path.basename(file), exportedAt: opened.exportedAt, hasSecrets: !!opened.secrets,
      hosts: (opened.hosts || []).map(h => ({
        id: h.id, name: String(h.name || ''), address: String(h.address || ''), port: Number(h.port) || 22, username: String(h.username || ''),
        group: String(h.group || ''), duplicate: existing.some(e => configExport.sameEndpoint(e, h)),
      })),
      channels: (opened.channels?.list || []).map(c => ({ name: c.name, model: c.model, duplicate: channelsHere.some(e => e.baseUrl === c.baseUrl && e.model === c.model) })),
      quickTasks: opened.quickTasks?.length || 0,
      security: !!opened.security,
      settings: opened.settings ? Object.keys(opened.settings) : [],
    };
  });
  handle('importConfigFile', ({ parts = {}, exportPassword } = {}) => {
    const opened = pendingImport;
    if (!opened) throw new Error(tr('请重新选择要导入的文件'));
    // Wrong export password: nothing is imported, the page asks again.
    const secrets = exportPassword ? configExport.unlockSecrets(opened.secrets, exportPassword, opened.magic) : { hosts: new Map(), channels: new Map() };
    const report = { hosts: 0, existingHosts: 0, passwords: 0, needKey: 0, channels: 0, keys: 0, quickTasks: 0, security: false, settings: false, failed: [] };
    // Hosts: jump hosts first, re-linked; same address + port + user is skipped.
    if (Array.isArray(parts.hosts) && parts.hosts.length && opened.hosts) {
      const plan = configExport.planImport(opened.hosts, parts.hosts, store.list());
      const mapping = new Map();
      for (const { ref, input, duplicateOf } of plan) {
        if (duplicateOf) { mapping.set(ref, duplicateOf); report.existingHosts++; continue; }
        const keyHere = input.auth === 'key' && typeof input.keyPath === 'string' && fs.existsSync(input.keyPath.replace(/^~(?=$|[\\/])/, os.homedir()));
        const password = input.auth === 'password' ? secrets.hosts.get(ref) : undefined;
        const keep = password && safeStorage.isEncryptionAvailable();
        try {
          const before = new Set(store.list().map(h => h.id));
          const after = store.save({
            ...input, jumpHostId: mapping.get(input.jumpHostId) || '',
            ...(input.auth === 'key' && !keyHere ? { keyPath: '', needsKeyFile: true } : {}),
            ...(keep ? { password, rememberPassword: true } : {}),
          });
          mapping.set(ref, after.find(h => !before.has(h.id)).id);
          report.hosts++;
          if (keep) report.passwords++;
          if (input.auth === 'key' && !keyHere) report.needKey++;
        } catch (error) { report.failed.push(tr('{0}：{1}', input.name || input.address, error.message)); }
      }
    }
    // Model channels: added through the same checks as typing them in; same address + model is skipped.
    if (parts.channels && opened.channels) {
      const hadChannels = settingsHere().channels.length > 0;
      const mapping = new Map();
      for (const channel of opened.channels.list) {
        const same = settingsHere().channels.find(e => e.baseUrl === channel.baseUrl && e.model === channel.model);
        if (same) { mapping.set(channel.id, same.id); continue; }
        const apiKey = secrets.channels.get(channel.id);
        try {
          const before = new Set(settingsHere().channels.map(c => c.id));
          agent.configure({ op: 'save', channel: { name: channel.name, baseUrl: channel.baseUrl, model: channel.model, ...(channel.maxOutput ? { maxOutput: channel.maxOutput } : {}), ...(channel.effort ? { effort: channel.effort } : {}), ...(channel.tags ? { tags: channel.tags } : {}), ...(apiKey ? { apiKey } : {}) } });
          mapping.set(channel.id, settingsHere().channels.find(c => !before.has(c.id)).id);
          report.channels++;
          if (apiKey) report.keys++;
        } catch (error) { report.failed.push(tr('通道 {0}：{1}', channel.name || channel.model, error.message)); }
      }
      // A computer that had no channels takes over which one is in use and the fallback.
      if (!hadChannels) {
        const active = mapping.get(opened.channels.activeId);
        const fallback = mapping.get(opened.channels.fallbackId);
        try {
          if (active) agent.configure({ op: 'use', id: active });
          if (fallback && fallback !== active) agent.configure({ op: 'options', fallbackId: fallback });
        } catch (error) { report.failed.push(tr('通道设置：{0}', error.message)); }
      }
    }
    if (parts.security && opened.security) {
      try { agent.configure({ op: 'levels', levels: opened.security }); report.security = true; }
      catch (error) { report.failed.push(tr('安全级别：{0}', error.message)); }
    }
    const patch = {};
    if (parts.quickTasks && opened.quickTasks) {
      const incoming = cleanQuickTasks(opened.quickTasks) || [];
      const merged = configExport.mergeQuickTasks(quickTasks(preferences), incoming, QUICK_TASK_LIMITS.count);
      report.quickTasks = merged.length - quickTasks(preferences).length;
      patch.quickTasks = merged;
    }
    if (parts.settings && opened.settings) { Object.assign(patch, opened.settings); report.settings = true; }
    if (Object.keys(patch).length) {
      const saved = savePreferences(patch);   // validates every key, ignores the rest
      applyLook(saved);
    }
    pendingImport = null;
    return { ...report, failed: report.failed.slice(0, 10), hostList: store.list(), preferences };
  });

  // terminals and files
  // Saving stops the ones that were removed or changed: they would go on with the old ports.
  handle('saveForwards', (hostId, list) => {
    const before = store.get(hostId).forwards || [];
    const hosts = store.saveForwards(hostId, list), now = store.get(hostId).forwards || [];
    const same = (a, b) => b && ['remoteHost', 'remotePort', 'localPort'].every(k => a[k] === b[k]);
    for (const forward of before) if (!same(forward, now.find(f => f.id === forward.id))) forwards.stop(hostId, forward.id);
    return hosts;
  });
  const forwardOf = (hostId, id) => (store.get(hostId).forwards || []).find(f => f.id === id) || (() => { throw new Error(tr('端口转发不存在')); })();
  handle('startForward', (hostId, id, credentials) => forwards.start(hostId, forwardOf(hostId, id), credentials));
  handle('stopForward', (hostId, id) => forwards.stop(hostId, id));
  handle('openForward', (hostId, id) => {
    const forward = forwardOf(hostId, id), entry = forwards.get(hostId, id);
    if (entry?.state !== 'on') throw new Error(tr('端口转发没有开启'));
    return shell.openExternal(`${[443, 8443, 9443].includes(forward.remotePort) ? 'https' : 'http'}://127.0.0.1:${entry.port}/`);
  });
  handle('connect', (id, hostId, credentials, size, again) => openConnection(id, hostId, credentials, 'terminal', size, again === true));
  handle('connectFiles', (id, hostId, credentials) => openConnection(id, hostId, credentials, 'sftp'));
  handle('disconnect', id => { connections.get(id)?.close(); connections.delete(id); edits.dropConnection(id); });
  handle('resize', (id, cols, rows) => session(id).resize(cols, rows));
  // Read once by the preload, synchronously, so the page renders in its language from the first frame.
  ipcMain.on('opsyn:lang', event => { event.returnValue = trusted(event) ? (windowLanguage ||= uiLanguage()) : 'zh'; });
  // Restart to switch the interface language (open terminals close, like quitting).
  // A pinned window's "open in the main window", and a question it needs answered there.
  handle('showWindow', () => showWindow());
  // A docked strip double-clicked, or the pinned window asked for from the main window: open the
  // card to work in.
  handle('pinOpen', name => {
    const [child, pin] = pinNamed(name);
    if (!child) return;
    if (pin.edge && pin.mode !== 'card') setPinMode(child, pin, 'card');
    child.focus();
  });
  // A strip dragged: it stays a strip (its window just the strip now, no preview) and follows the
  // pointer until it is let go; grab is where on the strip it was taken.
  handle('pinDrag', (name, grab) => {
    const [child, pin] = pinNamed(name);
    if (!child || pin.mode !== 'strip' || pin.dragging) return null;
    const at = screen.getCursorScreenPoint();
    const offset = { x: Math.round(Math.min(Math.max(grab.x, 0), PIN_STRIP.width)), y: Math.round(Math.min(Math.max(grab.y, 0), PIN_STRIP.height)) };
    pin.dragging = true;
    pin.over = false;
    passThrough(child, false);
    send({ type: 'pin-dock', name: pin.name, edge: '', mode: 'strip', pop: '', dragging: true, strip: { x: 0, y: 0 }, peek: null });
    child.setBounds({ x: at.x - offset.x, y: at.y - offset.y, ...PIN_STRIP });
    clearInterval(pin.follow);
    pin.follow = setInterval(() => {
      if (child.isDestroyed()) return clearInterval(pin.follow);
      const p = screen.getCursorScreenPoint();
      // setBounds, not setPosition: on a scaled screen a move alone lets the size creep.
      child.setBounds({ x: Math.round(p.x - offset.x), y: Math.round(p.y - offset.y), ...PIN_STRIP });
    }, 16);
    return true;
  });
  // Let go: at an edge it docks there; elsewhere it opens as a card under the pointer.
  handle('pinDrop', name => {
    const [child, pin] = pinNamed(name);
    if (!child || !pin.dragging) return;
    clearInterval(pin.follow);
    pin.follow = null;
    pin.dragging = false;
    const at = screen.getCursorScreenPoint();
    const area = screen.getDisplayNearestPoint(at).workArea;
    const edge = dockEdge(at, area);
    if (edge) return dock(child, pin, edge, child.getBounds(), area);
    const strip = child.getBounds(), size = pin.size;
    pin.edge = ''; pin.strip = null;
    setPinMode(child, pin, 'free');
    // Where the strip was, its bar under the pointer as it was on the strip, kept on the screen.
    const x = Math.min(Math.max(strip.x + (strip.width - size.width) / 2, area.x), area.x + area.width - size.width);
    const y = Math.min(Math.max(strip.y - PIN_PAD.height / 2 + 4, area.y), area.y + area.height - size.height);
    child.setBounds({ x: Math.round(x), y: Math.round(y), ...size });
    child.focus();
  });
  handle('relaunch', () => { updateFile = ''; app.relaunch(); quitting = true; app.quit(); });   // a downloaded update waits for the next quit
  ipcMain.on('opsyn:write', (event, id, data) => {
    if (!trusted(event)) return;
    try { session(id).write(data); } catch (error) { send({ type: 'fault', id, message: error.message }); }
  });
  // How much of a terminal's output the page has shown: the rest waits on the server (ssh.cjs).
  ipcMain.on('opsyn:shown', (event, id, bytes) => { if (trusted(event) && Number.isInteger(bytes) && bytes > 0) connections.get(id)?.shown(bytes); });
  handle('listRemote', (id, directory) => session(id).list(directory));
  handle('mkdirRemote', (id, directory) => session(id).mkdirp(directory));
  handle('createRemote', (id, target) => session(id).createFile(target));
  handle('renameRemote', (id, from, to) => session(id).rename(from, to));
  handle('setRemoteMode', (id, target, mode) => session(id).setMode(target, mode));
  handle('viewing', page => { viewing = String(page); activityChanged(); });   // which page the window shows
  handle('removeRemote', async (id, target, isDirectory) => {
    const ssh = session(id);
    if (!isDirectory) return ssh.removeFile(target);
    const { response } = await prompts.ask({ type: 'warning', message: tr('删除文件夹 {0} 及其全部内容？', path.posix.basename(target)), detail: tr('{0}\n\n删除后无法恢复。', target), buttons: [tr('取消'), tr('删除文件夹')] });
    if (response !== 1) return { cancelled: true };
    return ssh.removeDirectory(target, { force: true });
  });
  // One file that fails does not hold up the others: each says so in the list of transfers.
  const each = async (ssh, items, run) => {
    const results = [], errors = [];
    for (const item of items) {
      try { results.push(await run(item)); } catch (error) { errors.push(error); if (ssh.closed) break; }
    }
    if (errors.length) throw errors.length === 1 ? errors[0] : new Error(tr('{0} 项没有传输成功，原因见传输列表', errors.length));
    return results;
  };
  handle('upload', async (id, remoteDirectory, localPaths) => {
    const ssh = session(id);
    let paths = Array.isArray(localPaths) ? localPaths.filter(p => typeof p === 'string' && path.isAbsolute(p)) : [];
    if (!paths.length) {
      const result = await dialog.showOpenDialog(window, { title: tr('上传到服务器'), properties: ['openFile', 'multiSelections'] });
      if (result.canceled) return { cancelled: true };
      paths = result.filePaths;
    }
    return each(ssh, paths, local => runTransfer(id, 'upload', path.basename(local), options => ssh.upload(local, remoteDirectory, options)));
  });
  handle('uploadFolder', async (id, remoteDirectory) => {
    const result = await dialog.showOpenDialog(window, { title: tr('上传文件夹'), properties: ['openDirectory'] });
    if (result.canceled) return { cancelled: true };
    return runTransfer(id, 'upload', path.basename(result.filePaths[0]), options => session(id).upload(result.filePaths[0], remoteDirectory, options));
  });
  // Into the folder open in the local pane, or (no folder given) one the user picks now.
  handle('download', async (id, remotePaths, localDirectory) => {
    const ssh = session(id);
    let target;
    if (localDirectory != null) target = localFiles.checkLocalFolder(localDirectory);
    else {
      const result = await dialog.showOpenDialog(window, { title: tr('下载到…'), defaultPath: path.join(os.homedir(), 'Downloads'), properties: ['openDirectory', 'createDirectory'] });
      if (result.canceled) return { cancelled: true };
      target = result.filePaths[0];
    }
    await each(ssh, remotePaths, remote => runTransfer(id, 'download', path.posix.basename(remote), options => ssh.download(remote, target, options)));
    return { directory: target };
  });
  handle('cancelTransfer', transferId => transfers.get(transferId)?.controller.abort());
  handle('answerConflict', (conflictId, answer) => {
    const resolve = conflicts.get(conflictId);
    if (!resolve) return false;
    conflicts.delete(conflictId);
    resolve(answer);
    return true;
  });
  // Editor dialog (files page). Opening reads the file and starts an edit session; a save names
  // that session (never a path from the page) and is refused when the file changed meanwhile.
  const readForEdit = async (side, ssh, target) => {
    if (side === 'remote') return ssh.readFile(target, MAX_EDIT_BYTES);
    if (side !== 'local' || typeof target !== 'string' || !path.isAbsolute(target)) throw new Error(tr('文件路径无效'));
    const stats = await fs.promises.stat(target);
    if (!stats.isFile()) throw new Error(tr('这不是文件'));
    if (stats.size > MAX_EDIT_BYTES) throw new Error(tr('文件超过 {0} MB，请用本机软件编辑', MAX_EDIT_BYTES / 1024 / 1024));
    return fs.promises.readFile(target);
  };
  handle('openText', async (side, connectionId, target) => {
    const ssh = side === 'remote' ? session(connectionId) : null;
    const buffer = await readForEdit(side, ssh, target);
    const { text, eol, bom } = decodeText(buffer);
    const editId = edits.open({ side, connectionId: ssh ? connectionId : null, hostId: ssh?.hostId, path: target, hash: digest(buffer), eol, bom });
    return { editId, text, eol, bom, size: buffer.length };
  });
  handle('saveText', async (editId, text, options = {}) => {
    const edit = edits.get(editId);
    const next = encodeText(text, edit);
    if (edit.side === 'remote') {
      // The connection it was opened over; when that has gone meanwhile, one of its own for this save.
      const open = connections.get(edit.connectionId);
      const own = open?.connected ? null : await connectQuietly(edit.hostId).catch(error => { throw new Error(tr('连接已断开，重新连接没有成功：{0}。内容还在编辑框里', error.message)); });
      const ssh = own || open;
      try {
        const now = await readForEdit('remote', ssh, edit.path);
        edits.check(editId, now, { force: options?.force === true || edit.interrupted });
        await ssh.writeFileInPlace(edit.path, next, now).catch(error => { edit.interrupted = error.damaged === true; throw error; });
        const back = await readForEdit('remote', ssh, edit.path);
        if (digest(back) !== digest(next)) throw new Error(tr('保存后读回的内容不一致，请重新打开文件检查'));
        edit.interrupted = false;
      } finally { own?.close(); }
    } else {
      edits.check(editId, await readForEdit('local', null, edit.path), { force: options?.force === true });
      // This computer: write a temp file next to it and swap it in (keeps the old file intact on failure).
      // Through a link: the file it points to is replaced, the link stays.
      const target = await fs.promises.realpath(edit.path);
      const temporary = `${target}.opsyn-${randomUUID()}.tmp`;
      const { mode } = await fs.promises.stat(target);
      try { await fs.promises.writeFile(temporary, next, { mode }); await atomicFile.rename(temporary, target); }
      catch (error) { await fs.promises.unlink(temporary).catch(() => {}); throw error; }
    }
    edits.saved(editId, next);
    return { size: next.length };
  });
  handle('closeText', editId => { edits.close(editId); });
  // Local pane (read only). No folder: where it starts.
  handle('listLocal', folder => localFiles.listLocal(folder === undefined || folder === null ? (process.env.OPSYN_LOCAL_START || localFiles.startFolder()) : folder));
  // A folder is opened; a file is shown where it lies, never opened with whatever program it belongs to.
  // (On macOS a folder with an extension may be a program.)
  handle('showInFolder', target => {
    if (typeof target !== 'string' || !path.isAbsolute(target)) return;
    const folder = fs.statSync(target, { throwIfNoEntry: false })?.isDirectory() && !(process.platform === 'darwin' && path.extname(target));
    if (folder) shell.openPath(target); else shell.showItemInFolder(target);
  });

  // known hosts
  handle('knownHosts', () => Object.entries(store.data.knownHosts).map(([key, fingerprint]) => {
    const [address, port] = JSON.parse(key);
    return { key, address, port, fingerprint };
  }));
  handle('forgetHostKey', key => store.forget(key));

  // clipboard
  // Electron 44 made the clipboard asynchronous (it returns promises); await keeps both kinds working.
  // Writes are read back and retried: another program holding the clipboard drops them silently.
  handle('readClipboard', () => readRetrying(clipboard));
  handle('writeClipboard', text => writeVerified(clipboard, text));
  handle('editMenu', readOnly => {
    Menu.buildFromTemplate([
      { role: 'cut', label: tr('剪切'), enabled: !readOnly },
      { role: 'copy', label: tr('复制') },
      { role: 'paste', label: tr('粘贴'), enabled: !readOnly },
      { type: 'separator' },
      { role: 'selectAll', label: tr('全选') },
    ]).popup({ window });
  });

  // assistant
  handle('agentState', () => agent.state());
  handle('storage', () => ({ ...agent.storage(), folder: dataPath }));
  handle('openDataFolder', () => shell.openPath(dataPath));
  // Remote control (Settings). The bot's token goes in here and never comes back out.
  handle('remoteInfo', () => remote.info());
  handle('remoteToken', token => remote.setToken(token));
  handle('remoteEnable', on => remote.setEnabled(on === true));
  handle('remoteForget', () => remote.forget());
  handle('remoteHosts', ids => remote.setHosts(ids));
  handle('remotePair', () => {
    const info = remote.pair(), qr = require('qrcode-generator')(0, 'M');
    qr.addData(info.pairing.link);
    qr.make();
    const size = qr.getModuleCount();
    return { ...info, qr: Array.from({ length: size }, (_r, y) => Array.from({ length: size }, (_c, x) => (qr.isDark(y, x) ? '1' : '0')).join('')).join('') };
  });
  handle('remoteCheck', () => remote.check());
  handle('remoteCancelPair', () => remote.cancelPair());
  handle('remoteUnbind', () => remote.unbind());
  handle('remoteOpen', what => {
    const url = what === 'bind' ? remote.info().pairing?.link : 'https://t.me/BotFather';
    if (url) return shell.openExternal(url);
  });
  handle('delegateInfo', () => delegation.info());
  handle('delegateEnable', enabled => delegation.setEnabled(enabled === true));
  handle('delegateRotate', () => delegation.rotate());
  handle('delegateCancelTransfer', id => { delegation.cancelTransfer({ transferId: String(id) }); });
  // One-click add in editors that take an install link. Built here from the live link, never from
  // the page, so only these two fixed addresses can be opened.
  handle('delegateInstall', async target => {
    const { link } = delegation.info();
    if (target === 'claude') {
      const file = path.join(claudeDir(), 'opsyn.mcpb');
      fs.mkdirSync(claudeDir(), { recursive: true });
      fs.writeFileSync(file, claudeExtension({ link, about: await delegation.introduce(), icon: fs.readFileSync(path.join(__dirname, '..', 'assets', 'opsyn.png')) }), { mode: 0o600 });
      // Claude Desktop answers for claude:// links. Without it the system would only ask which program to use.
      if (!app.getApplicationNameForProtocol('claude://')) return { file };
      return await shell.openPath(file) ? { file } : { opened: true };
    }
    if (target === 'claude-download') return shell.openExternal('https://claude.ai/download');
    if (target === 'vscode') return shell.openExternal('vscode:mcp/install?' + encodeURIComponent(JSON.stringify({ name: 'opsyn', type: 'http', url: link })));
    if (target === 'cursor') return shell.openExternal('cursor://anysphere.cursor-deeplink/mcp/install?name=opsyn&config=' + encodeURIComponent(Buffer.from(JSON.stringify({ url: link })).toString('base64')));
    throw new Error(tr('不支持的智能体'));
  });
  handle('agentTask', id => agent.task(id));
  // A conversation as a Markdown file. What was saved had its secrets hidden as it came in; hidden once
  // more here, with everything saved on this computer, as the file is meant to leave it.
  handle('agentExport', async ({ id, output } = {}) => {
    const task = agent.store.get(String(id));
    const names = ids => ids.map(hostId => store.data.hosts.find(h => h.id === hostId)?.name || tr('已删除的主机'));
    const text = createRedactor(savedSecrets()).text(conversationMarkdown(task, { names, output: output === true }));
    const name = String(task.title || tr('对话')).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim().slice(0, 60);
    const result = await dialog.showSaveDialog(window, {
      title: tr('导出对话'), defaultPath: path.join(app.getPath('documents'), `${name} ${new Date().toISOString().slice(0, 10)}.md`),
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    });
    if (result.canceled || !result.filePath) return null;
    fs.writeFileSync(result.filePath, text, { mode: 0o600 });
    return { path: result.filePath };
  });
  handle('agentConfigure', input => agent.configure(input));
  handle('agentTest', input => agent.test(input || {}));
  handle('agentModels', input => agent.models(input || {}));
  handle('agentStart', input => ({ id: agent.start(input).id }));
  handle('agentFollowup', input => agent.followup(input));
  handle('agentResume', input => ({ id: agent.resume(input).id }));
  handle('agentAnswer', input => ({ id: agent.answer(input).id }));
  handle('agentExecutePlan', input => ({ id: agent.executePlan(input).id }));
  handle('agentApprove', input => ({ id: agent.approve(input).id }));
  // The person in this window: no by / note (those name a delegating agent).
  handle('agentCleanup', ({ id, requestId, credentials } = {}) => ({ id: agent.cleanup({ id, requestId, credentials }).id }));
  handle('agentDeclineCleanup', ({ id, requestId } = {}) => ({ id: agent.declineCleanup({ id, requestId }).id }));
  handle('agentChooseFormat', ({ id, requestId, accept, credentials } = {}) => ({ id: agent.chooseFormat({ id, requestId, accept: !!accept, credentials }).id }));
  handle('agentMoveChannel', ({ id, from, to } = {}) => agent.moveChannel({ id, from, to }));
  handle('agentPause', async id => { await agent.pause(id); return agent.state(); });
  handle('agentRemove', async input => {
    const { id, clean = false, credentials = {} } = typeof input === 'string' ? { id: input } : input || {};
    const result = await agent.remove(id, { clean: !!clean, credentials });
    return { ...result, state: agent.state() };
  });
  handle('agentRecover', input => agent.recover(input));
  handle('agentArchive', input => agent.archive(input || {}));
  handle('agentSetChannel', input => agent.setChannel({ id: input?.id, channelId: input?.channelId || '' }));
  handle('agentAddHosts', input => agent.addHosts(input || {}));
  handle('agentAddAttachments', paths => {
    const files = Array.isArray(paths) ? paths.filter(p => typeof p === 'string' && path.isAbsolute(p)) : [];
    if (!files.length) throw new Error(tr('没有可添加的文件'));
    return agent.attachments.importFiles(files);
  });
  handle('agentPickAttachments', async () => {
    const result = await dialog.showOpenDialog(window, { title: tr('添加附件（单个最多 25 MB）'), properties: ['openFile', 'multiSelections'] });
    return result.canceled ? [] : agent.attachments.importFiles(result.filePaths);
  });
  handle('agentDropAttachment', id => agent.attachments.drop(id));
}

function createWindow() {
  window = new BrowserWindow({
    width: 1360, height: 860, minWidth: 1000, minHeight: 680,
    show: false, autoHideMenuBar: true, title: 'Opsyn',
    backgroundColor: titleColors(preferences.theme, preferences.palette).color,
    // The app draws its own top bar; the system keeps only the window buttons, in our colors.
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 10, y: 17 } }
      : { titleBarStyle: 'hidden', titleBarOverlay: titleBarOverlay(preferences.theme, preferences.palette) }),
    icon: windowIcon = iconFile(preferences),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  showTaskbarIcon(preferences);
  // The only window the page may open: a terminal pinned out of it, as a blank page it draws itself.
  window.webContents.setWindowOpenHandler(({ url, frameName }) => (url === 'about:blank' && isPinName(frameName)
    ? { action: 'allow', overrideBrowserWindowOptions: pinOptions(pinKind(frameName)) }
    : { action: 'deny' }));
  window.webContents.on('did-create-window', (child, { frameName }) => { if (isPinName(frameName)) keepPinned(child, frameName); });
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.once('ready-to-show', () => window.show());
  // A page loaded anew knows nothing of what the one before it still had to show.
  window.webContents.on('did-finish-load', () => { for (const ssh of connections.values()) ssh.shown(Infinity); });
  for (const event of ['focus', 'blur', 'show', 'hide', 'minimize', 'restore']) window.on(event, activityChanged);
  for (const event of ['show', 'restore']) window.on(event, () => monitor.wake());
  // Closing the window keeps Opsyn (and its terminals) running in the tray, like most desktop
  // tools; the tray menu quits. The first time, say where it went.
  window.on('close', event => {
    if (quitting) return;
    // macOS: an app outlives its window; the Dock icon brings it back, Cmd+Q quits.
    if (process.platform === 'darwin') {
      event.preventDefault();
      if (!window.isFullScreen()) return window.hide();
      window.once('leave-full-screen', () => window.hide());   // hiding a full-screen window leaves a black space
      return window.setFullScreen(false);
    }
    if (!tray || preferences.closeToTray === false) return;
    event.preventDefault();
    window.hide();
    if (!preferences.trayHintShown) {
      tray.displayBalloon?.({ title: tr('Opsyn 还在运行'), content: tr('终端连接保持不断。点托盘图标打开，右键可以退出。'), iconType: 'info' });
      savePreferences({ trayHintShown: true });
    }
  });
  window.loadURL(indexUrl);
}

// ---- pinned terminals and conversations ---------------------------------------------------
// A terminal or conversation pinned out of the window: a small transparent window over every other
// one, where the page draws a card with a pin in it (src/app/pin.js). It runs no code of its own;
// its IPC calls are refused like any other window's (trusted()).
// mode: 'free' (a card anywhere), or docked at edge: 'strip' (watch; its details show beside it on
// the pointer) or 'card' (work in it, while it has the focus). size: the card's, docked.
const pins = new Map();   // window -> { name, kind, mode, edge, size, strip, moving, over }
let pinSaveTimer = null;
const savedPins = () => (validSaved(preferences.pinBounds) ? preferences.pinBounds : {});
const pinNamed = name => [...pins].find(([w, p]) => p.name === name && !w.isDestroyed()) || [];
function pinOptions(kind) {
  return pinWindowOptions({
    kind,
    saved: savedPins()[kind],
    open: [...pins.keys()].filter(w => !w.isDestroyed()).map(w => w.getBounds()),
    displays: screen.getAllDisplays().map(d => d.workArea),
    near: screen.getDisplayMatching(window.getBounds()).workArea,
  });
}
function keepPinned(child, name) {
  const kind = pinKind(name);
  const pin = { name, kind, mode: 'free', edge: '', size: null, strip: null, moving: false, over: false, dragging: false };
  pins.set(child, pin);
  pinsThrottle();
  child.setAlwaysOnTop(true, 'floating');   // above other apps' windows (not full-screen ones)
  if (process.platform === 'darwin') child.setVisibleOnAllWorkspaces(true);
  child.setMenu?.(null);
  child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  child.webContents.on('will-navigate', event => event.preventDefault());
  // The next pinned window opens where a free one was last left.
  const remember = () => {
    if (pin.mode !== 'free') { if (pin.mode === 'card' && !pin.moving) pin.size = sizeOf(child.getBounds()); return; }   // resized while open at its edge
    clearTimeout(pinSaveTimer);
    pinSaveTimer = setTimeout(() => { if (!child.isDestroyed() && pin.mode === 'free') savePreferences({ pinBounds: { ...savedPins(), [kind]: child.getBounds() } }); }, 400);
  };
  child.on('move', remember);
  child.on('resize', remember);
  // Clicked: above the other pinned windows. Another window clicked: a docked card folds back.
  child.on('focus', () => child.moveTop());
  child.on('blur', () => { if (pin.edge && pin.mode === 'card' && !pin.moving) setPinMode(child, pin, 'strip'); });
  // Dragged by its bar and let go (a strip is dragged by the page: pinDrag, pinDrop).
  child.on('will-move', () => { pin.moving = true; });
  child.on('moved', () => { pin.moving = false; if (pin.mode !== 'strip') dropped(child, pin); });
  child.on('closed', () => { clearInterval(pin.follow); pins.delete(child); pinsThrottle(); });
}
// A pinned card runs on the main page's code (its timers, the terminal's writes, the assistant's
// drawing). With the main window closed to the tray or minimized, Chromium slows a hidden page's
// timers to about once a second, and the card on screen stutters. While a card is out, the page
// keeps its pace; with none, hidden, it may slow down again.
function pinsThrottle() {
  if (window && !window.isDestroyed()) window.webContents.setBackgroundThrottling(![...pins.keys()].some(w => !w.isDestroyed()));
}
const sizeOf = b => ({ width: b.width, height: b.height });
// Let go: near an edge it docks there as a strip; away, a free card.
function dropped(child, pin) {
  const bounds = child.getBounds();
  const at = screen.getCursorScreenPoint();
  const area = screen.getDisplayNearestPoint(at).workArea;
  const edge = dockEdge(at, area);
  if (!edge) {
    if (pin.edge) { pin.edge = ''; pin.strip = null; setPinMode(child, pin, 'free'); }
    return;
  }
  pin.size = sizeOf(bounds);
  dock(child, pin, edge, bounds, area);
}
// At an edge, a strip: where the card or strip let go there was, past strips already at that edge.
function dock(child, pin, edge, bounds, area) {
  pin.edge = edge;
  const taken = [...pins].filter(([w, p]) => w !== child && p.edge === edge && p.strip).map(([, p]) => p.strip);
  pin.strip = stripBounds(edge, bounds, area, taken);
  setPinMode(child, pin, 'strip');
  child.blur();
  watchStrips();
}
// A docked window lets the pointer through to what is under it except on its strip; on the strip,
// its details show beside it. Read from where the pointer is on the screen (a window letting the
// pointer through hears nothing of it).
const passThrough = (child, through) => child.setIgnoreMouseEvents(through);
let stripTimer = null;
function watchStrips() {
  if (stripTimer) return;
  stripTimer = setInterval(() => {
    const strips = [...pins].filter(([w, p]) => p.mode === 'strip' && !p.dragging && !w.isDestroyed());
    if (!strips.length) { clearInterval(stripTimer); stripTimer = null; return; }
    const at = screen.getCursorScreenPoint();
    for (const [child, pin] of strips) {
      // On the strip it shows its preview; then the preview holds it too (to scroll in it).
      const over = inside(at, pin.strip) || (pin.over && !!pin.keep && inside(at, pin.keep));
      if (over === pin.over) continue;
      pin.over = over;
      passThrough(child, !over);
      send({ type: 'pin-over', name: pin.name, over });
    }
  }, 80);
}
function setPinMode(child, pin, mode) {
  if (child.isDestroyed()) return;
  pin.mode = mode;
  const area = pin.strip && screen.getDisplayMatching(pin.strip).workArea;
  const docked = mode === 'strip' ? dockedWindow(pin.edge, pin.strip, area, pin.size || undefined) : null;
  // The page lays the card out first (src/app/pin.js), then the window takes its size.
  send({ type: 'pin-dock', name: pin.name, edge: pin.edge, mode, pop: docked?.pop || '', strip: docked?.strip || null, peek: docked?.peek || null });
  pin.over = false;
  if (mode === 'strip') {
    // The strip and its preview on the screen (the gap between them included).
    const b = docked.bounds, p = docked.peek, s = pin.strip;
    const x = Math.min(s.x, b.x + p.x), y = Math.min(s.y, b.y + p.y);
    pin.keep = { x, y, width: Math.max(s.x + s.width, b.x + p.x + p.width) - x, height: Math.max(s.y + s.height, b.y + p.y + p.height) - y };
    child.setMinimumSize(1, 1);
    child.setBounds(docked.bounds);
    passThrough(child, true);
    watchStrips();
    return;
  }
  passThrough(child, false);
  if (mode === 'card') child.setBounds(cardBounds(pin.edge, pin.strip, pin.size, area));
  child.setMinimumSize(PIN_MIN.width, PIN_MIN.height);
  if (mode === 'card') child.moveTop();
}

// ---- tray (Windows / Linux) -------------------------------------------------------------
let tray = null, quitting = false, started = false;
function showWindow() {
  if (!window || window.isDestroyed()) return createWindow();
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}
function trayMenu() {
  // Same sections as the in-app host pickers: a disabled group title, then that group's hosts.
  const sections = groupHosts(store.list(), preferences.hostOrder, preferences.groupOrder);
  const openTerminal = h => ({ label: h.name, click: () => { showWindow(); send({ type: 'navigate', page: 'terminal', params: { hostId: h.id } }); } });
  const items = sections.flatMap((s, i) => [
    ...(s.name ? [...(i ? [{ type: 'separator' }] : []), { label: s.name, enabled: false }] : []),
    ...s.hosts.map(openTerminal),
  ]);
  const terminals = [...connections.values()].filter(ssh => ssh.kind === 'terminal' && !ssh.closed).length;
  return Menu.buildFromTemplate([
    { label: tr('打开 Opsyn'), click: showWindow },
    { label: tr('打开终端'), enabled: items.length > 0, submenu: items },
    { type: 'separator' },
    { label: terminals ? tr('退出（关闭 {0} 个终端）', terminals) : tr('退出 Opsyn'), click: () => { quitting = true; app.quit(); } },
  ]);
}
// ---- work shows outside the window -------------------------------------------------------
// While another agent's task runs, the tray star twinkles and the taskbar button shows Windows'
// "busy" bar; the tooltip says who asked for what. Waiting for that agent to decide is quiet.
// The person's own conversations do the same while the window is not in front; one that stops then
// (own-activity.cjs) puts a dot on the tray icon and makes the taskbar button ask for attention once.
// No system notifications. Looking at the conversation ends it.
let own = null, viewing = 'hosts', trayDot = false;
const inFront = () => !!window && !window.isDestroyed() && window.isVisible() && window.isFocused();
const seen = task => inFront() && (viewing === 'assistant' || (viewing === 'terminal' && task.origin === 'terminal'));
// The tray icon with a dot in its corner, drawn on the picture itself (one per look).
const dotted = new Map();
function trayDotImage(look) {
  const file = iconFile(look);
  if (!dotted.has(file)) {
    const base = trayImage(look), image = nativeImage.createEmpty();
    for (const scaleFactor of [1, 1.25, 1.5, 2]) {
      const side = process.platform === 'win32' ? 16 : 22, size = Math.round(side * scaleFactor);
      const bitmap = base.resize({ width: size, height: size, quality: 'best' }).toBitmap();
      if (bitmap.length === size * size * 4) image.addRepresentation({ scaleFactor, width: size, height: size, buffer: withDot(bitmap, size) });
    }
    dotted.set(file, image.isEmpty() ? base : image);
  }
  return dotted.get(file);
}
const stillTray = look => (trayDot ? trayDotImage(look) : trayImage(look));
let activityKey = '', activityTimer = null, trayTimer = null, trayFrame = 0;
const trayFrames = new Map();
function trayFrameImage(look, n) {
  const file = trayFrameFile(look, n);
  if (!trayFrames.has(file)) trayFrames.set(file, fitTray(nativeImage.createFromPath(file)));
  return trayFrames.get(file);
}
const ownState = status => ({ awaiting_approval: tr('等你确认'), awaiting_input: tr('等你回答'), plan_ready: tr('方案待确认'), needs_input: tr('需要补充'), awaiting_reply: tr('已回复'), completed: tr('已完成'), failed: tr('失败') })[status] || tr('已停下');
function activityTip(list, news = []) {
  const first = news.find(n => n.needs) || news[0];
  if (first) return (tr('Opsyn · {0}：{1}（{2}）', first.label, first.title, first.hosts.join(tr('、'))) + (news.length > 1 ? tr('，另有 {0} 个对话', news.length - 1) : '')).slice(0, 120);
  if (!list.length) return 'Opsyn';
  const working = list.filter(a => !a.waiting);
  if (list.length === 1) {
    const [a] = list;
    return tr('Opsyn · {0}：{1}（{2}）', a.waiting ? tr('等 {0} 决定', a.by) : tr('{0} 发起的对话进行中', a.by), a.title, a.hosts.join(tr('、'))).slice(0, 120);
  }
  const by = [...new Set(list.map(a => a.by))].join(tr('、'));
  return tr('Opsyn · {0} 个智能体发起的对话（{1}）{2}', list.length, by, working.length ? tr('，{0} 个进行中', working.length) : tr('，都在等决定')).slice(0, 120);
}
function activityChanged() {
  own?.mark();
  if (activityTimer || quitting) return;
  activityTimer = setTimeout(() => { activityTimer = null; showActivity(); }, 200);
}
// The taskbar button's busy bar. Not on macOS: the Dock has no such state and would show a full bar.
function showBusy() {
  if (process.platform === 'darwin') return;
  const working = busyOutside;
  if (window && !window.isDestroyed()) window.setProgressBar(working ? 2 : -1, { mode: working ? 'indeterminate' : 'none' });
}
let busyOutside = false;
function showActivity() {
  if (!delegation || quitting) return;
  const list = delegation.activity(), mine = own.update(seen), front = inFront();
  const news = mine.news.map(n => ({ ...n, label: ownState(n.status) }));
  if (mine.fresh.length && !front) {
    if (process.platform === 'darwin') app.dock?.bounce('informational'); else if (window && !window.isDestroyed() && window.isVisible()) window.flashFrame(true);
  }
  const key = JSON.stringify([list, news, front, front ? [] : mine.working]);
  if (key === activityKey) return;
  activityKey = key;
  if (front && window) window.flashFrame(false);
  send({ type: 'delegate-activity', activity: list, own: news });
  const working = busyOutside = list.some(a => !a.waiting) || (!front && mine.working.length > 0);
  tray?.setToolTip(!front && !list.length && !news.length && mine.working.length ? tr('Opsyn · 进行中：{0}（{1}）', mine.working[0].title, mine.working[0].hosts.join(tr('、'))).slice(0, 120) : activityTip(list, front ? [] : news));
  showBusy();
  if (!tray) return;
  const dot = !front && news.length > 0;
  if (dot !== trayDot) { trayDot = dot; if (!trayTimer) tray.setImage(stillTray(preferences)); }
  if (working && !trayTimer) {
    if (systemPreferences.getAnimationSettings?.().prefersReducedMotion) { tray.setImage(trayFrameImage(preferences, 4)); trayTimer = 'still'; return; }
    trayTimer = setInterval(() => { trayFrame = (trayFrame + 1) % 8; tray?.setImage(trayFrameImage(preferences, trayFrame)); }, 140);
  } else if (!working && trayTimer) {
    if (trayTimer !== 'still') clearInterval(trayTimer);
    trayTimer = null;
    tray.setImage(stillTray(preferences));
  }
}

function createTray() {
  if (process.platform === 'darwin' || tray) return;
  tray = new Tray(trayImage(preferences));
  tray.setToolTip('Opsyn');
  tray.on('click', showWindow);
  // Built on demand so the host list and terminal count are current.
  if (process.platform === 'win32') tray.on('right-click', () => tray.popUpContextMenu(trayMenu()));
  else tray.setContextMenu(trayMenu());
}

app.whenReady().then(async () => {
  forgetExtension();   // left by a start that did not end properly
  fs.mkdirSync(dataPath, { recursive: true });
  migration = migrate(dataPath);
  preferences = loadPreferences();
  // Nothing here is checked for spelling (see the window). Left at its default, Electron looks for a
  // dictionary at every start all the same, and fetches one from Google where Windows has none.
  electronSession.defaultSession.setSpellCheckerLanguages([]);
  // Requests to the model go the way a browser's would.
  useProxy(url => electronSession.defaultSession.resolveProxy(url.href));
  // One language for this run: the window, dialogs, the assistant's own text and MCP all use it.
  windowLanguage = uiLanguage();
  setLanguage(windowLanguage);
  store = await openHosts({ open: () => new Store(dataPath, safeStorage), file: path.join(dataPath, 'hosts.json'), dialog, shell });
  if (!store) return app.exit(0);
  prompts = new PromptBroker(send);
  agent = new AgentService({
    directory: dataPath,
    vault: safeStorage,
    hosts: { get: id => store.get(id), list: () => store.list(), route: id => store.route(id), password: id => store.password(id) },
    verify: verifier({ quiet: true }), ask: askSignIn,
    notify: message => { send(message); delegation?.changed(); remote?.changed(); activityChanged(); },
  });
  // A session of its own on the host's route, with the saved credentials and the quiet fingerprint
  // check (only hosts already confirmed get here): nothing is asked of the person.
  connectQuietly = async hostId => {
    const route = store.route(hostId);
    const ssh = new SSHSession();
    ssh.on('fault', () => {});
    try { await ssh.connectRoute(route, credentialsFor(route), verifier({ quiet: true })); return ssh; }
    catch (error) { ssh.close(); throw error; }
  };
  own = new OwnActivity(agent, ids => ids.map(id => { try { return store.get(id).name; } catch { return ''; } }).filter(Boolean));
  // Other agents hand work to Opsyn over MCP (src/delegate.cjs); off until the person turns it on.
  partials = new Partials(path.join(dataPath, 'partials.json'));
  delegation = new Delegation({
    dataPath, agent, vault: safeStorage, partials,
    connect: connectQuietly,   // transfers the agent runs itself
    // The Files page lists them beside the person's own, with who asked; the person can cancel.
    onTransfer: view => send({ type: 'delegate-transfer', ...view }),
    // Never sent anywhere or overwritten by a download: the private keys of saved hosts.
    protectedPaths: () => store.list().filter(h => h.auth === 'key' && h.keyPath && path.isAbsolute(h.keyPath)).map(h => h.keyPath),
    hosts: {
      list: () => store.list(), route: id => store.route(id), known: host => !!store.known(host),
      save: input => { const hosts = store.save(input); send({ type: 'hosts', hosts }); return hosts; },
      remove: id => {
        if ([...connections.values()].some(ssh => ssh.hostId === id)) throw new Error(tr('这台主机的终端或文件连接还开着，请用户先在 Opsyn 里关掉'));
        if (forwards.running(id).length) throw new Error(tr('这台主机的端口转发还开着，请用户先在 Opsyn 里关掉'));
        store.remove(id);
        send({ type: 'hosts', hosts: store.list() });
      },
    },
    onChange: () => { send({ type: 'delegate' }); activityChanged(); },
    // A host another agent added waits for the person: password and the first connection.
    onHostAdded: (host, by) => send({ type: 'delegate-host', hostId: host.id, name: host.name, by }),
  });
  delegation.files.tidyHere();
  delegation.listen();
  // Reaching Opsyn from a phone through a chat platform's bot (src/remote.cjs); off until turned on.
  remote = new RemoteControl({
    dataPath, agent, vault: safeStorage, name: 'Telegram', computer: require('node:os').hostname(),
    platform: options => new Telegram({ ...options, base: apiBase(process.env.OPSYN_TELEGRAM_URL), fetch: (url, init) => net.fetch(url, init) }),   // net.fetch: through the system's proxy
    hosts: { list: () => store.list() }, blocked: host => delegation.blocked(host),
    checkModel: async () => (await delegation.checkModels({ models: [agent.store.config.activeId] })).models[0],
    checkHost: async id => (await connectQuietly(id)).close(),
    redact: text => createRedactor([...savedSecrets(), remote.token()].filter(Boolean)).text(text),
    onChange: () => send({ type: 'remote' }), onBound: name => send({ type: 'remote', bound: name }),
  });
  remote.start();
  // No menu bar on Windows / Linux (the window draws its own top bar); macOS needs one (app-menu.cjs).
  Menu.setApplicationMenu(process.platform === 'darwin'
    ? Menu.buildFromTemplate(macMenu(app.name))
    : null);
  installHandlers();
  createWindow();
  createTray();
  scheduleUpdateChecks();
  started = true;
}).catch(error => {
  // Never a process without a window that says nothing.
  console.error(error);
  dialog.showErrorBox(tr('Opsyn 无法启动'), String(error?.message || error));
  app.exit(1);
});

// One Opsyn per data directory: launching it again brings the running window back.
if (!app.requestSingleInstanceLock()) app.exit(0);
app.on('activate', () => { if (window) showWindow(); });   // macOS: the Dock icon
app.on('second-instance', () => { if (started) showWindow(); });

// The Claude Desktop extension made for this computer: it holds the MCP token, so it does not stay.
const claudeDir = () => path.join(app.getPath('userData'), 'claude-desktop');
const forgetExtension = () => { try { fs.rmSync(claudeDir(), { recursive: true, force: true }); } catch { /* still being read: the next start removes it */ } };

app.on('before-quit', () => {
  quitting = true;
  forgetExtension();
  // Downloaded but not restarted yet: install on the way out (no reopen; the next start is the new version).
  // (Windows only: on macOS the new app is put in place only when the user restarts to update.)
  if (updateFile && process.platform === 'win32') { runInstaller(updateFile, { reopen: false }).catch(() => {}); updateFile = ''; }
  downloadAbort?.abort();
  // Stop everything that draws on the tray before it goes (the "working" animation and the pending
  // activity update would otherwise touch a destroyed tray and Electron shows an error box).
  if (trayTimer && trayTimer !== 'still') clearInterval(trayTimer);
  trayTimer = null;
  clearTimeout(activityTimer);
  activityTimer = null;
  tray?.destroy();
  tray = null;
  monitor.close();
  agent?.close();
  delegation?.close();
  remote?.stop();
  for (const ssh of connections.values()) ssh.close();
  forwards.close();
  partials?.flush();
});
app.on('window-all-closed', () => app.quit());

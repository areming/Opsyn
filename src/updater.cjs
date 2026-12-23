// In-app update: download the new installer in the background, check it against the release's
// checksum, and install it when the user restarts. Windows (installed builds): the setup runs
// silently. macOS (a copy in a folder this user can write to): the disk image's app replaces this one. The installer comes
// only from this repository's release downloads (update-check.cjs picks the links), and is used only
// if its sha512 matches latest.yml (or GitHub's sha256 digest of the asset when latest.yml is absent).
// Nothing runs until the user asks to restart, or quits after the download finished.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { tr } = require('./i18n.cjs');
const { compareVersions } = require('./update-check.cjs');

const HEADERS = { 'User-Agent': 'Opsyn-update-check' };
const NAME = /^Opsyn-(?:Setup-(\d+\.\d+\.\d+(?:-[\w.]+)?)-x64\.exe|(\d+\.\d+\.\d+(?:-[\w.]+)?)-(?:arm64|x64)\.dmg)$/;
const versionOf = name => { const m = name.match(NAME); return m && (m[1] || m[2]); };

// latest.yml as electron-builder writes it: the sha512 (base64) and size of each file.
function parseManifest(text) {
  const files = [];
  let current = null;
  for (const line of String(text).split(/\r?\n/)) {
    let m;
    if ((m = line.match(/^\s*-\s+url:\s*(.+?)\s*$/))) files.push(current = { url: m[1] });
    else if (current && (m = line.match(/^\s+sha512:\s*(\S+)\s*$/))) current.sha512 = m[1];
    else if (current && (m = line.match(/^\s+size:\s*(\d+)\s*$/))) current.size = Number(m[1]);
    else if (/^\S/.test(line)) current = null;
  }
  return files;
}

// What the downloaded file must hash to: { algorithm, value (hex) }.
async function expectedHash({ fetch, installer, signal }) {
  if (installer.manifest) {
    const response = await fetch(installer.manifest, { headers: HEADERS, signal });
    if (!response.ok) throw new Error(tr('拿不到校验信息（GitHub 返回 {0}）', response.status));
    const entry = parseManifest(await response.text()).find(f => f.url === installer.name);
    if (entry?.sha512 && /^[A-Za-z0-9+/]+=*$/.test(entry.sha512)) {
      if (entry.size && entry.size !== installer.size) throw new Error(tr('校验信息和安装包大小对不上'));
      return { algorithm: 'sha512', value: Buffer.from(entry.sha512, 'base64').toString('hex') };
    }
  }
  if (installer.digest) return { algorithm: 'sha256', value: installer.digest.slice('sha256:'.length) };
  throw new Error(tr('这个版本没有校验信息，请到发布页下载'));
}

async function hashFile(file, algorithm) {
  const hash = crypto.createHash(algorithm);
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

// Downloads into dir, reporting { received, total }. Returns the path of the checked installer.
// A file already there from an earlier run is reused when it still checks out.
// No data for stallMs (a connection that went dead, or never answers): stopped with a reason, so the
// user can retry instead of watching a bar that does not move.
async function downloadInstaller({ signal, stallMs = 30000, onProgress = () => {}, ...options }) {
  if (!NAME.test(options.installer?.name || '')) throw new Error(tr('安装包名称不对'));
  const stall = new AbortController();
  let timer = null;
  const alive = () => { clearTimeout(timer); timer = setTimeout(() => stall.abort(), stallMs); };
  alive();
  try {
    return await download({ ...options, onProgress, alive, signal: signal ? AbortSignal.any([signal, stall.signal]) : stall.signal });
  } catch (error) {
    if (stall.signal.aborted && !signal?.aborted) throw new Error(tr('连接 GitHub 长时间没有响应，请重试'));
    throw error;
  } finally { clearTimeout(timer); }
}

async function download({ fetch, installer, dir, onProgress, signal, alive }) {
  fs.mkdirSync(dir, { recursive: true });
  const expected = await expectedHash({ fetch, installer, signal });
  const target = path.join(dir, installer.name);
  if (fs.existsSync(target) && fs.statSync(target).size === installer.size && await hashFile(target, expected.algorithm) === expected.value) {
    onProgress({ received: installer.size, total: installer.size });
    return target;
  }
  remove(dir, () => true);

  const partial = target + '.part';
  const response = await fetch(installer.url, { headers: HEADERS, signal });
  if (!response.ok || !response.body) throw new Error(tr('下载失败（GitHub 返回 {0}）', response.status));
  const hash = crypto.createHash(expected.algorithm);
  const out = fs.createWriteStream(partial);
  let received = 0, last = 0;
  // A write that fails (the disk is full) stops the download with its reason; without a listener it
  // would end the whole program, and the wait below would never be over.
  const broken = new Promise((_, reject) => out.once('error', reject));
  broken.catch(() => {});
  try {
    for await (const chunk of response.body) {
      const buffer = Buffer.from(chunk);
      received += buffer.length;
      alive();
      if (received > installer.size) throw new Error(tr('下载的文件比发布页上的大，已停止'));
      hash.update(buffer);
      if (!out.write(buffer)) await Promise.race([broken, new Promise(resolve => out.once('drain', resolve))]);
      const now = Date.now();
      if (now - last > 250) { last = now; onProgress({ received, total: installer.size }); }
    }
    await Promise.race([broken, new Promise((resolve, reject) => out.end(error => error ? reject(error) : resolve()))]);
  } catch (error) {
    out.destroy();
    fs.rmSync(partial, { force: true });
    throw error;
  }
  if (received !== installer.size || hash.digest('hex') !== expected.value) {
    fs.rmSync(partial, { force: true });
    throw new Error(tr('下载的安装包校验不通过，已删除'));
  }
  fs.renameSync(partial, target);
  onProgress({ received, total: installer.size });
  return target;
}

// One file still in use (the install window has its log open until it closes) does not keep the rest.
function remove(dir, which) {
  for (const name of fs.readdirSync(dir).filter(which)) try { fs.rmSync(path.join(dir, name), { force: true, recursive: true }); } catch {}
}
// Left over from an update that has been installed (or is no longer newer): remove it.
function cleanDownloads(dir, current) {
  if (fs.existsSync(dir)) remove(dir, name => !versionOf(name) || compareVersions(versionOf(name), current) <= 0);
}

// Windows: only a copy installed by the NSIS installer (not a dev run or an unpacked build).
// macOS: Opsyn.app in a folder this user can write to (no administrator password), not opened
// straight from the disk image, and not moved aside by the system for a first run (App Translocation).
function canSelfUpdate({ platform, packaged, execPath }) {
  if (!packaged) return false;
  if (platform === 'win32') return fs.existsSync(path.join(path.dirname(execPath), 'Uninstall Opsyn.exe'));
  if (platform !== 'darwin') return false;
  const bundle = macBundle(execPath);
  return !!bundle && !/[\\/]AppTranslocation[\\/]|^(?:[A-Z]:)?[\\/]Volumes[\\/]/i.test(bundle) && !needsElevation(path.dirname(bundle));
}
// …/Opsyn.app/Contents/MacOS/Opsyn → …/Opsyn.app
function macBundle(execPath) {
  const bundle = path.resolve(execPath, '../../..');
  return bundle.endsWith('.app') ? bundle : '';
}

// Installed where this user cannot write (for all users, under Program Files): the installer has to
// run as administrator, so Windows asks first (UAC). Tried by writing, as ACLs decide, not attributes.
function needsElevation(dir) {
  const probe = path.join(dir, `.opsyn-write-${process.pid}`);
  try { fs.writeFileSync(probe, ''); fs.rmSync(probe, { force: true }); return false; } catch { return true; }
}

const installerArgs = reopen => ['--updated', '/S', ...(reopen ? ['--force-run'] : [])];
function checkInstaller(file) {
  if (!NAME.test(path.basename(file)) || !fs.existsSync(file)) throw new Error(tr('安装包不见了，请重新下载'));
}

// Runs the installer silently once Opsyn has quit; --force-run has it open Opsyn when it is done
// (the install window opens Opsyn itself, once its progress has run to the end). Resolves once it has
// started; rejects when it cannot (removed or blocked by an antivirus program).
async function runInstaller(file, { reopen }, { spawnImpl = spawn } = {}) {
  checkInstaller(file);
  const child = spawnImpl(file, installerArgs(reopen), { detached: true, stdio: 'ignore', windowsHide: true });
  await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
  child.unref();
}

// ---- the install window -----------------------------------------------------------------------
// A silent install has no window of its own, and Opsyn has to be closed while it runs. So a small
// window (update-progress.ps1, Windows PowerShell + WPF, both part of Windows) takes over: the
// Opsyn mark and its wordmark being written in as Opsyn closes, installs and opens again. The
// window starts the installer itself once Opsyn has quit; if it cannot be shown, Opsyn runs the
// installer as before (no window), so an update never depends on it.

const COLOR_KEYS = ['bg', 'sidebar-bg', 'panel', 'line', 'text', 'text-strong', 'hint', 'accent', 'accent-ink', 'danger'];
// The default palette (tokens.css) in case the window's colours did not come through.
const DEFAULT_COLORS = {
  dark: { bg: '#0f131a', 'sidebar-bg': '#0b0e14', panel: '#161c25', line: '#242c39', text: '#e6ebf3', 'text-strong': '#f5f8fc', hint: '#808b9c', accent: '#7fe0c6', 'accent-ink': '#0b3a2f', danger: '#f0a0a3' },
  light: { bg: '#eef2f6', 'sidebar-bg': '#e3e9f0', panel: '#ffffff', line: '#d3dbe4', text: '#1c2b3a', 'text-strong': '#0e1a26', hint: '#58697b', accent: '#0f7f69', 'accent-ink': '#ffffff', danger: '#b63341' },
};
const HEX = /^#[0-9a-f]{6}$/i;
// color-mix(in srgb, a p, b)
function mix(a, p, b) {
  const ch = (hex, i) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  return '#' + [0, 1, 2].map(i => Math.round(ch(a, i) * p + ch(b, i) * (1 - p)).toString(16).padStart(2, '0')).join('');
}

// The window's colours from the app's current tokens (as the renderer reads them); anything that
// is not a plain #rrggbb falls back to the default palette, so nothing else reaches the XAML.
function windowColors(tokens, theme) {
  const light = theme === 'light';
  const base = DEFAULT_COLORS[light ? 'light' : 'dark'];
  const t = Object.fromEntries(COLOR_KEYS.map(k => [k, HEX.test(tokens?.[k] || '') ? tokens[k].toLowerCase() : base[k]]));
  // The mark as the app draws it (app.css, .brand-mark).
  const ground = light ? t.panel : t['sidebar-bg'];
  return {
    panel: t.panel, line: t.line, text: t.text, hint: t.hint, accent: t.accent, accentInk: t['accent-ink'], danger: t.danger,
    tileTop: mix(t.accent, light ? 0.16 : 0.24, ground), tileBottom: mix(t.accent, light ? 0.06 : 0.08, ground),
    tileEdge: mix(t.accent, 0.22, t.panel), star: mix(t.accent, light ? 0.7 : 0.45, t['text-strong']),
  };
}

function windowText({ version, current, elevate }) {
  return {
    title: tr('Opsyn 更新'),
    closing: tr('正在关闭 Opsyn…'),
    installing: tr('正在安装 Opsyn {0}…', version),
    installingHint: elevate ? tr('请在 Windows 权限确认中选择“是”以继续') : tr('安装完成后将自动启动 Opsyn'),
    opening: tr('正在启动 Opsyn {0}…', version),
    done: tr('已更新至 {0}', version),
    failed: tr('更新未完成'),
    failedHint: tr('当前版本 {0} 不受影响，可稍后在 设置 → 关于 中重试', current),
    busyHint: tr('Opsyn 的文件仍被占用，未作任何更改。\n当前版本 {0} 不受影响，可稍后在 设置 → 关于 中重试', current),
    retrying: tr('安装未完整，正在重新安装…'),
    broken: tr('安装未完成'),
    brokenHint: tr('主机、密码和对话等数据均已保留。请点击“重新安装”完成安装'),
    reinstall: tr('重新安装'),
  };
}

function installWindowConfig({ file, exe, pid, version, current, elevate, tokens, theme, bounds, icon }) {
  const box = bounds && ['x', 'y', 'width', 'height'].every(k => Number.isFinite(bounds[k])) ? { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height } : null;
  return {
    installer: file, args: installerArgs(false), exe, installDir: path.dirname(exe), pid, version, current, icon: icon || '',
    bounds: box, colors: windowColors(tokens, theme), text: windowText({ version, current, elevate }),
  };
}

// The installer unpacks into the temp folder and copies into the install folder (~400 MB now):
// with less than this free on either, it would stop half way. Checked while Opsyn is still open.
const INSTALL_SPACE = 1024 * 1024 * 1024;
function lowDiskSpace(dirs, { statfs = fs.statfsSync, need = INSTALL_SPACE } = {}) {
  for (const dir of dirs) {
    let free;
    try { const stat = statfs(dir); free = stat.bavail * stat.bsize; } catch { continue; }   // unknown: let the installer try
    if (free < need) return { drive: path.parse(path.resolve(dir)).root, free };
  }
  return null;
}

// timeout: for the script to start at all (PowerShell may be blocked); loading: for the window to be up
// once it has. PowerShell starts twice and then loads WPF: well over 10 s on a slow computer, where the
// update used to go on without a window every time. What happened stays in install-window.json.log.
// Shows the install window and hands the installer to it. Resolves true once the window has claimed
// the install (quit Opsyn then), false if it could not be shown in time (run the installer directly).
// The claim file is created exclusively by whichever side is first (update-progress.ps1, top).
function startInstallWindow(options, { dir, script, powershell, timeout = 20000, loading = 60000, poll = 100, spawnImpl = spawn } = {}) {
  checkInstaller(options.file);
  fs.mkdirSync(dir, { recursive: true });
  const scriptFile = path.join(dir, 'install-window.ps1'), configFile = path.join(dir, 'install-window.json'), claim = configFile + '.claim', log = configFile + '.log';
  fs.rmSync(claim, { force: true });
  fs.writeFileSync(log, '');
  const note = text => { try { fs.appendFileSync(log, 'opsyn: ' + text + '\r\n'); } catch {} };
  const scriptRuns = () => { try { return /loading/.test(fs.readFileSync(log, 'utf8')); } catch { return false; } };
  // Copied out of the app archive: PowerShell cannot read inside it.
  fs.writeFileSync(scriptFile, fs.readFileSync(script));
  let icon = '';
  if (options.icon) try { icon = path.join(dir, 'install-window.ico'); fs.writeFileSync(icon, fs.readFileSync(options.icon)); } catch { icon = ''; }
  fs.writeFileSync(configFile, JSON.stringify(installWindowConfig({ ...options, icon })));
  const read = () => { try { return fs.readFileSync(claim, 'utf8'); } catch { return null; } };
  return new Promise(resolve => {
    const started = Date.now();
    let blocked = '';
    try {
      const child = spawnImpl(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptFile, '-Config', configFile, '-Launch'], { stdio: 'ignore', windowsHide: true });
      child.on?.('error', error => { blocked = error.message; });
      child.on?.('exit', code => { if (code) blocked = 'PowerShell exit code ' + code; });
    } catch (error) { note(error.message); return resolve(false); }
    const check = () => {
      const who = read();
      if (who === 'window') return resolve(true);
      if (who === 'fallback') return resolve(false);
      if (!blocked && Date.now() - started < (scriptRuns() ? loading : timeout)) return setTimeout(check, poll);
      note(blocked || `no window after ${Math.round((Date.now() - started) / 1000)} s`);
      // Out of time: claim it for Opsyn, unless the window got there first (then it is up after all).
      try { fs.writeFileSync(claim, 'opsyn', { flag: 'wx' }); return resolve(false); }
      catch { setTimeout(() => resolve(read() === 'window'), 300); }
    };
    setTimeout(check, poll);
  });
}

// ---- macOS ------------------------------------------------------------------------------------
// While Opsyn is still open (so a problem is shown there and nothing has changed): mount the disk
// image read-only, check that its Opsyn.app is the version expected and intact (codesign; the
// signature is ad hoc, which still covers every file), and copy it next to the installed one.
// After Opsyn quits, swapMac() puts it in place with two renames.
const run = (command, args, { execFile } = {}) => new Promise((resolve, reject) => {
  (execFile || require('node:child_process').execFile)(command, args, { timeout: 120000 }, (error, stdout, stderr) =>
    error ? reject(new Error(String(stderr || error.message).trim().split('\n').pop())) : resolve(String(stdout)));
});
const STAGED = '.Opsyn-update.app';

async function prepareMac({ file, bundle, version, dir, execFile }) {
  if (!/-(?:arm64|x64)\.dmg$/.test(file) || versionOf(path.basename(file)) !== version || !fs.existsSync(file)) throw new Error(tr('安装包不见了，请重新下载'));
  const mount = path.join(dir, 'mount'), staged = path.join(path.dirname(bundle), STAGED);
  fs.rmSync(staged, { recursive: true, force: true });
  fs.mkdirSync(mount, { recursive: true });
  await run('/usr/bin/hdiutil', ['attach', file, '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mount], { execFile });
  try {
    const app = path.join(mount, 'Opsyn.app');
    const found = (await run('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', path.join(app, 'Contents', 'Info.plist')], { execFile })).trim();
    if (found !== version) throw new Error(tr('安装包里的版本是 {0}，不是 {1}', found || '?', version));
    await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], { execFile });
    await run('/usr/bin/ditto', [app, staged], { execFile });
  } catch (error) {
    fs.rmSync(staged, { recursive: true, force: true });
    throw new Error(tr('安装未开始，当前版本不受影响：{0}', error.message));
  } finally {
    await run('/usr/bin/hdiutil', ['detach', mount, '-force'], { execFile }).catch(() => {});
  }
  return staged;
}

// Waits for Opsyn (pid) to quit, swaps the staged app in, and opens Opsyn again — the new one, or the
// old one put back if the swap failed. Runs on its own (sh, detached), so it outlives Opsyn.
const SWAP_SCRIPT = `
pid=$1 app=$2 staged=$3 reopen=$4 log=$5 open=$6
i=0; while kill -0 "$pid" 2>/dev/null && [ $i -lt 300 ]; do sleep 0.1; i=$((i+1)); done
old="$app.old-$$"
if mv "$app" "$old" 2>>"$log"; then
  if mv "$staged" "$app" 2>>"$log"; then rm -rf "$old"; echo updated >>"$log"
  else mv "$old" "$app"; rm -rf "$staged"; echo "restored the old version" >>"$log"; fi
else rm -rf "$staged"; echo "could not move the old version" >>"$log"; fi
xattr -dr com.apple.quarantine "$app" 2>/dev/null
[ "$reopen" = 1 ] && "$open" "$app"
exit 0
`;
function swapMac({ pid, bundle, staged, reopen, dir }, { spawnImpl = spawn, open = '/usr/bin/open' } = {}) {
  if (path.basename(staged) !== STAGED || path.dirname(staged) !== path.dirname(bundle) || !fs.existsSync(staged)) throw new Error(tr('安装包不见了，请重新下载'));
  fs.mkdirSync(dir, { recursive: true });
  spawnImpl('/bin/sh', ['-c', SWAP_SCRIPT, 'opsyn-update', String(pid), bundle, staged, reopen ? '1' : '0', path.join(dir, 'install.log'), open], { detached: true, stdio: 'ignore' }).unref();
}

module.exports = { macBundle, prepareMac, swapMac, SWAP_SCRIPT, parseManifest, downloadInstaller, cleanDownloads, canSelfUpdate, needsElevation, runInstaller, startInstallWindow, installWindowConfig, windowColors, lowDiskSpace };

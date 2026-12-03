// In-app update (Windows installed builds): download the new installer in the background, check it
// against the release's checksum, and run it silently when the user restarts. The installer comes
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
const NAME = /^Opsyn-Setup-(\d+\.\d+\.\d+(?:-[\w.]+)?)-x64\.exe$/;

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
async function downloadInstaller({ fetch, installer, dir, onProgress = () => {}, signal }) {
  if (!NAME.test(installer?.name || '')) throw new Error(tr('安装包名称不对'));
  fs.mkdirSync(dir, { recursive: true });
  const expected = await expectedHash({ fetch, installer, signal });
  const target = path.join(dir, installer.name);
  if (fs.existsSync(target) && fs.statSync(target).size === installer.size && await hashFile(target, expected.algorithm) === expected.value) {
    onProgress({ received: installer.size, total: installer.size });
    return target;
  }
  for (const name of fs.readdirSync(dir)) fs.rmSync(path.join(dir, name), { force: true, recursive: true });

  const partial = target + '.part';
  const response = await fetch(installer.url, { headers: HEADERS, signal });
  if (!response.ok || !response.body) throw new Error(tr('下载失败（GitHub 返回 {0}）', response.status));
  const hash = crypto.createHash(expected.algorithm);
  const out = fs.createWriteStream(partial);
  let received = 0, last = 0;
  try {
    for await (const chunk of response.body) {
      const buffer = Buffer.from(chunk);
      received += buffer.length;
      if (received > installer.size) throw new Error(tr('下载的文件比发布页上的大，已停止'));
      hash.update(buffer);
      if (!out.write(buffer)) await new Promise(resolve => out.once('drain', resolve));
      const now = Date.now();
      if (now - last > 250) { last = now; onProgress({ received, total: installer.size }); }
    }
    await new Promise((resolve, reject) => out.end(error => error ? reject(error) : resolve()));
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

// Left over from an update that has been installed (or is no longer newer): remove it.
function cleanDownloads(dir, current) {
  if (!fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir)) {
    const m = name.match(NAME);
    if (!m || compareVersions(m[1], current) <= 0) fs.rmSync(path.join(dir, name), { force: true, recursive: true });
  }
}

// Only a copy installed by the NSIS installer can update itself (not a dev run or an unpacked build).
function canSelfUpdate({ platform, packaged, execPath }) {
  return platform === 'win32' && packaged && fs.existsSync(path.join(path.dirname(execPath), 'Uninstall Opsyn.exe'));
}

// Installed where this user cannot write (for all users, under Program Files): the installer has to
// run as administrator, so Windows asks first (UAC). Tried by writing, as ACLs decide, not attributes.
function needsElevation(dir) {
  const probe = path.join(dir, `.opsyn-write-${process.pid}`);
  try { fs.writeFileSync(probe, ''); fs.rmSync(probe, { force: true }); return false; } catch { return true; }
}

// Runs the installer silently once Opsyn has quit; --force-run opens Opsyn again when it is done.
function runInstaller(file, { reopen }) {
  if (!NAME.test(path.basename(file)) || !fs.existsSync(file)) throw new Error(tr('安装包不见了，请重新下载'));
  const args = ['--updated', '/S', ...(reopen ? ['--force-run'] : [])];
  spawn(file, args, { detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

module.exports = { parseManifest, downloadInstaller, cleanDownloads, canSelfUpdate, needsElevation, runInstaller };

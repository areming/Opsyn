// Update check: asks GitHub for the latest published release and compares versions, and picks out
// the installer for the in-app update (updater.cjs): the Windows setup, or the macOS disk image of
// this computer's chip. Sends no data about the user: one
// anonymous GET with a generic User-Agent.
const { tr } = require('./i18n.cjs');
const REPO = 'areming/Opsyn';
const API = `https://api.github.com/repos/${REPO}/releases/latest`;
const PAGE = `https://github.com/${REPO}/releases/`;
const TIMEOUT_MS = 10000;

// "2.10.1" > "2.9.3"; a pre-release ("2.5.0-beta.1") sorts before its release.
function compareVersions(a, b) {
  const parse = v => {
    const [core, pre = ''] = String(v).trim().replace(/^v/i, '').split('-', 2);
    return { parts: core.split('.').map(n => Number.parseInt(n, 10) || 0), pre };
  };
  const x = parse(a), y = parse(b);
  for (let i = 0; i < Math.max(x.parts.length, y.parts.length); i++) {
    const d = (x.parts[i] || 0) - (y.parts[i] || 0);
    if (d) return Math.sign(d);
  }
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre < y.pre ? -1 : 1;
}

const VERSION = /^v?\d+\.\d+\.\d+(?:-[\w.]+)?$/;

// Only a release page of this repository may be opened from the app.
function releaseUrl(url) {
  return typeof url === 'string' && url.startsWith(PAGE) && !/[\s"'<>]/.test(url) ? url : '';
}

// The installer of a release and its checksum: Windows, the setup and latest.yml; macOS, the disk
// image of this chip, checked by GitHub's sha256 digest (there is no manifest for it).
// Only download links of this repository's releases are taken; anything else counts as absent.
const DOWNLOAD = `https://github.com/${REPO}/releases/download/`;
function installerAsset(release, version, { platform = 'win32', arch = 'x64' } = {}) {
  const assets = Array.isArray(release?.assets) ? release.assets : [];
  const pick = name => assets.find(a => a?.name === name && typeof a.browser_download_url === 'string' && a.browser_download_url.startsWith(DOWNLOAD) && !/[\s"'<>]/.test(a.browser_download_url));
  const mac = platform === 'darwin';
  if (mac && !['arm64', 'x64'].includes(arch)) return null;
  const exe = pick(mac ? `Opsyn-${version}-${arch}.dmg` : `Opsyn-Setup-${version}-x64.exe`);
  if (!exe || !(exe.size > 0)) return null;
  const manifest = mac ? null : pick('latest.yml');
  return {
    name: exe.name,
    url: exe.browser_download_url,
    size: exe.size,
    digest: typeof exe.digest === 'string' && /^sha256:[0-9a-f]{64}$/.test(exe.digest) ? exe.digest : '',
    manifest: manifest ? manifest.browser_download_url : '',
  };
}

// macOS installers are not attached to every release: one without them is nothing to update to.
function hasInstaller(release, version, { platform, arch }) {
  return platform !== 'darwin' || (Array.isArray(release?.assets) && release.assets.some(a => a?.name === `Opsyn-${version}-${arch}.dmg`));
}

async function checkForUpdate({ current, fetch, signal, platform = process.platform, arch = process.arch }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  signal?.addEventListener('abort', () => controller.abort(), { once: true });
  try {
    const response = await fetch(API, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Opsyn-update-check' }, signal: controller.signal });
    if (response.status === 404) return { current, latest: '', newer: false };   // nothing published yet
    if (!response.ok) throw new Error(tr('GitHub 返回 {0}', response.status));
    const release = await response.json();
    const tag = String(release?.tag_name || '');
    if (release?.draft || release?.prerelease || !VERSION.test(tag)) return { current, latest: '', newer: false };
    const latest = tag.replace(/^v/i, '');
    return {
      current,
      latest,
      newer: compareVersions(latest, current) > 0 && hasInstaller(release, latest, { platform, arch }),
      url: releaseUrl(release.html_url) || PAGE + 'latest',
      publishedAt: typeof release.published_at === 'string' ? release.published_at : '',
      installer: installerAsset(release, latest, { platform, arch }),
    };
  } catch (error) {
    throw new Error(error.name === 'AbortError' ? tr('检查更新超时') : tr('检查更新失败：{0}', error.message));
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { checkForUpdate, compareVersions, releaseUrl, installerAsset, RELEASES_PAGE: PAGE };

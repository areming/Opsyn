// Local side of the files page: list a folder on this computer for the two-pane view.
// Read only — the local pane browses, picks and receives transfers; it never deletes or renames.
// The empty path '' is the top level: the drives on Windows, '/' elsewhere.
const { tr } = require('./i18n.cjs');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');


function drives(platform = process.platform, exists = fs.existsSync) {
  if (platform !== 'win32') return ['/'];
  return [...'CDEFGHIJKLMNOPQRSTUVWXYZAB'].map(letter => `${letter}:\\`).filter(root => exists(root));
}

// Where the pane opens: Downloads when it exists (that is where downloads land anyway), else home.
function startFolder(home = os.homedir()) {
  const downloads = path.join(home, 'Downloads');
  try { if (fs.statSync(downloads).isDirectory()) return downloads; } catch {}
  return home;
}

// Breadcrumb from the top level down to `folder`: [{ name, path }]. pathApi is injectable for tests.
function crumbs(folder, pathApi = path) {
  const { root } = pathApi.parse(folder);
  const out = [{ name: root.replace(/[\\/]+$/, '') || '/', path: root }];
  let walked = root;
  for (const part of folder.slice(root.length).split(/[\\/]+/).filter(Boolean)) {
    walked = pathApi.join(walked, part);
    out.push({ name: part, path: walked });
  }
  return out;
}

async function listLocal(folder, { platform = process.platform } = {}) {
  if (folder === '' || folder == null) {
    if (platform !== 'win32') return listLocal('/', { platform });
    return { path: '', parent: null, crumbs: [], files: drives(platform).map(root => ({ name: root.slice(0, 2), path: root, directory: true, drive: true })) };
  }
  if (typeof folder !== 'string' || !path.isAbsolute(folder)) throw new Error(tr('本机路径必须是绝对路径'));
  const resolved = path.resolve(folder);
  let entries;
  try { entries = await fs.promises.readdir(resolved, { withFileTypes: true }); }
  catch (error) {
    if (error.code === 'ENOENT') throw new Error(tr('找不到文件夹：{0}', resolved));
    if (error.code === 'ENOTDIR') throw new Error(tr('不是文件夹：{0}', resolved));
    if (error.code === 'EPERM' || error.code === 'EACCES') throw new Error(tr('没有权限打开：{0}', resolved));
    throw error;
  }
  const files = [];
  await Promise.all(entries.map(async entry => {
    const full = path.join(resolved, entry.name);
    try {
      const stats = await fs.promises.stat(full);   // follows links: a link to a folder opens like a folder
      files.push({ name: entry.name, path: full, directory: stats.isDirectory(), symlink: entry.isSymbolicLink(), size: stats.size, modified: stats.mtimeMs });
    } catch {
      // One entry that cannot be read is left out, never the whole folder: system files in use
      // (C:\DumpStack.log.tmp answers EINVAL), no permission, gone meanwhile, a broken link.
    }
  }));
  files.sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name, 'zh-CN'));
  const { root } = path.parse(resolved);
  const atRoot = resolved === root;
  return {
    path: resolved,
    parent: atRoot ? (platform === 'win32' ? '' : null) : path.dirname(resolved),
    crumbs: crumbs(resolved),
    files,
  };
}

// A download target chosen in the local pane: must be an existing folder.
function checkLocalFolder(folder) {
  if (typeof folder !== 'string' || !path.isAbsolute(folder)) throw new Error(tr('本机路径必须是绝对路径'));
  let stats;
  try { stats = fs.statSync(folder); } catch { throw new Error(tr('找不到文件夹：{0}', folder)); }
  if (!stats.isDirectory()) throw new Error(tr('不是文件夹：{0}', folder));
  return path.resolve(folder);
}

module.exports = { listLocal, startFolder, drives, crumbs, checkLocalFolder };

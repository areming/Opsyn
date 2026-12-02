// Moving Opsyn to another computer: a .opsyn file only Opsyn opens. The user picks which parts go
// in (hosts, model channels, quick tasks, security-level rules, app settings) and which come out.
//
// Two layers:
//  1. The whole file is sealed with AES-256-GCM under a key built into Opsyn. That makes the file
//     unreadable in a text editor and any edit (even one byte) fails the check, so a changed file is
//     refused instead of half-imported. It is a format seal, not a secret: Opsyn is open source.
//  2. Secrets (saved host passwords, model API keys) are only exported when the user sets an export
//     password; they are then locked again under a key derived from it (scrypt), inside the sealed
//     payload. Without it there are no secrets in the file at all.
// Never exported: host-key fingerprints (a file is not a trusted source for them: first connection on
// the new computer asks as usual), private key contents (only the path), conversations, cached facts.
const { tr, N_ } = require('./i18n.cjs');
const crypto = require('node:crypto');

const MAGIC = 'OPSYN-EXPORT/2';
const FORMAT = 'opsyn-export';
const MAGIC_TERMLO = 'TERMLO-EXPORT/2';   // 3.1.6 – 3.1.x, under the earlier name: same format
const FORMAT_TERMLO = 'termlo-export';
const MAGIC_V1 = 'TERMLO-HOSTS/1';   // 3.1.6 development builds: hosts only
// The seal is a format check, not a secret; its text stays as first written so every file opens.
const SEAL_KEY = crypto.createHash('sha256').update('Termlo host export v1 · format seal, not a secret').digest();
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const MAX_FILE = 5 * 1024 * 1024;
const MAX_HOSTS = 2000;
const MAX_CHANNELS = 20;
const MIN_PASSWORD = 8;
const HOST_FIELDS = ['name', 'address', 'port', 'username', 'group', 'tags', 'auth', 'keyPath', 'color', 'jumpHostId', 'securityLevel'];
// App settings that make sense on another computer (not window state, guide progress or list order).
const SETTING_KEYS = ['theme', 'palette', 'terminalFontSize', 'terminalFont', 'terminalHighlights', 'terminalLayout', 'hostView', 'closeToTray', 'updateCheck'];
const PARTS = ['hosts', 'channels', 'quickTasks', 'security', 'settings'];

const BROKEN = N_('这不是 Opsyn 导出的文件，或文件已被修改，无法导入');   // tr() when thrown

function gcm(key, plain, aad) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad));
  const data = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([iv, data, cipher.getAuthTag()]);
}
function ungcm(key, blob, aad) {
  if (blob.length < 12 + 16) throw new Error('too short');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, blob.subarray(0, 12));
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(blob.subarray(blob.length - 16));
  return Buffer.concat([decipher.update(blob.subarray(12, blob.length - 16)), decipher.final()]);
}
const passwordKey = (password, salt) => crypto.scryptSync(String(password).normalize('NFC'), salt, 32, SCRYPT);

// ---- hosts ---------------------------------------------------------------------------------
// The host as it travels: settings only. `id` stays so jump hosts can be matched up on import.
function portableHost(host) {
  const out = { id: host.id };
  for (const field of HOST_FIELDS) if (host[field] !== undefined && host[field] !== '') out[field] = host[field];
  if (out.keyPath === '__OPSYN_KEY_REQUIRED__') delete out.keyPath;
  return out;
}

// Adds the jump hosts the chosen hosts go through (they are useless without them).
function withJumpHosts(hosts, ids) {
  const byId = new Map(hosts.map(h => [h.id, h]));
  const chosen = new Set();
  const add = id => { if (!id || chosen.has(id) || !byId.has(id)) return; chosen.add(id); add(byId.get(id).jumpHostId); };
  for (const id of ids) add(id);
  return hosts.filter(h => chosen.has(h.id));
}

const sameEndpoint = (a, b) => a.address === b.address && Number(a.port || 22) === Number(b.port || 22) && a.username === b.username;

/**
 * Orders the chosen hosts so jump hosts come first and says which already exist here.
 * Returns [{ ref, input, duplicateOf }]: input has no id and an unmapped jumpHostId (ref).
 */
function planImport(hosts, ids, existing) {
  const chosen = withJumpHosts(hosts, ids);
  const byId = new Map(chosen.map(h => [h.id, h]));
  const ordered = [];
  const placed = new Set();
  const place = (host, depth = 0) => {
    if (placed.has(host.id) || depth > 5) return;
    const jump = byId.get(host.jumpHostId);
    if (jump) place(jump, depth + 1);
    placed.add(host.id);
    ordered.push(host);
  };
  for (const host of chosen) place(host);
  return ordered.map(({ id, ...input }) => ({ ref: id, input, duplicateOf: existing.find(h => sameEndpoint(h, input))?.id || null }));
}

// ---- the file --------------------------------------------------------------------------------
/**
 * Builds the file text from the parts given (each optional):
 *   hosts: raw stored hosts (jump hosts already included)
 *   channels: { list: [{ id, name, baseUrl, model }], activeId, fallbackId, maxRounds }
 *   quickTasks: [...], security: { careful: [...], strict: [...] }, settings: { theme, … }
 * secrets: { hosts: Map id -> password, channels: Map id -> apiKey }, written only with exportPassword.
 */
function buildExport(parts, { secrets, exportPassword, now = new Date() } = {}) {
  const payload = { format: FORMAT, version: 2, exportedAt: now.toISOString() };
  if (parts.hosts?.length) {
    if (parts.hosts.length > MAX_HOSTS) throw new Error(tr('一次最多导出 {0} 台主机', MAX_HOSTS));
    payload.hosts = parts.hosts.map(portableHost);
  }
  if (parts.channels?.list?.length) {
    const { list, activeId, fallbackId, maxRounds } = parts.channels;
    payload.channels = { list: list.slice(0, MAX_CHANNELS).map(({ id, name, baseUrl, model }) => ({ id, name, baseUrl, model })), activeId: activeId || '', fallbackId: fallbackId || '', maxRounds };
  }
  if (Array.isArray(parts.quickTasks)) payload.quickTasks = parts.quickTasks;
  if (parts.security) payload.security = parts.security;
  if (parts.settings) payload.settings = pick(parts.settings, SETTING_KEYS);
  if (!PARTS.some(part => payload[part] !== undefined)) throw new Error(tr('没有选择要导出的内容'));
  if (exportPassword) {
    if (String(exportPassword).length < MIN_PASSWORD) throw new Error(tr('导出密码至少 {0} 位', MIN_PASSWORD));
    const box = { hosts: {}, channels: {} };
    for (const [id, value] of secrets?.hosts || []) if (typeof value === 'string' && value && payload.hosts?.some(h => h.id === id)) box.hosts[id] = value;
    for (const [id, value] of secrets?.channels || []) if (typeof value === 'string' && value && payload.channels?.list.some(c => c.id === id)) box.channels[id] = value;
    if (Object.keys(box.hosts).length || Object.keys(box.channels).length) {
      const salt = crypto.randomBytes(16);
      const { N, r, p } = SCRYPT;
      payload.secrets = { kdf: 'scrypt', N, r, p, salt: salt.toString('base64'), box: gcm(passwordKey(exportPassword, salt), Buffer.from(JSON.stringify(box)), MAGIC).toString('base64') };
    }
  }
  const sealed = gcm(SEAL_KEY, Buffer.from(JSON.stringify(payload)), MAGIC).toString('base64');
  return `${MAGIC}\n${sealed.replace(/.{1,76}/g, '$&\n')}`;
}

const pick = (source, keys) => Object.fromEntries(keys.filter(key => source?.[key] !== undefined).map(key => [key, source[key]]));
const list = value => (Array.isArray(value) ? value : []);

/**
 * Opens the file text. Returns { exportedAt, hosts, channels, quickTasks, security, settings, secrets, magic }
 * (absent parts are null) or throws BROKEN. Values are only shaped here; each store validates on import.
 */
function readExport(text) {
  if (typeof text !== 'string' || text.length > MAX_FILE) throw new Error(tr(BROKEN));
  const [head, ...rest] = text.replace(/\r/g, '').split('\n');
  const magic = head.trim();
  if (magic !== MAGIC && magic !== MAGIC_TERMLO && magic !== MAGIC_V1) throw new Error(tr(BROKEN));
  let payload;
  try { payload = JSON.parse(ungcm(SEAL_KEY, Buffer.from(rest.join('').trim(), 'base64'), magic).toString('utf8')); }
  catch { throw new Error(tr(BROKEN)); }
  const known = (magic === MAGIC && payload?.format === FORMAT && payload.version === 2) || (magic === MAGIC_TERMLO && payload?.format === FORMAT_TERMLO && payload.version === 2) || (magic === MAGIC_V1 && payload?.format === 'termlo-hosts' && payload.version === 1);
  if (!known || list(payload.hosts).length > MAX_HOSTS) throw new Error(tr(BROKEN));
  const hosts = list(payload.hosts).filter(h => h && typeof h === 'object' && typeof h.id === 'string').map(h => ({ id: h.id.slice(0, 100), ...pick(h, HOST_FIELDS) }));
  const ch = payload.channels;
  const channels = ch && Array.isArray(ch.list) ? {
    list: ch.list.slice(0, MAX_CHANNELS).filter(c => c && typeof c.id === 'string').map(c => ({ id: c.id.slice(0, 100), name: String(c.name || ''), baseUrl: String(c.baseUrl || ''), model: String(c.model || '') })),
    activeId: typeof ch.activeId === 'string' ? ch.activeId : '', fallbackId: typeof ch.fallbackId === 'string' ? ch.fallbackId : '',
    maxRounds: ch.maxRounds,
  } : null;
  const box = payload.secrets;
  return {
    magic,
    exportedAt: typeof payload.exportedAt === 'string' ? payload.exportedAt : '',
    hosts: hosts.length ? hosts : null,
    channels: channels?.list.length ? channels : null,
    quickTasks: Array.isArray(payload.quickTasks) ? payload.quickTasks : null,
    security: payload.security && typeof payload.security === 'object' ? payload.security : null,
    settings: payload.settings && typeof payload.settings === 'object' ? pick(payload.settings, SETTING_KEYS) : null,
    secrets: box && box.kdf === 'scrypt' && typeof box.salt === 'string' && typeof box.box === 'string' ? box : null,
  };
}

/** Unlocks the secrets with the export password: { hosts: Map, channels: Map }. Throws on a wrong password. */
function unlockSecrets(secrets, exportPassword, magic = MAGIC) {
  const out = { hosts: new Map(), channels: new Map() };
  if (!secrets) return out;
  // Only parameters Opsyn itself writes; a file can't make import burn CPU or memory.
  if (secrets.N !== SCRYPT.N || secrets.r !== SCRYPT.r || secrets.p !== SCRYPT.p) throw new Error(tr(BROKEN));
  let plain;
  try { plain = JSON.parse(ungcm(passwordKey(exportPassword ?? '', Buffer.from(secrets.salt, 'base64')), Buffer.from(secrets.box, 'base64'), magic).toString('utf8')); }
  catch { throw new Error(tr('导出密码不对')); }
  const fill = (map, object) => { for (const [id, value] of Object.entries(object || {})) if (typeof value === 'string') map.set(id, value); };
  if (magic === MAGIC_V1) fill(out.hosts, plain);   // v1: { hostId: password }
  else { fill(out.hosts, plain.hosts); fill(out.channels, plain.channels); }
  return out;
}

/** Quick tasks from the file added to the ones here: same name and text is the same task. */
function mergeQuickTasks(here, incoming, limit) {
  const out = here.slice();
  for (const task of incoming) {
    if (out.length >= limit) break;
    if (out.some(t => t.label === task.label && t.text === task.text)) continue;
    out.push({ ...task, id: out.some(t => t.id === task.id) ? `${task.id}-${crypto.randomBytes(3).toString('hex')}` : task.id });
  }
  return out;
}

module.exports = {
  buildExport, readExport, unlockSecrets, planImport, withJumpHosts, sameEndpoint, mergeQuickTasks,
  MAGIC, MAGIC_TERMLO, MAGIC_V1, MIN_PASSWORD, BROKEN, SETTING_KEYS, PARTS,
};

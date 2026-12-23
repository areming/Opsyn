// Settings and task persistence. One file per task; ordinary updates are coalesced,
// while state that crash recovery depends on is written immediately (save(task, true)).
//
// A conversation is mostly what was said and put out: hundreds of kilobytes that only the one open
// needs. Read at the start, each has the fields lists show (LISTED); the others are read from its file
// the first time anything looks at one of them. Nobody using a conversation notices, and written it is
// always whole. index.json keeps those lists' fields, so that starting does not read every file: a
// copy only, and not used for a file whose time or size is another.
const { tr } = require('../i18n.cjs');
const { DEFAULT_LEVELS, EXTRA_RULES } = require('./risk.cjs');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { readJson, writeJson } = require('../json-file.cjs');

const MAX_TASKS = 2000;
const COALESCE_MS = 300, RETRY_MS = 5000, INDEX_MS = 5000;
// What lists show of a conversation, and what is looked up in all of them.
const SHOWN = ['id', 'title', 'status', 'archived', 'createdAt', 'updatedAt', 'hostIds', 'pendingHostIds', 'origin', 'mode', 'channelId', 'usage', 'rounds', 'tokens'];
const LISTED = new Set([...SHOWN, 'owner', 'attachments', 'fileChanges', 'stagingChanges']);
const own = (task, key, value) => Object.defineProperty(task, key, { value, writable: true, enumerable: true, configurable: true });
const isUnread = (task, key) => !!Object.getOwnPropertyDescriptor(task, key)?.get;
const now = () => new Date().toISOString();

// This process, as the owner of the conversations it runs: its pid and when it started (a pid is
// used again later). Only Linux tells the start time; elsewhere the pid alone has to do.
function startOf(pid) {
  try { const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8'); return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19] || ''; }
  catch { return ''; }
}
const ME = { pid: process.pid, started: startOf(process.pid) };
const isMe = owner => owner?.pid === ME.pid && owner.started === ME.started;
function alive(owner) {
  if (!Number.isInteger(owner?.pid) || owner.pid <= 1) return false;
  try { process.kill(owner.pid, 0); } catch (error) { if (error.code !== 'EPERM') return false; }
  return startOf(owner.pid) === (owner.started || '');
}

// shared: several processes may use this directory at once (the terminal edition: an opsyn in each
// terminal, `opsyn -p` in a script). Each writes the conversations it works on; refresh() takes in
// what the others wrote. The desktop app is a single instance and never needs it.
class TaskStore {
  constructor(directory, vault, { shared = false } = {}) {
    this.shared = shared;
    this.seen = new Map();   // file -> its version on disk as last read or written here
    this.traces = new Map();   // conversation -> hosts with a record of changes, while that record is unread
    this.vault = vault;
    this.directory = path.join(directory, 'agent');
    this.taskDirectory = path.join(this.directory, 'tasks');
    fs.mkdirSync(this.taskDirectory, { recursive: true });
    this.settingsFile = path.join(this.directory, 'settings.json');
    this.indexFile = path.join(this.directory, 'index.json');
    this.config = channelsFrom(readJson(this.settingsFile, {}));
    this.note(this.settingsFile);
    this.tasks = [];
    this.dirty = new Set();
    this.timer = null;
    let known = {};
    try { const index = JSON.parse(fs.readFileSync(this.indexFile, 'utf8')); if (index.format === 1 && index.tasks) known = index.tasks; } catch { /* none, or of no use: the files are read */ }
    let read = 0;
    for (const id of this.ids()) {
      const file = this.fileOf(id);
      this.note(file);
      let entry = Object.hasOwn(known, id) ? known[id] : null;
      if (entry?.listed?.id !== id || entry.version !== this.seen.get(file)) {
        const task = readJson(file, null);
        entry = task?.id === id ? this.entryOf(task) : null;
        read++;
      }
      if (entry) this.tasks.push(this.listed(entry));
    }
    this.tasks.sort(newestFirst);
    this.indexDue = read > 0 || Object.keys(known).length !== this.tasks.length;
    if (read) setTimeout(() => this.saveIndex(), INDEX_MS).unref();
  }
  fileOf(id) { return path.join(this.taskDirectory, `${id}.json`); }
  ids() { return fs.readdirSync(this.taskDirectory).filter(name => /^[a-f0-9-]{36}\.json$/.test(name)).map(name => name.slice(0, -5)); }

  // ---- what is read when --------------------------------------------------------
  // A conversation as the index keeps it: the fields for lists, the names of the others.
  entryOf(task) {
    const listed = {}, rest = [];
    for (const key of Object.keys(task)) if (LISTED.has(key)) listed[key] = task[key]; else rest.push(key);
    return { listed, rest, traces: this.tracesOf(task) };
  }
  // The conversation from it, the other fields still unread. into: an object others hold.
  listed({ listed, rest, traces }, into = {}) {
    const store = this;
    Object.assign(into, listed);
    for (const key of rest) Object.defineProperty(into, key, {
      enumerable: true, configurable: true,
      get() { store.readRest(this); return this[key]; },
      set(value) { own(this, key, value); },
    });
    this.traces.set(listed.id, traces || []);
    return into;
  }
  // Reads the fields still unread. Those set or removed meanwhile stay as they are.
  readRest(task) {
    const all = readJson(this.fileOf(task.id), null);
    if (all?.id !== task.id) throw new Error(tr('对话「{0}」的记录无法读取', task.title));
    for (const key of Object.keys(task)) if (isUnread(task, key)) own(task, key, all[key]);
    this.traces.delete(task.id);
  }
  // For lists: without reading the conversation.
  shown(task) { return Object.fromEntries(SHOWN.filter(key => key in task).map(key => [key, task[key]])); }
  tracesOf(task) {
    if (isUnread(task, 'footprint')) return this.traces.get(task.id) || [];
    return Object.entries(task.footprint || {}).filter(([, record]) => record.baselineAt).map(([hostId]) => hostId);
  }
  // Written now and then and when closing. The version is the one this copy was read or written at: what
  // another process wrote since does not match it, and is read next time.
  saveIndex() {
    if (!this.indexDue) return;
    const tasks = {};
    for (const task of this.tasks) if (!this.dirty.has(task.id)) tasks[task.id] = { version: this.seen.get(this.fileOf(task.id)), ...this.entryOf(task) };
    try { writeJson(this.indexFile, { format: 1, tasks }); this.indexDue = false; } catch { /* read from the files next time */ }
  }

  // ---- shared use ------------------------------------------------------------
  version(file) { try { const s = fs.statSync(file); return `${s.ino}:${s.mtimeMs}:${s.size}`; } catch { return ''; } }
  note(file) { this.seen.set(file, this.version(file)); }

  // The conversation is running in another process that is still there.
  elsewhere(task) { return this.shared && task.status === 'running' && !!task.owner && !isMe(task.owner) && alive(task.owner); }
  // It was running in a process that has ended without finishing it.
  orphaned(task) { return this.shared && task.status === 'running' && !!task.owner && !isMe(task.owner) && !alive(task.owner); }

  // Takes in what other processes wrote since: settings, new, changed and deleted conversations.
  // mine(id): one this process is working on; its copy here is the newer one.
  refresh(mine = () => false) {
    if (!this.shared) return;
    const changed = file => { const now = this.version(file); if (now === (this.seen.get(file) || '')) return false; this.seen.set(file, now); return !!now; };
    if (changed(this.settingsFile)) this.config = channelsFrom(readJson(this.settingsFile, this.config));
    const there = new Set(this.ids());
    for (const id of there) {
      if (mine(id) || this.dirty.has(id) || !changed(this.fileOf(id))) continue;
      const read = readJson(this.fileOf(id), null);
      if (read?.id !== id) continue;
      this.indexDue = true;
      const known = this.tasks.find(t => t.id === id);
      if (!known) { this.tasks.push(this.listed(this.entryOf(read))); continue; }
      // The same object: others here hold it. One read here already is in use here, and stays read.
      const unread = Object.keys(known).some(key => isUnread(known, key));
      for (const key of Object.keys(known)) delete known[key];
      if (unread) this.listed(this.entryOf(read), known); else Object.assign(known, read);
    }
    const before = this.tasks.length;
    this.tasks = this.tasks.filter(t => there.has(t.id) || mine(t.id) || this.dirty.has(t.id));
    if (this.tasks.length !== before) this.indexDue = true;
    this.tasks.sort(newestFirst);
  }

  // ---- settings: saved model channels, one in use ------------------------------
  // What a new run uses: the active channel, and the fallback channel if one is set.
  get settings() { return this.settingsFor(''); }

  hasChannel(id) { return this.config.channels.some(c => c.id === id); }

  // The same for a conversation with a channel of its own ('' or a removed one: the active channel).
  settingsFor(channelId) {
    const { channels, activeId, fallbackId, securityLevels } = this.config;
    const active = channels.find(c => c.id === channelId) || channels.find(c => c.id === activeId);
    const fallback = fallbackId !== active?.id && channels.find(c => c.id === fallbackId);
    return {
      securityLevels: securityLevels || DEFAULT_LEVELS,
      channelId: active?.id || '', baseUrl: active?.baseUrl || '', model: active?.model || '', maxOutput: active?.maxOutput || 0, effort: active?.effort || '',
      ...(fallback ? { fallback: { channelId: fallback.id, baseUrl: fallback.baseUrl, model: fallback.model, maxOutput: fallback.maxOutput || 0, effort: fallback.effort || '' } } : {}),
    };
  }

  publicSettings() {
    const channels = this.config.channels.map(({ encryptedKey, ...channel }) => {
      let keyBroken = false;
      if (encryptedKey) try { this.key(channel.id); } catch { keyBroken = true; }
      return { ...channel, hasKey: !!encryptedKey && !keyBroken, keyBroken };
    });
    const active = channels.find(c => c.id === this.config.activeId);
    return {
      securityLevels: this.config.securityLevels || DEFAULT_LEVELS,
      securityRules: Object.entries(EXTRA_RULES).map(([id, rule]) => ({ id, label: rule.label })), activeId: active?.id || '', fallbackId: this.config.fallbackId || '', channels,
      // The channel in use, for pages that only need to know whether the assistant can work.
      baseUrl: active?.baseUrl || '', model: active?.model || '', hasKey: !!active?.hasKey, keyBroken: !!active?.keyBroken,
    };
  }

  // A key saved under another data directory or Windows user cannot be decrypted here.
  key(channelId = this.config.activeId) {
    const channel = this.config.channels.find(c => c.id === channelId);
    if (!channel?.encryptedKey) return '';
    try { return this.vault.decryptString(Buffer.from(channel.encryptedKey, 'base64')); }
    catch { throw new Error(tr('通道「{0}」保存的 API 密钥无法在这台电脑上解密，请在设置里重新填写', channel.name)); }
  }

  // op: save (add or edit a channel; a new one is put in use) · use · remove · options (fallback).
  // Without op: the 2.x form { baseUrl, model, apiKey, fallbackModel } edits the channel in use.
  configure(input = {}) {
    this.refresh(() => true);   // on top of what another process saved
    const config = structuredClone(this.config);
    const find = id => config.channels.find(c => c.id === id) || fail(tr('通道不存在'));
    switch (input.op) {
      case 'save': {
        const channel = this.channel(config, input.channel || {});
        if (!config.activeId || input.channel?.use) config.activeId = channel.id;
        break;
      }
      case 'use': config.activeId = find(input.id).id; break;
      // The address alone, to the same service (AgentService.moveChannel): the key stays with it.
      case 'address': {
        const channel = find(input.id);
        if (channel.baseUrl !== input.from) fail(tr('这个模型通道已经改过，请查看最新设置'));
        let from, to;
        try { from = new URL(input.from); to = new URL(String(input.to || '')); } catch { fail(tr('API 地址格式无效')); }
        if (to.origin !== from.origin || to.username || to.password || to.search || to.hash) fail(tr('API 地址格式无效'));
        channel.baseUrl = to.origin + to.pathname.replace(/\/+$/, '');
        break;
      }
      case 'remove': {
        find(input.id);
        config.channels = config.channels.filter(c => c.id !== input.id);
        if (config.activeId === input.id) config.activeId = config.channels[0]?.id || '';
        if (config.fallbackId === input.id) config.fallbackId = '';
        break;
      }
      case 'options': {
        if ('fallbackId' in input) config.fallbackId = input.fallbackId ? find(input.fallbackId).id : '';
        break;
      }
      // Which extra confirmations the 谨慎 and 严格 levels add (risk.cjs EXTRA_RULES).
      case 'levels': {
        const levels = {};
        for (const level of ['careful', 'strict']) {
          const list = input.levels?.[level];
          if (!Array.isArray(list) || list.some(name => !Object.hasOwn(EXTRA_RULES, name))) fail(tr('安全级别设置无效'));
          levels[level] = [...new Set(list)];
        }
        config.securityLevels = levels;
        break;
      }
      case undefined: {
        const active = config.channels.find(c => c.id === config.activeId);
        const channel = this.channel(config, { ...input, id: active?.id, name: active?.name });
        config.activeId = channel.id;
        const fallbackModel = String(input.fallbackModel || '').trim();
        if (fallbackModel === channel.model) fail(tr('备用模型不能和主模型相同'));
        if ('fallbackModel' in input && !fallbackModel) config.fallbackId = '';
        if (fallbackModel) {
          const existing = config.channels.find(c => c.id === config.fallbackId);
          const fallback = this.channel(config, { id: existing?.id, name: existing?.name || fallbackModel, baseUrl: channel.baseUrl, model: fallbackModel });
          if (channel.encryptedKey && fallback.baseUrl === channel.baseUrl && !fallback.encryptedKey) fallback.encryptedKey = channel.encryptedKey;
          config.fallbackId = fallback.id;
        }
        break;
      }
      default: fail(tr('未知的设置操作'));
    }
    writeJson(this.settingsFile, config);
    this.note(this.settingsFile);
    this.config = config;
    return this.publicSettings();
  }

  // Validate and add or update one channel in config. A stored key is never forwarded to a different endpoint.
  channel(config, input) {
    const baseUrl = String(input.baseUrl || '').trim().replace(/\/+$/, '');
    let url;
    try { url = new URL(baseUrl); } catch { fail(tr('API 地址格式无效')); }
    if (url.username || url.password || url.search || url.hash || !['https:', 'http:'].includes(url.protocol)) fail(tr('API 地址格式无效'));
    const model = String(input.model || '').trim();
    if (!model || model.length > 200) fail(tr('请填写模型名称'));
    const name = String(input.name || '').trim().slice(0, 40) || defaultName(url, model);
    const tags = 'tags' in input ? String(input.tags || '').replace(/\s+/g, ' ').trim().slice(0, 60) : undefined;
    const maxOutput = 'maxOutput' in input ? outputLimit(input.maxOutput) : undefined;
    const effort = 'effort' in input ? String(input.effort || '') : undefined;
    if (effort && !EFFORTS.includes(effort)) fail(tr('思考强度无效'));
    let channel = input.id ? config.channels.find(c => c.id === input.id) : null;
    if (input.id && !channel) fail(tr('通道不存在'));
    if (!channel) {
      if (config.channels.length >= 20) fail(tr('最多保存 20 个通道'));
      channel = { id: randomUUID() };
      config.channels.push(channel);
    }
    const keep = channel.baseUrl === baseUrl && !input.clearKey ? channel.encryptedKey : undefined;
    Object.assign(channel, { name, baseUrl, model });
    if (maxOutput) channel.maxOutput = maxOutput;
    else if (maxOutput === 0) delete channel.maxOutput;
    if (effort) channel.effort = effort;
    else if (effort === '') delete channel.effort;
    // The person's own words on what the model is good for: a hint for an agent choosing one (delegate.cjs).
    if (tags) channel.tags = tags;
    else if (tags === '') delete channel.tags;
    delete channel.encryptedKey;
    if (keep) channel.encryptedKey = keep;
    if (typeof input.apiKey === 'string' && input.apiKey.trim()) {
      if (!this.vault.isEncryptionAvailable()) fail(tr('系统加密不可用，无法保存 API 密钥'));
      if (input.apiKey.length > 8192) fail(tr('API 密钥无效'));
      channel.encryptedKey = this.vault.encryptString(input.apiKey.trim()).toString('base64');
    }
    return channel;
  }

  // ---- tasks ----------------------------------------------------------------
  get(id) {
    const task = this.tasks.find(t => t.id === id);
    if (!task) throw new Error(tr('任务不存在'));
    return task;
  }

  create({ prompt, hostIds, mode }) {
    if (this.tasks.length >= MAX_TASKS) throw new Error(tr('对话已达 {0} 个，请先删除不需要的旧对话', MAX_TASKS));
    const task = {
      id: randomUUID(), title: prompt.replace(/\s+/g, ' ').slice(0, 40), prompt, hostIds, mode,
      status: 'idle', notice: '', createdAt: now(), updatedAt: now(),
      rounds: 0, tokens: 0, model: '',
      messages: [{ role: 'user', content: prompt }],
      events: [], followups: [], operations: [], fileChanges: [], stagingChanges: [], attachments: [],
      proposal: null, approvedPlan: null, interaction: null, report: null,
    };
    this.tasks.unshift(task);
    this.save(task, true);
    return task;
  }

  save(task, immediate = false) {
    task.updatedAt = now();
    this.dirty.add(task.id);
    if (immediate) return this.flush();
    this.later(COALESCE_MS);
  }
  // With nobody waiting for it: what cannot be written now (the disk is full, the file is held) is tried again.
  later(ms) { this.timer ||= setTimeout(() => { try { this.flush(); } catch { this.later(RETRY_MS); } }, ms); }

  // Throws when one could not be written, after the others are.
  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    let failed = null;
    for (const id of [...this.dirty]) {
      const task = this.tasks.find(t => t.id === id);
      try {
        if (task) {
          if (this.shared) { if (task.status === 'running') task.owner = ME; else delete task.owner; }
          writeJson(this.fileOf(id), task);
          this.note(this.fileOf(id));
          this.indexDue = true;
        }
        this.dirty.delete(id);
      } catch (error) { failed ||= error; }
    }
    if (failed) throw failed;
  }
  close() { try { this.flush(); } finally { this.saveIndex(); } }
  // What the conversations take up on this computer, in bytes.
  size() { return this.tasks.reduce((sum, task) => sum + (Number(this.seen.get(this.fileOf(task.id))?.split(':')[2]) || 0), 0); }

  remove(id) {
    this.get(id);
    this.tasks = this.tasks.filter(t => t.id !== id);
    this.dirty.delete(id); this.traces.delete(id);
    this.indexDue = true;
    fs.rmSync(this.fileOf(id), { force: true });
  }

  // AgentAttachments compatibility: it stores its index next to the tasks.
  read(file, fallback) { return readJson(path.join(this.directory, file), fallback); }
  write(file, data) { writeJson(path.join(this.directory, file), data); }
}

const newestFirst = (a, b) => b.createdAt.localeCompare(a.createdAt);
function fail(message) { throw new Error(message); }

// How hard a channel's model thinks; without one the service's own default applies.
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

// The most tokens one reply may take; empty (0) leaves it to the service.
function outputLimit(value) {
  if (value === undefined || value === null || String(value).trim() === '') return 0;
  const n = Number(value);
  if (n === 0) return 0;
  if (!Number.isInteger(n) || n < 1024 || n > 1000000) fail(tr('单次输出上限应为 1024–1000000，或留空'));
  return n;
}

function defaultName(url, model) {
  const known = { 'openrouter.ai': 'OpenRouter', 'api.deepseek.com': 'DeepSeek', 'api.openai.com': 'OpenAI' };
  // A service on this computer is named by what usually listens on its port, else by the address itself.
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    ? ({ 11434: 'Ollama', 1234: 'LM Studio' }[url.port] || `localhost:${url.port || (url.protocol === 'https:' ? 443 : 80)}`)
    : null;
  const name = `${local || known[url.hostname] || url.hostname} · ${model.split('/').at(-1)}`;
  return name.length > 40 ? name.slice(0, 39) + '…' : name;
}

// Settings saved before 3.1 held one endpoint (and a fallback model on the same endpoint and key):
// they become one channel, plus a second one for the fallback model.
function channelsFrom(saved) {
  // maxRounds: a setting until 3.7.5 (the fuse is fixed in service.cjs now).
  if (Array.isArray(saved.channels)) { const { maxRounds, ...rest } = saved; return { activeId: '', fallbackId: '', ...rest }; }
  const config = { activeId: '', fallbackId: '', channels: [] };
  if (!saved.baseUrl || !saved.model) return config;
  let url;
  try { url = new URL(saved.baseUrl); } catch { return config; }
  const main = { id: randomUUID(), name: defaultName(url, saved.model), baseUrl: saved.baseUrl, model: saved.model, ...(saved.encryptedKey ? { encryptedKey: saved.encryptedKey } : {}) };
  config.channels.push(main);
  config.activeId = main.id;
  if (saved.fallbackModel) {
    const fallback = { ...main, id: randomUUID(), name: defaultName(url, saved.fallbackModel), model: saved.fallbackModel };
    config.channels.push(fallback);
    config.fallbackId = fallback.id;
  }
  return config;
}

module.exports = { TaskStore, now, channelsFrom };

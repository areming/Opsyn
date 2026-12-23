// Working with Opsyn from elsewhere, through a chat platform's bot: start a piece of work, follow it,
// answer its questions, read what came of it. The platform itself (messages in and out) is a class
// given as `platform` (telegram.cjs); nothing here knows which one it is.
//
// What holds whatever is written in the chat:
//   - off until the person turns it on; one person, bound with a one-time code shown on this computer
//   - only hosts ticked here, and only ones that connect without anything typed (saved, confirmed before)
//   - a request goes to the assistant like one typed in the window: there is no way to run a command
//     directly, and the kernel's checks are the same
//   - a risky step still waits for the person's yes: the button under the whole of what will run, on
//     which host. Words in the chat never approve, nor does a button tapped while the computer was away
//   - passwords, verification codes and first connections are never asked for here
//   - what is sent is redacted and short: it passes through the platform's servers
//   - a request that waited while this computer was away is asked about before it is carried out
const crypto = require('node:crypto');
const path = require('node:path');
const { readJson, writeJson } = require('./json-file.cjs');
const { lastAssistant } = require('./agent/service-common.cjs');
const { fold, plain } = require('./chat-text.cjs');
const { tr } = require('./i18n.cjs');

const PAIR_MS = 10 * 60000, PAIR_TRIES = 5;
const OLD_MS = 5 * 60000;            // a message older than this is asked about first
const DRAFT_MS = 30 * 60000;
const REST_MS = 12 * 3600000;        // finished work this long ago: the next message is new work
const EDIT_MS = 5000, SETTLE_MS = 400;
const RETRY_MS = 15000, RETRY_MOST_MS = 10 * 60000;   // for a result that could not be sent, longer each time
const MAX_FOLLOWED = 40, MAX_MESSAGES = 300;
const CHECK_MS = 20000, CHECKS_AT_ONCE = 5;
const MAX_HOSTS = 20, MAX_OFFERED = 40;   // in one conversation (the kernel's limit); as buttons
const ACTIVE = new Set(['running', 'awaiting_input', 'awaiting_approval', 'plan_ready']);
const LIGHTS = { running: '🔵', awaiting_approval: '🟠', awaiting_input: '🟠', plan_ready: '🟠', needs_input: '🟠', awaiting_reply: '🟢', completed: '🟢', failed: '🔴' };
const FOLD_FROM = 160;               // characters of detail that are folded away under the conclusion
const MARKS = { done: '✓', doing: '▸', todo: '·', dropped: '–' };
const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from(crypto.randomBytes(12), b => CODE_LETTERS[b % CODE_LETTERS.length]).join('');
const same = (a, b) => { const [x, y] = [a, b].map(v => crypto.createHash('sha256').update(String(v)).digest()); return crypto.timingSafeEqual(x, y); };
const clip = (text, most) => { const chars = [...String(text || '').trim()]; return chars.length > most ? chars.slice(0, most).join('') + '…' : chars.join(''); };
const line = (text, most = 200) => clip(String(text || '').replace(/\s+/g, ' '), most);
// The hosts named in the person's words. People leave out the dash or type a space: web01 and "web 01"
// are web-01, but web-1 is not found in web-10. A host written exactly as it is called comes before
// others that only read alike.
const escaped = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const written = (text, pattern) => new RegExp(`(?<![\\w-])${pattern}(?![\\w-])`, 'i').test(text);
const pieces = name => name.toLowerCase().match(/[a-z]+|\d+|[^a-z\d\s._-]+/g) || [];
function namedIn(text, hosts) {
  const exact = hosts.filter(h => h.name && written(text, escaped(h.name))), taken = new Set(exact.map(h => pieces(h.name).join('')));
  return hosts.filter(h => exact.includes(h) || (pieces(h.name).length && !taken.has(pieces(h.name).join('')) && written(text, pieces(h.name).map(escaped).join('[\\s._-]?'))));
}
// Nothing in what is to be approved may hide: control characters and marks that reorder text are
// written out (as in the window, src/app/term-text.mjs), and so are the marks of a folded part (chat-text.cjs).
const visible = text => String(text ?? '').replace(/\r\n/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\ue0f0\ue0f1]/g, ch => {
  const c = ch.codePointAt(0);
  return c < 0x20 ? '^' + String.fromCharCode(c + 64) : c === 0x7f ? '^?' : `<U+${c.toString(16).toUpperCase().padStart(4, '0')}>`;
});
const MAX_MESSAGE = 3600;   // characters a platform takes in one message
const PART = 3000, MAX_PARTS = 8;   // one approval, over as many messages as it needs up to this
const code = text => '```\n' + String(text).replace(/```/g, "'''") + '\n```';

class RemoteControl {
  // platform({ token, ...handlers }): a connected-to-be platform. hosts: { list, route }.
  // blocked(host): why a host cannot be worked on without the person, or ''. redact(text): secrets out.
  constructor({ dataPath, agent, hosts, vault, platform, name, computer = '', checkModel, checkHost, blocked, redact = text => text, onChange = () => {}, onBound = () => {}, now = Date.now }) {
    Object.assign(this, { agent, hosts, vault, platform, name, computer, checkModel, checkHost, blocked, redact, onChange, onBound, now });
    this.file = path.join(dataPath, 'remote.json');
    const saved = readJson(this.file, {});
    this.config = {
      enabled: saved.enabled === true, encryptedToken: typeof saved.encryptedToken === 'string' ? saved.encryptedToken : '',
      bot: saved.bot || null, owner: saved.owner?.id && saved.owner?.chat ? saved.owner : null, offset: Number(saved.offset) || 0,
      hosts: Array.isArray(saved.hosts) ? saved.hosts.filter(id => typeof id === 'string') : [],
      current: saved.current || '', followed: Array.isArray(saved.followed) ? saved.followed.filter(f => f?.id) : [], messages: Array.isArray(saved.messages) ? saved.messages : [],
    };
    this.link = null; this.state = 'off'; this.error = ''; this.pairing = null;
    this.draft = null; this.answering = null;
    this.timer = null; this.syncing = null; this.retry = null; this.missed = 0;
    this.links = null; this.checking = null;
  }

  save() { writeJson(this.file, this.config, { indent: 2 }); }
  token() {
    if (!this.config.encryptedToken) return '';
    try { return this.vault.decryptString(Buffer.from(this.config.encryptedToken, 'base64')); } catch { return ''; }
  }

  // ---- settings (the window) ----
  info() {
    const { enabled, bot, owner, hosts, encryptedToken } = this.config, list = this.hosts.list();
    if (this.pairing && this.pairing.until <= this.now()) this.pairing = null;
    return {
      enabled, platform: this.name, hasToken: !!encryptedToken, state: this.state, error: this.error, bot,
      owner: owner && { name: owner.name, username: owner.username, at: owner.at },
      hosts: hosts.filter(id => list.some(h => h.id === id)),
      blocked: Object.fromEntries(list.map(h => [h.id, this.blocked(h)]).filter(([, why]) => why)),
      links: this.links, checking: !!this.checking,
      pairing: this.pairing && { ...this.pairing, tries: undefined },
    };
  }
  setState(state, error = '') {
    const back = state === 'online' && this.state !== 'online';
    if (state === this.state && error === this.error) return;
    this.state = state; this.error = error;
    this.onChange();
    if (back) this.changed();   // what could not be sent meanwhile
  }

  async setToken(value) {
    const token = String(value || '').trim();
    if (!this.vault.isEncryptionAvailable()) throw new Error(tr('这台电脑不能加密保存令牌，无法开启远程控制'));
    const trial = this.platform({ token });
    let bot;
    try { bot = await trial.identify(); } finally { await trial.stop(); }
    await this.stop();
    if (this.config.bot?.id !== bot.id) Object.assign(this.config, { owner: null, offset: 0, current: '', followed: [], messages: [] });
    Object.assign(this.config, { bot, encryptedToken: this.vault.encryptString(token).toString('base64'), enabled: true });
    this.save();
    this.start();
    return this.info();
  }
  async setEnabled(on) {
    this.config.enabled = !!on;
    this.save();
    if (on && ['replaced', 'refused'].includes(this.state)) await this.stop();   // it had given up: begin again
    if (on) this.start(); else await this.stop();
    this.onChange();
    return this.info();
  }
  async forget() {
    await this.stop();
    Object.assign(this.config, { enabled: false, encryptedToken: '', bot: null, owner: null, offset: 0, current: '', followed: [], messages: [] });
    this.save();
    this.onChange();
    return this.info();
  }
  setHosts(ids) {
    const known = new Set(this.hosts.list().map(h => h.id));
    this.config.hosts = [...new Set((Array.isArray(ids) ? ids : []).filter(id => known.has(id)))];
    this.save();
    this.onChange();
    this.changed();
    return this.info();
  }
  pair() {
    if (!this.config.bot) throw new Error(tr('请先填写机器人令牌'));
    if (!this.link) throw new Error(this.error || tr('请先开启远程控制'));
    const secret = newCode();
    this.pairing = { code: secret, link: this.link.pairLink(this.config.bot.username, secret), until: this.now() + PAIR_MS, tries: 0 };
    return this.info();
  }
  cancelPair() { this.pairing = null; return this.info(); }
  async unbind() {
    const { owner } = this.config;
    if (owner) await this.say(tr('已在电脑上解除绑定，这个聊天不能再操作 Opsyn。')).catch(() => {});
    Object.assign(this.config, { owner: null, current: '', followed: [], messages: [] });
    this.save();
    if (owner) this.menu(this.link, owner.chat);
    this.onChange();
    return this.info();
  }

  start() {
    if (this.link || !this.config.enabled || !this.config.encryptedToken) return;
    const token = this.token();
    if (!token) return this.setState('refused', tr('保存的令牌无法在这台电脑上解密，请重新填写'));
    this.setState('connecting');
    const link = this.link = this.platform({
      token, offset: this.config.offset,
      onOffset: offset => { this.config.offset = offset; this.save(); },
      onMessage: message => this.onMessage(message), onButton: press => this.onButton(press),
      onState: ({ state, error }) => {
        if (this.link !== link) return;
        this.setState(state, error);
        if (state === 'replaced') this.say(tr('**{0} 已停止接收消息**\n\n这个机器人刚在别处启用，之后的消息由那边处理。这台电脑上正在进行的任务会继续，结果请回到这台电脑上查看。要同时使用几台电脑，请为每台各建一个机器人。', this.computer || tr('这台电脑'))).catch(() => {});
      },
    });
    this.menu(link);
    link.start();
  }
  // The commands are listed only in the chat of the person bound; gone: the chat that no longer is.
  async menu(link = this.link, gone = '') {
    const chat = this.config.owner?.chat || '';
    if (gone && gone !== chat) await link?.commands(gone, []);
    await link?.commands(chat, [['new', tr('开始一个新任务')], ['tasks', tr('查看任务')], ['pause', tr('暂停正在进行的任务')], ['status', tr('检查链路')], ['help', tr('使用说明')]]);
  }
  async stop() {
    const { link } = this;
    this.link = null; this.pairing = null; this.draft = this.answering = null;
    clearTimeout(this.timer); this.timer = null;
    clearTimeout(this.retry);
    this.setState('off');
    await link?.stop();
  }

  // Whether the ways a task needs are open: the platform (known all the time), the model in use and the
  // ticked hosts. Tried only when asked: a model call costs, and each host logs the sign-in.
  check() {
    return this.checking ||= (async () => {
      const attempt = async run => {
        const started = this.now();
        let timer;
        try {
          const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error(tr('{0} 秒内没有回应', CHECK_MS / 1000))), CHECK_MS); });
          const said = await Promise.race([run(), late]);
          return said?.ok === false ? { ...said } : { ok: true, ...(said?.name ? { name: said.name } : {}), ms: this.now() - started };
        } catch (error) { return { ok: false, error: error.message }; } finally { clearTimeout(timer); }
      };
      const list = this.hosts.list().filter(h => this.config.hosts.includes(h.id)), hosts = [], left = list.map((h, i) => [h, i]);
      const worker = async () => {
        for (let next; (next = left.shift());) {
          const [h, i] = next, why = this.blocked(h);
          hosts[i] = { id: h.id, name: h.name, ...(why ? { ok: false, error: why } : await attempt(() => this.checkHost(h.id))) };
        }
      };
      const [model] = await Promise.all([attempt(() => this.checkModel()), ...Array.from({ length: CHECKS_AT_ONCE }, worker)]);
      const tidy = item => item.ok ? item : { ...item, error: line(this.redact(item.error || ''), 200) };
      return this.links = { at: this.now(), model: tidy(model), hosts: hosts.map(tidy) };
    })().finally(() => { this.checking = null; this.onChange(); });
  }
  async status() {
    const id = await this.say(tr('正在检查链路…'), { quiet: true });
    const { model, hosts } = await this.check(), took = item => tr('（{0} 秒）', (item.ms / 1000).toFixed(1));
    const row = (what, item) => item.ok ? `✓ ${what}${took(item)}` : `✕ ${what}${tr('：')}${item.error}`;
    const text = [`**${this.computer || tr('这台电脑')}**`, `✓ ${this.name}`, row(model.name ? tr('模型 {0}', model.name) : tr('模型'), model),
      ...(hosts.length ? hosts.map(h => row(h.name, h)) : [tr('还没有可以操作的主机：请在电脑上打开 Opsyn，在 设置 → 远程控制 里选择。')])].join('\n');
    await this.link?.edit({ chat: this.config.owner.chat, messageId: id, text: this.redact(text) });
  }

  // ---- out ----
  // folds: only a report may fold a part away. Nothing else can, whatever is in it: what is to be
  // approved has to be in sight.
  async say(text, { buttons = [], quiet = false, taskId = '', folds = false } = {}) {
    if (!this.link || !this.config.owner) return 0;
    const id = await this.link.send({ chat: this.config.owner.chat, text: this.redact(folds ? text : plain(text)), buttons: this.clean(buttons), quiet });
    if (taskId) { this.config.messages = [...this.config.messages, [id, taskId]].slice(-MAX_MESSAGES); this.save(); }
    return id;
  }
  clean(buttons) { return buttons.map(row => row.map(b => ({ ...b, label: this.redact(b.label) }))); }
  names(ids, most = 3) {
    const list = this.hosts.list(), all = ids.map(id => list.find(h => h.id === id)?.name || tr('已删除的主机'));
    return all.length > most + 1 ? tr('{0} 等 {1} 台', all.slice(0, most).join(tr('、')), all.length) : all.join(tr('、'));
  }

  // ---- in ----
  mine(user, chat) { const { owner } = this.config; return !!owner && owner.id === user.id && owner.chat === chat; }

  async onMessage({ chat, user, text, replyTo, age }) {
    const start = /^\/start(?:@\w+)?(?:\s+(\S+))?\s*$/.exec(text || '');
    if (start?.[1]) return this.bind(start[1], { chat, user });
    if (!this.mine(user, chat)) {   // strangers get no answer; the person setting it up gets one hint
      if (start && !this.config.owner) await this.link?.send({ chat, text: tr('请在电脑上打开 Opsyn：设置 → 远程控制 → 绑定，用那里的链接或二维码完成绑定。') });
      return;
    }
    try {
      if (text === null) return void await this.say(tr('目前只能处理文字消息。'));
      const command = /^\/([a-z]+)(?:@\w+)?(?:\s+([\s\S]+))?$/i.exec(text.trim());
      if (start || command?.[1] === 'help') return void await this.say(this.help());
      if (command?.[1] === 'tasks') return await this.list();
      if (command?.[1] === 'pause') return await this.pause();
      if (command?.[1] === 'status') return await this.status();
      if (command && command[1] !== 'new') return void await this.say(tr('没有这个命令。发送 /help 查看用法。'));
      const fresh = !!command, words = (command ? command[2] || '' : text).trim();
      if (words.length > 12000) return void await this.say(tr('内容过长，最多 12000 字。'));
      if (fresh && !words) { this.answering = null; this.config.current = ''; this.save(); return void await this.say(tr('好的，请发送要做的事。')); }
      if (age > OLD_MS) {
        const draft = this.keep({ text: words, fresh, replyTo });
        return void await this.say(tr('这条消息是 {0} 分钟前发的，当时电脑不在线。现在还要执行吗？\n\n{1}', Math.round(age / 60000), line(words, 300)),
          { buttons: [[{ label: tr('执行'), data: 's:' + draft.id, tone: 'go' }, { label: tr('不用了'), data: 'n:' + draft.id }]] });
      }
      await this.take({ text: words, fresh, replyTo });
    } catch (error) { await this.say(tr('没有执行：{0}', error.message)).catch(() => {}); }
  }

  async bind(secret, { chat, user }) {
    const { pairing } = this;
    if (!pairing || pairing.until <= this.now()) return;
    if (!same(secret, pairing.code)) { if (++pairing.tries >= PAIR_TRIES) { this.pairing = null; this.onChange(); } return; }
    this.pairing = null;
    const before = this.config.owner;
    if (before && before.id !== user.id) await this.say(tr('已绑定到另一个账号，这个聊天不能再操作 Opsyn。')).catch(() => {});
    Object.assign(this.config, { owner: { id: user.id, chat, name: user.name, username: user.username, at: new Date(this.now()).toISOString() }, ...(before?.id === user.id ? {} : { current: '', followed: [], messages: [] }) });
    this.save();
    this.menu(this.link, before?.chat);
    this.onChange();
    this.onBound(user.name || user.username);
    await this.say(tr('**已绑定 Opsyn**\n\n') + this.help());
  }

  help() {
    const { ready } = this.reach();
    return [
      ready.length ? tr('可以操作的主机：{0}', ready.map(h => h.name).join(tr('、'))) : tr('还没有可以操作的主机：请在电脑上打开 Opsyn，在 设置 → 远程控制 里选择。'), '',
      tr('直接发送要做的事，例如“看看磁盘为什么快满了”。做完会在这里汇报；继续发消息就是接着这个任务谈，回复某条消息则是谈那条消息所属的任务。'), '',
      tr('/new 开始一个新任务\n/tasks 查看任务\n/pause 暂停正在进行的任务\n/status 检查模型和主机能不能连上'), '',
      tr('有风险的步骤会先发来完整内容，等你点“允许执行”。请不要在这里发送密码。'),
    ].join('\n');
  }

  // The ticked hosts, and why some of them cannot be used now.
  reach() {
    const list = this.hosts.list().filter(h => this.config.hosts.includes(h.id));
    return { ready: list.filter(h => !this.blocked(h)), out: list.filter(h => this.blocked(h)) };
  }
  // A conversation that may be seen and continued from the chat: the person's own, on ticked hosts only.
  open(task) { return !!task && task.origin?.kind !== 'agent' && task.hostIds.length > 0 && task.hostIds.every(id => this.config.hosts.includes(id)); }
  find(id) { const task = this.agent.store.tasks.find(t => t.id === id); return this.open(task) ? task : null; }
  working(task) { return this.agent.runs.has(task.id) || this.agent.scanning(task.id); }

  keep(draft) { return this.draft = { ...draft, id: crypto.randomBytes(4).toString('hex'), at: this.now() }; }
  drafted(id) {
    const { draft } = this;
    if (!draft || draft.id !== id || this.now() - draft.at > DRAFT_MS) throw new Error(tr('这个选择已过期，请重新发送要做的事'));
    return draft;
  }

  // Words from the person: about the message they reply to, the work under way, or something new.
  async take({ text, fresh, replyTo }) {
    const repliedTo = !fresh && replyTo ? this.find(this.config.messages.find(([id]) => id === replyTo)?.[1]) : null;
    let task = repliedTo || (fresh ? null : this.find(this.config.current));
    if (task && !repliedTo && task.status === 'completed' && this.now() - Date.parse(task.updatedAt) > REST_MS) task = null;
    if (task) return this.talk(task, text);
    this.config.current = '';
    const { ready, out } = this.reach();
    if (!ready.length) throw new Error(out.length ? this.blocked(out[0]) : tr('还没有可以操作的主机：请在电脑上打开 Opsyn，在 设置 → 远程控制 里选择。'));
    if (ready.length === 1) return this.begin(text, [ready[0].id]);
    // Hosts named in the text come first, ticked; which ones it is about, is still for the person to say.
    const named = namedIn(text, ready);
    const sorted = [...named, ...ready.filter(h => !named.includes(h))].slice(0, MAX_OFFERED);
    const draft = this.keep({ text, hostIds: sorted.map(h => h.id), picked: named.slice(0, MAX_HOSTS).map(h => h.id) });
    const { text: words, buttons } = this.choice(draft);
    draft.messageId = await this.say(words, { buttons });
  }
  // The question which hosts: a tick for each and "begin"; with none ticked, it can be left to the assistant.
  choice(draft) {
    const { id, hostIds, picked } = draft, rows = [];
    hostIds.forEach((hostId, i) => {
      const b = { label: (picked.includes(hostId) ? '✓ ' : '') + this.names([hostId]), data: `t:${id}:${i}` };
      if (i % 2) rows.at(-1).push(b); else rows.push([b]);
    });
    if (picked.length) rows.push([{ label: tr('开始（{0} 台）', picked.length), data: 'g:' + id, tone: 'go' }]);
    else if (hostIds.length <= MAX_HOSTS) rows.push([{ label: tr('交给助手判断（{0} 台都能查看）', hostIds.length), data: 'a:' + id }]);
    return { text: tr('在哪些主机上做？点主机名勾选，可以选多台，再点“开始”。\n\n{0}', line(draft.text, 300)), buttons: [...rows, [{ label: tr('取消'), data: 'n:' + id }]] };
  }
  async choose(op, id, at, ack) {
    const draft = this.drafted(id), late = () => new Error(tr('这个选择已过期，请重新发送要做的事'));
    if (!draft.hostIds) throw late();
    if (op === 'a') { await this.begin(draft.text, draft.hostIds, true); return ack(); }
    if (op === 'g') { if (!draft.picked.length) throw late(); await this.begin(draft.text, draft.picked); return ack(); }
    const hostId = draft.hostIds[Number(at)];
    if (!hostId) throw late();
    if (!draft.picked.includes(hostId) && draft.picked.length >= MAX_HOSTS) throw new Error(tr('最多选择 20 台主机'));
    draft.picked = draft.picked.includes(hostId) ? draft.picked.filter(h => h !== hostId) : [...draft.picked, hostId];
    await ack();
    const { text, buttons } = this.choice(draft);
    await this.link.edit({ chat: this.config.owner.chat, messageId: draft.messageId, text: this.redact(text), buttons: this.clean(buttons) });
  }

  // open: the person left it to the assistant which of these hosts it is about.
  async begin(text, hostIds, open = false) {
    for (const id of hostIds) {   // looked at again: the tick or the host may have changed since the question
      const host = this.hosts.list().find(h => h.id === id), why = this.config.hosts.includes(id) ? this.blocked(host) : tr('这台主机没有允许远程操作');
      if (why) throw new Error(why);
    }
    this.draft = this.answering = null;
    const task = this.agent.start({ prompt: text, hostIds, origin: { kind: 'remote', name: this.name, ...(open ? { open } : {}) } });
    this.follow(task, true);
  }

  follow(task, begun = false) {
    let entry = this.config.followed.find(f => f.id === task.id);
    if (!entry) { entry = { id: task.id, told: '', working: false, status: 0 }; this.config.followed = [...this.config.followed, entry].slice(-MAX_FOLLOWED); }
    if (this.working(task)) entry.working = true;
    if (begun) Object.assign(entry, { working: true, status: 0, told: '' });
    this.config.current = task.id;
    this.save();
    this.changed();
    return entry;
  }

  // Another ticked host named on the way may join the conversation, when the person says so: the name can
  // be in a log they passed on. asked: they have answered; hostIds: the ones to join.
  async talk(task, text, { asked = false, hostIds = [] } = {}) {
    if (!asked && this.waiting(task)?.kind !== 'approval') {
      const more = namedIn(text, this.reach().ready).filter(h => !task.hostIds.includes(h.id) && !task.pendingHostIds?.includes(h.id)).map(h => h.id);
      if (more.length) {
        const draft = this.keep({ text, taskId: task.id, joining: more });
        return void await this.say(tr('要把 {0} 加入这个任务吗？加入后助手可以在上面操作。\n\n{1}', this.names(more, MAX_OFFERED), line(text, 300)), { taskId: task.id, buttons: [
          [{ label: tr('加入并发送'), data: `j:${draft.id}:1`, tone: 'go' }, { label: tr('不加入，只发送'), data: `j:${draft.id}:0` }], [{ label: tr('取消'), data: 'n:' + draft.id }]] });
      }
    }
    for (const id of task.hostIds) { const why = this.blocked(this.hosts.list().find(h => h.id === id)); if (why) throw new Error(why); }
    const run = this.agent.runs.get(task.id);
    const join = () => {   // looked at again: the ticks may have changed since the question
      const more = this.reach().ready.map(h => h.id).filter(id => hostIds.includes(id));
      if (more.length < hostIds.length) throw new Error(tr('这台主机没有允许远程操作'));
      return more.length ? this.agent.addHosts({ id: task.id, hostIds: more }).added : [];
    };
    if (run && task.status === 'running') {
      const added = join();
      this.agent.followup({ id: task.id, message: text, by: this.name });
      this.follow(task);
      return void await this.say(tr('已补充给正在进行的任务。') + (added.length ? tr('{0} 会在这一轮结束后加入，届时回复“继续”即可。', this.names(added)) : ''), { quiet: true, taskId: task.id });
    }
    if (run) await run.done;   // it is just letting go
    const request = this.waiting(task);
    if (request?.kind === 'approval') return void await this.say(tr('有一步在等你批准：{0}。请点按钮决定，文字不算批准。', line(request.reason, 300)), { buttons: this.verdict(task, request), taskId: task.id });
    const added = join();
    if (added.length) await this.say(tr('已加入主机 {0}', this.names(added)), { quiet: true, taskId: task.id });
    if (request) return this.answer(task, request, { text });
    this.agent.resume({ id: task.id, message: text, by: this.name });
    this.follow(task, true);
  }
  waiting(task) { return task.interaction?.status === 'pending' ? task.interaction : null; }
  verdict(task, request) {
    if (!this.approval(request)) return [[{ label: tr('不执行'), data: `d:${task.id}:${request.id.slice(0, 8)}` }]];
    return [[{ label: tr('允许执行'), data: `y:${task.id}:${request.id.slice(0, 8)}`, tone: 'risky' }, { label: tr('不执行'), data: `d:${task.id}:${request.id.slice(0, 8)}` }]];
  }
  // Everything the approver has to see, as messages; null when it is too long to be shown whole.
  approval(request) {
    const sections = [
      request.command ? ['', request.command] : request.path ? [tr('文件：`{0}`', visible(request.path)), ''] : null,
      request.changes ? [tr('改动内容'), request.changes] : null,
      ...(request.scripts || []).map(s => [tr('脚本 {0}', visible(s.path)) + (s.problem ? tr('：') + s.problem : ''), s.problem ? '' : s.content]),
    ].filter(Boolean);
    const parts = [];
    for (const [title, content] of sections) {
      const chars = [...visible(this.redact(content))], pieces = [];
      for (let i = 0; i < chars.length; i += PART) pieces.push(code(chars.slice(i, i + PART).join('')));
      if (title) pieces[0] = [title, pieces[0]].filter(Boolean).join('\n');
      for (const piece of pieces) {
        if (parts.length && [...parts.at(-1), ...piece].length < PART) parts[parts.length - 1] += '\n\n' + piece; else parts.push(piece);
      }
    }
    // Never cut at the end without a word: what does not fit is not approved here.
    return parts.length > MAX_PARTS || parts.some(p => [...p].length > MAX_MESSAGE) ? null : parts;
  }

  // A question answered: the next one is asked, or all answers go to the assistant together.
  async answer(task, request, given) {
    const held = this.answering?.requestId === request.id ? this.answering : { requestId: request.id, answers: [] };
    const question = request.questions[held.answers.length];
    held.answers.push({ questionId: question.id, ...given });
    this.answering = held;
    if (held.answers.length < request.questions.length) return this.ask(task, request);
    this.answering = null;
    this.agent.answer({ id: task.id, requestId: request.id, answers: held.answers, by: this.name });
    this.follow(task, true);
  }
  async ask(task, request, before = '') {
    const at = this.answering?.requestId === request.id ? this.answering.answers.length : 0;
    const question = request.questions[at], count = request.questions.length;
    const options = question.options.map((o, i) => `${i + 1}. ${o.label}${o.description ? tr('：') + line(o.description, 200) : ''}${question.recommendedOption === i ? tr('（推荐）') : ''}`);
    await this.say([before, count > 1 ? tr('**问题 {0} / {1}**', at + 1, count) : '', question.question, options.join('\n'), options.length ? tr('点按钮选择，或直接回复文字。') : tr('请直接回复文字。')].filter(Boolean).join('\n\n'),
      { buttons: question.options.map((o, i) => [{ label: `${i + 1}. ${o.label}`, data: `q:${task.id}:${request.id.slice(0, 8)}:${at}:${i}` }]), taskId: task.id });
  }

  async onButton({ chat, user, data, away, ack }) {
    if (!this.mine(user, chat)) return ack();
    if (away) { await ack(tr('这个按钮是电脑离线时点的，没有执行。需要的话请再点一次。')); return void await this.say(tr('电脑离线期间点的按钮没有执行。需要的话请再点一次。')); }
    const [op, id, ...rest] = data.split(':');
    try {
      if (op === 'n') { if (this.draft?.id === id) this.draft = null; await ack(tr('已取消')); return; }
      if (op === 's') { const draft = this.drafted(id); this.draft = null; await ack(); return await this.take(draft); }
      if (op === 'j') {
        const draft = this.drafted(id), about = this.find(draft.taskId);
        if (!draft.joining || !about) throw new Error(tr('这个选择已过期，请重新发送要做的事'));
        this.draft = null;
        await ack();
        return await this.talk(about, draft.text, { asked: true, hostIds: rest[0] === '1' ? draft.joining : [] });
      }
      if (['t', 'g', 'a'].includes(op)) return await this.choose(op, id, rest[0], ack);
      const task = this.find(id);
      if (!task) throw new Error(tr('这个任务已删除，或不再允许远程查看'));
      if (op === 'o') { await ack(); this.follow(task); return this.working(task) ? void await this.say(this.progress(task), { buttons: this.pauseButton(task), taskId: task.id }) : await this.outcome(task); }
      if (op === 'p') { await ack(tr('正在暂停…')); return await this.pause(task); }
      if (this.working(task)) throw new Error(tr('任务正在进行，这个按钮已过期'));
      const request = this.waiting(task), current = request && rest[0] === request.id.slice(0, 8);
      if (op === 'y' || op === 'd') {
        if (!current || request.kind !== 'approval') throw new Error(tr('这一步已经处理过了'));
        if (op === 'y' && !this.approval(request)) throw new Error(tr('这一步的内容太长，聊天里显示不全，请回到电脑上查看后决定'));
        this.agent.approve({ id: task.id, requestId: request.id, allow: op === 'y', by: this.name });
        await ack(op === 'y' ? tr('已允许') : tr('已拒绝'));
      } else if (op === 'c') {
        const offer = task.cleanupOffer;
        if (offer?.status !== 'pending' || rest[0] !== offer.id.slice(0, 8)) throw new Error(tr('这一步已经处理过了'));
        if (rest[1] !== '1') { this.agent.declineCleanup({ id: task.id, requestId: offer.id, by: this.name }); return await ack(tr('已保留')); }
        this.agent.cleanup({ id: task.id, requestId: offer.id, by: this.name });
      } else if (op === 'f') {
        const offer = task.formatOffer;
        if (offer?.status !== 'pending' || rest[0] !== offer.id.slice(0, 8)) throw new Error(tr('这一步已经处理过了'));
        this.agent.chooseFormat({ id: task.id, requestId: offer.id, accept: rest[1] === '1', by: this.name });
        if (rest[1] !== '1') return await ack(tr('没有改用'));
      } else if (op === 'q') {
        const at = this.answering?.requestId === request?.id ? this.answering.answers.length : 0;
        if (!current || request.kind === 'approval' || Number(rest[1]) !== at) throw new Error(tr('这个问题已经回答过了'));
        const option = Number(rest[2]);
        if (!request.questions[at].options[option]) throw new Error(tr('选项不存在'));
        await ack(request.questions[at].options[option].label);
        return await this.answer(task, request, { optionIndex: option });
      } else if (op === 'x') {
        if (task.status !== 'plan_ready' || String(task.proposal?.revision) !== rest[0]) throw new Error(tr('方案已变化，请查看最新方案'));
        this.agent.executePlan({ id: task.id, revision: task.proposal.revision });
      } else if (op === 'r') {
        if (!['paused', 'failed'].includes(task.status) || request) throw new Error(tr('这个按钮已过期'));
        this.agent.resume({ id: task.id, by: this.name });
      } else return ack();
      this.follow(task, true);
      await ack();
    } catch (error) { await ack(error.message); await this.say(tr('没有执行：{0}', error.message)).catch(() => {}); }
  }

  async list() {
    const tasks = this.agent.store.tasks.filter(t => this.open(t) && !t.archived), active = t => ACTIVE.has(t.status) || this.working(t);
    const shown = [...tasks.filter(active), ...tasks.filter(t => !active(t))].slice(0, 8);
    if (!shown.length) return void await this.say(tr('还没有任务。直接发送要做的事就可以开始。'));
    await this.say([tr('**任务**'), ...shown.map((t, i) => `${this.light(t)} ` + tr('{0}. {1}（{2}，{3}）', i + 1, line(t.title, 60), this.names(t.hostIds), this.label(t)))].join('\n') + '\n\n' + tr('点按钮查看，之后的消息都会发给它。'),
      { buttons: shown.map((t, i) => [{ label: `${i + 1}. ${line(t.title, 40)}`, data: 'o:' + t.id }]) });
  }
  async pause(task = null) {
    const running = this.agent.store.tasks.filter(t => this.open(t) && this.agent.runs.has(t.id));
    task ||= running.find(t => t.id === this.config.current) || (running.length === 1 ? running[0] : null);
    if (!task && running.length) return void await this.say(tr('有多个任务在进行，暂停哪一个？'), { buttons: running.slice(0, 8).map(t => [{ label: line(t.title, 40), data: 'p:' + t.id }]) });
    if (!task || !this.agent.runs.has(task.id)) return void await this.say(tr('没有正在进行的任务。'));
    this.follow(task);
    await this.agent.pause(task.id);
    this.changed();
  }

  // ---- following ----
  label(task) {
    if (this.working(task)) return tr('进行中');
    return { awaiting_approval: tr('等你批准'), awaiting_input: tr('等你回答'), plan_ready: tr('方案待确认'), awaiting_reply: tr('已回复'), needs_input: tr('需要补充'), completed: tr('已完成'), failed: tr('失败'), paused: tr('已暂停') }[task.status] || tr('未开始');
  }
  light(task) { return LIGHTS[this.working(task) ? 'running' : task.status] || '⚪'; }
  head(task) { return `${this.light(task)} **${this.label(task)}** · ${this.names(task.hostIds)}\n${line(task.title, 80)}`; }
  progress(task) {
    const items = task.progress?.items || [];
    const steps = items.length ? items.slice(0, 14).map(i => `${MARKS[i.status] || '·'} ${line(i.step, 100)}`)
      // A step held for approval and then carried out is one step, not two.
      : task.events.filter((e, i, all) => e.type === 'tool' && e.args?.purpose && !(e.status === 'awaiting_approval' && all.slice(i + 1).some(o => o.type === 'tool' && o.name === e.name && o.args?.purpose === e.args.purpose))).slice(-5).map(e => {
        // A tick only for what was carried out (as in the window): a step held back did not happen.
        const held = e.status === 'awaiting_approval' || e.status === 'refused';
        const mark = e.status === 'completed' ? MARKS.done : e.status === 'running' ? MARKS.doing : held ? MARKS.dropped : '✕';
        return `${mark} ${line(e.args.purpose, 100)}${held ? (e.status === 'awaiting_approval' && task.status === 'awaiting_approval' ? tr('（等确认）') : tr('（未执行）')) : ''}`;
      });
    return [this.head(task), steps.join('\n'), task.outage?.tries >= 3 ? tr('模型连不上，正在自动重试。') : ''].filter(Boolean).join('\n\n');
  }
  pauseButton(task) { return [[{ label: tr('暂停'), data: 'p:' + task.id }]]; }

  // What came of it, or what it waits for.
  async outcome(task) {
    const request = this.waiting(task), head = this.head(task), send = (parts, buttons = [], folds = false) => this.say([head, ...parts].filter(Boolean).join('\n\n'), { buttons, taskId: task.id, folds });
    if (request?.kind === 'approval') {
      const parts = this.approval(request), about = [tr('这一步需要你批准：{0}', line(request.reason, 300)), tr('主机：{0}', this.names([request.hostId])), request.purpose ? tr('目的：{0}', line(request.purpose, 200)) : ''].filter(Boolean).join('\n');
      if (!parts) return send([about, tr('这一步的内容太长，聊天里显示不全，请回到电脑上查看后决定')], this.verdict(task, request));
      // The buttons come last, under all of it.
      if (parts.length === 1 && [...head, ...about, ...parts[0]].length < MAX_MESSAGE) return send([about, parts[0]], this.verdict(task, request));
      await send([about]);
      for (const part of parts.slice(0, -1)) await this.say(part, { taskId: task.id });
      return this.say(parts.at(-1), { buttons: this.verdict(task, request), taskId: task.id });
    }
    if (request) {
      const c = request.concern;
      return this.ask(task, request, [head, c ? tr('**助手有不同意见**：{0}\n依据：{1}\n建议：{2}', c.about, clip(c.evidence, 600), c.suggestion) : ''].filter(Boolean).join('\n\n'));
    }
    if (task.status === 'plan_ready' && task.proposal) {
      const p = task.proposal;
      return send([`**${p.title}**\n${p.summary}`, p.steps.map((s, i) => `${i + 1}. ${s}`).join('\n'), p.risks?.length ? tr('影响或风险：{0}', p.risks.join(tr('；'))) : '',
        p.questions?.length ? tr('待明确：{0}\n\n请回复文字说明。', p.questions.join(tr('；'))) : tr('要调整就直接回复。其中有风险的步骤到时会再问你。')],
      p.questions?.length ? [] : [[{ label: tr('执行方案'), data: `x:${task.id}:${p.revision}`, tone: 'go' }]]);
    }
    if (task.formatOffer?.status === 'pending' && ['paused', 'failed'].includes(task.status)) {
      const { id, to } = task.formatOffer, data = `f:${task.id}:${id.slice(0, 8)}:`;
      return send([task.notice, tr('可以改用同一服务的 OpenAI 兼容地址继续：{0}', to)], [[{ label: tr('改用并继续'), data: data + 1 }, { label: tr('不改'), data: data + 0 }]]);
    }
    const { report } = task;
    if (['completed', 'needs_input'].includes(task.status) && report) {
      const checks = report.checks.map(c => `${c.status === 'passed' ? '✓' : c.status === 'failed' ? '✕' : '?'} ${line(c.label, 160)}`);
      const offer = task.cleanupOffer?.status === 'pending' ? `c:${task.id}:${task.cleanupOffer.id.slice(0, 8)}:` : '';
      // The conclusion first; how it was done is a tap away. What did not pass, or still has to be
      // answered, is never folded. (Some models write a line break as the two characters \n.)
      const summary = clip(plain(report.summary || '').replace(/(?:\\n){2,}/g, '\n\n'), 2400), passed = checks.filter(c => c.startsWith('✓')), open = checks.filter(c => !c.startsWith('✓'));
      const detail = [summary, passed.join('\n')].filter(Boolean).join('\n\n');
      const folds = task.status === 'completed' && detail.length > FOLD_FROM;
      const told = folds ? [open.join('\n'), fold(detail)] : [summary, checks.join('\n')];
      return send([`**${plain(report.headline)}**`, ...told, offer ? tr('服务器上留有这次工作的临时文件，要清理吗？') : ''],
        offer ? [[{ label: tr('清理'), data: offer + 1 }, { label: tr('保留'), data: offer + 0 }]] : [], folds);
    }
    const said = clip(lastAssistant(task), 3000);
    return send([said, task.notice && task.notice !== said ? line(task.notice, 600) : ''], ['paused', 'failed'].includes(task.status) ? [[{ label: tr('继续'), data: 'r:' + task.id, tone: 'go' }]] : []);
  }

  // Called on every change of the assistant.
  changed(wait = SETTLE_MS) {
    if (this.timer || !this.link || !this.config.followed.length) return;
    this.timer = setTimeout(() => { this.timer = null; this.sync(); }, wait);
    this.timer.unref?.();
  }
  sync() {
    if (this.syncing) { this.again = true; return this.syncing; }
    return this.syncing = this.tell().catch(() => {}).finally(() => { this.syncing = null; if (this.again) { this.again = false; this.changed(); } });
  }

  // One that cannot be sent keeps no other from being told; without a connection they all wait. Tried
  // again by itself: when the work is over, no further change comes to do it.
  async tell() {
    if (!this.config.owner || this.state !== 'online') return;
    let unsent = false;
    for (const entry of [...this.config.followed]) {
      try { await this.tellOf(entry); } catch (error) { unsent = true; if (error.code === 'network') break; }
    }
    clearTimeout(this.retry);
    this.missed = unsent ? this.missed + 1 : 0;
    if (!unsent || !this.link) return;
    this.retry = setTimeout(() => this.sync(), Math.min(RETRY_MS * 2 ** (this.missed - 1), RETRY_MOST_MS));
    this.retry.unref?.();
  }
  async tellOf(entry) {
    const task = this.find(entry.id);
    if (!task) { this.config.followed = this.config.followed.filter(f => f !== entry); if (this.config.current === entry.id) this.config.current = ''; this.save(); return; }
    const chat = this.config.owner?.chat;
    if (!chat) return;
    if (this.working(task)) {
      entry.working = true;
      const text = this.progress(task), since = this.now() - (entry.at || 0);
      if (text === entry.shown) return;
      if (entry.status && since < EDIT_MS) return this.changed(EDIT_MS - since);
      entry.at = this.now(); entry.shown = text;
      try {
        if (entry.status) await this.link.edit({ chat, messageId: entry.status, text: this.redact(text), buttons: this.pauseButton(task) });
        else { entry.status = await this.say(text, { buttons: this.pauseButton(task), quiet: true, taskId: task.id }); }
      } catch { /* the next change writes it again */ entry.shown = ''; }
      return this.save();
    }
    // What it stopped at, by turn: a run may be over before it was ever seen working (approved at the
    // computer and done at once). Taken up from the list and not run since: nothing new to tell.
    const key = [task.status, this.waiting(task)?.id || '', task.rounds || 0, task.report?.at || ''].join('|');
    if (key === entry.told && !entry.working) return;
    if (!entry.working && !entry.told) { entry.told = key; return this.save(); }
    if (entry.status) await this.link.edit({ chat, messageId: entry.status, text: this.redact(this.progress(task)) }).catch(() => {});
    // Also when it is open at the computer: asked in the chat, answered in the chat.
    try { await this.outcome(task); }
    catch (error) {
      if (error.code !== 400) throw error;   // 400: this very message, however often it is tried
      await this.say([this.head(task), tr('内容没能发送到这里，请在电脑上的 Opsyn 中查看。')].join('\n\n'), { taskId: task.id });
    }
    Object.assign(entry, { working: false, told: key, status: 0, shown: '' });
    this.save();
  }
}

module.exports = { RemoteControl, visible, namedIn };

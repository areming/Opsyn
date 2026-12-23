// Telegram as a way to reach Opsyn from elsewhere: the bot's messages in and out, nothing about tasks
// (those are in remote.cjs; another chat platform is another file like this one).
// Opsyn asks Telegram for new messages (long polling): no port is opened and no address is needed.
const { tr } = require('./i18n.cjs');
const { FOLD, plain } = require('./chat-text.cjs');

const API = 'https://api.telegram.org';
const WAIT_SECONDS = 50, AWAY_MS = 60000;
const START_TRIES = 5;
const BACKOFF = [2000, 5000, 10000, 20000, 40000, 60000];
const TOKEN = /^\d{5,16}:[\w-]{30,80}$/;
const MAX_TEXT = 3800;   // Telegram takes 4096 characters

// A test server on this computer instead of Telegram; any other address is ignored, as the token goes there.
function apiBase(value) {
  try { const url = new URL(value); return url.protocol === 'http:' && url.hostname === '127.0.0.1' ? url.origin : API; } catch { return API; }
}

// The few marks Opsyn's texts use (bold, code, code blocks, headings) as Telegram's HTML; the rest is escaped.
const FOLDED = new RegExp(`\\n*${FOLD[0]}([\\s\\S]*?)(?:${FOLD[1]}|$)\\n*`);
const COLORS = { go: 'primary', risky: 'danger' };   // a button's tone, in Telegram's words
const escape = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function toHtml(text) {
  return String(text).split(FOLDED).map((part, i) => i % 2 ? `\n<blockquote expandable>${marked(part.replace(/```[^\n`]*\n?/g, ''))}</blockquote>\n` : marked(plain(part))).join('').trim();
}
function marked(text) {
  return text.split(/```[^\n`]*\n?([\s\S]*?)(?:```|$)/).map((part, i) => i % 2 ? (part.trim() ? `<pre>${escape(part.replace(/\n$/, ''))}</pre>` : '')
    : part.split(/`([^`\n]+)`/).map((piece, j) => j % 2 ? `<code>${escape(piece)}</code>`
      : escape(piece).replace(/^#{1,6}\s+(.+)$/gm, '<b>$1</b>').replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')).join('')).join('').trim();
}
const clip = text => { const chars = [...String(text)]; return chars.length > MAX_TEXT ? chars.slice(0, MAX_TEXT).join('') + '…' : String(text); };

class Telegram {
  // offset: the first update not handled yet (kept by the caller through onOffset, before it is handled:
  // a message is never carried out twice). onMessage / onButton: one at a time, in order.
  constructor({ token, fetch, base = API, offset = 0, onMessage = async () => {}, onButton = async () => {}, onOffset = () => {}, onState = () => {}, sleep }) {
    if (!TOKEN.test(String(token || ''))) throw new Error(tr('令牌格式不对：应为数字、冒号和一串字符，由 @BotFather 给出'));
    Object.assign(this, { token, fetch, base, offset, onMessage, onButton, onOffset, onState });
    this.stopping = new AbortController();
    this.sleep = sleep || (ms => new Promise(resolve => { const t = setTimeout(resolve, ms); this.stopping.signal.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true }); }));
    this.queue = Promise.resolve();
  }

  // The token is part of the address: no error may carry it out.
  async call(method, params = {}, timeout = 20000) {
    let response, body;
    try {
      response = await this.fetch(`${this.base}/bot${this.token}/${method}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params), redirect: 'error',
        signal: AbortSignal.any([this.stopping.signal, AbortSignal.timeout(timeout)]),
      });
      body = await response.json();
    } catch (error) {
      throw Object.assign(new Error(tr('连不上 Telegram：{0}', String(error?.cause?.code || error?.message || error).replaceAll(this.token, '…').slice(0, 160))), { code: 'network' });
    }
    this.clock = Date.parse(response.headers.get('date') || '') || Date.now();
    if (body?.ok) return body.result;
    const code = Number(body?.error_code) || response.status;
    const said = String(body?.description || response.status).replaceAll(this.token, '…').slice(0, 200);
    throw Object.assign(new Error(code === 401 || code === 404 ? tr('Telegram 不认这个令牌，请重新填写')
      : code === 409 ? tr('另一个程序正在使用这个机器人，请停掉它，或新建一个机器人')
      : tr('Telegram 返回错误：{0}', said)), { code, said, retryAfter: Number(body?.parameters?.retry_after) || 0 });
  }

  // Who the bot is; refuses one that another program already receives messages with.
  async identify() {
    const me = await this.call('getMe');
    const hook = await this.call('getWebhookInfo');
    if (hook?.url) throw new Error(tr('这个机器人已被其他程序使用，请在 @BotFather 里新建一个给 Opsyn'));
    return { id: String(me.id), username: String(me.username || ''), name: String(me.first_name || '') };
  }
  // The menu of commands, in this chat only: whoever else opens the bot sees none. An empty list takes it away.
  async commands(chat, list) {
    await this.call('deleteMyCommands').catch(() => {});   // up to 4.6.2 it was there for everyone
    const scope = { type: 'chat', chat_id: chat };
    if (chat) await this.call(list.length ? 'setMyCommands' : 'deleteMyCommands', { scope, ...(list.length ? { commands: list.map(([command, description]) => ({ command, description })) } : {}) }).catch(() => {});
  }
  pairLink(username, secret) { return `https://t.me/${username}?start=${secret}`; }

  start() { this.running ||= this.poll(); return this; }
  async stop() { this.stopping.abort(); await this.running; }
  get stopped() { return this.stopping.signal.aborted; }

  async poll() {
    let failures = 0, heard = 0;
    while (!this.stopped) {
      try {
        const updates = await this.call('getUpdates', { offset: this.offset, timeout: heard && !failures ? WAIT_SECONDS : 0, allowed_updates: ['message', 'callback_query'] }, (WAIT_SECONDS + 15) * 1000);
        failures = 0;
        this.onState({ state: 'online', error: '' });
        // Confirmed before anything is carried out: a computer that takes the bot over now does not get
        // the same messages again. If one already has (409), they are its to handle.
        if (updates.length) {
          try { await this.call('getUpdates', { offset: updates.at(-1).update_id + 1, limit: 1, timeout: 0 }); }
          catch (error) { if (error.code === 409 || this.stopped) throw error; }
        }
        // Buttons carry no time: ones that waited while nobody was listening are known by the gap.
        const away = Date.now() - heard > (WAIT_SECONDS * 1000 + AWAY_MS);
        for (const update of updates) {
          if (this.stopped) return;
          this.offset = update.update_id + 1;
          this.onOffset(this.offset);
          try { await this.handle(update, away); } catch { /* said to the person where it happened; the next one still counts */ }
        }
        heard = Date.now();
      } catch (error) {
        if (this.stopped) return;
        if (error.code === 401 || error.code === 404) { this.onState({ state: 'refused', error: error.message }); return; }
        // Telegram gives a bot's messages to whoever asked last. Asking again would take them back, and two
        // computers would go on taking them from each other: the one that was here first steps back.
        // While starting it may only be this computer's own last request ending: a few more tries.
        if (error.code === 409 && (heard || failures >= START_TRIES)) { this.onState({ state: 'replaced', error: tr('这个机器人正在另一台电脑或程序上使用。每台电脑请各用一个机器人') }); return; }
        this.onState({ state: error.code === 409 ? 'conflict' : 'offline', error: error.message });
        await this.sleep(Math.max(error.retryAfter * 1000 || 0, BACKOFF[Math.min(failures++, BACKOFF.length - 1)]));
      }
    }
  }

  handle(update, away) {
    const press = update.callback_query, message = update.message;
    const from = value => ({ id: String(value?.id || ''), name: [value?.first_name, value?.last_name].filter(Boolean).join(' ').slice(0, 60), username: String(value?.username || '') });
    if (press) {
      if (press.message?.chat?.type !== 'private') return;
      return this.onButton({ chat: String(press.message.chat.id), user: from(press.from), data: String(press.data || ''), messageId: press.message.message_id, away,
        ack: text => this.call('answerCallbackQuery', { callback_query_id: press.id, ...(text ? { text: text.slice(0, 190) } : {}) }).catch(() => {}) });
    }
    if (message?.chat?.type !== 'private' || message.from?.is_bot) return;   // never in groups: others would read along
    return this.onMessage({ chat: String(message.chat.id), user: from(message.from), text: typeof message.text === 'string' ? message.text : null,
      replyTo: message.reply_to_message?.message_id || 0, age: Math.max(0, this.clock - message.date * 1000) });
  }

  // One after the other, in order. buttons: rows of { label, data, tone }.
  send({ chat, text, buttons = [], quiet = false }) {
    return this.inOrder(() => this.write('sendMessage', { chat_id: chat, disable_notification: quiet }, text, buttons)).then(m => m.message_id);
  }
  edit({ chat, messageId, text, buttons = [] }) {
    return this.inOrder(() => this.write('editMessageText', { chat_id: chat, message_id: messageId }, text, buttons)
      .catch(error => { if (!/not modified/i.test(error.said || '')) throw error; }));
  }
  inOrder(run) { const mine = this.queue.then(run); this.queue = mine.catch(() => {}); return mine; }
  async write(method, target, text, buttons) {
    const base = { ...target, link_preview_options: { is_disabled: true }, reply_markup: { inline_keyboard: buttons.map(row => row.map(b => ({ text: b.label.slice(0, 60), callback_data: b.data, ...(COLORS[b.tone] ? { style: COLORS[b.tone] } : {}) }))) } };
    const short = clip(text);
    let body = { ...base, text: toHtml(short), parse_mode: 'HTML' };
    for (let tries = 0; ; tries++) {
      try { return await this.call(method, body); }
      catch (error) {
        if (error.code === 400 && body.parse_mode && !/not modified/i.test(error.said)) {   // marks or colors it could not read: without them
          body = { ...base, text: plain(short), reply_markup: { inline_keyboard: base.reply_markup.inline_keyboard.map(row => row.map(({ style, ...b }) => b)) } };
          continue;
        }
        if (error.code !== 429 || tries >= 3 || this.stopped) throw error;
        await this.sleep((error.retryAfter || 3) * 1000);
      }
    }
  }
}

module.exports = { Telegram, apiBase, toHtml, TOKEN };

// Kernel, model channels: testing one, moving a conversation to another, and the choice of a compatible
// address when a provider does not offer the format asked for.
// These are methods of AgentService (service.cjs), kept in a file of their own.
const { tr } = require('../i18n.cjs');
const { define } = require('./tools.cjs');
const model = require('./model.cjs');

class Channels {
  // timeout: one deadline (ms) for the whole check, for a caller that can't wait as long as a person.
  async test({ id, timeout } = {}) {
    const deadline = timeout ? AbortSignal.timeout(timeout) : null;
    const channel = this.store.config.channels.find(c => c.id === (id || this.store.config.activeId));
    if (!channel) throw new Error(tr('请先保存模型设置'));
    const target = { baseUrl: channel.baseUrl, model: channel.model, apiKey: this.store.key(channel.id), maxOutput: channel.maxOutput || 0, effort: channel.effort || '' };
    // First the plainest request (address, key, model), then the assistant's own kind (streamed, with a
    // tool): a failure says which of the two, not only that something failed.
    try {
      await this.probe({ ...target, signal: deadline || AbortSignal.timeout(30000) });
    } catch (error) {
      // An address in a native protocol's form that the service does not offer: look for its
      // OpenAI-compatible address and offer it; the person (or the agent that asked) decides.
      if (!error.unsupported || deadline?.aborted) throw error;
      const to = await this.findCompat(target, deadline);
      if (!to) throw new Error(this.noCompat(error.message));
      const protocol = model.protocolOf(channel.baseUrl);
      return { ok: false, toolCalling: false, format: { channelId: channel.id, protocol, from: channel.baseUrl, to, message: error.message } };
    }
    let toolCalling;
    const heard = {};
    try {
      toolCalling = await this.callsTool(target, deadline || AbortSignal.timeout(60000), heard);
    } catch (error) {
      if (deadline?.aborted) throw error;
      throw new Error(tr('地址、密钥和模型都正常，但接口不接受助手使用的请求（流式输出、工具调用）：{0}', error.message));
    }
    return { ok: true, toolCalling, ...heard };
  }

  // Whether the model calls a tool when asked to: the assistant's own kind of request (streamed, with a tool).
  // heard: takes effortRefused when the model does not accept the channel's thinking effort.
  async callsTool(target, signal, heard = {}) {
    const tool = define('connection_check', tr('测试工具调用'), {});
    const result = await this.complete({ ...target, messages: [{ role: 'user', content: 'Call connection_check once with no arguments.' }], tools: [tool], signal });
    if (result.effortRefused) heard.effortRefused = result.effortRefused;
    return !!result.message.tool_calls?.some(call => call.function.name === 'connection_check');
  }

  // The OpenAI-compatible address of a native one that the service does not offer, tried with the
  // same key and model the way the assistant asks (a plain request, then a tool call): the first
  // that works, or '' when none does. Only addresses on the same origin (model.compatCandidates).
  async findCompat({ baseUrl, model: name, apiKey }, signal) {
    for (const candidate of model.compatCandidates(baseUrl)) {
      const each = signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000);
      try {
        await this.probe({ baseUrl: candidate, model: name, apiKey, signal: each });
        if (await this.callsTool({ baseUrl: candidate, model: name, apiKey }, each)) return candidate;
      } catch { /* the next one */ }
      if (signal?.aborted) return '';
    }
    return '';
  }

  noCompat(message) {
    return tr('{0}。也没有找到这个服务可用的 OpenAI 兼容地址：请确认它提供哪种格式的接口，并在设置 → 模型里改填对应的地址', message);
  }

  // A channel's address changed to the OpenAI-compatible one found for it (findCompat): the key stays,
  // as it goes to the same service. Only to an address that could have been found for the one it had.
  moveChannel({ id, from, to }) {
    if (!model.compatCandidates(from).includes(to)) throw new Error(tr('这个地址不能替换原来的地址'));
    return this.store.configure({ op: 'address', id, from, to });
  }

  // Go on with an offered OpenAI-compatible address (accept), or stay stopped.
  chooseFormat({ id, requestId, accept, credentials = {}, by = '', note = '' }) {
    this.ensureHere(id);
    if (this.runs.has(id)) throw new Error(tr('这个对话还在执行，可以直接补充要求，或先暂停'));
    const task = this.store.get(id);
    const offer = task.formatOffer;
    if (offer?.status !== 'pending' || offer.id !== requestId) throw new Error(tr('这一步已经变化，请查看最新状态'));
    const who = String(by || '').slice(0, 40);
    const why = String(note || '').trim().slice(0, 500);
    if (who) { offer.by = who; if (why) offer.note = why; }
    if (!accept) {
      offer.status = 'declined';
      this.event(task, 'notice', who ? tr('{0} 决定不改用 OpenAI 兼容格式{1}', who, why ? tr('：') + why : '') : tr('没有改用 OpenAI 兼容格式，对话保持停止'));
      this.store.save(task, true);
      this.notify({ type: 'agent', taskId: task.id });
      return task;
    }
    const channel = this.store.config.channels.find(c => c.id === offer.channelId);
    if (channel?.baseUrl === offer.from) this.moveChannel({ id: channel.id, from: offer.from, to: offer.to });
    else if (channel?.baseUrl !== offer.to) throw new Error(tr('这个模型通道已经改过或删除，请在设置 → 模型里检查后再继续'));
    offer.status = 'accepted';
    this.event(task, 'notice', who ? tr('{0} 选择改用 OpenAI 兼容格式，模型通道地址改为 {1}', who, offer.to) : tr('改用 OpenAI 兼容格式，模型通道地址改为 {0}', offer.to));
    return this.resume({ id, credentials });
  }

  // Model names the API offers, as suggestions while a channel is filled in; nothing when it can't
  // say (the name is typed by hand then). A saved key goes only to the address it was saved for.
  // { models, error }: error says why there is no list, so the person knows whether to fix the
  // address or the key, or just type the name.
  async models({ baseUrl, apiKey, id } = {}) {
    const base = String(baseUrl || '').trim().replace(/\/+$/, '');
    const invalid = { models: [], error: tr('接口地址无效') };
    let url;
    try { url = new URL(base); } catch { return invalid; }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) return invalid;
    let key = typeof apiKey === 'string' ? apiKey.trim() : '';
    if (!key && id) {
      const channel = this.store.config.channels.find(c => c.id === id);
      if (channel?.baseUrl === base) { try { key = this.store.key(channel.id); } catch { key = ''; } }
    }
    try {
      const models = await this.listModels({ baseUrl: base, apiKey: key, signal: AbortSignal.timeout(10000) });
      return models.length ? { models } : { models, error: tr('接口返回的模型列表是空的') };
    } catch (error) {
      return { models: [], error: error?.name === 'TimeoutError' || error?.name === 'AbortError' ? tr('获取模型列表超时（10 秒）') : error?.message || tr('获取模型列表失败') };
    }
  }

  // Give a conversation a model channel of its own ('' : back to the one in use). What was said and
  // done stays; a run in progress goes on with it from its next call — at once when it is waiting for
  // a model that is down. by: who chose it, when it was not the person in this window.
  setChannel({ id, channelId = '', by = '' }) {
    this.ensureHere(id);
    const task = this.store.get(id);
    if (typeof channelId !== 'string' || (channelId && !this.store.hasChannel(channelId))) throw new Error(tr('通道不存在'));
    const run = this.runs.get(id);
    const before = run ? (run.nextChannel || run.settings).channelId : this.store.settingsFor(task.channelId).channelId;
    const next = this.channelFor(channelId);   // throws when its key can't be read: nothing has changed then
    if (channelId) task.channelId = channelId; else delete task.channelId;
    if (next.channelId !== before) {
      const name = this.store.config.channels.find(c => c.id === next.channelId)?.name || '';
      const who = String(by || '').slice(0, 40);
      this.event(task, 'notice', who ? tr('{0} 把这个对话的模型换成 {1}（{2}）', who, name, next.model) : tr('这个对话的模型换成 {0}（{1}）', name, next.model));
      if (run) {
        run.nextChannel = next;
        run.wake?.();
        if (run.attempt && !run.attempt.heard) run.attempt.abort.abort();   // nothing has come back yet: don't wait for it
      }
    } else if (run && next.channelId === run.settings.channelId) delete run.nextChannel;
    this.store.save(task, true);
    this.notify({ type: 'agent', taskId: task.id });
    return { channelId: task.channelId || '' };
  }

  // A channel as a run uses it: address, model and key, with the fallback's if that key can be read.
  channelFor(channelId) {
    const settings = structuredClone(this.store.settingsFor(channelId));
    settings.key = this.store.key(settings.channelId);
    if (settings.fallback) {
      try { settings.fallback.key = this.store.key(settings.fallback.channelId); } catch { delete settings.fallback; }
    }
    return settings;
  }

  // Go on with another channel within a run.
  useChannel(run, { key, fallback, ...channel }) {
    run.redact.add([key, fallback?.key]);
    Object.assign(run.settings, channel);
    if (fallback) run.settings.fallback = fallback; else delete run.settings.fallback;
    run.key = key;
    delete run.raisedOutput;
    delete run.task.contextFit;   // measured on the other model
    delete run.task.outage;
    run.task.model = run.settings.model;
  }
}

module.exports = { Channels };

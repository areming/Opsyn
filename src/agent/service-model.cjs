// Kernel, one call to the model: what it is sent, waiting out a provider that is down, going on after a
// reply that was cut off, and condensing when the conversation outgrows the context.
// These are methods of AgentService (service.cjs), kept in a file of their own.
const { tr } = require('../i18n.cjs');
const { now } = require('./store.cjs');
const prompt = require('./prompt.cjs');
const memory = require('./memory.cjs');
const model = require('./model.cjs');
const { PAGE_MIN, ROUND_BUDGET, meter, streakOf, footprintText } = require('./service-common.cjs');

// What the model is told after its reply was cut off (model-facing, so Chinese like the prompts).
function cutOffNote({ tools, content, thought }) {
  const head = '[系统提醒，非用户消息] 你上一次的回复达到单次输出上限，被截断了。';
  if (tools.length) return head + `其中的工具调用（${[...new Set(tools)].join('、')}）不完整，没有执行，服务器没有因此改动。不要原样重发，把它拆小：改已有文件用 edit_file，一次只改几处；很长的新文件先写骨架，再用 edit_file 分次补全；很长的脚本拆成几步。`;
  if (content) return head + '从断开的地方直接接着写，不要重复已经写出的内容，也不要道歉或说明。其余部分尽量简短。';
  return head + (thought ? '额度都用在了思考上，还没有给出任何内容。' : '还没有给出任何内容。') + '少想一些，直接给出下一步：一个简短的工具调用或简短的回答。';
}

// A reply cut off by the output limit is gone on with, this many times in a row at most. When the
// channel sets no limit, going on asks for a larger one than the service's default.
const CUT_OFF_TRIES = 4;

const RAISED_OUTPUT = 32768;

class ModelCalls {
  // Room left for one tool result in this round, up to `most` characters.
  room(run, most) {
    const scale = memory.scaleOf(run.task);
    return Math.floor(Math.max(PAGE_MIN, Math.min(most * scale, ROUND_BUDGET * scale - (run.taken || 0), run.share || Infinity)));
  }

  // The model refused the conversation as longer than its context window: halve what is sent of it
  // (memory.cjs), from now on in this conversation, and summarise what no longer fits. False when
  // it is already as short as it gets.
  async shrink(run, tools) {
    const { task, settings } = run;
    const scale = memory.scaleOf(task) / 2;
    if (scale < memory.limits.SCALE_MIN) return false;
    task.contextFit = { model: settings.model, scale };
    await this.manageContext(run, tools);
    this.store.save(task);
    return true;
  }

  async callModel(run, tools) {
    const { task, settings, controller } = run;
    let base = this.context(run);
    const revision = task.inputRevision || 0;
    let messages = base;
    let outage = null;   // { since, tries, event }: the endpoint has been failing since
    // A reply cut off by the output limit: the text so far (the rest is joined to it, so the
    // conversation keeps one whole reply), its place in the conversation, and how often in a row.
    const cut = { text: '', event: null, tries: 0 };
    for (;;) {
      if (run.nextChannel) {   // changed meanwhile (setChannel)
        const next = run.nextChannel;
        delete run.nextChannel;
        this.useChannel(run, next);
        if (outage) this.editEvent(task, outage.event, tr('模型接口不可用，重试 {0} 次后换用 {1}。', outage.tries, settings.model));
        outage = null;
        const note = messages.slice(base.length);
        base = this.context(run);
        messages = [...base, ...note];
      }
      let event = cut.event;
      let thinking = '', thinkingSent = 0;
      const started = Date.now();
      const attempt = run.attempt = { abort: new AbortController(), heard: false };
      try {
        const result = await this.complete({
          baseUrl: settings.baseUrl, model: settings.model, apiKey: run.key, messages, tools,
          maxOutput: settings.maxOutput || run.raisedOutput || 0, effort: settings.effort || '',
          signal: AbortSignal.any([controller.signal, attempt.abort.signal]),
          // Live thinking preview: a redacted rolling window, last line only, at most ~4 updates a second.
          onReasoning: text => {
            attempt.heard = true;
            thinking = (thinking + text).slice(-400);
            const now = Date.now();
            if (now - thinkingSent < 250 || (!thinkingSent && thinking.trim().length < 12)) return;
            thinkingSent = now;
            const line = run.redact.text(thinking).split('\n').map(l => l.trim()).filter(Boolean).at(-1) || '';
            this.notify({ type: 'agent-thinking', taskId: task.id, preview: line.slice(-120) });
          },
          onText: text => {
            attempt.heard = true;
            if (!event) event = this.event(task, 'assistant', '', { streaming: true });
            const safe = run.redact.text(text);
            event.content += safe;
            this.notify({ type: 'agent-delta', taskId: task.id, eventId: event.id, text: safe });
          },
        });
        if (cut.text) result.message.content = cut.text + (result.message.content || '');
        const content = result.message.content;
        if (content) {
          event ||= this.event(task, 'assistant', '');
          event.content = run.redact.text(content);
        }
        if (event) { event.streaming = false; this.store.save(task); }
        delete task.outage;
        if (result.effortRefused) {
          const note = tr('{0} 不支持所选的思考强度，按服务的默认强度运行。', settings.model);
          if (!task.events.some(e => e.type === 'notice' && e.content === note)) this.event(task, 'notice', note);   // once per conversation
        }
        if (outage) this.editEvent(task, outage.event, tr('模型接口一度不可用，重试 {0} 次后恢复。', outage.tries));
        meter(task, { result, model: settings.model, ms: Date.now() - started });
        return { ...result, event };
      } catch (error) {
        if (attempt.abort.signal.aborted && !controller.signal.aborted) continue;   // given up for another channel
        if (error.truncated && !controller.signal.aborted) {
          const part = error.truncated;
          meter(task, { result: part, model: settings.model, ms: Date.now() - started });
          task.tokens += part.tokens;
          outage = null;
          // Text alone is kept and gone on with; the words before a cut-off tool call are said again with it.
          if (part.content && !part.tools.length) cut.text += part.content;
          if (cut.text) {
            cut.event = event || this.event(task, 'assistant', '', { streaming: true });
            cut.event.content = run.redact.text(cut.text);
          } else if (event) task.events = task.events.filter(e => e !== event);
          this.store.save(task);
          this.notify({ type: 'agent', taskId: task.id });
          const partial = { message: { role: 'assistant', content: cut.text || null }, tokens: 0, usage: part.usage, event: cut.event };
          if (revision !== (task.inputRevision || 0)) {   // the user has spoken meanwhile: the loop drops this reply
            if (cut.event) cut.event.streaming = false;
            return partial;
          }
          if (++cut.tries >= CUT_OFF_TRIES) {
            if (cut.event) { cut.event.streaming = false; task.messages.push(run.redact.deep(partial.message)); }
            const cap = settings.maxOutput || run.raisedOutput;
            throw Object.assign(new Error(tr('模型的回复连续 {0} 次达到输出上限{1}，先停下来，进度已保存。可以在设置 → 模型里调高这个通道的单次输出上限，或换用输出上限更大的模型，再继续。', cut.tries, cap ? tr('（{0} tokens）', cap) : '')), { cutOff: true });
          }
          if (!settings.maxOutput && run.raisedOutput === undefined) run.raisedOutput = RAISED_OUTPUT;
          task.rounds++;
          streakOf(task).rounds++;
          messages = [...base, ...(cut.text ? [{ role: 'assistant', content: run.redact.text(cut.text) }] : []), { role: 'user', content: cutOffNote(part) }];
          continue;
        }
        // The service refuses the larger limit asked for here, not one the person set (too large for the model,
        // or for the credit left: some reserve it up front): back to its default.
        if (run.raisedOutput && !settings.maxOutput && [400, 402, 422].includes(error.status) && !controller.signal.aborted) {
          run.raisedOutput = 0;
          // Refused because reply and conversation together do not fit: the window was what cut it off.
          if (error.overflow && await this.shrink(run, tools)) {
            const note = messages.slice(base.length);
            base = this.context(run);
            messages = [...base, ...note];
          }
          continue;
        }
        if (error.overflow && !controller.signal.aborted) {
          meter(task, { model: settings.model, ms: Date.now() - started, failed: true });
          if (!await this.shrink(run, tools)) {
            throw Object.assign(new Error(tr('对话已经整理到最短，仍然超出模型的上下文窗口，先停下来，进度已保存。请换用上下文更大的模型，或调大自建模型的上下文长度，再继续。')), { cutOff: true });
          }
          const note = messages.slice(base.length);
          base = this.context(run);
          messages = [...base, ...note];
          continue;
        }
        // Nothing more to say after a cut: the text so far was the whole reply.
        if (cut.text && error.empty && !controller.signal.aborted) {
          cut.event.streaming = false;
          this.store.save(task);
          return { message: { role: 'assistant', content: cut.text }, tokens: 0, usage: {}, event: cut.event };
        }
        if (!controller.signal.aborted) meter(task, { model: settings.model, ms: Date.now() - started, failed: true });
        if (cut.event) cut.event.content = run.redact.text(cut.text);   // the next attempt goes on from here
        else if (event) task.events = task.events.filter(e => e !== event);
        // The address does not offer its protocol (Anthropic or Responses): find its OpenAI-compatible
        // address, then stop for a person to choose (launch); never switched without being asked.
        const protocol = model.protocolOf(settings.baseUrl);
        if (error.unsupported && protocol !== 'chat' && !controller.signal.aborted) {
          this.notify({ type: 'agent-thinking', taskId: task.id, preview: tr('接口不支持 {0} 格式，正在检查能否改用 OpenAI 兼容格式…', model.PROTOCOL_NAMES[protocol]) });
          const to = await this.findCompat({ baseUrl: settings.baseUrl, model: settings.model, apiKey: run.key }, controller.signal);
          if (controller.signal.aborted) throw error;
          if (!to) throw Object.assign(new Error(this.noCompat(error.message)), { modelRefused: true });
          throw Object.assign(error, { formatOffer: { channelId: settings.channelId, protocol, from: settings.baseUrl, to } });
        }
        // Rate-limited or out of quota: switch this run to the fallback channel, once.
        const fallback = settings.fallback;
        if (!controller.signal.aborted && [402, 429].includes(error.status) && fallback) {
          const note = tr('{0} 限流或额度用完，改用备用通道的 {1}。', settings.model, fallback.model);
          if (!task.events.some(e => e.type === 'notice' && e.content === note)) this.event(task, 'notice', note);   // once per conversation
          this.useChannel(run, fallback);
          outage = null;
          continue;
        }
        if (controller.signal.aborted) throw error;
        if (run.nextChannel) continue;
        if (!error.retryable) {
          if (error.status || error.retryable === false) error.modelRefused = true;   // key, quota, model name: another channel may work
          throw error;
        }
        outage ||= { since: Date.now(), tries: 0, event: null };
        const { delays, patience } = this.modelRetry;
        const delay = delays[Math.min(outage.tries, delays.length - 1)] * 1000;
        if (Date.now() - outage.since + delay > patience * 1000) throw Object.assign(error, { unavailable: Math.max(1, Date.now() - outage.since) });
        outage.tries++;
        // For whoever handed the work over: they can check the models and choose another one meanwhile.
        task.outage = { since: new Date(outage.since).toISOString(), tries: outage.tries, model: settings.model, error: run.redact.text(error.message).slice(0, 300) };
        const text = tr('模型接口暂时不可用（{0}），{1} 秒后第 {2} 次重试…', run.redact.text(error.message).slice(0, 160), Math.round(delay / 1000), outage.tries);
        if (outage.event) this.editEvent(task, outage.event, text); else outage.event = this.event(task, 'notice', text);
        await new Promise(resolve => {
          const timer = setTimeout(resolve, delay);
          run.wake = () => { clearTimeout(timer); resolve(); };
          controller.signal.addEventListener('abort', run.wake, { once: true });
        });
        delete run.wake;
        controller.signal.throwIfAborted();
      }
    }
  }

  // last: the closing message (the per-round state, or the request for a progress summary).
  context(run, last) {
    const { task } = run;
    const name = id => run.resources.find(h => h.id === id)?.name || id;
    const tail = last ?? prompt.tail({
      task, roundsLeft: this.maxRounds - streakOf(task).rounds,
      work: { since: run.startedAt, calls: streakOf(task).rounds, lastSaid: [...task.events].reverse().find(e => e.type === 'user')?.at },
      unverified: this.unverified(run).map(name),
      approvedPlan: task.approvedPlan,
      footprints: Object.entries(task.footprint || {})
        .filter(([hostId, record]) => task.hostIds.includes(hostId) && record.result)
        .map(([hostId, record]) => ({ name: name(hostId), at: record.scannedAt, text: footprintText(record) })),
    });
    const memo = memory.memoryMessage(task, name);
    return [
      { role: 'system', content: prompt.system(task.mode, prompt.standing({ task, hosts: run.resources })) },
      task.messages[0],
      ...(memo ? [memo] : []),
      ...memory.history(task),
      { role: 'user', content: tail },
    ];
  }

  // Keep a long conversation within what the model handles well (see memory.cjs). Compacting asks
  // the model, with the same tools and prefix (so the request is mostly cached), for a progress
  // summary; if that fails, the user's words, the plan and the file record are still carried.
  async manageContext(run, tools) {
    const { task, settings, controller } = run;
    memory.advanceSlim(task);
    const cut = memory.compactionPoint(task);
    if (!cut) return;
    this.notify({ type: 'agent-thinking', taskId: task.id, preview: tr('整理较早的对话…') });
    const started = Date.now();
    try {
      const result = await this.complete({
        baseUrl: settings.baseUrl, model: settings.model, apiKey: run.key, tools, maxOutput: settings.maxOutput || run.raisedOutput || 0, effort: settings.effort || '',
        messages: this.context(run, memory.SUMMARY_REQUEST), signal: controller.signal,
      }).catch(error => {   // a summary cut off near its end is still better than none
        if (!error.truncated?.content) throw error;
        return { message: { content: error.truncated.content }, tokens: error.truncated.tokens, usage: error.truncated.usage };
      });
      task.tokens += result.tokens;
      meter(task, { result, model: settings.model, ms: Date.now() - started, kind: 'summary' });
      const summary = run.redact.text(result.message.content || '').trim().slice(0, 8000);
      if (summary) task.memory = { summary, at: now() };
    } catch (error) {
      if (controller.signal.aborted) throw error;   // otherwise carry on with the previous summary, if any
    }
    task.contextStart = cut;
    task.slimUntil = Math.max(task.slimUntil || 0, cut);
    this.store.save(task);
  }
}

module.exports = { ModelCalls };

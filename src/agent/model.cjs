// Streaming model client. Chat Completions (OpenAI-compatible) by default; Anthropic Messages and
// OpenAI Responses when the address ends in …/messages or …/responses (native.cjs, P49 R10).
// Text deltas are reported as they arrive; tool calls are returned only once complete.
const { tr } = require('../i18n.cjs');
const native = require('./native.cjs');
const { wayTo } = require('./proxy.cjs');
const http = require('node:http');
const https = require('node:https');

// Silence: once the answer has begun, and before that. Some services say nothing at all while the
// model thinks, long at a high effort. A connection that is dead is noticed by itself (KEEPALIVE_MS).
const IDLE_MS = 120000, FIRST_MS = 300000, FIRST_HIGH_MS = 600000;
const TOTAL_MS = 1800000;
const KEEPALIVE_MS = 30000;
const MAX_TOOL_CALLS = 200;   // a reply past this is broken; how many of one reply are carried out is service.cjs's to say

class ModelError extends Error {
  constructor(message, { status, retryable = false, truncated, empty = false, overflow = false, unsupported = false } = {}) {
    super(message);
    this.status = status;
    this.retryable = retryable;
    if (unsupported) this.unsupported = true;   // the address does not offer this kind of request (see formatRefused)
    if (truncated) this.truncated = truncated;   // cut off by the output limit: what had arrived (see finalize)
    if (empty) this.empty = true;
    if (overflow) this.overflow = true;   // the conversation is longer than the model's context window
  }
}

// The address may be given as the API's root (…/v1) or as one of its endpoints, as copied from a
// provider's page: …/chat/completions, …/messages (Anthropic's form), …/responses, …/models. The
// root is that address without the endpoint; chat and the model list are built from it. An address
// ending in …/messages or …/responses asks for that protocol; anything else is Chat Completions.
const ENDPOINT_PATH = /\/(chat\/completions|completions|messages|responses|models|embeddings)$/i;
function apiRoot(baseUrl) {
  return String(baseUrl || '').trim().replace(/\/+$/, '').replace(ENDPOINT_PATH, '');
}
function protocolOf(baseUrl) {
  const given = String(baseUrl || '').trim().replace(/\/+$/, '');
  return /\/messages$/i.test(given) ? 'anthropic' : /\/responses$/i.test(given) ? 'responses' : 'chat';
}
const PATHS = { chat: '/chat/completions', anthropic: '/messages', responses: '/responses' };
function endpoint(baseUrl) {
  return apiRoot(baseUrl) + PATHS[protocolOf(baseUrl)];
}
function headersFor(baseUrl, apiKey) {
  if (protocolOf(baseUrl) === 'anthropic') return native.anthropicHeaders(apiKey);
  return apiKey ? { Authorization: 'Bearer ' + apiKey } : {};
}
// Where an address given in a native protocol's form may have the same service in OpenAI-compatible
// form, most likely first. Many services keep both under one root (OpenAI, OpenRouter, Anthropic,
// new-api and one-api relays); others put the Anthropic form on a path of its own, so these are
// listed. Only the same origin: the key goes nowhere it was not given for. Each is tried with the
// person's key before it is offered (service.cjs findCompat).
// The first pattern that fits is used.
const COMPAT_PATHS = [
  // Zhipu (open.bigmodel.cn, api.z.ai): /api/anthropic beside /api/paas/v4.
  [/^(.*\/api)\/anthropic(?:\/v1)?\/messages$/i, m => m[1] + '/paas/v4'],
  // Alibaba Cloud Model Studio (DashScope): /apps/anthropic beside /compatible-mode/v1.
  [/^(.*)\/apps\/anthropic(?:\/v1)?\/messages$/i, m => m[1] + '/compatible-mode/v1'],
  // DeepSeek, Moonshot (Kimi), MiniMax and others: …/anthropic(/v1)/messages beside …/v1.
  [/^(.*)\/anthropic(?:\/v1)?\/messages$/i, m => m[1] + '/v1'],
];
function compatCandidates(baseUrl) {
  if (protocolOf(baseUrl) === 'chat') return [];
  let url;
  try { url = new URL(String(baseUrl).trim().replace(/\/+$/, '')); } catch { return []; }
  const path = url.pathname.replace(/\/+$/, '');
  const found = [];
  for (const [pattern, root] of COMPAT_PATHS) { const m = pattern.exec(path); if (m) { found.push(root(m)); break; } }
  found.push(path.replace(ENDPOINT_PATH, ''));   // the same root
  return [...new Set(found.map(p => url.origin + p.replace(/\/+$/, '')))].filter(candidate => new URL(candidate).origin === url.origin);
}
// The protocol's name, for messages.
const PROTOCOL_NAMES = { chat: 'OpenAI', anthropic: 'Anthropic', responses: 'OpenAI Responses' };

// Where a request went, for a message: the address without its key-free query or fragment.
const shown = url => url.origin + url.pathname;

// How services say that the request is longer than the model's context window (there is no common code).
const OVERFLOW = /context[_ ](?:length|window|size|limit)|maximum context|(?:prompt|input|request)[^.]{0,40}too long|exceeds?[^.]{0,60}\bcontext\b|上下文.{0,12}(?:超|过长|限制)|输入.{0,12}(?:过长|超长|超出)/i;

// How services say that a path or a kind of request is not offered (said in a 400 by some gateways).
const UNSUPPORTED = /not (?:be )?supported|unsupported|unknown (?:url|endpoint|path|route|api)|no route|invalid (?:url|path|endpoint)|no such (?:url|endpoint|path|route)|not found/i;

// What an HTTP error from the model API means, said so the person knows what to fix.
function httpError(status, detail, url) {
  const more = detail ? tr('：') + String(detail).slice(0, 200) : '';
  // An address given as …/messages or …/responses is asked in that protocol: the service must offer it.
  const protocol = url ? protocolOf(url.given) : 'chat';
  // Not there, or not this kind of request: a native address then may be used in OpenAI-compatible form.
  const unsupported = (status === 404 && !/model/i.test(detail)) || status === 405 || status === 501
    || ([400, 422].includes(status) && UNSUPPORTED.test(detail) && !/model/i.test(detail));
  if (unsupported && protocol !== 'chat') return new ModelError(tr('{0} 不支持 {1} 格式的请求（HTTP {2}）{3}', shown(url), PROTOCOL_NAMES[protocol], status, more), { status, unsupported: true });
  if (status === 404 && protocol === 'anthropic' && !/model/i.test(detail)) return new ModelError(tr('{0} 不存在（HTTP 404）：地址以 /messages 结尾，助手按 Anthropic 格式请求；请确认这个服务提供 Anthropic 格式的接口，或改填 OpenAI 兼容接口的地址（通常以 /v1 结尾）{1}', shown(url), more), { status });
  if (status === 404 && protocol === 'responses' && !/model/i.test(detail)) return new ModelError(tr('{0} 不存在（HTTP 404）：地址以 /responses 结尾，助手按 OpenAI Responses 格式请求；请确认这个服务提供 /responses，或改填以 /v1 结尾的地址{1}', shown(url), more), { status });
  if (status === 401 || status === 403) return new ModelError(tr('接口拒绝了 API 密钥（HTTP {0}）{1}', status, more), { status });
  if (status === 404 && /model/i.test(detail)) return new ModelError(tr('接口找不到这个模型（HTTP 404）{0}', more), { status });
  if (status === 404) return new ModelError(url ? tr('{0} 不存在（HTTP 404）：请确认地址指向 OpenAI 兼容接口，通常以 /v1 结尾{1}', shown(url), more) : tr('接口地址不存在（HTTP 404）：请确认填写的是 OpenAI 兼容接口的地址，通常以 /v1 结尾{0}', more), { status });
  if ([400, 413, 422, 500].includes(status) && (status === 413 || OVERFLOW.test(detail))) return new ModelError(tr('对话内容超出了模型的上下文窗口（HTTP {0}）{1}', status, more), { status, overflow: true });
  if (status === 405) return new ModelError(tr('该地址不接受 POST 请求（HTTP 405）：请确认填写的是模型 API 地址（通常以 /v1 结尾），且反向代理放行了 POST'), { status });
  return new ModelError(tr('模型接口返回 HTTP {0}{1}', status, more), { status, retryable: status === 408 || status === 429 || status >= 500 });
}

// A request that never reached an answer: refused, no such name, timed out, or TLS spoken to a plain port.
// way: the proxy it was to go through (proxy.cjs), named with whatever went wrong.
function networkError(error, url, way, socket) {
  if (way) {
    const said = networkError(error, url);
    said.message += socket?.direct ? tr('（系统代理 {0} 也没有连通）', way.name) : tr('（经系统代理 {0}）', way.name);
    return said;
  }
  const where = url.host;
  const code = error.code || '';
  if (code === 'ECONNREFUSED') return new ModelError(tr('无法连接 {0}：连接被拒绝，请确认服务在运行、端口正确且防火墙放行', where), { retryable: true });
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return new ModelError(tr('无法解析 {0}：请检查地址', url.hostname), { retryable: true });
  if (code === 'ETIMEDOUT' || (code === 'ECONNRESET' && /timeout/i.test(error.message))) return new ModelError(tr('连接 {0} 超时', where), { retryable: true });
  // A connection reset before the handshake finished ("socket disconnected before secure TLS connection") is the
  // network, not the certificate: tried again like any other drop.
  if (url.protocol === 'https:' && code !== 'ECONNRESET' && (/^ERR_SSL|^ERR_TLS|EPROTO/.test(code) || /wrong version number|ssl|tls/i.test(error.message))) {
    return new ModelError(tr('与 {0} 的 HTTPS 握手失败：如果服务没有配置证书，请改用 http:// 地址（{1}）', where, error.message), { retryable: false });
  }
  return new ModelError(tr('无法连接模型接口：') + error.message, { retryable: true });
}

// Parses an SSE byte stream into JSON payloads. Returns a feed(chunk) function.
// Settles once however the answer ends: in full, or cut off half way (the connection dropped, a proxy gave
// up), when 'end' never comes. cut(true) for the latter.
function whenOver(response, over) {
  let called = false;
  const once = cut => { if (!called) { called = true; over(cut); } };
  response.on('end', () => once(false));
  response.on('error', () => once(true));
  response.on('close', () => once(!response.complete));
}

function sseParser(onData) {
  let buffer = '';
  return chunk => {
    buffer += chunk;
    let index;
    while ((index = buffer.search(/\r?\n\r?\n/)) >= 0) {
      const block = buffer.slice(0, index);
      buffer = buffer.slice(index).replace(/^\r?\n\r?\n/, '');
      const data = block.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
      if (!data || data === '[DONE]') continue;
      try { onData(JSON.parse(data)); } catch { /* ignore keep-alive or malformed lines */ }
    }
  };
}

// Fields a provider adds that this client does not use (P49 R10): Gemini's thought signature in a tool
// call's extra_content, OpenRouter's reasoning_details, and whatever comes next. They are kept as they
// came and sent back in the same place: some providers refuse the next request without them.
const KNOWN_MESSAGE = new Set(['role', 'content', 'reasoning_content', 'reasoning', 'tool_calls', 'refusal', 'function_call', 'audio', 'annotations']);
const KNOWN_CALL = new Set(['index', 'id', 'type', 'function']);
const MERGED_TEXT = new Set(['text', 'summary', 'data']);   // fields a streamed reasoning_details item arrives in pieces of
// Adds one streamed piece of a provider field to what came before.
function mergeField(before, piece) {
  if (before === undefined || piece === null || typeof piece !== 'object') return piece === undefined ? before : structuredClone(piece);
  if (Array.isArray(piece)) {
    const list = Array.isArray(before) ? before : [];
    for (const item of piece) {
      const same = item && typeof item === 'object' && Number.isInteger(item.index)
        ? list.find(x => x && x.index === item.index && x.type === item.type) : null;
      if (!same) { list.push(structuredClone(item)); continue; }
      for (const [key, value] of Object.entries(item)) {
        same[key] = MERGED_TEXT.has(key) && typeof value === 'string' && typeof same[key] === 'string' ? same[key] + value : structuredClone(value);
      }
    }
    return list;
  }
  if (typeof before !== 'object' || Array.isArray(before)) return structuredClone(piece);
  const out = before;
  for (const [key, value] of Object.entries(piece)) out[key] = mergeField(out[key], value);
  return out;
}

// Accumulates streamed deltas into one assistant message.
// onReasoning receives the model's thinking as it streams (shown live, never stored as an answer).
function accumulator(onText, onReasoning = () => {}) {
  const state = { content: '', reasoning: '', calls: [], extra: {}, finish: null, usage: null, error: null };
  return {
    state,
    add(payload) {
      if (payload.error) { state.error = payload.error.message || JSON.stringify(payload.error); return; }
      if (payload.usage) state.usage = payload.usage;
      const choice = payload.choices?.[0];
      if (!choice) return;
      if (choice.finish_reason) state.finish = choice.finish_reason;
      const delta = choice.delta || choice.message || {};
      if (typeof delta.content === 'string' && delta.content) { state.content += delta.content; onText(delta.content); }
      const reasoning = delta.reasoning_content ?? delta.reasoning;
      if (typeof reasoning === 'string' && reasoning) { state.reasoning += reasoning; onReasoning(reasoning); }
      for (const [key, value] of Object.entries(delta)) if (!KNOWN_MESSAGE.has(key) && value != null) state.extra[key] = mergeField(state.extra[key], value);
      for (const [position, part] of (delta.tool_calls || []).entries()) {
        const index = Number.isInteger(part.index) ? part.index : position;
        const call = state.calls[index] ||= { id: '', type: 'function', function: { name: '', arguments: '' } };
        if (part.id) call.id = part.id;
        if (part.function?.name) call.function.name += part.function.name;
        if (typeof part.function?.arguments === 'string') call.function.arguments += part.function.arguments;
        for (const [key, value] of Object.entries(part)) if (!KNOWN_CALL.has(key) && value != null) call[key] = mergeField(call[key], value);
      }
    },
  };
}

function usageOf(state) {
  const usage = state.usage || {};
  return {
    tokens: Number(usage.total_tokens) || 0,
    usage: {
      prompt: Number(usage.prompt_tokens) || 0,
      completion: Number(usage.completion_tokens) || 0,
      cached: Number(usage.prompt_tokens_details?.cached_tokens ?? usage.cache_read_input_tokens) || 0,
    },
  };
}

function finalize(state) {
  if (state.error) {
    const overflow = OVERFLOW.test(String(state.error));
    throw new ModelError(tr('模型接口返回错误：') + String(state.error).slice(0, 300), { retryable: !overflow, overflow });
  }
  // Cut off by the output limit. Its tool calls are never handed on as calls, only named: even one that
  // parses may be missing its end. The caller decides how to go on (service.cjs callModel).
  if (state.finish === 'length') {
    throw new ModelError(tr('模型回复被长度限制截断，请换用输出上限更大的模型或简化任务'), { truncated: {
      content: state.content, thought: !!state.reasoning, tools: state.calls.filter(Boolean).map(call => call.function.name).filter(Boolean), ...usageOf(state),
    } });
  }
  const calls = state.calls.filter(Boolean);
  if (calls.length > MAX_TOOL_CALLS) throw new ModelError(tr('模型一次返回的工具调用过多'));
  const seen = new Set();
  calls.forEach((call, i) => {
    if (!call.id) call.id = `call_${Date.now().toString(36)}_${i}`;
    if (seen.has(call.id) || !call.function.name || call.function.arguments.length > 300000) throw new ModelError(tr('模型返回了不完整或重复的工具调用'), { retryable: true });
    seen.add(call.id);
    if (!call.function.arguments.trim()) call.function.arguments = '{}';
  });
  if (!state.content && !calls.length) throw new ModelError(tr('模型返回了空回复'), { retryable: true, empty: true });
  const message = { role: 'assistant', content: state.content || null, ...state.extra };
  if (calls.length) message.tool_calls = calls;
  if (state.reasoning) message.reasoning_content = state.reasoning.slice(0, 60000);
  return { message, ...usageOf(state) };
}

// Endpoints that refused stream_options (some self-hosted servers check every field): asked without it.
const noStreamOptions = new Set();
// Models that take the output limit only under its newer name (max_completion_tokens).
const newLimitName = new Set();
// Endpoints that refused provider fields sent back (a strict self-hosted server): sent without them.
const noExtraFields = new Set();
// The provider fields in a history, by name.
function extraFields(messages) {
  const names = new Set();
  for (const m of messages || []) {
    if (m?.role !== 'assistant') continue;
    for (const key of Object.keys(m)) if (!KNOWN_MESSAGE.has(key)) names.add(key);
    for (const call of m.tool_calls || []) for (const key of Object.keys(call)) if (!KNOWN_CALL.has(key)) names.add(key);
  }
  return names;
}
function withoutExtra(messages) {
  return messages.map(m => m?.role !== 'assistant' ? m : Object.fromEntries(Object.entries({
    ...m, ...(m.tool_calls ? { tool_calls: m.tool_calls.map(call => Object.fromEntries(Object.entries(call).filter(([key]) => KNOWN_CALL.has(key)))) } : {}),
  }).filter(([key]) => KNOWN_MESSAGE.has(key))));
}
// What only a native protocol keeps (native.cjs) never goes to Chat Completions.
const withoutNative = messages => (messages || []).map(m => m?.native ? Object.fromEntries(Object.entries(m).filter(([key]) => key !== 'native')) : m);

function complete(given) {
  const options = { ...given, onText: given.onText || (() => {}), onReasoning: given.onReasoning || (() => {}) };
  const protocol = protocolOf(options.baseUrl);
  if (protocol === 'anthropic') return completeAnthropic(options);
  if (protocol === 'responses') return completeResponses(options);
  return completeChat({ ...options, messages: withoutNative(options.messages) });
}

// A 400 or 422 that may be about one field of the request, said by a service that is otherwise working.
const refusedField = error => (error.status === 400 || error.status === 422) && !error.overflow;

// How hard the model thinks (a channel's effort; '' leaves it to the service). A model that refuses the
// level is asked without it from then on, and every result says so (effortRefused): never silently.
const noEffort = new Set();
const effortKey = (modelKey, effort) => modelKey + '\0' + effort;
const effortFor = (modelKey, { effort }) => (effort && !noEffort.has(effortKey(modelKey, effort)) ? effort : '');
function refusesEffort(error, modelKey, effort) {
  if (!effort || !refusedField(error) || !/effort/i.test(error.message)) return false;
  noEffort.add(effortKey(modelKey, effort));
  return true;
}
const sayEffort = (result, options, effort) => (options.effort && !effort ? { ...result, effortRefused: options.effort } : result);

// Models that refuse to be asked to think (adaptive thinking: older Claude models, other services' Anthropic-form APIs).
const noThinking = new Set();
// Models whose output limit is below the one asked for, as the service said.
const outputLimit = new Map();
async function completeAnthropic(options) {
  const url = endpoint(options.baseUrl), modelKey = url + '\0' + options.model;
  let keepThinking = true;
  for (;;) {
    const thinking = !noThinking.has(modelKey);
    const effort = effortFor(modelKey, options);
    const body = native.anthropicBody(options, { thinking, keepThinking, outputLimit: outputLimit.get(modelKey), effort });
    try {
      return sayEffort(await request(options, { body, accumulator: native.anthropicAccumulator(options.model, options.onText, options.onReasoning) }), options, effort);
    } catch (error) {
      if (refusesEffort(error, modelKey, effort)) continue;
      if (!refusedField(error)) throw error;
      const limit = /max_tokens\D{0,20}\d+\s*>\s*(\d+)/i.exec(error.message);
      // Earlier thinking that no longer matches what came before it (the history was slimmed or redacted
      // after it was made): this request goes without it; the reasoning in it is lost, the turn goes on.
      if (keepThinking && native.hasThinking(body) && /bound to a different conversation|signature|thinking/i.test(error.message)) keepThinking = false;
      else if (limit && Number(limit[1]) > 0 && Number(limit[1]) < body.max_tokens) outputLimit.set(modelKey, Number(limit[1]));
      else if (thinking && /thinking|adaptive|display/i.test(error.message)) noThinking.add(modelKey);
      else throw error;
    }
  }
}

// Models that refuse reasoning summaries or encrypted reasoning (models that do not reason).
const noReasoning = new Set();
async function completeResponses(options) {
  const url = endpoint(options.baseUrl), modelKey = url + '\0' + options.model;
  for (;;) {
    const reasoning = !noReasoning.has(modelKey);
    const effort = effortFor(modelKey, options);
    const body = native.responsesBody(options, { reasoning, effort });
    try {
      return sayEffort(await request(options, { body, accumulator: native.responsesAccumulator(options.model, options.onText, options.onReasoning) }), options, effort);
    } catch (error) {
      if (refusesEffort(error, modelKey, effort)) continue;
      if (!refusedField(error) || !reasoning || !/reasoning|encrypted|include/i.test(error.message)) throw error;
      noReasoning.add(modelKey);
    }
  }
}

async function completeChat(options) {
  const key = endpoint(options.baseUrl), modelKey = key + '\0' + options.model;
  for (;;) {
    const streamOptions = !noStreamOptions.has(key), limitName = newLimitName.has(modelKey) ? 'max_completion_tokens' : 'max_tokens';
    const extra = noExtraFields.has(key) ? new Set() : extraFields(options.messages);
    const sent = noExtraFields.has(key) ? { ...options, messages: withoutExtra(options.messages) } : options;
    const effort = effortFor(modelKey, options);
    try {
      return sayEffort(await request(sent, { body: chatBody(sent, { streamOptions, limitName, effort }), accumulator: accumulator(sent.onText, sent.onReasoning) }), options, effort);
    } catch (error) {
      if (refusesEffort(error, modelKey, effort)) continue;
      if (error.status !== 400 && error.status !== 422) throw error;
      if (extra.size && [...extra].some(name => error.message.includes(name))) noExtraFields.add(key);
      else if (streamOptions && /stream_options/i.test(error.message)) noStreamOptions.add(key);
      else if (options.maxOutput && limitName === 'max_tokens' && /max_completion_tokens/i.test(error.message)) newLimitName.add(modelKey);
      else throw error;
    }
  }
}

// maxOutput: the most tokens one reply may take; without it the service's own default applies.
function chatBody({ model, messages, tools, maxOutput }, { streamOptions, limitName, effort }) {
  return {
    model,
    messages,
    stream: true,
    ...(maxOutput ? { [limitName]: maxOutput } : {}),
    ...(effort ? { reasoning_effort: effort } : {}),
    ...(streamOptions ? { stream_options: { include_usage: true } } : {}),
    ...(tools?.length ? { tools, tool_choice: 'auto' } : {}),
  };
}

// One streamed request in any protocol: body is what is sent, accumulator what reads the stream.
async function request({ baseUrl, apiKey, signal, effort = '' }, { body: payload, accumulator: { state, add } }) {
  const url = new URL(endpoint(baseUrl));
  url.given = baseUrl;
  const body = JSON.stringify(payload);
  const way = await wayTo(url);

  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = error => { if (!settled) { settled = true; cleanup(); reject(error); } };
    const done = () => { if (!settled) { try { const result = finalize(state); settled = true; cleanup(); resolve(result); } catch (error) { fail(error); } } };

    const req = (url.protocol === 'https:' ? https : http).request(url, {
      method: 'POST', agent: way,
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', ...headersFor(baseUrl, apiKey) },
    }, response => {
      const status = response.statusCode;
      if (status >= 300 && status < 400) { response.resume(); return fail(new ModelError(tr('模型接口发生重定向，请填写最终 API 地址'), { status })); }
      if (status < 200 || status >= 300) {
        let text = '';
        response.setEncoding('utf8');
        response.on('data', chunk => { if (text.length < 2000) text += chunk; });
        whenOver(response, () => {   // cut off or not, the status says what went wrong
          let detail = '';
          try { detail = JSON.parse(text).error?.message || ''; } catch { detail = text.slice(0, 200); }
          fail(httpError(status, detail, url));
        });
        return;
      }
      response.setEncoding('utf8');
      const isStream = String(response.headers['content-type'] || '').includes('text/event-stream');
      let raw = '';
      const feed = sseParser(add);
      response.on('data', chunk => {
        if (isStream) feed(chunk);
        else if ((raw += chunk).length > 8 * 1024 * 1024) return stop(new ModelError(tr('模型响应过大')));
        heard();
      });
      response.on('end', () => {
        if (!isStream) {
          // Some providers ignore stream:true and answer with a single JSON body.
          // A web page from a native address: it does not offer that protocol (a page, not a passing fault).
          const page = /text\/html/i.test(String(response.headers['content-type'] || '')) && protocolOf(baseUrl) !== 'chat';
          let json;
          try { json = JSON.parse(raw); } catch { return fail(new ModelError(tr('模型接口未返回有效数据'), { retryable: !page, unsupported: page })); }
          // A native address answering in another shape (Chat Completions' choices, say) does not offer that protocol.
          const protocol = protocolOf(baseUrl);
          const shaped = protocol === 'chat' || json?.error || json?.type === 'error' || Array.isArray(protocol === 'anthropic' ? json?.content : json?.output);
          if (!shaped) return fail(new ModelError(tr('接口有响应，但返回的不是 {0} 格式的模型数据：请确认这个服务提供该格式的接口', PROTOCOL_NAMES[protocol]), { unsupported: true }));
          add(json);
        }
        done();
      });
      response.on('error', error => fail(new ModelError(tr('模型连接中断：') + error.message, { retryable: true })));
    });

    // Settled here, not by the request's own error event: once an answer has begun, that may never come.
    const stop = error => { fail(error); req.destroy(error); };
    const silence = ms => setTimeout(() => stop(new ModelError(tr('模型接口长时间无响应'), { retryable: true })), ms);
    let idle = silence(['high', 'xhigh', 'max'].includes(effort) ? FIRST_HIGH_MS : FIRST_MS), begun = false;
    function heard() {
      if (begun || !(state.content || state.reasoning || state.calls.length)) { idle.refresh(); return; }
      begun = true;
      clearTimeout(idle);
      idle = silence(IDLE_MS);
    }
    const total = setTimeout(() => stop(new ModelError(tr('模型请求超时'), { retryable: true })), TOTAL_MS);
    req.on('socket', socket => socket.setKeepAlive(true, KEEPALIVE_MS));
    const abort = () => stop(new ModelError(tr('已取消')));
    function cleanup() { clearTimeout(idle); clearTimeout(total); signal?.removeEventListener('abort', abort); }

    if (signal?.aborted) return fail(new ModelError(tr('已取消')));
    signal?.addEventListener('abort', abort, { once: true });
    req.on('error', error => fail(error instanceof ModelError ? error : networkError(error, url, way, req.socket)));
    req.end(body);
  });
}

// The plainest request the API must answer: one short message, no streaming, no tools. Run before
// the assistant's own kind of request, so a failure says whether the address, key and model are
// wrong or only the way the assistant asks.
async function probe({ baseUrl, model, apiKey, signal }) {
  const url = new URL(endpoint(baseUrl));
  url.given = baseUrl;
  const way = await wayTo(url);
  const protocol = protocolOf(baseUrl);
  const body = JSON.stringify(protocol === 'responses' ? { model, input: 'ping', max_output_tokens: 16, stream: false, store: false }
    : { model, messages: [{ role: 'user', content: 'ping' }], max_tokens: 8, stream: false });
  const notModel = protocol === 'chat' ? tr('接口有响应，但返回的不是模型数据：请确认地址指向 OpenAI 兼容接口，通常以 /v1 结尾')
    : tr('接口有响应，但返回的不是 {0} 格式的模型数据：请确认这个服务提供该格式的接口', protocol === 'anthropic' ? 'Anthropic' : 'OpenAI Responses');
  return new Promise((resolve, reject) => {
    const req = (url.protocol === 'https:' ? https : http).request(url, {
      method: 'POST', agent: way,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headersFor(baseUrl, apiKey) },
      signal,
    }, response => {
      const status = response.statusCode;
      let text = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { if (text.length < 64 * 1024) text += chunk; });
      whenOver(response, cut => {
        if (signal?.aborted) return reject(new ModelError(tr('连接 {0} 超时', url.host)));
        if (status >= 300 && status < 400) return reject(new ModelError(tr('模型接口发生重定向，请填写最终 API 地址'), { status }));
        if (status < 200 || status >= 300) {
          let detail = '';
          try { detail = JSON.parse(text).error?.message || ''; } catch { detail = text.slice(0, 200); }
          return reject(httpError(status, detail, url));
        }
        if (cut) return reject(new ModelError(tr('模型连接中断：') + url.host, { retryable: true }));
        let json;
        // A native address that answers with something else (a web page, another format) does not offer it.
        const other = { unsupported: protocol !== 'chat' };
        try { json = JSON.parse(text); } catch { return reject(new ModelError(notModel, other)); }
        const answered = protocol === 'anthropic' ? Array.isArray(json?.content) : protocol === 'responses' ? Array.isArray(json?.output) : Array.isArray(json?.choices);
        if (!answered) return reject(new ModelError(notModel, other));
        resolve();
      });
    });
    req.on('error', error => reject(error.name === 'AbortError' || error.name === 'TimeoutError' ? new ModelError(tr('连接 {0} 超时', url.host)) : networkError(error, url, way, req.socket)));
    req.end(body);
  });
}

// The models the API offers (GET …/models), as suggestions for the model name. Only id is relied on;
// supported_parameters (OpenRouter and others) says, where present, whether tools work: the
// assistant needs them. Anything unexpected is no list, and the name is typed by hand.
async function listModels({ baseUrl, apiKey, signal }) {
  // Anthropic's list comes 20 at a time unless asked for more.
  const url = new URL(apiRoot(baseUrl) + '/models' + (protocolOf(baseUrl) === 'anthropic' ? '?limit=1000' : ''));
  const way = await wayTo(url);
  return new Promise((resolve, reject) => {
    const req = (url.protocol === 'https:' ? https : http).request(url, {
      method: 'GET', agent: way,
      headers: { Accept: 'application/json', ...headersFor(baseUrl, apiKey) },
      signal,
    }, response => {
      const status = response.statusCode;
      if (status < 200 || status >= 300) {
        response.resume();
        const reason = status === 401 || status === 403 ? tr('需要有效的 API 密钥（HTTP {0}）', status)
          : status === 404 ? tr('{0} 不存在（HTTP 404），这个服务可能不提供模型列表', shown(url))
          : tr('模型列表请求返回 HTTP {0}', status);
        return reject(new ModelError(reason, { status }));
      }
      let text = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { if ((text += chunk).length > 16 * 1024 * 1024) req.destroy(new ModelError(tr('模型响应过大'))); });
      whenOver(response, cut => {
        if (cut) return reject(signal?.aborted ? signal.reason : new ModelError(tr('模型连接中断：') + url.host, { retryable: true }));
        let json;
        try { json = JSON.parse(text); } catch { return reject(new ModelError(tr('模型接口未返回有效数据'))); }
        const list = Array.isArray(json) ? json : Array.isArray(json?.data) ? json.data : null;
        if (!list) return reject(new ModelError(tr('{0} 返回的不是模型列表', shown(url))));
        const seen = new Set(), models = [];
        for (const item of list) {
          const id = typeof item === 'string' ? item : item?.id;
          if (typeof id !== 'string' || !id.trim() || id.length > 200 || seen.has(id)) continue;
          seen.add(id);
          const params = item?.supported_parameters;
          models.push({ id, ...(Array.isArray(params) ? { tools: params.includes('tools') } : {}) });
          if (models.length >= 5000) break;
        }
        resolve(models);
      });
    });
    req.on('error', error => reject(error instanceof ModelError || error?.name === 'AbortError' ? error : networkError(error, url, way, req.socket)));
    req.end();
  });
}

module.exports = { complete, probe, listModels, apiRoot, endpoint, protocolOf, compatCandidates, PROTOCOL_NAMES, ModelError, sseParser, accumulator, finalize };

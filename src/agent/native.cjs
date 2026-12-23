// Native protocols (P49 R10, second layer): Anthropic Messages (…/messages) and OpenAI Responses
// (…/responses), chosen by the address the person gave. The conversation is kept in one form, the
// Chat Completions one, everywhere else in the kernel; this file turns it into each protocol's request
// and each protocol's stream back into the state model.cjs finalizes (content, reasoning, calls, finish,
// usage in the Chat Completions shape).
//
// What only a native protocol has is kept on the assistant message as `native`: { protocol, model, ... }.
// Anthropic: its thinking blocks, signed, byte for byte. Responses: its reasoning items (encrypted) and
// the ids of the items they belong with. They go back only to the same protocol and the same model
// (a signature or encrypted reasoning is checked against the model that made it), and the Chat
// Completions path never sends them.

const ANTHROPIC_VERSION = '2023-06-01';
const ANTHROPIC_DEFAULT_OUTPUT = 32000;   // Anthropic requires max_tokens; lowered to the model's own limit when it says so

// Anthropic tool ids allow only these characters; ids from another provider (after a model change) are mapped.
const toolId = id => String(id || 'call').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 200);
const textOf = content => typeof content === 'string' ? content
  : Array.isArray(content) ? content.map(part => typeof part === 'string' ? part : part?.text || '').join('') : '';
// Anthropic refuses empty or whitespace-only text.
const nonEmpty = text => (/\S/.test(text) ? text : '…');
const parseInput = args => {
  try { const value = JSON.parse(args || '{}'); return value && typeof value === 'object' && !Array.isArray(value) ? value : { value }; } catch { return { arguments: String(args) }; }
};
const own = (message, protocol, model) => message.native?.protocol === protocol && message.native.model === model ? message.native : null;

// ── Anthropic Messages ──────────────────────────────────────────────────────────────────────────

// thinking: whether this model is asked to think (adaptive, with summaries to show); keepThinking:
// whether its earlier thinking blocks go back (false after the service said they no longer match).
function anthropicBody({ model, messages, tools, maxOutput }, { thinking = true, keepThinking = true, outputLimit, effort = '' } = {}) {
  const system = [];
  const turns = [];
  const push = (role, blocks) => {
    const last = turns[turns.length - 1];
    if (last && last.role === role) last.content.push(...blocks);
    else turns.push({ role, content: blocks });
  };
  for (const m of messages) {
    if (m.role === 'system') {
      if (!turns.length) system.push({ type: 'text', text: nonEmpty(textOf(m.content)) });
      else push('user', [{ type: 'text', text: nonEmpty(textOf(m.content)) }]);
    } else if (m.role === 'user') {
      push('user', [{ type: 'text', text: nonEmpty(textOf(m.content)) }]);
    } else if (m.role === 'tool') {
      push('user', [{ type: 'tool_result', tool_use_id: toolId(m.tool_call_id), content: nonEmpty(textOf(m.content)) }]);
    } else if (m.role === 'assistant') {
      const blocks = [];
      const mine = keepThinking && own(m, 'anthropic', model);
      if (mine) blocks.push(...structuredClone(mine.blocks || []));
      const text = textOf(m.content);
      if (/\S/.test(text)) blocks.push({ type: 'text', text });
      for (const call of m.tool_calls || []) blocks.push({ type: 'tool_use', id: toolId(call.id), name: call.function?.name || 'unknown', input: parseInput(call.function?.arguments) });
      if (!blocks.some(b => b.type !== 'thinking' && b.type !== 'redacted_thinking')) blocks.push({ type: 'text', text: '…' });
      push('assistant', blocks);
    }
  }
  // In a user turn, tool results come before anything else.
  for (const turn of turns) if (turn.role === 'user') turn.content.sort((a, b) => (b.type === 'tool_result') - (a.type === 'tool_result'));
  const toolList = (tools || []).map(t => ({ name: t.function.name, description: t.function.description || '', input_schema: t.function.parameters || { type: 'object', properties: {} } }));
  // Cache breakpoints: the tools, the instructions, and the end of the conversation (the next request reads up to there).
  const mark = block => { if (block && block.type !== 'thinking' && block.type !== 'redacted_thinking') block.cache_control = { type: 'ephemeral' }; };
  mark(toolList[toolList.length - 1]);
  mark(system[system.length - 1]);
  const lastTurn = turns[turns.length - 1];
  if (lastTurn) mark(lastTurn.content[lastTurn.content.length - 1]);
  const max = Math.min(maxOutput || ANTHROPIC_DEFAULT_OUTPUT, outputLimit || Infinity);
  return {
    model,
    max_tokens: max,
    ...(system.length ? { system } : {}),
    messages: turns,
    stream: true,
    ...(toolList.length ? { tools: toolList } : {}),
    ...(thinking ? { thinking: { type: 'adaptive', display: 'summarized' } } : {}),
    ...(effort ? { output_config: { effort } } : {}),
  };
}
const hasThinking = body => body.messages.some(turn => turn.role === 'assistant' && turn.content.some(b => b.type === 'thinking' || b.type === 'redacted_thinking'));

function anthropicHeaders(apiKey) {
  return { 'anthropic-version': ANTHROPIC_VERSION, ...(apiKey ? { 'x-api-key': apiKey } : {}) };
}

function anthropicUsage(state, usage) {
  if (!usage) return;
  const u = state.raw ||= {};
  for (const key of ['input_tokens', 'output_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens']) if (Number.isFinite(usage[key])) u[key] = usage[key];
  const cached = u.cache_read_input_tokens || 0;
  const prompt = (u.input_tokens || 0) + cached + (u.cache_creation_input_tokens || 0);
  state.usage = { prompt_tokens: prompt, completion_tokens: u.output_tokens || 0, total_tokens: prompt + (u.output_tokens || 0), prompt_tokens_details: { cached_tokens: cached } };
}

function anthropicAccumulator(model, onText, onReasoning = () => {}) {
  const state = { content: '', reasoning: '', calls: [], extra: {}, finish: null, usage: null, error: null };
  const blocks = [];   // by the stream's block index
  const thinking = () => (state.extra.native ||= { protocol: 'anthropic', model, blocks: [] }).blocks;
  const stop = reason => {
    state.finish = reason === 'max_tokens' || reason === 'model_context_window_exceeded' ? 'length' : reason;
    if (reason === 'refusal' && !state.content && !state.calls.length) state.error = 'the model declined to answer (stop_reason: refusal)';
  };
  const start = (index, block) => {
    if (block.type === 'text') {
      blocks[index] = block;
      if (block.text) { state.content += block.text; onText(block.text); }
    } else if (block.type === 'thinking') {
      const kept = { type: 'thinking', thinking: block.thinking || '', signature: block.signature || '' };
      blocks[index] = kept;
      thinking().push(kept);
      if (kept.thinking) { state.reasoning += kept.thinking; onReasoning(kept.thinking); }
    } else if (block.type === 'redacted_thinking') {
      thinking().push(structuredClone(block));
    } else if (block.type === 'tool_use') {
      const call = { id: block.id || '', type: 'function', function: { name: block.name || '', arguments: '' } };
      state.calls.push(call);
      blocks[index] = { call, json: '', input: block.input };
    }
  };
  // A whole message (a service that answered without streaming).
  const whole = message => {
    (message.content || []).forEach((block, i) => {
      start(i, block);
      const b = blocks[i];
      if (b?.call) b.call.function.arguments = JSON.stringify(b.input || {});
    });
    anthropicUsage(state, message.usage);
    stop(message.stop_reason);
  };
  return {
    state,
    add(payload) {
      switch (payload.type) {
        case 'message_start': anthropicUsage(state, payload.message?.usage); break;
        case 'content_block_start': start(payload.index, payload.content_block || {}); break;
        case 'content_block_delta': {
          const b = blocks[payload.index], d = payload.delta || {};
          if (!b) break;
          if (d.type === 'text_delta' && d.text) { b.text = (b.text || '') + d.text; state.content += d.text; onText(d.text); }
          else if (d.type === 'thinking_delta' && d.thinking) { b.thinking += d.thinking; state.reasoning += d.thinking; onReasoning(d.thinking); }
          else if (d.type === 'signature_delta') b.signature = (b.signature || '') + (d.signature || '');
          else if (d.type === 'input_json_delta' && b.call) b.json += d.partial_json || '';
          break;
        }
        case 'content_block_stop': {
          const b = blocks[payload.index];
          if (b?.call) b.call.function.arguments = b.json || (b.input && Object.keys(b.input).length ? JSON.stringify(b.input) : '{}');
          break;
        }
        case 'message_delta': anthropicUsage(state, payload.usage); if (payload.delta?.stop_reason) stop(payload.delta.stop_reason); break;
        case 'error': state.error = payload.error?.message || JSON.stringify(payload.error || payload); break;
        case 'message': whole(payload); break;
        default: if (payload.error) state.error = payload.error.message || JSON.stringify(payload.error);
      }
    },
  };
}

// ── OpenAI Responses ────────────────────────────────────────────────────────────────────────────

// reasoning: whether reasoning summaries and encrypted reasoning are asked for (a model without
// reasoning refuses them). Nothing is stored on the service (store: false): the encrypted reasoning
// travels with the conversation instead.
function responsesBody({ model, messages, tools, maxOutput }, { reasoning = true, effort = '' } = {}) {
  const input = [];
  for (const m of messages) {
    if (m.role === 'system' || m.role === 'user') input.push({ role: m.role, content: nonEmpty(textOf(m.content)) });
    else if (m.role === 'tool') input.push({ type: 'function_call_output', call_id: String(m.tool_call_id || ''), output: textOf(m.content) });
    else if (m.role === 'assistant') {
      const mine = reasoning && own(m, 'responses', model);
      if (mine) input.push(...structuredClone(mine.items || []));
      const text = textOf(m.content);
      if (text) {
        input.push(mine?.message
          ? { type: 'message', role: 'assistant', id: mine.message, status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] }
          : { role: 'assistant', content: text });
      }
      for (const call of m.tool_calls || []) {
        const id = mine?.calls?.[call.id];
        input.push({ type: 'function_call', ...(id ? { id } : {}), call_id: String(call.id), name: call.function?.name || 'unknown', arguments: call.function?.arguments || '{}' });
      }
    }
  }
  return {
    model,
    input,
    stream: true,
    store: false,
    ...(maxOutput ? { max_output_tokens: maxOutput } : {}),
    ...(tools?.length ? { tools: tools.map(t => ({ type: 'function', name: t.function.name, description: t.function.description || '', parameters: t.function.parameters || { type: 'object', properties: {} }, strict: false })), tool_choice: 'auto' } : {}),
    ...(reasoning || effort ? { reasoning: { ...(reasoning ? { summary: 'auto' } : {}), ...(effort ? { effort } : {}) } } : {}),
    ...(reasoning ? { include: ['reasoning.encrypted_content'] } : {}),
  };
}

function responsesUsage(state, usage) {
  if (!usage) return;
  state.usage = {
    prompt_tokens: Number(usage.input_tokens) || 0,
    completion_tokens: Number(usage.output_tokens) || 0,
    total_tokens: Number(usage.total_tokens) || (Number(usage.input_tokens) || 0) + (Number(usage.output_tokens) || 0),
    prompt_tokens_details: { cached_tokens: Number(usage.input_tokens_details?.cached_tokens) || 0 },
  };
}

function responsesAccumulator(model, onText, onReasoning = () => {}) {
  const state = { content: '', reasoning: '', calls: [], extra: {}, finish: null, usage: null, error: null };
  const native = () => (state.extra.native ||= { protocol: 'responses', model, items: [], calls: {} });
  let items = 0, streamedText = false, summaryParts = 0;
  const reason = text => { if (text) { state.reasoning += text; onReasoning(text); } };
  const item = it => {
    items++;
    if (it.type === 'reasoning') {
      native().items.push(structuredClone(it));
      // Not streamed (a service answering in one piece): the summary is still shown.
      if (!state.reasoning) reason((it.summary || []).map(s => s.text || '').filter(Boolean).join('\n\n'));
    } else if (it.type === 'function_call') {
      state.calls.push({ id: it.call_id || it.id || '', type: 'function', function: { name: it.name || '', arguments: typeof it.arguments === 'string' ? it.arguments : '' } });
      if (it.id && it.call_id) native().calls[it.call_id] = it.id;
    } else if (it.type === 'message') {
      if (it.id) native().message = it.id;
      if (!streamedText) {
        const text = (it.content || []).filter(c => c.type === 'output_text').map(c => c.text || '').join('');
        if (text) { state.content += text; onText(text); }
      }
    }
  };
  const done = response => {
    responsesUsage(state, response.usage);
    if (!items) for (const it of response.output || []) item(it);
    if (response.status === 'incomplete') {
      const why = response.incomplete_details?.reason;
      if (why === 'max_output_tokens') state.finish = 'length';
      else if (!state.content && !state.calls.length) state.error = `the reply was not completed (${why || 'incomplete'})`;
    } else if (response.status === 'failed') {
      state.error = response.error?.message || 'the response failed';
    } else state.finish ||= 'stop';
    // Encrypted reasoning that belongs with nothing (no message or call after it) is not kept.
    if (state.extra.native && !state.content && !state.calls.length) delete state.extra.native;
  };
  return {
    state,
    add(payload) {
      switch (payload.type) {
        case 'response.output_text.delta': if (payload.delta) { streamedText = true; state.content += payload.delta; onText(payload.delta); } break;
        case 'response.reasoning_summary_part.added': if (summaryParts++ && state.reasoning) reason('\n\n'); break;
        case 'response.reasoning_summary_text.delta':
        case 'response.reasoning_text.delta': reason(payload.delta); break;
        case 'response.output_item.done': if (payload.item) item(payload.item); break;
        case 'response.completed':
        case 'response.incomplete':
        case 'response.failed':
        case 'response.done': if (payload.response) done(payload.response); break;
        case 'error': state.error = payload.message || payload.error?.message || JSON.stringify(payload); break;
        default:
          if (!payload.type && payload.object === 'response') done(payload);   // not streamed: the whole response
          else if (!payload.type && payload.error) state.error = payload.error.message || JSON.stringify(payload.error);
      }
    },
  };
}

module.exports = {
  ANTHROPIC_VERSION, ANTHROPIC_DEFAULT_OUTPUT,
  anthropicBody, anthropicHeaders, anthropicAccumulator, hasThinking,
  responsesBody, responsesAccumulator,
};

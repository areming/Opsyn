// Runs inside Claude Desktop (its own Node.js), not in Opsyn: part of the extension that
// claude-desktop.cjs builds. Claude Desktop speaks MCP over stdin / stdout, Opsyn over HTTP on this
// computer; this passes messages between the two. No dependencies, nothing kept on disk.
//
// Claude Desktop starts its extensions when it starts, and drops one that does not answer then. So
// when Opsyn is not open yet, the first questions (who are you, which tools) are answered from what
// Opsyn said when the extension was made, and a tool call says what to do.
'use strict';
const http = require('node:http');
const { StringDecoder } = require('node:string_decoder');
const known = require('./known.json');   // { initialize, tools, words }

const link = new URL(process.env.OPSYN_LINK);
let session = '';          // Opsyn's session id
let hello = null;          // Claude Desktop's own initialize parameters, to open a session later
let opening = null;
let version = '';
let fromMemory = false;    // answered without Opsyn: once it is there, the tools are asked for again

const send = message => process.stdout.write(JSON.stringify(message) + '\n');

// One message to Opsyn; every message that comes back goes to `each`. Rejects when Opsyn cannot be
// reached (error.code) or refuses (error.status).
function post(message, each) {
  return new Promise((resolve, reject) => {
    const body = Buffer.from(JSON.stringify(message));
    const request = http.request(link, { method: 'POST', agent: false, headers: {
      'content-type': 'application/json', accept: 'application/json, text/event-stream', 'content-length': body.length,
      ...(session ? { 'mcp-session-id': session } : {}), ...(version ? { 'mcp-protocol-version': version } : {}),
    } }, response => {
      const events = /text\/event-stream/.test(response.headers['content-type'] || '');
      const decoder = new StringDecoder('utf8');
      let text = '';
      // Known before the answer is passed on: the next message may follow it at once.
      if (response.statusCode < 300 && response.headers['mcp-session-id']) session = response.headers['mcp-session-id'];
      const take = block => {
        const data = block.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).replace(/^ /, '')).join('\n');
        if (data.trim()) each(JSON.parse(data));
      };
      response.on('data', chunk => {
        text += decoder.write(chunk);
        if (!events || response.statusCode >= 300) return;
        const blocks = text.split(/\r?\n\r?\n/);
        text = blocks.pop();
        try { blocks.forEach(take); } catch (error) { request.destroy(error); }
      });
      response.on('error', reject);
      response.on('end', () => {
        if (response.statusCode >= 300) return reject(Object.assign(new Error(text.slice(0, 300)), { status: response.statusCode }));
        try {
          if (events) take(text);
          else if (text.trim()) for (const one of [JSON.parse(text)].flat()) each(one);
        } catch (error) { return reject(error); }
        resolve();
      });
    });
    request.on('error', reject);
    request.end(body);
  });
}

// A session of our own, for when Claude Desktop said hello before Opsyn was there.
function open() {
  return opening ||= (async () => {
    session = '';
    let answer;
    await post({ jsonrpc: '2.0', id: 'opsyn-hello', method: 'initialize', params: hello }, message => { if (message.id === 'opsyn-hello') answer = message; });
    if (!answer?.result) throw new Error(answer?.error?.message || 'initialize');
    version = answer.result.protocolVersion || version;
    await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, () => {});
    if (fromMemory) { fromMemory = false; send({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }); }
  })().finally(() => { opening = null; });
}

const why = error => error.status === 401 ? known.words.token : error.status === 403 || error.code === 'ECONNREFUSED' ? known.words.closed : known.words.failed + ' ' + (error.message || error.code || '');

async function forward(message) {
  const asks = message.id !== undefined && message.method;
  let answered = false;
  const each = reply => {
    if (asks && reply.id === message.id && !reply.method) answered = true;
    if (message.method === 'initialize' && reply.result) version = reply.result.protocolVersion || '';
    send(reply);
  };
  try {
    if (message.method === 'initialize') { hello = message.params; session = ''; version = ''; }
    else if (!session && hello) await open();
    try { await post(message, each); }
    catch (error) {
      if (error.status !== 404 || answered || !hello || message.method === 'initialize') throw error;
      await open();                      // Opsyn no longer knows the session: a new one, and once more
      await post(message, each);
    }
    if (asks && !answered) throw new Error('no answer');
  } catch (error) {
    if (!asks || answered) return;       // a notification, or a reply to Opsyn: nobody waits for an answer
    const reply = result => send({ jsonrpc: '2.0', id: message.id, result });
    // Never sent twice: a call that may have reached Opsyn is reported, not repeated.
    if (message.method === 'initialize') { fromMemory = true; version = ''; return reply({ ...known.initialize, protocolVersion: message.params?.protocolVersion || known.initialize.protocolVersion }); }
    if (message.method === 'tools/list') { fromMemory = true; return reply({ tools: known.tools }); }
    if (message.method === 'ping') return reply({});
    if (message.method === 'tools/call') return reply({ isError: true, content: [{ type: 'text', text: why(error) }] });
    send({ jsonrpc: '2.0', id: message.id, error: { code: -32000, message: why(error) } });
  }
}

let rest = '';
const input = new StringDecoder('utf8');
let working = 0, ended = false;
process.stdin.on('data', chunk => {
  const lines = (rest + input.write(chunk)).split('\n');
  rest = lines.pop();
  for (const line of lines) {
    if (!line.trim()) continue;
    let message;
    try { message = JSON.parse(line); } catch { continue; }
    working++;
    forward(message).finally(() => { if (!--working && ended) process.exit(0); });
  }
});
process.stdin.on('end', () => { ended = true; if (!working) process.exit(0); });
process.stdout.on('error', () => process.exit(0));   // Claude Desktop is gone

// Adding, changing and removing hosts in ~/.ssh/config, the way a person would edit it: a host is a
// "Host name" block with HostName / User / Port lines. Everything else in the file (comments, other
// options in the block, Include, Match) is left as it was. Only a block of its own (one name, no
// wildcard) is changed; a host from a shared or included block is left to the user's editor.
// Writes keep a copy of the previous file (config.opsyn.bak) and the file stays private (0600).
const fs = require('node:fs');
const path = require('node:path');

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/;
const USER = /^[A-Za-z_][A-Za-z0-9_.-]{0,31}$/;
const ADDRESS = /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,62})(?:\.[A-Za-z0-9-]{1,63})*\.?|\d{1,3}(?:\.\d{1,3}){3}|[0-9A-Fa-f:]+:[0-9A-Fa-f:.]*)$/;
const BLOCK_START = /^\s*(host|match)(\s|=)/i;

// "root@203.0.113.5:2222", "deploy@web.example.com", "[2001:db8::1]:2200", "2001:db8::1" →
// { user, address, port } or null.
function parseAddress(text) {
  const match = String(text || '').trim().match(/^(?:([^@\s]+)@)?(\[[^\]\s]+\]|[^@\s]+)$/);
  if (!match) return null;
  let [, user = '', rest] = match;
  let address = rest, port = 22;
  const bracketed = rest.match(/^\[([^\]]+)\](?::(\d+))?$/);
  if (bracketed) { address = bracketed[1]; if (bracketed[2]) port = Number(bracketed[2]); }
  else if ((rest.match(/:/g) || []).length === 1) { [address, port] = rest.split(':'); port = Number(port); }
  if (user && !USER.test(user)) return null;
  if (!ADDRESS.test(address)) return null;
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { user, address, port };
}

// A name for the host from its address: "web.example.com" → "web", "203.0.113.5" → "203.0.113.5".
const suggestName = address => (/^\d|:/.test(address) ? address.replace(/:/g, '-') : address.split('.')[0]);

const keyOf = line => line.trim().split(/[\s=]+/)[0].toLowerCase();

// The lines of name's own block: { start, end } (end exclusive, trailing blank lines left out), or
// null when there is no "Host name" line with name alone on it.
function findBlock(lines, name) {
  const start = lines.findIndex(line => {
    const m = line.match(/^\s*host(?:\s+|\s*=\s*)(.+?)\s*$/i);
    if (!m) return false;
    const patterns = m[1].replace(/^"|"$/g, '').split(/\s+/);
    return patterns.length === 1 && patterns[0].toLowerCase() === name.toLowerCase();
  });
  if (start < 0) return null;
  let end = start + 1;
  while (end < lines.length && !BLOCK_START.test(lines[end])) end++;
  while (end > start + 1 && !lines[end - 1].trim()) end--;
  return { start, end };
}

const blockLines = ({ name, address, user, port }) => [
  `Host ${name}`,
  `  HostName ${address}`,
  ...(user ? [`  User ${user}`] : []),
  ...(Number(port) !== 22 ? [`  Port ${port}`] : []),
];

const split = text => (text ? text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n') : []);
const join = lines => lines.join('\n') + '\n';

// New blocks go before a "Host *" block (ssh takes the first value it finds, so defaults go last),
// else at the end.
function addHost(text, host) {
  const lines = split(text);
  const block = blockLines(host);
  const defaults = lines.findIndex(line => /^\s*host(\s+|\s*=\s*)\*\s*$/i.test(line));
  if (defaults < 0) return join([...lines, ...(lines.length && lines.at(-1).trim() ? [''] : []), ...block]);
  return join([...lines.slice(0, defaults), ...block, '', ...lines.slice(defaults)]);
}

// Changes name's block to host ({ name, address, user, port }); other lines in it stay.
function updateHost(text, name, host) {
  const lines = split(text);
  const found = findBlock(lines, name);
  if (!found) return null;
  const body = lines.slice(found.start + 1, found.end);
  const indent = body.find(line => line.trim())?.match(/^\s*/)[0] || '  ';
  const set = (key, value) => {
    const i = body.findIndex(line => keyOf(line) === key.toLowerCase());
    if (value === null) { if (i >= 0) body.splice(i, 1); return; }
    if (i >= 0) body[i] = `${indent}${key} ${value}`;
    else body.splice(key === 'HostName' ? 0 : body.filter(l => /^(hostname|user)$/.test(keyOf(l))).length, 0, `${indent}${key} ${value}`);
  };
  set('HostName', host.address);
  set('User', host.user || null);
  set('Port', Number(host.port) !== 22 ? host.port : null);
  return join([...lines.slice(0, found.start), `Host ${host.name}`, ...body, ...lines.slice(found.end)]);
}

function removeHost(text, name) {
  const lines = split(text);
  const found = findBlock(lines, name);
  if (!found) return null;
  let { start, end } = found;
  while (end < lines.length && !lines[end].trim()) end++;   // and the blank lines after it
  if (end >= lines.length) while (start > 0 && !lines[start - 1].trim()) start--;
  return join([...lines.slice(0, start), ...lines.slice(end)]);
}

const editable = (text, name) => !!findBlock(split(text), name);

function readConfig(file) { try { return fs.readFileSync(file, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return ''; throw error; } }

function writeConfig(file, text) {
  try { file = fs.realpathSync(file); } catch {}   // a linked config (dotfiles) is written where it lives
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  if (fs.existsSync(file)) fs.copyFileSync(file, file + '.opsyn.bak');
  const temp = `${file}.opsyn-${process.pid}`;
  fs.writeFileSync(temp, text, { mode: 0o600 });
  try { fs.chmodSync(temp, 0o600); } catch {}
  fs.renameSync(temp, file);
}

module.exports = { NAME, parseAddress, suggestName, addHost, updateHost, removeHost, editable, readConfig, writeConfig };

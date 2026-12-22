// Host keys, checked against OpenSSH's known_hosts the way ssh does it: the terminal edition never
// asks you to trust a key itself. A host with no entry is refused until you have connected once
// with ssh (which asks, and records the key); a different key, or one marked @revoked, is refused.
//
// Lines: [@marker] patterns keytype base64-key [comment]. Patterns are comma-separated names,
// "[name]:port" for ports other than 22, wildcards (* ?), "!pattern" to exclude, or a hashed name
// (|1|salt|hash: HMAC-SHA1 of the name, keyed with the salt). @cert-authority lines are not used.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash, createHmac } = require('node:crypto');

const FILES = (home = os.homedir()) => [
  path.join(home, '.ssh', 'known_hosts'), path.join(home, '.ssh', 'known_hosts2'),
  '/etc/ssh/ssh_known_hosts', '/etc/ssh/ssh_known_hosts2',
];

// The name ssh looks a host up by.
const lookupName = host => (Number(host.port || 22) === 22 ? host.address : `[${host.address}]:${host.port}`).toLowerCase();

const wildcard = pattern => new RegExp('^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i');

function matches(patterns, name) {
  if (patterns.startsWith('|1|')) {
    const [salt, hash] = patterns.slice(3).split('|');
    if (!salt || !hash) return false;
    return createHmac('sha1', Buffer.from(salt, 'base64')).update(name).digest('base64') === hash;
  }
  let hit = false;
  for (const raw of patterns.split(',')) {
    const negated = raw.startsWith('!');
    const pattern = (negated ? raw.slice(1) : raw).toLowerCase();
    if (!pattern || !wildcard(pattern).test(name)) continue;
    if (negated) return false;
    hit = true;
  }
  return hit;
}

const fingerprintOf = base64 => 'SHA256:' + createHash('sha256').update(Buffer.from(base64, 'base64')).digest('base64').replace(/=+$/, '');

// The entries for a host: [{ marker, type, fingerprint }].
function entriesFor(host, { files = FILES(), read = file => fs.readFileSync(file, 'utf8') } = {}) {
  const name = lookupName(host);
  const found = [];
  for (const file of files) {
    let text;
    try { text = read(file); } catch { continue; }
    for (const line of text.split('\n')) {
      const fields = line.trim().split(/\s+/);
      if (!fields[0] || fields[0].startsWith('#')) continue;
      const marker = fields[0].startsWith('@') ? fields.shift() : '';
      const [patterns, type, key] = fields;
      if (!key || marker === '@cert-authority' || !matches(patterns, name)) continue;
      found.push({ marker, type, fingerprint: fingerprintOf(key) });
    }
  }
  return found;
}

// { ok: true } or { ok: false, reason: 'unknown' | 'changed' | 'revoked' } for the key a host presented.
function check(host, fingerprint, options) {
  const entries = entriesFor(host, options);
  if (entries.some(e => e.marker === '@revoked' && e.fingerprint === fingerprint)) return { ok: false, reason: 'revoked' };
  const keys = entries.filter(e => !e.marker);
  if (keys.some(e => e.fingerprint === fingerprint)) return { ok: true };
  return { ok: false, reason: keys.length ? 'changed' : 'unknown' };
}

// Whether ssh has been to this host before (any key recorded): checked before the assistant starts.
const known = (host, options) => entriesFor(host, options).some(e => !e.marker);

// The key types recorded for a host, as known_hosts names them.
const types = (host, options) => [...new Set(entriesFor(host, options).filter(e => !e.marker).map(e => e.type))];

module.exports = { check, known, types, entriesFor, lookupName, matches, FILES };

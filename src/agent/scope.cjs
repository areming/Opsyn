// Delegated work, done the way a trusted hand does it: the requester agrees once on what will be
// changed, the work inside that runs freely, and stepping outside it asks first (product P25).
// The scope comes from the assistant and is agreed by the requester; the program only compares
// paths. These helpers read a command the way a reviewer skims it — absolute paths after the
// usual writing commands — and are a net for the common case, not a sandbox: the risk gate and
// the guard stay as they are.

const { posix } = require('node:path');

// Commands that change the paths they are given. last: only the final path is written (the
// others are read); all: every path is changed (mv also removes its sources).
const WRITERS = {
  rm: 'all', rmdir: 'all', unlink: 'all', touch: 'all', truncate: 'all', shred: 'all',
  chmod: 'all', chown: 'all', chgrp: 'all', mv: 'all', tee: 'all',
  cp: 'last', ln: 'last', install: 'last', rsync: 'last',
};
// Where a writing segment ends: a new command, a pipe, a subshell, a line break.
const SEGMENTS = /;|&&|\|\||\||\n|\$\(|`|\(|\)/;
const ABSOLUTE = /^['"]?(\/[^\s'";&|<>()`]*)['"]?$/;

// A path as the server will read it: /etc//x, /etc/./x and /srv/../etc/x are all /etc/x. Everything that
// judges a path by its text must judge this form of it.
function plainPath(value) {
  const path = String(value || '').trim();
  return path ? posix.normalize(path).replace(/(?<=.)\/+$/, '') : '';
}
// The same for every absolute path written out in a command (not the // of a URL).
const plainPaths = command => String(command || '').replace(/(?<![\w:/.~*?\])}-])\/[^\s'";&|<>()`]*/g, path => (/\/\.{0,2}\//.test(path) || /\/\.\.?$/.test(path) ? posix.normalize(path) : path));

function words(segment) {
  return segment.trim().split(/\s+/).filter(Boolean);
}

// Absolute paths a command writes to, with globs cut back to the directory they range over.
// /dev/* (null, stdout…) never counts; relative paths are not followed (cd is not tracked).
function writeTargets(command) {
  const out = new Set();
  const add = raw => {
    const m = ABSOLUTE.exec(raw);
    if (!m) return;
    let target = plainPath(m[1]);   // before a glob is cut off: /srv/*/../../etc is /etc
    if (/[*?[]/.test(target)) target = target.slice(0, target.search(/[*?[]/)).replace(/\/[^/]*$/, '') || '/';
    if (target === '/dev' || target.startsWith('/dev/')) return;
    out.add(target);
  };
  const text = String(command || '');
  // Redirections: > file, >> file, 2> file (not >&2, not into /dev).
  for (const m of text.matchAll(/(?:^|[^<>&\d])\d*>>?\s*(?!&)(['"]?\/[^\s'";&|<>()`]+['"]?)/g)) add(m[1]);
  for (const part of text.split(SEGMENTS)) {
    let w = words(part);
    let from = 0;
    while (from < w.length && (/^(?:sudo|env|nohup|time|nice|ionice|command|exec|xargs)$/.test(w[from]) || /^-/.test(w[from]) || /^\w+=/.test(w[from]))) from++;
    if (from) w = w.slice(from);
    if (!w.length) continue;
    const name = w[0].replace(/^.*\//, '');
    const args = w.slice(1).filter(a => !/^-/.test(a));
    if (name === 'sed' && w.some(a => /^-[a-zA-Z]*i/.test(a) || a.startsWith('--in-place'))) { args.forEach(add); continue; }
    if (name === 'mkdir') continue;   // a new, empty directory changes nothing that was there
    const kind = WRITERS[name];
    if (!kind) continue;
    const paths = args.filter(a => ABSOLUTE.test(a));
    if (kind === 'all') paths.forEach(add);
    else if (paths.length) add(paths.at(-1));
  }
  return [...out];
}

function covers(prefix, path) {
  const p = plainPath(prefix) || '/', t = plainPath(path) || '/';
  return p === '/' ? false : t === p || t.startsWith(p + '/');   // "/" is not a scope
}

// Paths outside what was agreed: not in the scope, not made by this conversation, not scratch space.
function outside(targets, { change = [], created = [], scratch = [] } = {}) {
  return targets.filter(t => !change.some(p => covers(p, t)) && !created.some(p => covers(p, t))
    && !covers('/tmp', t) && !covers('/var/tmp', t) && !scratch.some(p => covers(p, t)));
}

// E-mail addresses given as option values (certbot --email, -m, --contact…) that no one in the
// conversation wrote: an address that leaves the machine is not something to make up.
const EMAIL_OPTION = /(?:--e?-?mail|--contact|--account-email|(?:^|\s)-m)(?:=|\s+)['"]?(?:mailto:)?([\w.+-]+@[\w-]+(?:\.[\w-]+)+)/gi;
function inventedEmails(command, said) {
  const text = String(said || '').toLowerCase();
  return [...new Set([...String(command || '').matchAll(EMAIL_OPTION)].map(m => m[1]))].filter(e => !text.includes(e.toLowerCase()));
}

// How many failures since the requester last spoke before the assistant must stop and report.
const STUCK_AFTER = { standard: 4, careful: 3, strict: 2 };

module.exports = { plainPath, plainPaths, writeTargets, outside, covers, inventedEmails, STUCK_AFTER };

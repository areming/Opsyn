// Terminal highlights, for lines the server left uncolored. Two layers:
// - What reports something, always first: the prompt (red when it is root's), states (errors,
//   warnings, OK, log levels, HTTP status, disks filling up), addresses. Timestamps are dimmed so the
//   message after them reads first.
// - The shape of the text (2026-12-23), in the cooler colors, never red or yellow, so that a state
//   still stands out: the typed command by its parts; in output, names before a colon or "=", quoted
//   text, paths, amounts with a unit, column headings. Ordinary words stay plain.

// user@host:/path$ · [user@host dir]# · ~/dir$ , after an optional (venv) and before an optional (branch).
const PROMPT = /^(?:\([\w.-]+\)\s)?((?:[\w.-]+@[\w.-]+(?::[^\s$#%]*)?|\[[\w.-]+@[\w.-]+[^\]\r\n]*\]|[~/][^\s$#%]*)(?:\s?\([^()\s]+\))?)\s?[$#%](?=\s|$)/;

// Words count only where they report a status: in capitals (ERROR), as a label (error: …, [error],
// level=error), or in a fixed phrase (Permission denied). "error_log" or "failed=0" is no error.
const RULES = [
  ['error', /(?<![\w./-])(?:ERROR|ERR|FATAL|FAIL|FAILED|FAILURE|PANIC|CRITICAL|CRIT|EMERG)(?![\w./-])/g],
  ['error', /(?<![\w./-])(?:error|fatal|failed|panic|critical)(?=:\s)/gi],
  ['error', /(?<=\[|\blevel="?)(?:error|fatal|panic|critical|crit|alert|emerg)(?=[\]"\s]|$)/gi],
  ['error', /(?<![\w./-])Failed(?= (?:to|password|with|because)\b)|(?<=Active: )failed|\b(?:permission denied|connection refused|connection timed out|command not found|no such file or directory|no space left on device|segmentation fault)\b/gi],
  ['error', /(?:错误|失败|拒绝访问)(?=[：:])/g],
  ['warning', /(?<![\w./-])(?:WARN|WARNING|DEPRECATED)(?![\w./-])/g],
  ['warning', /(?<![\w./-])(?:warn|warning|deprecated)(?=:\s)/gi],
  ['warning', /(?<=\[|\blevel="?)(?:warn|warning)(?=[\]"\s]|$)/gi],
  ['warning', /警告(?=[：:])/g],
  ['info', /(?<![\w./-])(?:INFO|NOTICE)(?![\w./-])|(?<=\[|\blevel="?)(?:info|notice)(?=[\]"\s]|$)/g],
  ['dim', /(?<![\w./-])(?:DEBUG|TRACE)(?![\w./-])|(?<=\[|\blevel="?)(?:debug|trace)(?=[\]"\s]|$)/g],
];
const IPV4 = /(?<![\w.-])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\/\d{1,2}|:\d{1,5})?(?![\w-]|\.\d)/g;
const IPV6 = /(?<![\w:.])[\da-f:]*:[\da-f:]+(?:\/\d{1,3})?(?![\w:.]*\w)/gi;   // checked by isIPv6: times (12:30:45) and MAC addresses look alike
const isIPv6 = value => /\d/.test(value) && (value.split('::').length === 2 || value.split(':').length === 8) && !value.includes(':::');
const URL = /\bhttps?:\/\/[^\s<>"'`]*[^\s<>"'`.,;:!?)\]}]/g;
const GOOD = /active \((?:running|exited)\)|\bsyntax is ok\b|\btest is successful\b|(?<![\w./-])(?:OK|PASS|PASSED|SUCCESS)(?![\w./-])/g;
const IDLE = /inactive \(dead\)/g;
// Date and time together (a time alone, or a date alone, is too often something else):
// 2026-12-11T11:20:05+08:00 · 2026/12/11 11:20:05 · [11/Dec/2026:11:20:01 +0800] · Dec 11 09:12:03 at the start.
const TIME = /(?<![\w-])\d{4}[-/]\d{2}[-/]\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?(?![\w:])|\[\d{2}\/[A-Z][a-z]{2}\/\d{4}:\d{2}:\d{2}:\d{2} [+-]\d{4}\]|^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) [ \d]\d \d{2}:\d{2}:\d{2}(?= )/g;
const HTTP_STATUS = /(?<=\bHTTP\/[\d.]+" )[1-5]\d\d(?= )/g;   // access logs: "GET / HTTP/1.1" 502 157
const HTTP_KIND = { 2: 'success', 3: 'info', 4: 'warning', 5: 'error' };
const DISK_USE = /(?<=\s)\d{1,3}%(?=\s+\/)/g;                   // df: "93% /", "76% /data"
const SHAPED = 1024;   // longer lines (minified files, one-line JSON) get the states only
const NONE_BEFORE = /(?:\b(?:0|no|without)|没有|无)\s*$/i;   // "0 FAILED", "no ERROR"
const ZERO_AFTER = /^\s*[=:：]\s*0\b/;                        // "FAILED: 0"

const MODES = /^[dlcbsp-][rwxsStT-]{9}[.+@]?(?=\s)/g;                                     // ls -l
const HEADING = /^\s*[A-Z%][A-Z0-9%+/().:-]*(?:\s+[A-Z%][A-Z0-9%+/().:-]*){2,}\s*$/;       // PID USER %CPU COMMAND
const UP = /(?<=\s{2}|:\s)(?:running|active|enabled|healthy|online|Running|Ready|Up|LISTEN|ESTAB)(?=\s{2}|\s*$)/g;   // a column or a value, not prose
const DOWN = /(?<=\s{2}|:\s)(?:exited|dead|inactive|disabled|stopped|offline|Exited|Completed)(?=\s{2}|\s*$)/g;
const KEY = /(?<=^\s{0,16}(?:- )?)["']?[A-Za-z][\w./-]*(?: [\w./()-]+){0,3}["']?(?=\s{0,12}:(?:\s|$))/g;   // Active: …
const SETTING = /(?<![\w./-])[A-Za-z_][\w.-]*(?==[^\s=])/g;                                  // level=…
const CONSTANT = /(?<=[=:]\s?)(?:true|false|null|yes|no|none|on|off)(?![\w./-])/gi;
const STRING = /"[^"]{1,200}"|(?<!\w)'[^']{1,200}'(?!\w)/g;
const PATH = /(?<![\w./:@~-])(?:~|\.{1,2})?(?:\/[\w.@+%-]*[\w@+%-])+\/?/g;
const AMOUNT = /(?<![\w.:/-])\d+(?:\.\d+)?(?:%|\s?(?:[KMGT]i?B|bytes|ms)|[KMGTBs])(?![\w/%-])/g;
const SHAPES = [['dim', MODES], ['success', UP], ['dim', DOWN], ['key', KEY], ['constant', CONSTANT], ['string', STRING], ['key', SETTING], ['path', PATH], ['amount', AMOUNT]];

// The typed command: its words by what they do.
const TOKEN = /\s+|'[^']*'?|"(?:[^"\\]|\\.)*"?|[|;&<>]+|\$(?:\w+|\{[^}]*\}?)?|(?:[^\s'"|;&<>$\\]|\\.)+|\\/g;
const BEFORE_COMMAND = new Set(['sudo', 'env', 'nohup', 'time', 'exec', 'xargs', 'watch', 'then', 'do', 'else', 'if', 'while']);
function commandParts(text, from) {
  const parts = [], rest = text.slice(from);
  const lead = rest.length - rest.trimStart().length;
  if (rest[lead] === '#') return [{ start: from + lead, end: from + lead + 1, kind: 'command' }];   // a question to the assistant: its words are read, not dimmed
  let expect = true, apart = true;   // apart: this token starts a word
  for (const m of rest.matchAll(TOKEN)) {
    const token = m[0], start = from + m.index;
    if (parts.length >= 28) break;
    if (!token.trim()) { apart = true; continue; }
    const add = kind => parts.push({ start, end: start + token.length, kind });
    if (/^[|;&<>]/.test(token)) { add('operator'); expect = !/[<>]/.test(token); apart = true; continue; }
    if (apart && token[0] === '#') { parts.push({ start, end: text.length, kind: 'dim' }); break; }
    if (/^['"]/.test(token)) { add('string'); if (apart) expect = false; }
    else if (token[0] === '$') { add('variable'); if (apart) expect = false; }
    else if (apart && token[0] === '-') add('option');
    else if (apart && expect) {
      if (/^\w+=/.test(token)) parts.push({ start, end: start + token.indexOf('='), kind: 'variable' });
      else { add('command'); expect = BEFORE_COMMAND.has(token); }
    }
    apart = false;
  }
  return parts;
}

// → [{ start, end, kind }] in order, not overlapping.
// kind: 'prompt' | 'root' | 'cwd' | 'error' | 'warning' | 'success' | 'info' | 'network' | 'dim', and
// 'command' | 'option' | 'string' | 'variable' | 'operator' | 'key' | 'path' | 'amount' | 'constant' | 'heading'.
export function matchHighlights(text) {
  if (text.length > 8192) return [];
  // A prompt line is the user's own command: nothing on it is a result (an "error" in it is no error).
  const prompt = text.match(PROMPT);
  if (prompt) {
    const start = prompt[0].indexOf(prompt[1]);
    const end = start + prompt[1].length, who = prompt[1].match(/^\[?[\w.-]+@[\w.-]+/)?.[0].length || 0;
    const dir = prompt[1][who] === ':' ? who + 1 : who;
    // root's prompt ends in "#": the user part and the sign are red, so it is never missed.
    const sign = prompt[0].length - 1, root = prompt[0][sign] === '#';
    return [{ start, end: start + who, kind: root ? 'root' : 'prompt' }, { start: start + dir, end, kind: 'cwd' }, ...root ? [{ start: sign, end: sign + 1, kind: 'root' }] : [], ...text.length <= SHAPED ? commandParts(text, sign + 1) : []]
      .filter(m => m.end > m.start);
  }
  // Timestamps first: their digits must not be read as anything else.
  const matches = [...text.matchAll(TIME)].slice(0, 4).map(m => ({ start: m.index, end: m.index + m[0].length, kind: 'dim' }));
  for (const [kind, pattern] of RULES) {
    for (const m of text.matchAll(pattern)) {
      const start = m.index, end = start + m[0].length;
      if (matches.length >= 16 || matches.some(x => start < x.end && end > x.start)) continue;
      if (NONE_BEFORE.test(text.slice(Math.max(0, start - 12), start)) || ZERO_AFTER.test(text.slice(end, end + 12))) continue;
      matches.push({ start, end, kind });
    }
  }
  const httpKind = code => HTTP_KIND[code[0]];
  const diskKind = use => parseInt(use, 10) >= 90 ? 'error' : parseInt(use, 10) >= 75 ? 'warning' : null;
  for (const [kind, pattern] of [['success', GOOD], ['dim', IDLE], [httpKind, HTTP_STATUS], [diskKind, DISK_USE], ['network', URL], ['network', IPV4], ['network', IPV6]]) {
    for (const m of text.matchAll(pattern)) {
      const start = m.index, end = start + m[0].length;
      if (pattern === IPV6 && !isIPv6(m[0])) continue;
      const k = typeof kind === 'function' ? kind(m[0]) : kind;
      if (k && matches.length < 32 && !matches.some(x => start < x.end && end > x.start)) matches.push({ start, end, kind: k });
    }
  }
  if (text.length <= SHAPED) {
    if (!matches.length && HEADING.test(text)) return [{ start: text.length - text.trimStart().length, end: text.length, kind: 'heading' }];
    for (const [kind, pattern] of SHAPES) {
      for (const m of text.matchAll(pattern)) {
        if (matches.length >= 32) break;
        const start = m.index, end = start + m[0].length;
        if (!matches.some(x => start < x.end && end > x.start)) matches.push({ start, end, kind });
      }
    }
  }
  return matches.sort((a, b) => a.start - b.start);
}

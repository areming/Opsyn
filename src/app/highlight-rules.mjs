// Terminal highlights: what is worth marking on a line the server left uncolored — where a command
// starts (the prompt), states (errors, warnings, OK) and addresses (IP, URL). Paths, commands and
// flags stay plain: they are on nearly every line, and color everywhere says nothing.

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
];
const IPV4 = /(?<![\w.-])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\/\d{1,2}|:\d{1,5})?(?![\w-]|\.\d)/g;
const IPV6 = /(?<![\w:.])[\da-f:]*:[\da-f:]+(?:\/\d{1,3})?(?![\w:.]*\w)/gi;   // checked by isIPv6: times (12:30:45) and MAC addresses look alike
const isIPv6 = value => /\d/.test(value) && (value.split('::').length === 2 || value.split(':').length === 8) && !value.includes(':::');
const URL = /\bhttps?:\/\/[^\s<>"'`]*[^\s<>"'`.,;:!?)\]}]/g;
const GOOD = /active \(running\)|(?<![\w./-])(?:OK|PASS|PASSED|SUCCESS)(?![\w./-])/g;
const NONE_BEFORE = /(?:\b(?:0|no|without)|没有|无)\s*$/i;   // "0 FAILED", "no ERROR"
const ZERO_AFTER = /^\s*[=:：]\s*0\b/;                        // "FAILED: 0"

// → [{ start, end, kind }] in order, not overlapping.
// kind: 'prompt' | 'cwd' | 'error' | 'warning' | 'success' | 'network'.
export function matchHighlights(text) {
  if (text.length > 8192) return [];
  // A prompt line is the user's own command: nothing on it is a result.
  const prompt = text.match(PROMPT);
  if (prompt) {
    const start = prompt[0].indexOf(prompt[1]);
    const end = start + prompt[1].length, who = prompt[1].match(/^\[?[\w.-]+@[\w.-]+/)?.[0].length || 0;
    const dir = prompt[1][who] === ':' ? who + 1 : who;
    return [{ start, end: start + who, kind: 'prompt' }, { start: start + dir, end, kind: 'cwd' }].filter(m => m.end > m.start);
  }
  const matches = [];
  for (const [kind, pattern] of RULES) {
    for (const m of text.matchAll(pattern)) {
      const start = m.index, end = start + m[0].length;
      if (matches.length >= 16 || matches.some(x => start < x.end && end > x.start)) continue;
      if (NONE_BEFORE.test(text.slice(Math.max(0, start - 12), start)) || ZERO_AFTER.test(text.slice(end, end + 12))) continue;
      matches.push({ start, end, kind });
    }
  }
  for (const [kind, pattern] of [['success', GOOD], ['network', URL], ['network', IPV4], ['network', IPV6]]) {
    for (const m of text.matchAll(pattern)) {
      const start = m.index, end = start + m[0].length;
      if (pattern === IPV6 && !isIPv6(m[0])) continue;
      if (matches.length < 32 && !matches.some(x => start < x.end && end > x.start)) matches.push({ start, end, kind });
    }
  }
  return matches.sort((a, b) => a.start - b.start);
}

// Terminal highlights: the few things worth marking on a line the server left uncolored —
// where a command starts (the prompt) and where something went wrong (errors, warnings).
// Everything else (addresses, paths, flags, success) stays plain, so that a color means something.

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
const NONE_BEFORE = /(?:\b(?:0|no|without)|没有|无)\s*$/i;   // "0 FAILED", "no ERROR"
const ZERO_AFTER = /^\s*[=:：]\s*0\b/;                        // "FAILED: 0"

// → [{ start, end, kind }] in order, not overlapping. kind: 'prompt' | 'error' | 'warning'.
export function matchHighlights(text) {
  if (text.length > 8192) return [];
  // A prompt line is the user's own command: nothing on it is a result.
  const prompt = text.match(PROMPT);
  if (prompt) {
    const start = prompt[0].indexOf(prompt[1]);
    return [{ start, end: start + prompt[1].length, kind: 'prompt' }];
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
  return matches.sort((a, b) => a.start - b.start);
}

// Redaction for data leaving the trust boundary: server output sent to the model, and
// anything shown in the UI or written to disk. It must never be applied to arguments
// that are about to be executed — that would silently change what runs on the server.

// Secrets shorter than this cannot be replaced literally without corrupting ordinary
// text (a password of "root" would rewrite every "/root" path and nginx "root" directive).
const MIN_LITERAL_LENGTH = 8;

const HIDDEN = '[已隐藏]';
// Names whose value is a secret whatever it looks like.
const NAME = '(?:password|passwd|passphrase|pwd|api[_-]?key|access[_-]?key|access[_-]?token|secret[_-]?key|client[_-]?secret|auth[_-]?token|private[_-]?key)';
// A quoted value, whole (also inside JSON held in a string: \"…\").
const QUOTED = String.raw`\\"(?:(?!\\")[^\n])+\\"|"(?:[^"\\\n]|\\.)+"|'(?:[^'\\\n]|\\.)+'`;
// An unquoted one: up to a space, a quote or a semicolon; past a comma unless another key follows it.
const BARE = String.raw`["']?(?:[^\s"',;]|,(?=[^\s"',;])(?![\w.-]{1,64}\s*[:=]))+`;
const REFERENCE = /^\\?["']?(?:\$\{?\w+\}?|\$\(|`|\{\{|%\w+%$)/;                       // the name of a secret, not the secret

const hide = value => {
  const quote = /^(?:\\"|["'])/.exec(value)?.[0] || '';
  return quote + HIDDEN + (quote && value.length > quote.length && value.endsWith(quote) ? quote : '');
};
const hidden = value => value.includes('[已隐藏');

// A private key: up to its END line, or, when the output was cut before it (head, a size limit), as far as
// the lines still look like a key (also after line numbers, or as \n inside a string); what follows stays.
const KEY_LINE = String.raw`(?:\s|\\[rn])+(?:\d{1,6}[:\t |-][ \t]*|[>|-][ \t]*)?(?:(?:Proc-Type|DEK-Info): [^\r\n\\]*|[A-Za-z0-9+/]{16,}={0,2}|[A-Za-z0-9+/]+={0,2}$)`;
const PRIVATE_KEY = new RegExp(`-----BEGIN [^-]*PRIVATE KEY-----(?:[\\s\\S]*?-----END [^-]*PRIVATE KEY-----|(?:${KEY_LINE})*)`, 'g');

const PATTERNS = [
  [PRIVATE_KEY, '[已隐藏私钥]'],
  [/\b(Bearer\s+)[\w.+/=-]{8,}/gi, '$1[已隐藏]'],
  [/(Authorization\\?["']?[\s:=,]{1,5}\\?["']?(?:Basic|Token|ApiKey)\s+)[^\s"'\\,]+/gi, '$1[已隐藏]'],
  [/\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[abprs]-[A-Za-z0-9-]{10,}|glpat-[A-Za-z0-9_-]{20,})/g, '[已隐藏令牌]'],
  // postgres://user:password@host
  [/([a-z][a-z0-9+.-]{1,20}:\/\/[^\s:@/"'<>]{0,200}:)([^\s@/"'<>]{1,300})(?=@)/gi, (all, head, value) => (REFERENCE.test(value) || hidden(value) ? all : head + HIDDEN)],
  // password: value, DB_PASSWORD=value, 'password' => 'value'
  [new RegExp(`(${NAME}\\s*(?:=>|[:=])\\s*)(${QUOTED}|${BARE})`, 'gi'), (all, head, value) => head + hide(value)],
  // "password": "value" — a quoted name. Unquoted, only a number is a value here; the rest is code.
  [new RegExp(`(${NAME}\\\\?["']\\s*(?:=>|[:=])\\s*)(${QUOTED}|\\d[\\w.-]*)`, 'gi'), (all, head, value) => (REFERENCE.test(value) ? all : head + hide(value))],
  // DB_PASS=value, JWT_SECRET=value, GITEA_TOKEN=value: environment style only, and not a switch, a small number or code.
  [new RegExp(`((?<![A-Za-z])(?:SECRET|TOKEN|PASS|CREDENTIALS?|(?:APP|AUTH|ENCRYPTION|SIGNING|MASTER)_KEY)(?:=|:[ \\t]+|[ \\t]+=[ \\t]+))(${QUOTED}|${BARE})`, 'g'),
    (all, head, value) => (REFERENCE.test(value) || hidden(value) || /^(?:true|false|null|none|yes|no|on|off|\d{1,7})$/i.test(value) || /^[^"'\\]*[([{]/.test(value) ? all : head + hide(value))],
  // token: "value", "secret": "value", 'pass' => 'value': only a written-out value without spaces, 8 characters or more.
  [new RegExp(`((?:(?<![a-zA-Z])(?:secret|token|pass)|(?<=[a-z])(?:Secret|Token))(?:\\\\?["'])?\\s*(?:=>|[:=])\\s*)(${QUOTED})`, 'g'),
    (all, head, value) => (REFERENCE.test(value) || hidden(value) || /\s/.test(value) || value.replace(/\\?["']/g, '').length < 8 ? all : head + hide(value))],
  // Redis: requirepass value
  [/\b((?:requirepass|masterauth)\s+)("[^"\n]+"|'[^'\n]+'|[^\s"']+)/gi, (all, head, value) => head + hide(value)],
  // PHP: define('DB_PASSWORD', 'value')
  [/(define\(\s*['"][^'"\n]{0,60}(?:PASSWORD|PASS|SECRET|KEY|SALT|TOKEN)['"]\s*,\s*)("(?:[^"\\\n]|\\.)+"|'(?:[^'\\\n]|\\.)+')/gi, (all, head, value) => head + hide(value)],
];

function createRedactor(secrets = []) {
  const usable = list => [...new Set(list.filter(s => typeof s === 'string' && s.length >= MIN_LITERAL_LENGTH))].sort((a, b) => b.length - a.length);
  let literal = usable(secrets);
  const weak = secrets.some(s => typeof s === 'string' && s.length > 0 && s.length < MIN_LITERAL_LENGTH);

  function text(value) {
    if (typeof value !== 'string' || !value) return value;
    let result = value;
    for (const secret of literal) result = result.split(secret).join('[已隐藏凭据]');
    for (const [pattern, replacement] of PATTERNS) result = result.replace(pattern, replacement);
    return result;
  }

  function deep(value) {
    if (typeof value === 'string') return text(value);
    if (Array.isArray(value)) return value.map(deep);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, deep(item)]));
    return value;
  }

  // add: one more secret to hide from now on (a run that changes to another model channel).
  // weak: at least one credential is too short to be hidden reliably in free-form output.
  return { text, deep, weak, add: more => { literal = usable([...literal, ...more]); } };
}

module.exports = { createRedactor, MIN_LITERAL_LENGTH };

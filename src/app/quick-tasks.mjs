// Quick tasks: the tags under the assistant's input box. The user adds, edits, removes and reorders them;
// until they change anything, the defaults below are shown. Shared by the page and the main process
// (main.cjs loads this file synchronously, so no top-level await).

// Icons a quick task can wear (all exist in src/ui/icons.js).
export const QUICK_TASK_ICONS = ['activity', 'shield', 'link', 'status-warning', 'trash', 'search', 'eye', 'clock', 'key', 'file', 'terminal', 'refresh', 'download', 'play'];

export const QUICK_TASK_LIMITS = { count: 24, label: 20, text: 2000 };

// send: true starts a conversation on click (asks for hosts first if none is chosen);
// false only fills the box, for tasks that need a detail added ("…：").
export const DEFAULT_QUICK_TASKS = [
  { id: 'health', icon: 'activity', label: '检查服务器整体状况', send: true, text: '检查这台服务器的整体状况：CPU、内存、磁盘、负载和异常进程，给出结论' },
  { id: 'ip-clean', icon: 'shield', label: 'IP 纯净度', send: true, text: '检查这台服务器公网出口 IP 的纯净度：查出口 IPv4 / IPv6、归属地和 ASN、是机房 IP 还是住宅 IP、是否在常见的垃圾邮件和滥用黑名单上，最后给出结论。只查询，不在服务器上安装软件' },
  { id: 'service', icon: 'status-warning', label: '服务起不来', send: false, text: '有个 systemd 服务起不来，帮我找出原因并修好：' },
  { id: 'disk', icon: 'trash', label: '清理磁盘空间', send: true, text: '磁盘快满了，找出占用最大的目录，清理 7 天前的日志和缓存，删除前先告诉我' },
  { id: 'port', icon: 'link', label: '端口被占用', send: false, text: '这个端口被占用了，找出是哪个进程，确认后再处理：' },
];

const ID = /^[\w-]{1,40}$/;

// What the page shows: the saved list, or the defaults if the user never changed it.
export function quickTasks(preferences) {
  return Array.isArray(preferences?.quickTasks) ? preferences.quickTasks : DEFAULT_QUICK_TASKS;
}

// Validates a list from the page. Returns a clean copy, or null if it is not a list worth saving.
// Bad entries are dropped, not repaired, except that text is trimmed and an unknown icon falls back.
export function cleanQuickTasks(input) {
  if (!Array.isArray(input) || input.length > QUICK_TASK_LIMITS.count) return null;
  const seen = new Set();
  const out = [];
  for (const item of input) {
    if (!item || typeof item !== 'object') continue;
    const label = typeof item.label === 'string' ? item.label.trim() : '';
    const text = typeof item.text === 'string' ? item.text.trim() : '';
    if (!ID.test(item.id) || seen.has(item.id)) continue;
    if (!label || label.length > QUICK_TASK_LIMITS.label || !text || text.length > QUICK_TASK_LIMITS.text) continue;
    seen.add(item.id);
    out.push({ id: item.id, icon: QUICK_TASK_ICONS.includes(item.icon) ? item.icon : 'activity', label, text, send: item.send === true });
  }
  return out;
}

// Moves the task with this id one place up (-1) or down (+1).
export function moveQuickTask(list, id, step) {
  const from = list.findIndex(t => t.id === id);
  const to = from + step;
  if (from < 0 || to < 0 || to >= list.length) return list;
  const next = list.slice();
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

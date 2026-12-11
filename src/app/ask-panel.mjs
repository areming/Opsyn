// The assistant's questions in the terminal, as one panel: a tab per question (← → switches, answers
// can be changed), then a last tab that shows every answer and sends them together. A single
// question has no tabs and is sent as soon as it is answered. State, keys and rows only; the
// session (terminal-ask.js) draws the rows and sends the answers.
import { tr } from './i18n.mjs';
import { row, hang, editLine, inputWindow } from './term-text.mjs';

const sgr = (code, text) => `\x1b[${code}m${text}\x1b[0m`;
const UP = ['\x1b[A', '\x1bOA'], DOWN = ['\x1b[B', '\x1bOB'], LEFT = ['\x1b[D', '\x1bOD'], RIGHT = ['\x1b[C', '\x1bOC'];

// questions: [{ id, header, question, options: [{ label, description }], recommendedOption }]
// index: the row the pointer is on; options.length is "type my own", a line of text.
export function createPanel(questions) {
  return { questions, tab: 0, review: 0, items: questions.map(q => ({ index: q.recommendedOption ?? 0, text: '', cursor: 0, answer: null })) };
}

export const answersOf = panel => panel.questions.map((q, i) => ({ questionId: q.id, ...panel.items[i].answer }));
export const answerText = (q, answer) => !answer ? '' : answer.optionIndex === undefined ? answer.text : q.options[answer.optionIndex].label;

// One key → 'submit' | 'leave' | undefined (redraw).
export function panelKey(panel, data) {
  const count = panel.questions.length, many = count > 1;
  const go = step => { if (many) panel.tab = Math.max(0, Math.min(count, panel.tab + step)); };
  const next = () => {
    if (!many) return 'submit';
    const open = (from, to) => { for (let i = from; i < to; i++) if (!panel.items[i].answer) return i; return -1; };
    const after = open(panel.tab + 1, count), before = open(0, panel.tab);
    panel.tab = after >= 0 ? after : before >= 0 ? before : count;
    panel.review = 0;
  };
  if (data === '\x1b') return 'leave';
  if (data === '\t') return void go(1);
  if (data === '\x1b[Z') return void go(-1);

  if (panel.tab === count) {   // every answer, and sending them
    if (data === '\x03') return 'leave';
    if (LEFT.includes(data)) go(-1);
    else if (UP.includes(data) || DOWN.includes(data) || data === 'k' || data === 'j') panel.review = 1 - panel.review;
    else if (data === '\r' || data === '1' || data === '2') {
      const open = panel.items.findIndex(item => !item.answer);
      if (data === '2' || (data === '\r' && panel.review === 1)) panel.tab = 0;
      else if (open >= 0) panel.tab = open;
      else return 'submit';
    }
    return;
  }

  const q = panel.questions[panel.tab], item = panel.items[panel.tab], own = q.options.length;
  const pick = i => { item.index = i; if (i === own) return; item.answer = { optionIndex: i }; return next(); };
  if (UP.includes(data)) { item.index = (item.index + own) % (own + 1); return; }
  if (DOWN.includes(data)) { item.index = (item.index + 1) % (own + 1); return; }
  if (item.index < own) {
    if (data === '\x03') return 'leave';
    if (LEFT.includes(data)) return void go(-1);
    if (RIGHT.includes(data)) return void go(1);
    if (data === '\r') return pick(item.index);
    if (data === 'k') { item.index = (item.index + own) % (own + 1); return; }
    if (data === 'j') { item.index++; return; }
    if (/^[1-9]$/.test(data)) return Number(data) <= own + 1 ? pick(Number(data) - 1) : undefined;
    if (!data.startsWith('\x1b[200~') && !/^[^\x00-\x7f]/.test(data)) return;
    item.index = own;   // pasted, or typed in Chinese: an answer of one's own
  }
  if (data === '\r') {
    if (!item.text.trim()) return;
    item.answer = { text: item.text.trim() };
    return next();
  }
  if (data === '\x03') {
    if (!item.text) return 'leave';
    Object.assign(item, { text: '', cursor: 0 });
  } else {
    const edited = editLine(item, data);
    if (edited.text === item.text && edited.cursor === item.cursor) return void (LEFT.includes(data) ? go(-1) : RIGHT.includes(data) ? go(1) : 0);   // at the end of the line: the next question
    const changed = edited.text !== item.text;
    Object.assign(item, edited);
    if (!changed) return;
  }
  if (item.answer?.text !== undefined) item.answer = null;   // changed: Enter takes it again
}

// → { rows, back }: back is a number when the last row is a line being typed (inputWindow), else null.
// Never more than height rows: the panel is redrawn in place and must fit on the screen.
export function panelRows(panel, { width, height, escLabel }) {
  const count = panel.questions.length, many = count > 1;
  const tabs = [];
  if (many) {
    const parts = [['2', '← ']];
    panel.questions.forEach((q, i) => parts.push([i === panel.tab ? '36;1;7' : panel.items[i].answer ? '32' : '', ` ${panel.items[i].answer ? '✔' : '○'} ${q.header} `], ['', ' ']));
    parts.push([panel.tab === count ? '36;1;7' : '', tr(' 确认提交 ')], ['2', ' →']);
    tabs.push(row(width, ...parts));
  }
  const option = (current, n, label, hint, done) => row(width, [current ? '36;1' : '', `${current ? '❯' : ' '} ${n}. ${label}`], ['32', done ? ' ✔' : ''], ['2', hint ? '  ' + hint : '']);
  const wrap = (text, max) => {
    const lines = hang(String(text).replace(/\r?\n/g, '\r\n'), width - 1).split('\r\n');
    return lines.length > max ? [...lines.slice(0, Math.max(0, max - 1)), lines[Math.max(0, max - 1)].slice(0, -1) + '…'] : lines;
  };

  if (panel.tab === count) {
    const open = panel.items.filter(item => !item.answer).length;
    const body = panel.questions.flatMap((q, i) => [
      row(width, ['', '  ' + q.question]),
      panel.items[i].answer ? row(width, ['36', '    → ' + answerText(q, panel.items[i].answer)]) : row(width, ['33', tr('    → 还没有回答')]),
    ]);
    const end = [
      option(panel.review === 0, 1, open ? tr('回答剩下的 {0} 个问题', open) : tr('提交回答')),
      option(panel.review === 1, 2, tr('返回修改')),
      row(width, ['2', tr('  ↑↓ 选择 · ←→ 切换问题 · ↵ 确认 · Esc {0}', escLabel)]),
    ];
    const room = height - tabs.length - end.length;
    return { rows: [...tabs, ...(body.length + 2 <= room ? ['', ...body, ''] : body.slice(0, Math.max(0, room))), ...end], back: null };
  }

  const q = panel.questions[panel.tab], item = panel.items[panel.tab], own = q.options.length, typing = item.index === own;
  const label = (o, i) => o.label + (i === q.recommendedOption ? tr('（推荐）') : '');
  const chosen = i => item.answer?.optionIndex === i;
  const list = wide => [
    ...q.options.flatMap((o, i) => wide
      ? [option(i === item.index, i + 1, label(o, i), '', chosen(i)), ...(o.description ? [row(width, ['2', '     ' + o.description])] : [])]
      : [option(i === item.index, i + 1, label(o, i), o.description, chosen(i))]),
    ...(own ? [option(typing, own + 1, tr('自己输入…'), typing ? '' : item.text, item.answer?.text !== undefined)] : []),
  ];
  const hint = row(width, ['2', typing
    ? tr('  输入回答，↵ 确认{0} · Esc {1}', many ? tr(' · Tab 下一题') : '', escLabel)
    : many ? tr('  ↑↓ 选择 · ←→ 切换问题 · ↵ 确认 · Esc {0}', escLabel) : tr('  ↑↓ 选择 · ↵ 确认 · Esc {0}', escLabel)]);
  const input = typing ? inputWindow(item.text, item.cursor, width - 4) : null;
  const end = [hint, ...(input ? [sgr('36;1', '› ') + input.shown] : [])];
  const build = (gap, options, max) => [...tabs, ...gap, ...wrap(q.question, max).map(line => sgr('1', line)), ...gap, ...options, ...(gap.length && options.length ? gap : []), ...end];
  let rows = build([''], list(true), 99);
  if (rows.length > height) rows = build([''], list(false), 99);
  if (rows.length > height) rows = build([], list(false), Math.max(1, height - tabs.length - list(false).length - end.length));
  return { rows, back: input ? input.back : null };
}

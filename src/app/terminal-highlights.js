// Draws semantic highlights over the visible part of an xterm buffer using decorations.
// Text the server already styled (colors, inverse, hidden) is never touched.
import { matchHighlights } from './highlight-rules.mjs';

const KINDS = ['prompt', 'cwd', 'network', 'path', 'command', 'option', 'error', 'warning', 'success'];
function palette() {
  const style = getComputedStyle(document.documentElement);
  return Object.fromEntries(KINDS.map(kind => [kind, style.getPropertyValue('--hl-' + kind).trim()]));
}

export class SemanticHighlights {
  constructor(term, enabled = true) {
    this.term = term;
    this.enabled = enabled;
    this.rows = new Map();   // buffer line -> { signature, marker, decorations }
    this.colors = palette();
    const schedule = () => this.schedule();
    this.listeners = [
      term.onWriteParsed(schedule),
      term.onScroll(schedule),
      term.onResize(() => { this.clear(); schedule(); }),
      term.buffer.onBufferChange(() => { this.clear(); schedule(); }),
    ];
    this.schedule();
  }

  setEnabled(enabled) { this.enabled = enabled; this.clear(); this.schedule(); }
  refreshColors() { this.colors = palette(); this.clear(); this.schedule(); }

  clear() {
    this.rowCells = null;
    for (const row of this.rows.values()) dropRow(row);
    this.rows.clear();
  }

  // Wait for a pause (typing echoes one write per key), but never longer than 400 ms while output
  // keeps streaming; then run when the main thread is idle so keystrokes always go first.
  schedule() {
    if (this.disposed || !this.enabled) return;
    const now = performance.now();
    this.firstPending ??= now;
    clearTimeout(this.timer);
    const wait = Math.max(0, Math.min(120, this.firstPending + 400 - now));
    this.timer = setTimeout(() => {
      this.timer = null;
      const run = () => { this.firstPending = null; if (!this.disposed) this.render(); };
      if (window.requestIdleCallback) requestIdleCallback(run, { timeout: 200 }); else run();
    }, wait);
  }

  render() {
    const term = this.term, buffer = term.buffer.active;
    if (!this.enabled || buffer.type !== 'normal') return this.clear();
    const first = buffer.viewportY, last = Math.min(buffer.length - 1, first + term.rows - 1);
    // Read the viewport plus up to eight wrapped rows on either side, as logical lines.
    let start = first, end = last;
    while (start > 0 && start > first - 8 && buffer.getLine(start)?.isWrapped) start--;
    while (end + 1 < buffer.length && end < last + 8 && buffer.getLine(end + 1)?.isWrapped) end++;
    const groups = [];
    let group = null, cellsRead = 0, lastRead = start - 1;
    // Rows whose text did not change since the last pass reuse their cells (one native string
    // read instead of a getCell per character); typing changes only the cursor row.
    const seen = new Map();
    for (let y = start; y <= end && cellsRead < 60000; y++) {
      const line = buffer.getLine(y);
      if (!line) continue;
      lastRead = y;
      if (!group || !line.isWrapped) { group = { text: '', cells: [], truncated: y === start && line.isWrapped }; groups.push(group); }
      const key = `${term.cols}|${line.isWrapped}|${line.translateToString(false)}`;
      let row = this.rowCells?.get(y);
      if (row?.key !== key) {
        row = { key, text: '', cells: [] };
        for (let x = 0; x < Math.min(line.length, term.cols); x++) {
          const cell = line.getCell(x, this.cell);
          this.cell ??= cell;   // one reusable cell object instead of one per character
          cellsRead++;
          if (!cell || cell.getWidth() === 0) continue;
          const chars = cell.getChars() || ' ', offset = row.text.length;
          row.text += chars;
          row.cells.push({ start: offset, end: offset + chars.length, x, y, width: cell.getWidth(),
            plain: cell.isFgDefault() && cell.isBgDefault() && !cell.isInverse() && !cell.isInvisible() });
        }
      }
      seen.set(y, row);
      const offset = group.text.length;
      group.text += row.text;
      for (const c of row.cells) group.cells.push(offset ? { ...c, start: c.start + offset, end: c.end + offset } : c);
    }
    this.rowCells = seen;
    if (group && buffer.getLine(lastRead + 1)?.isWrapped) group.truncated = true;

    const spans = [];
    for (const g of groups) {
      if (g.truncated || g.text.length > 8192) continue;
      for (const match of matchHighlights(g.text.trimEnd())) {
        const cells = g.cells.filter(c => c.end > match.start && c.start < match.end);
        if (!cells.length || cells.some(c => !c.plain)) continue;
        let span = null;
        for (const c of cells) {
          if (c.y < first || c.y > last) continue;
          if (span && span.y === c.y && span.x + span.width === c.x) span.width += c.width;
          else { span = { x: c.x, y: c.y, width: c.width, kind: match.kind }; spans.push(span); }
        }
        if (spans.length >= 400) break;
      }
      if (spans.length >= 400) break;
    }

    // Rebuild only the rows whose highlights changed. Any added or removed decoration makes xterm
    // repaint the whole screen (~70 ms with a screen of highlighted output), so the line being
    // typed on keeps what it has until the cursor leaves it (Enter): no repaint per keystroke.
    const byRow = new Map();
    for (const span of spans) { if (!byRow.has(span.y)) byRow.set(span.y, []); byRow.get(span.y).push(span); }
    const cursorRow = buffer.baseY + buffer.cursorY;
    const valid = row => !row.marker.isDisposed && row.marker.line === row.y;
    for (const [y, row] of this.rows) {
      if (y === cursorRow && valid(row)) continue;
      if (!byRow.has(y) || !valid(row)) { dropRow(row); this.rows.delete(y); }
    }
    for (const [y, list] of byRow) {
      const signature = JSON.stringify(list);
      const kept = this.rows.get(y);
      if (kept?.signature === signature || (y === cursorRow && kept)) continue;
      if (kept) { dropRow(kept); this.rows.delete(y); }
      const marker = term.registerMarker(y - buffer.baseY - buffer.cursorY);
      if (!marker) continue;
      const decorations = [];
      for (const span of list) {
        const decoration = term.registerDecoration({ marker, x: span.x, width: span.width, foregroundColor: this.colors[span.kind], layer: 'bottom' });
        if (!decoration) continue;
        // The colour comes from foregroundColor (drawn with the row); the overlay element xterm keeps
        // for each decoration is empty. Tag it once so CSS takes it out of layout: xterm rewrites
        // every overlay's position on each repaint, and laying out hundreds of them per key made
        // typing stutter. Only the first call writes; later ones only read a property.
        decoration.onRender(el => { if (!el.opsynHighlight) { el.opsynHighlight = true; el.classList.add('opsyn-hl'); } });
        decorations.push(decoration);
      }
      this.rows.set(y, { y, signature, marker, decorations });
    }
  }

  dispose() {
    this.disposed = true;
    clearTimeout(this.timer);
    for (const l of this.listeners) l.dispose();
    this.clear();
  }
}

function dropRow(row) {
  for (const d of row.decorations) d.dispose();
  row.marker.dispose();
}

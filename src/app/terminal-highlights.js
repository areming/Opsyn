// Draws the highlights (highlight-rules.mjs) over an xterm buffer using decorations.
// - A line is colored in the same task that parsed or scrolled it, before xterm paints the frame:
//   text never shows plain first and colored later (that is what flickering was).
// - That holds for scrolling back too, so only a few rows off the screen are kept.
// - Text the server colored itself is never touched, nor what the assistant prints (quiet()).
import { matchHighlights } from './highlight-rules.mjs';

const KINDS = ['prompt', 'error', 'warning'];
const KEEP = 60;   // highlighted rows kept beyond the screen's own; more made long scrolling output stutter
function palette() {
  const style = getComputedStyle(document.documentElement);
  return Object.fromEntries(KINDS.map(kind => [kind, style.getPropertyValue('--hl-' + kind).trim()]));
}

export class SemanticHighlights {
  constructor(term, enabled = true) {
    this.term = term;
    this.enabled = enabled;
    this.rows = [];             // { signature, marker, decorations }, oldest first
    this.matches = new Map();   // line text -> matches, for the lines of the last pass
    this.quietRanges = [];      // { from, to }: markers of the first row and the row after the last; to null = still going on
    this.colors = palette();
    const update = () => this.render(), restart = () => { this.clear(); this.render(); };
    this.listeners = [
      term.onWriteParsed(update),
      term.onScroll(update),
      term.onResize(restart),
      term.buffer.onBufferChange(restart),
    ];
    this.render();
  }

  setEnabled(enabled) { this.enabled = enabled; this.clear(); this.render(); }
  refreshColors() { this.colors = palette(); this.clear(); this.render(); }

  clear() {
    for (const row of this.rows) dropRow(row);
    this.rows = [];
  }

  // From here on (true) the assistant writes: it has colors of its own. false: the shell is back.
  // Queued behind what was already written, so it takes effect at the right row.
  quiet(on) {
    this.term.write('', () => {
      if (this.disposed) return;
      const open = this.quietRanges.at(-1)?.to === null ? this.quietRanges.at(-1) : null;
      if (on === !!open) return;
      const marker = this.term.registerMarker(this.term.buffer.active.cursorX ? 1 : 0) || null;
      if (on) this.quietRanges.push({ from: marker, to: null });
      else open.to = marker;
    });
  }

  isQuiet(y) {
    return this.quietRanges.some(({ from, to }) => (!from || from.isDisposed || y >= from.line) && (to === null || y < to.line));
  }

  render() {
    const term = this.term, buffer = term.buffer.active;
    if (this.disposed) return;
    if (!this.enabled || buffer.type !== 'normal') { if (this.rows.length) this.clear(); return; }
    // Scrolled out of the buffer altogether (their markers are gone).
    this.quietRanges = this.quietRanges.filter(r => r.to === null || !r.to.isDisposed);
    const first = buffer.viewportY, last = Math.min(buffer.length - 1, first + term.rows - 1);
    // The viewport plus up to eight wrapped rows on either side, as logical lines.
    let start = first, end = last;
    while (start > 0 && start > first - 8 && buffer.getLine(start)?.isWrapped) start--;
    while (end + 1 < buffer.length && end < last + 8 && buffer.getLine(end + 1)?.isWrapped) end++;

    const wanted = new Map();   // y -> spans
    const matches = new Map();
    for (let y = start; y <= end;) {
      const top = y;
      let text = '';
      do text += buffer.getLine(y++)?.translateToString(false, 0, term.cols) ?? ''; while (y <= end && buffer.getLine(y)?.isWrapped);
      text = text.trimEnd();
      if (!text || buffer.getLine(top)?.isWrapped || buffer.getLine(y)?.isWrapped || this.isQuiet(top)) continue;   // cut off at the edge: not read in full
      const found = this.matches.get(text) || matchHighlights(text);
      matches.set(text, found);
      if (found.length) this.place(buffer, top, y - 1, found, wanted);
    }
    this.matches = matches;

    // Only rows that changed are touched: adding or removing a decoration repaints the screen.
    const have = new Map();
    this.rows = this.rows.filter(row => {
      const y = row.marker.isDisposed ? -1 : row.marker.line;
      const onScreen = y >= first && y <= last;
      if (y >= 0 && !have.has(y) && (!onScreen || row.signature === JSON.stringify(wanted.get(y)))) { have.set(y, row); return true; }
      dropRow(row);
      return false;
    });
    for (const [y, spans] of wanted) {
      if (y < first || y > last || have.has(y)) continue;
      const marker = term.registerMarker(y - buffer.baseY - buffer.cursorY);
      if (!marker) continue;
      const decorations = [];
      for (const span of spans) {
        const decoration = term.registerDecoration({ marker, x: span.x, width: span.width, foregroundColor: this.colors[span.kind], layer: 'bottom' });
        if (!decoration) continue;
        // The color is drawn with the row; the overlay element xterm keeps for each decoration is
        // empty. Tag it once so CSS takes it out of layout (laying them out made typing stutter).
        decoration.onRender(el => { if (!el.opsynHighlight) { el.opsynHighlight = true; el.classList.add('opsyn-hl'); } });
        decorations.push(decoration);
      }
      this.rows.push({ signature: JSON.stringify(spans), marker, decorations });
    }
    for (let i = 0; this.rows.length > KEEP && i < this.rows.length;) {
      const y = this.rows[i].marker.line;
      if (y >= first && y <= last) i++; else dropRow(this.rows.splice(i, 1)[0]);
    }
  }

  // The cells of each match on the rows top…bottom (one logical line), added to wanted.
  place(buffer, top, bottom, found, wanted) {
    const cells = [];
    let offset = 0, serverColors = false;
    for (let y = top; y <= bottom; y++) {
      const line = buffer.getLine(y);
      for (let x = 0; x < Math.min(line.length, this.term.cols); x++) {
        const cell = line.getCell(x, this.cell);
        this.cell ??= cell;   // one reusable cell object instead of one per character
        const width = cell.getWidth();
        if (!width) continue;
        const start = offset;
        offset += (cell.getChars() || ' ').length;
        const plain = !!cell.isFgDefault() && !!cell.isBgDefault() && !cell.isInverse() && !cell.isInvisible();
        if (!plain) serverColors = true;
        cells.push({ start, end: offset, x, y, width, plain });
      }
    }
    for (const match of found) {
      const own = cells.filter(c => c.end > match.start && c.start < match.end);
      // A line the server colors is the server's. (The prompt: only its own part, the command after
      // it may be colored by the shell while it is typed.)
      if (match.kind === 'prompt' ? own.some(c => !c.plain) : serverColors) continue;
      let span = null;
      for (const c of own) {
        if (span && span.y === c.y) { span.width = c.x + c.width - span.x; continue; }
        span = { y: c.y, x: c.x, width: c.width, kind: match.kind };
        if (!wanted.has(c.y)) wanted.set(c.y, []);
        wanted.get(c.y).push(span);
      }
    }
    for (let y = top; y <= bottom; y++) for (const span of wanted.get(y) || []) delete span.y;   // rows move up as old output is dropped
  }

  dispose() {
    this.disposed = true;
    for (const l of this.listeners) l.dispose();
    this.clear();
  }
}

function dropRow(row) {
  for (const d of row.decorations) d.dispose();
  row.marker.dispose();
}

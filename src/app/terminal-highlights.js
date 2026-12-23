// Colors parts of a line (highlight-rules.mjs) by setting the color of the cells themselves, the way
// the server's own colors are stored. Nothing is laid over the text, so scrolling costs nothing
// extra and a line keeps its colors for as long as it is in the scrollback.
// - Done in the same task that parsed or scrolled the line, before xterm paints the frame: text
//   never shows plain first and colored later.
// - Colors are the theme's 16, by number: a new theme recolors what is already on the screen.
// - Text the server colored itself is never touched, nor what the assistant prints (quiet()).
// xterm has no public way to set a cell's color: this uses its internal buffer (version pinned in
// package.json; scripts/shell-smoke.cjs watches the result in every frame).
import { matchHighlights } from './highlight-rules.mjs';

// Ours are written as "palette of 256, entry 0–15", which shows the same color as the plain 16 that
// servers send (ESC[31m): that is how our own cells are told from the server's.
const OURS = 0x2000000, MODE = 0x3000000, COLOR = 0x3ffffff;
const ENTRY = { prompt: 2, root: 1, cwd: 4, network: 4, success: 2, info: 6, error: 1, warning: 3, dim: 8,
  command: 14, option: 13, string: 10, variable: 5, operator: 5, key: 12, path: 6, amount: 13, constant: 5, heading: 12 };
const PROMPT = new Set(['prompt', 'root', 'cwd']);
const ours = fg => (fg & MODE) === OURS && (fg & 0xffffff) < 16;

export class SemanticHighlights {
  constructor(term, enabled = true) {
    this.term = term;
    this.enabled = enabled;
    this.matches = new Map();   // line text -> matches, for the lines of the last pass
    this.quietRanges = [];      // { from, to }: markers of the first row and the row after the last; to null = still going on
    // Once for everything a write or a wheel turn did: xterm reports each scrolled line on its own, and
    // a pass over the screen for each would cost more than showing it. A microtask still comes before
    // the frame is painted.
    let waiting = false;
    const update = () => { if (!waiting) { waiting = true; queueMicrotask(() => { waiting = false; this.render(); }); } };
    this.listeners = [term.onWriteParsed(update), term.onScroll(update), term.onResize(update), term.buffer.onBufferChange(update)];
    this.render();
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    if (enabled) return this.render();
    const lines = this.term._core.buffers.normal.lines;
    for (let y = 0; y < lines.length; y++) this.paint(lines.get(y), []);
    this.term.refresh(0, this.term.rows - 1);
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
    if (this.disposed || !this.enabled || buffer.type !== 'normal') return;
    // Scrolled out of the buffer altogether (their markers are gone).
    this.quietRanges = this.quietRanges.filter(r => r.to === null || !r.to.isDisposed);
    const lines = term._core.buffer.lines;
    const first = buffer.viewportY, last = Math.min(lines.length - 1, first + term.rows - 1);
    // The viewport plus up to eight wrapped rows on either side, as logical lines.
    let start = first, end = last;
    while (start > 0 && start > first - 8 && lines.get(start)?.isWrapped) start--;
    while (end + 1 < lines.length && end < last + 8 && lines.get(end + 1)?.isWrapped) end++;
    const matches = new Map();
    for (let y = start; y <= end;) {
      const top = y;
      let text = '';
      do text += lines.get(y++).translateToString(false, 0, term.cols); while (y <= end && lines.get(y)?.isWrapped);
      text = text.trimEnd();
      if (!text || lines.get(top).isWrapped || lines.get(y)?.isWrapped || this.isQuiet(top)) continue;   // cut off at the edge: not read in full
      const found = this.matches.get(text) || matchHighlights(text);
      matches.set(text, found);
      this.color(lines, top, y - 1, found);
    }
    this.matches = matches;
  }

  // One logical line, the rows top…bottom.
  color(lines, top, bottom, found) {
    const cols = this.term.cols, wanted = [];   // per row: cell -> entry
    let serverColors = false;
    if (found.length) {
      const cells = [];
      let offset = 0;
      for (let y = top; y <= bottom; y++) {
        const line = lines.get(y);
        for (let x = 0; x < Math.min(line.length, cols); x++) {
          const width = line.getWidth(x);
          if (!width) continue;
          const start = offset, fg = line.getFg(x);
          offset += line.getString(x).length || 1;
          // default colors, not inverse, not hidden
          const plain = (!(fg & MODE) || ours(fg)) && !(line.getBg(x) & MODE) && !(fg & 0x4000000) && !(fg & 0x40000000);
          if (!plain) serverColors = true;
          cells.push({ start, end: offset, x, y, plain });
        }
      }
      // A line the server colors is the server's. On a prompt line, only what it colored: the shell
      // may color the command while it is typed, or show a gray suggestion behind it.
      const typed = found.some(m => PROMPT.has(m.kind));
      if (typed || !serverColors) {
        let at = 0;   // both in order: one walk
        for (const match of found) {
          while (at < cells.length && cells[at].end <= match.start) at++;
          const from = at;
          while (at < cells.length && cells[at].start < match.end) at++;
          if (PROMPT.has(match.kind) && cells.slice(from, at).some(c => !c.plain)) continue;
          for (let i = from; i < at; i++) if (cells[i].plain) (wanted[cells[i].y - top] ||= [])[cells[i].x] = ENTRY[match.kind];
        }
      }
    }
    for (let y = top; y <= bottom; y++) {
      if (!this.paint(lines.get(y), wanted[y - top] || [])) continue;
      const row = y - this.term.buffer.active.viewportY;
      if (row >= 0 && row < this.term.rows) this.term.refresh(row, row);
    }
  }

  // Sets the wanted colors on a row and takes away ours that are no longer wanted. → changed
  paint(line, wanted) {
    let changed = false;
    for (let x = 0; x < line.length; x++) {
      const fg = line.getFg(x), entry = wanted[x];
      if (entry === undefined ? !ours(fg) : fg !== undefined && (fg & COLOR) === (OURS | entry)) continue;
      const cell = line.loadCell(x, this.cell ||= this.term._core.buffer.getNullCell().clone());
      cell.fg = (fg & ~COLOR) | (entry === undefined ? 0 : OURS | entry);
      line.setCell(x, cell);
      changed = true;
    }
    return changed;
  }

  dispose() {
    this.disposed = true;
    for (const l of this.listeners) l.dispose();
  }
}

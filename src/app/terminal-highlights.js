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
const ENTRY = { prompt: 2, root: 1, cwd: 4, network: 4, success: 2, info: 6, error: 1, warning: 3, dim: 8 };
const ours = fg => (fg & MODE) === OURS && (fg & 0xffffff) < 16;

export class SemanticHighlights {
  constructor(term, enabled = true) {
    this.term = term;
    this.enabled = enabled;
    this.matches = new Map();   // line text -> matches, for the lines of the last pass
    this.quietRanges = [];      // { from, to }: markers of the first row and the row after the last; to null = still going on
    const update = () => this.render();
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
      for (const match of found) {
        const own = cells.filter(c => c.end > match.start && c.start < match.end);
        // A line the server colors is the server's. (The prompt: only its own part, the command
        // after it may be colored by the shell while it is typed.)
        const isPrompt = match.kind === 'prompt' || match.kind === 'root' || match.kind === 'cwd';
        if (isPrompt ? own.some(c => !c.plain) : serverColors) continue;
        for (const c of own) (wanted[c.y - top] ||= [])[c.x] = ENTRY[match.kind];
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

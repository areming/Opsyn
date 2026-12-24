// Terminal output on its way into xterm, telling the main process how much has been shown so that the
// server can be made to wait (src/ssh.cjs). Everything received is reported, also what no terminal shows:
// output not reported would hold up the program on the server for good.
const REPORT = 64 * 1024;   // bytes between reports; what is not reported yet stays far below what makes a server wait

// xterm parses on a timer, and Chromium slows the timers of a hidden window down to one a second or less: a
// long job would crawl while Opsyn is in the tray. Nobody is watching then, so it is parsed at once.
function parseNow(term) {
  const queue = term._core?._writeBuffer;
  const left = () => (queue?._innerWrite ? queue._writeBuffer.length - queue._bufferOffset : 0);
  for (let before = left(); before > 0;) {
    queue._innerWrite();
    const now = left();
    if (now >= before) return;
    before = now;
  }
}

export function outputFlow(report, hidden = () => document.hidden) {
  const shown = new Map();   // connection id -> bytes shown and not reported yet
  const done = (id, bytes) => {
    const total = (shown.get(id) || 0) + bytes;
    if (total >= REPORT) report(id, total);
    shown.set(id, total >= REPORT ? 0 : total);
  };
  return {
    write(term, id, bytes) {
      term.write(bytes, () => done(id, bytes.length));
      if (hidden()) parseNow(term);
    },
    // Not for a terminal: its tab is closed, or the assistant keeps it for later.
    skip: done,
    forget: id => { shown.delete(id); },
  };
}

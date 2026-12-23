// Partial files that could not be taken back.
//
// A file travels under a name of its own (name.opsyn-xxxxxxxx.part) and is renamed when complete; a
// transfer that fails removes it. It cannot when the connection itself is gone, or when Opsyn was closed
// or killed: the part would then stay for good, on the server or in the download folder. So each one is
// noted while it is being written, and what is still noted when that side is next at hand is removed:
// a server when a transfer or the Files page connects to it, this computer when Opsyn starts.
const fs = require('node:fs');
const { readJson, writeJson } = require('./json-file.cjs');

const OURS = /\.opsyn-[0-9a-f]{8}\.part$/;   // nothing else is ever removed
const HERE = '';                             // the place that is this computer; others are host ids
const SAVE_MS = 1000, MOST = 1000;

class Partials {
  constructor(file) {
    this.file = file;
    this.left = new Map();   // `${place}\n${path}` -> { place, path }
    this.busy = new Set();   // keys being written now, by this Opsyn
    this.timer = null;
    this.load();
  }
  // Again when another Opsyn wrote it until now (the terminal edition).
  load() {
    for (const { place, path } of readJson(this.file, []).filter(e => typeof e?.place === 'string' && OURS.test(e.path))) this.left.set(place + '\n' + path, { place, path });
  }

  // What transferTree calls (onPartial) for files written to a place. `end` when the transfer is over:
  // what it could not remove is left for the next connection.
  track(place) {
    const mine = new Set();
    return {
      onPartial: (target, there) => {
        const key = place + '\n' + target;
        if (there) { this.left.set(key, { place, path: target }); this.busy.add(key); mine.add(key); }
        else { this.left.delete(key); this.busy.delete(key); mine.delete(key); }
        this.timer ||= setTimeout(() => this.flush(), SAVE_MS);
        this.timer.unref?.();
      },
      end: () => { for (const key of mine) this.busy.delete(key); this.flush(); },
    };
  }

  // Remove what is left on a server, over a connection that is there anyway. One that is gone already,
  // or that the server will not let us remove, is forgotten; when the connection goes, the rest waits.
  async sweep(place, unlink) {
    for (const [key, entry] of [...this.left]) {
      if (entry.place !== place || this.busy.has(key)) continue;
      try { await unlink(entry.path); }
      catch (error) { if (error.lost) return; }
      this.left.delete(key);
      this.flush();
    }
  }
  sweepHere() { return this.sweep(HERE, path => fs.promises.unlink(path)); }

  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    const now = JSON.stringify([...this.left.values()].slice(-MOST));
    if (now === this.saved || (now === '[]' && !fs.existsSync(this.file))) return;
    writeJson(this.file, JSON.parse(now));
    this.saved = now;
  }
}

module.exports = { Partials, HERE };

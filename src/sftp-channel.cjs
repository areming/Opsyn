// An SFTP channel that always answers.
//
// When a channel goes (the network drops, the server ends it), ssh2 answers the requests that were
// waiting, with an error, and drops every later one without a word. What follows a lost connection is
// exactly such a request: remove the partial file, close the handle, the stream's next chunk. Whoever
// waited for it waited for ever, so an upload never ended. Here a request on a channel that is gone
// fails at once. (ssh2's own file streams go through the same methods.)
const { tr } = require('./i18n.cjs');

// Not requests; and exists(), which answers without an error argument (not used here).
const OTHERS = new Set(['constructor', 'push', 'end', 'destroy', '_init', 'createReadStream', 'createWriteStream', 'handle', 'status', 'data', 'name', 'attrs', 'exists']);
const UNANSWERED = 'No response from server';   // ssh2's words for a request that was waiting
const lost = () => Object.assign(new Error(tr('连接已断开')), { lost: true });
const gone = sftp => sftp.incoming.state !== 'open' || sftp.outgoing.state !== 'open';

function alwaysAnswers(sftp) {
  const own = Object.getPrototypeOf(sftp);
  for (const name of Object.getOwnPropertyNames(own)) {
    if (OTHERS.has(name) || typeof own[name] !== 'function') continue;
    sftp[name] = function request(...args) {
      const at = args.findLastIndex(arg => typeof arg === 'function'), answer = args[at];
      if (at < 0) return own[name].apply(this, args);
      if (gone(this)) { process.nextTick(answer, lost()); return true; }
      args[at] = (error, ...rest) => answer(error?.message === UNANSWERED ? lost() : error, ...rest);
      return own[name].apply(this, args);
    };
  }
  return sftp;
}

module.exports = { alwaysAnswers };

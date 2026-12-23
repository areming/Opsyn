// Finding text and lines in the editor. Pure, so it can be tested alone.
// Lines are counted as the text field has them: \n only.
export const lineAt = (text, offset) => { let line = 1; for (let i = text.indexOf('\n'); i >= 0 && i < offset; i = text.indexOf('\n', i + 1)) line++; return line; };
export const lineStart = (text, line) => { let at = 0; for (let n = 1; n < line; n++) { const next = text.indexOf('\n', at); if (next < 0) break; at = next + 1; } return at; };

// Every place `query` stands, in any case. Lower-casing must not shift places (İ becomes two letters),
// so a text it changes the length of is searched as written.
export function findAll(text, query, limit = 10000) {
  if (!query) return [];
  const low = text.toLowerCase(), q = query.toLowerCase(), same = low.length === text.length && q.length === query.length;
  const [hay, needle] = same ? [low, q] : [text, query], found = [];
  for (let at = hay.indexOf(needle); at >= 0 && found.length < limit; at = hay.indexOf(needle, at + needle.length)) found.push(at);
  return found;
}
// The match to go to from `from`: forwards the first at or after it, backwards the last before it, round the end.
export function matchFrom(found, from, back = false) {
  if (!found.length) return -1;
  const next = found.findIndex(at => at >= from);
  if (back) return next < 0 ? found.length - 1 : (next - 1 + found.length) % found.length;
  return next < 0 ? 0 : next;
}

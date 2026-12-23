// How the files page orders and labels a folder. Pure, so it can be tested alone.
export const SORTS = ['name', 'size', 'modified'];
export const sortOf = value => ({ by: SORTS.includes(value?.by) ? value.by : 'name', down: value?.down === true });
const names = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });   // log2 before log10

// Folders stay on top. By size they keep their names' order: a folder's own size says nothing.
export function sortFiles(files, sort) {
  const { by, down } = sortOf(sort), turn = down ? -1 : 1;
  const byName = (a, b) => names.compare(a.name, b.name) || (a.name < b.name ? -1 : 1);
  return [...files].sort((a, b) => {
    if (a.directory !== b.directory) return a.directory ? -1 : 1;
    if (by === 'name') return byName(a, b) * turn;
    if (by === 'size' && a.directory) return byName(a, b);
    return ((a[by] || 0) - (b[by] || 0)) * turn || byName(a, b);
  });
}
// The next order when a column is chosen: the same one turns round; sizes and times start with the largest.
export const nextSort = (sort, by) => { const now = sortOf(sort); return now.by === by ? { by, down: !now.down } : { by, down: by !== 'name' }; };

// Permissions: '755' (or '4755'), and as ls writes them.
export const octal = mode => (mode & 0o7777).toString(8).padStart(3, '0');
export const letters = mode => [6, 3, 0].map(shift => ['r', 'w', 'x'].map((c, i) => (mode >> shift & (4 >> i) ? c : '-')).join('')).join('');

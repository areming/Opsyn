// Shortcut keys: Ctrl on Windows and Linux, ⌘ on macOS, where Ctrl combinations belong to the shell.
export const MAC = /Mac/.test(globalThis.navigator?.platform || '');

// The app's own modifier is down, alone.
export const mod = (event, mac = MAC) => !event.altKey && (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey);

// How a shortcut is written here: 'Ctrl K' → '⌘ K'. On macOS copy and paste need no Shift in the terminal.
// Nor does a new tab; switching tabs is Ctrl Tab there too.
export const keyLabel = (keys, mac = MAC) => (mac && !/Tab$/.test(keys) ? keys.replace(/^Ctrl Shift (?=[CVT]$)/, '⌘ ').replace(/^Ctrl([ +])/, '⌘$1') : keys);

// The terminal page's tabs: 'new', 'close', 'next', 'previous', or '' for any other key. None of these
// means anything to a shell (Ctrl T and Ctrl W do). ⌘W closes the window on macOS (app-menu.cjs).
export function tabKey(event, { mac = MAC } = {}) {
  const key = event.key.toLowerCase();
  if (key === 'tab' && event.ctrlKey && !event.altKey && !event.metaKey) return event.shiftKey ? 'previous' : 'next';
  if (!mod(event, mac)) return '';
  if (key === 't' && event.shiftKey === !mac) return 'new';
  return key === 'w' && event.shiftKey ? 'close' : '';
}

// What a key press means in the terminal, or '' when it goes to the shell.
export function terminalKey(event, { mac = MAC, selected = false } = {}) {
  const key = event.key.toLowerCase();
  if (mac) return mod(event, true) && !event.shiftKey && key === 'f' ? 'find' : '';   // ⌘C and ⌘V come through the Edit menu
  if (!event.ctrlKey) return '';
  if (event.shiftKey && key === 'c') return 'copy';
  if (!event.altKey && key === 'v') return 'paste';
  if (!event.shiftKey && !event.altKey && key === 'c' && selected) return 'copy-clear';   // like Windows Terminal
  if (!event.shiftKey && key === 'f') return 'find';
  return '';
}

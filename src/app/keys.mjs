// Shortcut keys: Ctrl on Windows and Linux, ⌘ on macOS, where Ctrl combinations belong to the shell.
export const MAC = /Mac/.test(globalThis.navigator?.platform || '');

// The app's own modifier is down, alone.
export const mod = (event, mac = MAC) => !event.altKey && (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey);

// How a shortcut is written here: 'Ctrl K' → '⌘ K'. On macOS copy and paste need no Shift in the terminal.
export const keyLabel = (keys, mac = MAC) => (mac ? keys.replace(/^Ctrl Shift (?=[CV]$)/, '⌘ ').replace(/^Ctrl([ +])/, '⌘$1') : keys);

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

// Opening a terminal again by itself after the connection was lost. Pure, so it can be tested alone.
// A few tries, each later than the last (about a minute and a half: a restart, a computer waking up,
// a network that comes back), then it waits for the person.
const WAITS = [2, 5, 10, 20, 30, 30];   // seconds before each try
const STEADY = 60000;                   // connected this long, the next loss starts counting anew
export const TRIES = WAITS.length;
export const waitBefore = tried => WAITS[tried] ?? null;
export const triesAfter = (tried, connectedFor) => (connectedFor >= STEADY ? 0 : tried);

// What a full-screen program (vim, htop) had switched on in the terminal and can no longer switch off:
// the mouse, marked pastes, application keys, a hidden cursor. Left on, moving the mouse would type
// into the new shell. The other screen is left only when shown: leaving it moves the cursor.
export const leftOver = alternate => (alternate ? '\x1b[?1049l' : '') + '\x1b[?9l\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1004l\x1b[?1006l\x1b[?2004l\x1b[?1l\x1b>\x1b[?25h\x1b[0m';

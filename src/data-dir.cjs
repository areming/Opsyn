// Where Opsyn keeps its data: <appData>/Opsyn.
// Earlier names: Termlo (2.0.2 – 3.1.x) and Termus (up to 2.0.1). On first launch the newest
// earlier folder is renamed in one step, so hosts, tasks and Electron's "Local State" (which holds
// the key that decrypts saved passwords) move together. If the rename fails (for example a file is
// locked), the old folder keeps being used and the move is tried again on the next launch.
const fs = require('node:fs');
const path = require('node:path');

const NAME = 'Opsyn';
const LEGACY = ['Termlo', 'Termus'];   // newest first

function resolveDataDir(appData, { rename = fs.renameSync } = {}) {
  const current = path.join(appData, NAME);
  if (fs.existsSync(current)) return { directory: current, moved: false };
  const legacy = LEGACY.map(name => path.join(appData, name)).find(dir => fs.existsSync(dir));
  if (!legacy) return { directory: current, moved: false };
  try {
    rename(legacy, current);
    return { directory: current, moved: true };
  } catch (error) {
    return { directory: legacy, moved: false, error: error.message };
  }
}

module.exports = { resolveDataDir, NAME, LEGACY };

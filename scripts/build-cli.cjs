// Builds the terminal edition (cli/) into one file, release/cli/opsyn.cjs (node 20+), and with
// --sea also into a single Linux executable that needs no Node: release/cli/opsyn.
//
//   node scripts/build-cli.cjs              bundle only
//   node scripts/build-cli.cjs --sea NODE   also inject the bundle into NODE (a Linux x64 node binary
//                                          of the same version as the node running this script) and
//                                          pack the release assets cli/install.sh downloads:
//                                          release/cli/opsyn-linux-x64.gz + .sha256
//
// The desktop's terminal assistant (src/app/terminal-ask.js) is built in as is; its one browser
// import (./ui.js, which reaches window.opsyn) is replaced by cli/app-shim.mjs.
const esbuild = require('esbuild');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const zlib = require('node:zlib');
const { createHash } = require('node:crypto');

const root = path.join(__dirname, '..');
const out = path.join(root, 'release', 'cli');

const shimUi = {
  name: 'opsyn-cli-ui',
  setup(build) {
    build.onResolve({ filter: /^\.\/ui\.js$/ }, args => (
      args.importer.endsWith(path.join('src', 'app', 'terminal-ask.js')) ? { path: path.join(root, 'cli', 'app-shim.mjs') } : undefined
    ));
  },
};

async function bundle() {
  fs.mkdirSync(out, { recursive: true });
  const file = path.join(out, 'opsyn.cjs');
  await esbuild.build({
    entryPoints: [path.join(root, 'cli', 'bin.cjs')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    outfile: file,
    // ssh2's optional native speed-ups; it falls back to plain JavaScript without them.
    external: ['cpu-features', '*.node'],
    plugins: [shimUi],
    legalComments: 'none',
    logLevel: 'warning',
  });
  return file;
}

// Node single executable application: the bundle as a blob inside a copy of the node binary.
function sea(bundleFile, nodeBinary) {
  const config = path.join(out, 'sea-config.json');
  const blob = path.join(out, 'opsyn.blob');
  fs.writeFileSync(config, JSON.stringify({ main: bundleFile, output: blob, disableExperimentalSEAWarning: true, useCodeCache: false }));
  execFileSync(process.execPath, ['--experimental-sea-config', config], { stdio: 'inherit' });
  const target = path.join(out, 'opsyn');
  fs.copyFileSync(nodeBinary, target);
  fs.chmodSync(target, 0o755);
  execFileSync(process.execPath, [require.resolve('postject/dist/cli.js'), target, 'NODE_SEA_BLOB', blob, '--sentinel-fuse', 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2'], { stdio: 'inherit' });
  fs.rmSync(config); fs.rmSync(blob);
  return target;
}

// The release assets cli/install.sh downloads: opsyn-linux-x64.gz and its .sha256 ("<hash>  <name>").
function releaseAssets(executable) {
  const name = 'opsyn-linux-x64.gz';
  const packed = path.join(out, name);
  fs.writeFileSync(packed, zlib.gzipSync(fs.readFileSync(executable), { level: 9 }));
  const hash = createHash('sha256').update(fs.readFileSync(packed)).digest('hex');
  fs.writeFileSync(packed + '.sha256', `${hash}  ${name}\n`);
  return packed;
}

if (require.main === module) (async () => {
  const file = await bundle();
  console.log('bundle:', path.relative(root, file), Math.round(fs.statSync(file).size / 1024) + ' KB');
  const at = process.argv.indexOf('--sea');
  if (at >= 0) {
    const executable = sea(file, process.argv[at + 1]);
    const packed = releaseAssets(executable);
    console.log('executable:', path.relative(root, executable));
    console.log('release:', path.relative(root, packed), Math.round(fs.statSync(packed).size / 1048576) + ' MB', '(+ .sha256)');
  }
})().catch(error => { console.error(error.message || error); process.exitCode = 1; });

module.exports = { bundle, sea, releaseAssets };

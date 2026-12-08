// Stands in for src/app/ui.js when the desktop's terminal assistant (src/app/terminal-ask.js) is built
// into the terminal edition (scripts/build-cli.cjs): ui.js reaches the main process through
// window.opsyn; here the same calls go straight to the kernel (cli/assistant.cjs sets the object).
export const api = new Proxy({}, { get: (_target, name) => globalThis.__opsynApi[name] });

// Getting hosts ready for a conversation that opsyn opens itself (助手): host keys from known_hosts,
// keys first, a password when there is no key. Three things can be missing, each settled once:
//   first connection   OpenSSH itself shows the fingerprint and asks (opsyn never vouches for a key);
//                      a "yes" is recorded in known_hosts by ssh, where opsyn then finds it
//   no key accepted    the password, typed here, tried at once and kept in memory until opsyn ends
//   next time          optionally this machine's public key is installed, as ssh-copy-id does
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { SSHSession } = require('../src/ssh.cjs');
const knownHosts = require('./known-hosts.cjs');
const prompt = require('./prompt.cjs');
const { codes, style } = require('./style.cjs');
const { t } = require('./i18n.cjs');

const TIMEOUT_MS = 15000;
const FRESH_MS = 5 * 60000;   // a host found ready is not tried again within this time
const at = host => `${host.username ? host.username + '@' : ''}${host.address}`;

// The public key to install: the host's own IdentityFile's, else the first default one.
const KEYS = ['id_ed25519', 'id_ecdsa', 'id_rsa'];
async function publicKey(home, host, run = execFile) {
  const files = [...(host.keyPath ? [host.keyPath] : []), ...KEYS.map(name => path.join(home, '.ssh', name))];
  const read = file => { try { return fs.readFileSync(file + '.pub', 'utf8').trim().split('\n')[0]; } catch { return ''; } };
  for (const file of files) if (read(file)) return read(file);
  const file = path.join(home, '.ssh', KEYS[0]);
  if (fs.existsSync(file)) throw new Error(t('{0} 没有对应的 .pub 文件，无法安装公钥。', file));
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  await new Promise((resolve, reject) => run('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', file], error => error ? reject(error) : resolve()));
  return read(file);
}
// One line added to authorized_keys unless it is there (a file without a final newline gets one first).
const quote = text => `'${text.replace(/'/g, `'\\''`)}'`;
const installCommand = key => `cd && umask 077 && mkdir -p .ssh && f=.ssh/authorized_keys && { grep -qxF ${quote(key)} $f 2>/dev/null || { [ -s $f ] && [ -n "$(tail -c1 $f)" ] && echo >> $f; printf '%s\\n' ${quote(key)} >> $f; }; } && { command -v restorecon >/dev/null && restorecon -F .ssh $f; true; }`;

function createSignin({ hosts, verify, known = host => knownHosts.known(host), timeout = TIMEOUT_MS }) {
  const states = new Map();      // host id -> { state: checking | ready | password | unknown | blocked, text }
  const passwords = new Map();   // host id -> password, in memory only
  const checking = new Map();    // host id -> the check under way (with the password already known)
  const asked = new Set();       // hosts already asked about installing the key
  const credentials = () => Object.fromEntries([...passwords].map(([id, password]) => [id, { password }]));

  // A connection of its own, closed by the caller.
  async function connect(host, password) {
    const ssh = new SSHSession();
    ssh.on('fault', () => {});
    let late = false;
    const timer = setTimeout(() => { late = true; ssh.close(); }, timeout);
    const given = { ...credentials(), [host.id]: password ? { password } : {} };
    try { await ssh.connectRoute(hosts.route(host.id), given, verify); return ssh; }
    catch (error) { ssh.close(); throw late ? new Error(t('{0}：连接超时', host.name)) : error; }
    finally { clearTimeout(timer); }
  }

  // Can opsyn sign in to host now? password: undefined = the one already given; '' = with keys only.
  function check(host, password) {
    if (password !== undefined) return look(host, password);
    if (!checking.has(host.id)) checking.set(host.id, look(host, passwords.get(host.id) || '').finally(() => checking.delete(host.id)));
    return checking.get(host.id);
  }
  async function look(host, password) {
    const set = (state, text = '') => { const value = { state, text, at: Date.now() }; states.set(host.id, value); return value; };
    if (host.local) return set('ready');
    set('checking');
    let route;
    try { route = hosts.route(host.id); } catch (error) { return set('blocked', error.message); }
    if (route.some(hop => !hop.local && !known(hop))) return set('unknown');
    try { (await connect(host, password)).close(); return set('ready'); }
    catch (error) {
      if (!error.denied) return set('blocked', error.message);
      if (error.hostId !== host.id) return set('blocked', t('跳板机 {0} 需要先配置密钥登录', hosts.get(error.hostId).name));
      return set('password');
    }
  }

  async function installKey(host) {
    const key = await publicKey(hosts.home, host);
    const ssh = await connect(host, passwords.get(host.id));
    try {
      const code = await new Promise((resolve, reject) => ssh.client.exec(installCommand(key), (error, stream) => {
        if (error) return reject(error);
        stream.on('close', resolve).resume();
        stream.stderr.resume();
      }));
      if (code !== 0) throw new Error(t('{0}：公钥没有写入（退出码 {1}）', host.name, code));
    } finally { ssh.close(); }
    const result = await check(host, '');
    if (result.state === 'ready') { passwords.delete(host.id); return true; }
    states.set(host.id, { state: 'ready', text: '', at: Date.now() });   // the password still works
    return false;
  }

  // Makes every host in list ready, asking in the panel for what is missing. False: given up (the
  // page says why). The kernel takes the passwords from credentials(). lenient: a host that cannot be
  // reached is only noted.
  async function prepare(ctx, panel, list, { lenient = false } = {}) {
    const stop = text => { panel.view.message = text ? { code: codes.warning, text } : null; return false; };
    panel.view.message = { code: codes.hint, text: t('正在检查登录…') };
    panel.draw();
    const fine = host => { const now = states.get(host.id); return now?.state === 'ready' && Date.now() - now.at < FRESH_MS; };
    await Promise.all(list.filter(host => !fine(host)).map(host => check(host)));
    panel.view.message = null;
    const typed = [];
    for (const host of list) {
      if (states.get(host.id).state === 'unknown') {
        await panel.ask(async () => {
          ctx.out(style.strong('  ' + t('首次连接 {0}（{1}）', host.name, at(host))) + '\r\n' + style.hint('  ' + t('由 ssh 显示服务器指纹。核对一致后输入 yes，记入 known_hosts。')) + '\r\n\r\n');
          // No sign-in here (none): only the host key, asked on the terminal by ssh.
          await ctx.terminal('ssh', ['-o', 'PreferredAuthentications=none', '-o', 'StrictHostKeyChecking=ask', '-o', 'ControlPath=none', '-o', `ConnectTimeout=${Math.round(timeout / 1000)}`,
            ...(hosts.configured().some(h => h.id === host.id) ? ['--', host.name] : ['-p', String(host.port || 22), '-l', host.username, '--', host.address]), 'true']);
        });
        if ((await check(host)).state === 'unknown') return stop(t('{0} 的指纹没有记录：未确认，或无法连接。', host.name));
      }
      for (let tries = 0; states.get(host.id).state === 'password'; tries++) {
        if (tries === 3) return stop(t('{0} 的密码三次都未通过。', host.name));
        const password = await panel.ask(() => {
          ctx.out(style.hint('  ' + (tries ? t('密码未通过，请重新输入。') : t('{0} 没有可用的密钥。密码只在本次运行中保留，不写入磁盘。', host.name))) + '\r\n\r\n');
          return prompt.input(ctx.keys, { label: t('{0} 的密码', at(host)), hint: t('↵ 连接 · Esc 取消'), secret: true });
        });
        if (!password) return stop('');
        panel.view.message = { code: codes.hint, text: t('正在连接 {0}…', host.name) };
        panel.draw();
        const tried = await check(host, password);
        panel.view.message = null;
        if (tried.state === 'ready') { passwords.set(host.id, password); typed.push(host); }
      }
      const now = states.get(host.id);
      if (now.state !== 'ready') {
        if (!lenient) return stop(now.text);
        panel.note(now.text);
      }
    }
    const fresh = typed.filter(host => !asked.has(host.id));
    if (fresh.length) {
      const choice = await panel.ask(() => prompt.choose(ctx.keys, {
        title: t('{0} 已连接。以后免密登录？', fresh.map(h => h.name).join(t('、'))),
        options: [
          { label: t('安装公钥（推荐）'), hint: t('把这台机器的公钥加入服务器的 authorized_keys，以后直接就绪') },
          { label: t('仅本次使用密码'), hint: t('不改动服务器') },
        ],
      }));
      for (const host of fresh) {
        asked.add(host.id);
        if (choice !== 0) continue;
        try { panel.note(await installKey(host) ? t('{0} 已安装公钥，以后免密登录', host.name) : t('{0} 已安装公钥，但私钥有口令，请先用 ssh-add 加入 ssh-agent', host.name)); }
        catch (error) { states.set(host.id, { state: 'ready', text: '', at: Date.now() }); panel.note(t('{0} 的公钥没有安装成功，本次使用密码：{1}', host.name, error.message)); }
      }
    }
    return true;
  }

  return { check, state: id => states.get(id) || null, prepare, credentials, installKey, passwords };
}

module.exports = { createSignin, installCommand, publicKey };

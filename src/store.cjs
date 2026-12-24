const { tr } = require('./i18n.cjs');
const atomicFile = require('./atomic-file.cjs');
const { readText } = require('./json-file.cjs');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { normalizeForwards } = require('./forwards.cjs');

function text(value, limit = 200) { return typeof value === 'string' ? value.trim().slice(0, limit) : ''; }
function normalizeHost(input) {
  if (!input || typeof input !== 'object') throw new Error(tr('主机信息无效'));
  const host = {
    name: text(input.name), address: text(input.address, 253),
    port: Number(input.port || 22), username: text(input.username),
    group: text(input.group) || '未分组', tags: text(input.tags),
    auth: ['key', 'agent'].includes(input.auth) ? input.auth : 'password',   // agent: the keys in this computer's ssh-agent
    keyPath: text(input.keyPath, 4096) || (input.needsKeyFile===true?'__OPSYN_KEY_REQUIRED__':''), ...(input.needsKeyFile===true&&!text(input.keyPath,4096)?{needsKeyFile:true}:{}), color: ['mint', 'blue', 'purple', 'amber'].includes(input.color) ? input.color : 'mint',
    jumpHostId: text(input.jumpHostId, 100),
    // How careful the assistant must be here (src/agent/risk.cjs): 标准 / 谨慎 / 严格.
    securityLevel: ['careful', 'strict'].includes(input.securityLevel) ? input.securityLevel : 'standard',
  };
  if (!host.name || !host.address || !host.username) throw new Error(tr('请填写名称、地址和用户名'));
  if (/[\s/\\\x00-\x1f]/.test(host.address)) throw new Error(tr('主机地址应为 IP 或域名，不包含协议和路径'));
  if (!Number.isInteger(host.port) || host.port < 1 || host.port > 65535) throw new Error(tr('端口范围为 1–65535'));
  if (host.auth === 'key' && !host.keyPath) throw new Error(tr('请选择私钥文件'));
  return host;
}

class Store {
  constructor(directory, vault) {
    fs.mkdirSync(directory, { recursive: true });
    this.file = path.join(directory, 'hosts.json');
    this.vault = vault;
    this.data = { version: 1, hosts: [], knownHosts: {} };
    // It holds the saved passwords and the confirmed fingerprints: never replaced by an empty list on the
    // quiet. The error's code says why it cannot be used, and start.cjs asks the person.
    let text;
    try { text = readText(this.file); } catch (error) { throw Object.assign(new Error(error.message), { code: 'UNREADABLE' }); }
    if (text === null) return;
    let data;
    try { data = JSON.parse(text); } catch {}
    if (data?.version !== 1 || !Array.isArray(data.hosts) || typeof data.knownHosts !== 'object' || !data.knownHosts) {
      throw Object.assign(new Error(tr('主机数据格式不正确，请先备份 hosts.json')), { code: 'DAMAGED' });
    }
    this.data = data;
  }
  commit(next) {
    atomicFile.writeSync(this.file, JSON.stringify(next, null, 2));
    this.data = next;
  }
  list() { return this.data.hosts.map(({ encryptedPassword, ...host }) => ({ ...host, hasPassword: !!encryptedPassword })); }
  get(id) {
    const host = this.data.hosts.find(h => h.id === id);
    if (!host) throw new Error(tr('主机不存在'));
    return host;
  }
  save(input) {
    const previous = input.id ? this.get(input.id) : null;
    const host = { ...normalizeHost(input), id: previous?.id || randomUUID() };
    // A saved credential is valid only for the same endpoint and user.
    const sameEndpoint = previous && ['address', 'port', 'username', 'auth'].every(k => previous[k] === host[k]);
    if(sameEndpoint&&previous.jumpHostId===host.jumpHostId){if(previous.operatingSystem)host.operatingSystem=previous.operatingSystem;if(previous.specifications)host.specifications=previous.specifications;if(previous.cloudIdentity)host.cloudIdentity=previous.cloudIdentity;}
    if(previous)host.color=previous.color;
    // Port forwards are edited on their own (saveForwards); a form that does not know of them keeps them.
    const forwards = 'forwards' in input ? normalizeForwards(input.forwards) : previous?.forwards || [];
    if (forwards.length) host.forwards = forwards;
    if (sameEndpoint && !input.clearPassword && host.auth === 'password') host.encryptedPassword = previous.encryptedPassword;
    if (input.rememberPassword && input.password && host.auth === 'password') {
      if (!this.vault.isEncryptionAvailable()) throw new Error(tr('系统凭据加密不可用，无法保存密码'));
      host.encryptedPassword = this.vault.encryptString(input.password).toString('base64');
    }
    const hosts = this.data.hosts.filter(h => h.id !== host.id);
    hosts.push(host);
    // Validate every affected route, including hosts already using this gateway.
    for (const entry of hosts) connectionRoute(hosts, entry.id);
    this.commit({ ...this.data, hosts });
    return this.list();
  }
  password(id) {
    const encrypted = this.get(id).encryptedPassword;
    if (!encrypted) return undefined;
    try { return this.vault.decryptString(Buffer.from(encrypted, 'base64')); }
    catch { throw new Error(tr('无法解密已保存密码，请编辑主机并清除后重新保存')); }
  }
  route(id) { return connectionRoute(this.list(), id); }
  cacheOperatingSystem(id,os,key){const {OS_NAMES,identityKey}=require('./host-os.cjs');const host=this.get(id);if(!OS_NAMES[os]||identityKey(host)!==key)return false;this.commit({...this.data,hosts:this.data.hosts.map(h=>h.id===id?{...h,operatingSystem:{id:os,observedAt:new Date().toISOString()}}:h)});return true;}
  cacheInventory(id,info,key){const {OS_NAMES,identityKey}=require('./host-os.cjs');if(!OS_NAMES[info?.id]||identityKey(this.get(id))!==key)return false;const observedAt=new Date().toISOString();this.commit({...this.data,hosts:this.data.hosts.map(h=>h.id===id?{...h,operatingSystem:{id:info.id,name:info.name,family:info.family,observedAt},specifications:{architecture:info.architecture,cpuCount:info.cpuCount,memoryTotal:info.memoryTotal,rootTotal:info.rootTotal,observedAt}}:h)});return true;}
  cacheCloud(id,cloud,key){const {identityKey}=require('./host-os.cjs');if(identityKey(this.get(id))!==key)return false;this.commit({...this.data,hosts:this.data.hosts.map(h=>h.id===id?{...h,cloudIdentity:cloud}:h)});return true;}
  saveForwards(id, list) {
    this.get(id);
    const forwards = normalizeForwards(list);
    this.commit({ ...this.data, hosts: this.data.hosts.map(h => { if (h.id !== id) return h; const { forwards: _old, ...host } = h; return forwards.length ? { ...host, forwards } : host; }) });
    return this.list();
  }
  // Move hosts to a group in one write; an empty name means 未分组. Used for rename, ungroup and move.
  setGroup(ids, group) {
    if (!Array.isArray(ids) || !ids.length) throw new Error(tr('没有选择主机'));
    for (const id of ids) this.get(id);
    const name = text(group) || '未分组';
    this.commit({ ...this.data, hosts: this.data.hosts.map(h => ids.includes(h.id) ? { ...h, group: name } : h) });
    return this.list();
  }
  remove(id) {
    this.get(id);
    const dependent = this.data.hosts.find(host => host.jumpHostId === id);
    if (dependent) throw new Error(tr('“{0}”正在使用此跳板机，请先修改该主机的连接设置', dependent.name));
    this.commit({ ...this.data, hosts: this.data.hosts.filter(h => h.id !== id) });
  }
  key(host) { return JSON.stringify([host.address.toLowerCase(), host.port]); }
  known(host) { return this.data.knownHosts[this.key(host)]; }
  trust(host, fingerprint) { this.commit({ ...this.data, knownHosts: { ...this.data.knownHosts, [this.key(host)]: fingerprint } }); }
  forget(key) { const next = { ...this.data.knownHosts }; delete next[key]; this.commit({ ...this.data, knownHosts: next }); }
}
function connectionRoute(hosts, id) {
  const route = [], seen = new Set();
  while (id) {
    if (seen.has(id)) throw new Error(tr('跳板机配置存在循环，请选择其他主机'));
    if (route.length >= 5) throw new Error(tr('最多支持 4 级跳板机'));
    seen.add(id);
    const host = hosts.find(h => h.id === id);
    if (!host) throw new Error(tr('跳板机或目标主机不存在'));
    route.unshift({ ...host }); id = host.jumpHostId;
  }
  return route;
}
module.exports = { Store, normalizeHost, connectionRoute };

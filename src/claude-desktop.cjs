// The Claude Desktop extension (.mcpb, github.com/modelcontextprotocol/mcpb): a zip with a manifest and
// a small server that Claude Desktop runs with its own Node.js. Opening the file shows its install
// dialog. Made here, on this computer, because it holds this Opsyn's link: like the link, the file
// contains the token and is not for sharing.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { tr } = require('./i18n.cjs');

// A plain zip: names in ASCII, everything deflated, no dates (the same content gives the same file).
function zip(files) {
  const parts = [], index = [];
  let at = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content), packed = zlib.deflateRawSync(data, { level: 9 }), title = Buffer.from(name);
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0);                       // version needed
    common.writeUInt16LE(8, 4);                        // deflate
    common.writeUInt16LE(0x21, 8);                     // 1980-01-01
    common.writeUInt32LE(zlib.crc32(data), 10);
    common.writeUInt32LE(packed.length, 14);
    common.writeUInt32LE(data.length, 18);
    common.writeUInt16LE(title.length, 22);
    const place = Buffer.alloc(14);
    place.writeUInt32LE(at, 10);
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), common, title, packed);
    index.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), common, place, title);
    at += 30 + title.length + packed.length;
  }
  const list = Buffer.concat(index), end = Buffer.alloc(22), count = Object.keys(files).length;
  end.write('PK\x05\x06', 0, 'latin1');
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(list.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, list, end]);
}

// about: what Opsyn's MCP server says of itself ({ initialize, tools }, Delegation.introduce).
function claudeExtension({ link, about, icon, version = require('../package.json').version }) {
  const words = {
    closed: tr('Opsyn 没有打开，或 设置 → MCP 已关闭。请用户打开 Opsyn 后再试'),
    token: tr('Opsyn 的令牌已更换。请用户在 Opsyn 的 设置 → MCP →“安装到…”里重新添加到 Claude 桌面版'),
    failed: tr('连接 Opsyn 时出错，这一步是否执行不确定，先查看状态再决定是否重试：'),
  };
  const manifest = {
    manifest_version: '0.3', name: 'opsyn', display_name: 'Opsyn', version,
    description: tr('把服务器上的工作交给 Opsyn：查看、动手、验证，危险操作先确认'),
    long_description: tr('连接这台电脑上的 Opsyn。使用时 Opsyn 需要开着。扩展里含有访问令牌，不要把它发给别人。'),
    author: { name: 'Opsyn', url: 'https://opsyn.online' }, homepage: 'https://opsyn.online', documentation: 'https://github.com/areming/Opsyn/blob/main/docs/mcp.md', license: 'MIT',
    icon: 'icon.png',
    server: { type: 'node', entry_point: 'server/index.js', mcp_config: { command: 'node', args: ['${__dirname}/server/index.js'], env: { OPSYN_LINK: link } } },
    tools: about.tools.map(tool => ({ name: tool.name, description: tool.title || tool.name })),
    compatibility: { platforms: ['darwin', 'win32'], runtimes: { node: '>=18.0.0' } },
  };
  return zip({
    'manifest.json': JSON.stringify(manifest, null, 2),
    'icon.png': icon,
    'server/index.js': fs.readFileSync(path.join(__dirname, 'claude-desktop-bridge.cjs')),
    'server/known.json': JSON.stringify({ initialize: about.initialize, tools: about.tools, words }),
  });
}

module.exports = { claudeExtension, zip };

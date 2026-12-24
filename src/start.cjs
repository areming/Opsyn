// Opening the host list at start. When it cannot be read the person decides, before any window is there:
// nothing is thrown away, and Opsyn never sits in the background without a word.
const { tr } = require('./i18n.cjs');
const atomicFile = require('./atomic-file.cjs');

// open: () => the store, or throws (store.cjs). Null: the person chose to quit.
async function openHosts({ open, file, dialog, shell }) {
  for (;;) {
    let failure;
    try { return open(); } catch (error) { failure = error; }
    const damaged = failure.code === 'DAMAGED';
    if (!damaged && failure.code !== 'UNREADABLE') throw failure;
    const actions = [
      ['retry', tr('重试')], ['folder', tr('打开所在文件夹')],
      ...(damaged ? [['empty', tr('以空列表启动')]] : []), ['quit', tr('退出')],
    ];
    const { response } = await dialog.showMessageBox({
      type: 'error', title: 'Opsyn', noLink: true, defaultId: 0, cancelId: actions.length - 1,
      message: damaged ? tr('主机列表文件已损坏，无法读取') : tr('主机列表文件暂时无法读取'),
      detail: file + '\n\n' + (damaged
        ? tr('已保存的密码和确认过的主机指纹都在这个文件里。如有备份，请先放回再重试。选择“以空列表启动”不会删除它：原文件会改名保留在同一文件夹。')
        : tr('可能正被其他程序占用，或没有读取权限：{0}', failure.message)),
      buttons: actions.map(([, label]) => label),
    });
    const action = actions[response]?.[0] || 'quit';
    if (action === 'quit') return null;
    if (action === 'folder') shell.showItemInFolder(file);
    // Refused (still open elsewhere): the question comes back.
    if (action === 'empty') try { atomicFile.renameSync(file, `${file}.damaged-${new Date().toISOString().replace(/[:.]/g, '-')}`); } catch {}
  }
}

module.exports = { openHosts };

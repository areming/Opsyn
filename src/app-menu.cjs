// The macOS menu bar. Cmd+C / V / X / A / Z, Cmd+Q, Cmd+W and Cmd+M only work through its items;
// Electron's own labels are English only, so they are written here.
const { tr } = require('./i18n.cjs');

const item = (role, label) => ({ role, label });
const line = { type: 'separator' };
function macMenu(name = 'Opsyn') {
  return [
    { label: name, submenu: [
      item('about', tr('关于 {0}', name)), line,
      item('services', tr('服务')), line,
      item('hide', tr('隐藏 {0}', name)), item('hideOthers', tr('隐藏其他')), item('unhide', tr('全部显示')), line,
      item('quit', tr('退出 {0}', name)),
    ] },
    { label: tr('编辑'), submenu: [
      item('undo', tr('撤销')), item('redo', tr('重做')), line,
      item('cut', tr('剪切')), item('copy', tr('复制')), item('paste', tr('粘贴')), item('selectAll', tr('全选')),
    ] },
    { role: 'window', label: tr('窗口'), submenu: [
      item('minimize', tr('最小化')), item('zoom', tr('缩放')), item('togglefullscreen', tr('切换全屏')), line,
      item('close', tr('关闭窗口')), line,
      item('front', tr('全部置于前台')),
    ] },
  ];
}
module.exports = { macMenu };

const { contextBridge, ipcRenderer, webUtils } = require('electron');

const methods = [
  'init', 'savePreferences', 'relaunch', 'showWindow', 'viewing', 'pinOpen', 'pinDrag', 'pinDrop', 'answerPrompt', 'answerQuestion', 'checkUpdate', 'openRelease', 'downloadUpdate', 'cancelUpdate', 'installUpdate',
  'saveHost', 'setHostGroup', 'deleteHost', 'pickKey', 'previewSshConfig', 'importSshConfig', 'exportConfig', 'openConfigFile', 'importConfigFile',
  'saveForwards', 'startForward', 'stopForward', 'openForward',
  'connect', 'connectFiles', 'disconnect', 'resize',
  'listRemote', 'mkdirRemote', 'createRemote', 'renameRemote', 'removeRemote', 'setRemoteMode',
  'upload', 'uploadFolder', 'download', 'cancelTransfer', 'answerConflict', 'showInFolder', 'listLocal', 'openText', 'saveText', 'closeText',
  'knownHosts', 'forgetHostKey',
  'readClipboard', 'writeClipboard', 'editMenu',
  'remoteInfo', 'remoteToken', 'remoteEnable', 'remoteForget', 'remoteHosts', 'remotePair', 'remoteCheck', 'remoteCancelPair', 'remoteUnbind', 'remoteOpen', 'delegateInfo', 'delegateEnable', 'delegateRotate', 'delegateInstall', 'delegateCancelTransfer',
  'agentState', 'agentTask', 'agentConfigure', 'agentTest', 'agentModels', 'agentStart', 'agentFollowup',
  'agentResume', 'agentAnswer', 'agentExecutePlan', 'agentApprove', 'agentCleanup', 'agentDeclineCleanup', 'agentChooseFormat', 'agentMoveChannel', 'agentPause', 'agentRemove', 'agentRecover', 'agentArchive', 'agentExport', 'agentSetChannel', 'agentAddHosts',
  'agentPickAttachments', 'agentAddAttachments', 'agentDropAttachment', 'storage', 'openDataFolder',
];

const api = Object.fromEntries(methods.map(name => [name, (...args) => ipcRenderer.invoke('opsyn:' + name, ...args)]));
api.lang = ipcRenderer.sendSync('opsyn:lang');   // 'zh' | 'en', fixed for this window
api.write = (id, data) => ipcRenderer.send('opsyn:write', id, data);
api.shown = (id, bytes) => ipcRenderer.send('opsyn:shown', id, bytes);
api.pathForFile = file => webUtils.getPathForFile(file);
api.onEvent = callback => {
  const handler = (_event, message) => callback(message);
  ipcRenderer.on('opsyn:event', handler);
  return () => ipcRenderer.removeListener('opsyn:event', handler);
};

contextBridge.exposeInMainWorld('opsyn', api);

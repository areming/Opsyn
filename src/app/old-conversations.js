// 设置 → 占用与清理: deletes the conversations nobody has touched for a while, many at once. The rest of
// what one leaves (its files on servers) goes with it when the person wants that.
import { tr } from './i18n.mjs';
import { api, html, raw, $, dialog, toast, fail, message, selectable } from './ui.js';

const DAY = 86400000, AGES = [30, 90, 180];
const leaves = task => task.recoverable > 0 || task.traces > 0;

// Which ones: { tasks, clean }, or null.
export async function chooseOld() {
  let state;
  try { state = await api.agentState(); } catch (error) { fail(error); return null; }
  const idle = state.tasks.filter(t => !state.runningIds.includes(t.id));
  const older = days => idle.filter(t => Date.now() - Date.parse(t.updatedAt) > days * DAY);
  if (!older(AGES[0]).length) { toast(tr('没有超过 {0} 天未更新的对话', AGES[0])); return null; }
  let days = AGES.findLast(age => older(age).length);   // the fewest to begin with
  const { value, form } = await dialog({
    icon: 'trash', tone: 'danger', title: tr('清理旧对话'),
    body: html`
      <p>${tr('删除这台电脑上的对话记录，删除后无法找回。助手在服务器上做过的改动保持不变。')}</p>
      <div class="field">
        <span class="field-label" id="old-label">${tr('多久没有更新')}</span>
        <div class="chips" role="radiogroup" aria-labelledby="old-label" id="old-ages">
          ${AGES.map(age => html`<button class="chip" type="button" role="radio" data-days="${age}" aria-checked="${String(age === days)}" ${older(age).length ? '' : raw('disabled')}>${tr('{0} 天以上 · {1} 个', age, older(age).length)}</button>`)}
        </div>
      </div>
      <div class="field" id="old-clean">
        <label class="check"><input type="checkbox" name="clean" checked><span></span></label>
        <p class="field-help">${tr('撤销备份、改动记录和附件暂存文件；连不上的服务器，对应的对话会保留。')}</p>
      </div>`,
    actions: [{ label: tr('取消'), value: 'cancel' }, { label: tr('删除'), value: 'ok', tone: 'danger' }],
    onOpen(element) {
      const show = () => {
        const list = older(days), left = list.filter(leaves).length;
        $('.dialog-footer .btn-danger', element).textContent = tr('删除 {0} 个对话', list.length);
        $('#old-clean', element).hidden = !left;
        $('#old-clean .check span', element).textContent = tr('同时清理其中 {0} 个对话留在服务器上的文件', left);
      };
      selectable($('#old-ages', element), '[role="radio"]:not(:disabled)', 'aria-checked', chip => { days = Number(chip.dataset.days); show(); });
      show();
    },
  });
  return value === 'ok' ? { tasks: older(days), clean: form.clean.checked } : null;
}

// One after the other. A server that cannot be cleaned is not tried again for the next conversation:
// those stay, with the reason. onProgress(done, total) returns false to stop.
export async function deleteOld({ tasks, clean }, { secrets, onProgress }) {
  const kept = [], down = new Set();
  let deleted = 0;
  for (const [i, task] of tasks.entries()) {
    if (onProgress(i, tasks.length) === false) break;
    const cleaning = clean && leaves(task);
    if (cleaning && task.hostIds.some(id => down.has(id))) { kept.push({ task }); continue; }
    try {
      const credentials = cleaning ? await secrets(task.hostIds) : {};
      if (!credentials) throw new Error(tr('没有输入密码'));
      await api.agentRemove({ id: task.id, clean: cleaning, credentials });
      deleted++;
    } catch (error) {
      if (cleaning) for (const id of task.hostIds) down.add(id);
      kept.push({ task, why: message(error) });
    }
  }
  return { deleted, kept };
}

export function sayDeleted({ deleted, kept }) {
  if (!kept.length) return toast(tr('已删除 {0} 个对话', deleted), { tone: 'success' });
  const { why, task } = kept.find(k => k.why);
  toast(tr('已删除 {0} 个对话，保留了 {1} 个。「{2}」：{3}', deleted, kept.length, task.title, why), { tone: 'warning', timeout: 12000 });
}

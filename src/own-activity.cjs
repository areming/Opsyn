// The person's own conversations that stopped while they were not looking: what the tray, the taskbar
// and the dot on 助手 tell about them. Other agents' conversations are counted in delegate.cjs.
// Only runs seen working since the app started count: a question left over from last week is not news.
const NEEDS = new Set(['awaiting_approval', 'awaiting_input', 'plan_ready', 'needs_input']);

class OwnActivity {
  // names(ids): the hosts' names.
  constructor(agent, names) { this.agent = agent; this.names = names; this.working = new Set(); this.news = new Map(); }

  // Called on every change, before the picture is redrawn (that waits a moment): a run that ends
  // within that moment was still seen working.
  mark() { for (const id of this.agent.runs.keys()) if (this.agent.store.tasks.some(t => t.id === id && t.origin?.kind !== 'agent')) { this.working.add(id); this.news.delete(id); } }

  // seen(task): the person has that conversation in front of them now.
  // Returns what is under way, what has stopped unseen, and which of those stopped just now.
  update(seen) {
    const fresh = [];
    const own = this.agent.store.tasks.filter(t => t.origin?.kind !== 'agent');
    const runs = own.filter(t => this.agent.runs.has(t.id));
    for (const task of own) {
      if (this.agent.runs.has(task.id)) { this.working.add(task.id); this.news.delete(task.id); continue; }
      if (this.working.delete(task.id) && !seen(task)) { this.news.set(task.id, true); fresh.push(task.id); }
      if (this.news.has(task.id) && seen(task)) this.news.delete(task.id);
    }
    const ids = new Set(own.map(t => t.id));
    for (const id of [...this.news.keys(), ...this.working]) if (!ids.has(id)) { this.news.delete(id); this.working.delete(id); }
    const view = task => ({ id: task.id, title: String(task.title || task.goal || '').slice(0, 40), hosts: this.names(task.hostIds || []), status: task.status, needs: NEEDS.has(task.status) });
    return { working: runs.map(view), news: own.filter(t => this.news.has(t.id)).map(view).sort((a, b) => b.needs - a.needs), fresh };   // what waits for them comes first
  }
}
module.exports = { OwnActivity };

const { tr } = require('./i18n.cjs');
const {randomUUID}=require('node:crypto');
class PromptBroker {
  constructor(notify){this.notify=notify;this.pending=new Map();}
  ask(options){
    const id=randomUUID();return new Promise(resolve=>{
      const timer=setTimeout(()=>this.answer(id,0),120000);this.pending.set(id,{resolve,timer,count:(options.buttons||[tr('取消'),tr('确定')]).length});
      this.notify({type:'app-prompt',id,options});
    });
  }
  // Text to type (a server's sign-in questions): resolves with the answers, or null when cancelled or
  // too late. They are handed to the one who asked and kept nowhere.
  askText(options,{signal}={}){
    const id=randomUUID();return new Promise(resolve=>{
      const timer=setTimeout(()=>this.answerText(id,null),110000);this.pending.set(id,{resolve,timer,texts:options.questions.length});
      signal?.addEventListener('abort',()=>this.answerText(id,null),{once:true});
      this.notify({type:'app-question',id,options});
    });
  }
  answerText(id,answers){
    const item=this.pending.get(id);if(!item?.texts)return false;
    if(answers!==null&&(!Array.isArray(answers)||answers.length!==item.texts||answers.some(a=>typeof a!=='string'||a.length>1000)))throw new Error(tr('确认结果无效'));
    clearTimeout(item.timer);this.pending.delete(id);item.resolve(answers);this.notify({type:'app-prompt-closed',id});return true;
  }
  answer(id,response){const item=this.pending.get(id);if(!item||item.texts)return false;if(!Number.isInteger(response)||response<0||response>=item.count)throw new Error(tr('确认结果无效'));clearTimeout(item.timer);this.pending.delete(id);item.resolve({response});this.notify({type:'app-prompt-closed',id});return true;}
  cancelAll(){for(const [id,item] of [...this.pending])if(item.texts)this.answerText(id,null);else this.answer(id,0);}
}
module.exports={PromptBroker};

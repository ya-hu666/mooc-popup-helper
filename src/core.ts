export type Kind = 'single' | 'multiple' | 'judgement';
export type Question = {key:string; kind:Kind; title:string; options:{id:string;text:string;images:string[]}[]; images:string[]};
export type Answer = {status:'answered'|'uncertain';selectedOptionIds:string[]};
export class Fault extends Error { constructor(public code:string){super(code);} }
export function check(signal:AbortSignal){if(signal.aborted) throw new Fault('CANCELLED');}
export function parseAnswer(raw:string,q:Question):Answer {
  let v:unknown; try {v=JSON.parse(raw.trim().replace(/^```(?:json)?\s*/,'').replace(/\s*```$/,''));}catch{throw new Fault('INVALID_JSON');}
  if(!v||typeof v!=='object')throw new Fault('INVALID_ANSWER');
  const a=v as Answer;
  if(!['answered','uncertain'].includes(a.status)||!Array.isArray(a.selectedOptionIds)||a.selectedOptionIds.some(x=>typeof x!=='string'))throw new Fault('INVALID_ANSWER');
  if(a.status==='uncertain')throw new Fault('AI_UNCERTAIN');
  const ids=new Set(a.selectedOptionIds);
  if(ids.size!==a.selectedOptionIds.length||!ids.size||[...ids].some(id=>!q.options.some(o=>o.id===id))||(q.kind!=='multiple'&&ids.size!==1))throw new Fault('INVALID_OPTIONS');
  return {status:a.status,selectedOptionIds:[...ids]};
}
export async function digest(text:string){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)))].map(n=>n.toString(16).padStart(2,'0')).join('');}
export async function poll(predicate:()=>boolean,signal:AbortSignal,ms=5000){
  const end=Date.now()+ms;
  while(Date.now()<end){check(signal);if(predicate())return;await new Promise(r=>setTimeout(r,80));}
  throw new Fault('STATE_TIMEOUT');
}
export interface Session {
  question:Question; current():boolean; selected():string[];
  choose(id:string,signal:AbortSignal):Promise<void>;
  submit(signal:AbortSignal):Promise<void>;
  confirm(signal:AbortSignal):Promise<void>;
  resume(signal:AbortSignal):Promise<void>;
}
export interface RunnerDeps {
  acquire(signal:AbortSignal):Promise<Session|null>;
  answer(q:Question,signal:AbortSignal):Promise<Answer>;
  stage(name:string):void;
}
export class Runner {
  private active?:AbortController;
  running=false; private busy=false;
  constructor(private deps:RunnerDeps,private ledger=new Map<string,'submitted'|'done'>()){}
  start(){this.running=true;}
  pause(){this.running=false;this.active?.abort();}
  invalidate(){this.active?.abort('navigation');}
  private guard(s:Session,c:AbortController){check(c.signal);if(!this.running||!s.current())throw new Fault('STALE_QUESTION');}
  async tick(){
    if(!this.running||this.busy)return;
    this.busy=true;const c=this.active=new AbortController();
    try{
      const s=await this.deps.acquire(c.signal);check(c.signal);
      if(!s){this.deps.stage('waiting');return;}
      const q=s.question;if(this.ledger.get(q.key)==='done')return;
      if(this.ledger.has(q.key))throw new Fault('SUBMISSION_UNCERTAIN');
      this.guard(s,c);if(s.selected().length)throw new Fault('EXTERNAL_SELECTION');
      this.deps.stage('request');const a=await this.deps.answer(q,c.signal);this.guard(s,c);
      const valid=parseAnswer(JSON.stringify(a),q);
      if(s.selected().length)throw new Fault('EXTERNAL_SELECTION');
      this.deps.stage('fill');let expected:string[]=[];
      for(const id of valid.selectedOptionIds){
        this.guard(s,c);if(s.selected().slice().sort().join()!==expected.slice().sort().join())throw new Fault('EXTERNAL_SELECTION');
        await s.choose(id,c.signal);this.guard(s,c);expected.push(id);
        await poll(()=>s.selected().slice().sort().join()===expected.slice().sort().join(),c.signal);
      }
      this.guard(s,c);if(s.selected().slice().sort().join()!==expected.slice().sort().join())throw new Fault('EXTERNAL_SELECTION');
      this.deps.stage('submit');this.ledger.set(q.key,'submitted');
      await s.submit(c.signal);check(c.signal);
      this.deps.stage('confirm');await s.confirm(c.signal);check(c.signal);
      this.deps.stage('resume');await s.resume(c.signal);check(c.signal);
      this.ledger.set(q.key,'done');this.deps.stage('done');
    }catch(e){
      if(c.signal.aborted){
        if(this.running&&c.signal.reason==='navigation')this.deps.stage('NAVIGATED');
      }else if(this.running&&e instanceof Fault&&e.code==='STALE_QUESTION')this.deps.stage('NAVIGATED');
      else{this.running=false;this.deps.stage(e instanceof Fault?e.code:'INTERNAL_ERROR');}
    }
    finally{this.active=undefined;this.busy=false;}
  }
}

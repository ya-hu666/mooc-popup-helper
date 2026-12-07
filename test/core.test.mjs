import {test} from 'node:test';import assert from 'node:assert/strict';
import {Runner,parseAnswer} from '../dist/test/core.js';
import {endpoint,imageURL,messages,request,ask,DEFAULTS,GOOGLE_AI_STUDIO} from '../dist/test/transport.js';
const q={key:'q',kind:'single',title:'2+2',images:[],options:[{id:'option-1',text:'4',images:[]},{id:'option-2',text:'5',images:[]}]};
const good={status:'answered',selectedOptionIds:['option-1']};
const custom={base:'https://api.example.com:8443/gateway/v1',model:'vendor/example-model',key:'fixture-key'};
test('strict structured option mapping',()=>{assert.deepEqual(parseAnswer(JSON.stringify(good),q),good);for(const v of ['bad','null','[]','{"status":"uncertain","selectedOptionIds":[]}',JSON.stringify({...good,selectedOptionIds:['option-99']}),JSON.stringify({...good,selectedOptionIds:['option-1','option-1']}),JSON.stringify({...good,selectedOptionIds:['option-1','option-2']})])assert.throws(()=>parseAnswer(v,q));assert.doesNotThrow(()=>parseAnswer(JSON.stringify({...good,selectedOptionIds:['option-1','option-2']}),{...q,kind:'multiple'}));});
test('HTTPS API addresses accept arbitrary hosts, ports and path prefixes',()=>{
 for(const {base} of [custom,GOOGLE_AI_STUDIO,{base:'https://api.example.com'}]){
  assert.equal(endpoint(base+'/'),base+'/chat/completions');
  assert.equal(endpoint(' '+base+'/chat/completions/ '),base+'/chat/completions');
 }
 for(const base of [
  'http://api.example.com/v1',
  'https://user:password@api.example.com/v1',
  'https://api.example.com/v1?key=x',
  'https://api.example.com/v1#fragment',
  'https:api.example.com/v1',
  'https:///api.example.com/v1',
  '//api.example.com/v1',
  ''
 ])assert.throws(()=>endpoint(base),{code:'INVALID_API_BASE'});
});
test('image allowlist is independent of permitted API bases',()=>{
 assert.throws(()=>imageURL(GOOGLE_AI_STUDIO.base,custom.base));
 assert.throws(()=>imageURL(custom.base+'/a.png',custom.base));
 assert.throws(()=>imageURL('javascript:alert(1)',custom.base));
});
test('image association is maintained in multimodal messages',()=>{const m=messages({...q,images:['data:image/png;base64,a'],options:[{...q.options[0],images:['data:image/png;base64,b']},q.options[1]]});assert.equal(m[1].content[1].text,'题干图片');assert.equal(m[1].content[3].text,'选项 option-1 的图片');});
test('empty defaults and invalid API addresses never send a request',async()=>{
 let calls=0;
 globalThis.GM_xmlhttpRequest=()=>{calls++;};
 await assert.rejects(ask(q,DEFAULTS,new AbortController().signal),{code:'MISSING_CONFIG'});
 await assert.rejects(ask(q,{...custom,base:'http://api.example.com/v1'},new AbortController().signal),{code:'INVALID_API_BASE'});
 assert.equal(calls,0);
});
test('custom API sends its own model and credentials in a text completion',async()=>{
 let request;
 globalThis.GM_xmlhttpRequest=options=>{
  request=options;
  queueMicrotask(()=>options.onload({status:200,responseText:JSON.stringify({choices:[{message:{content:JSON.stringify(good)}}]})}));
  return {abort(){}};
 };
 assert.deepEqual(await ask(q,custom,new AbortController().signal),good);
 assert.equal(request.url,custom.base+'/chat/completions');
 assert.equal(request.headers.Authorization,'Bearer '+custom.key);
 assert.equal(request.redirect,'error');
 assert.equal(request.anonymous,true);
 const body=JSON.parse(request.data);
 assert.equal(body.model,custom.model);
 assert.equal(typeof body.messages[1].content,'string');
 assert.equal(JSON.parse(body.messages[1].content).title,q.title);
});
test('ScriptCat fetch-mode completion reads chunks until onload without a closed stream',async()=>{
 globalThis.GM_xmlhttpRequest=options=>{
  assert.equal(options.responseType,'stream');
  let controller;
  const response=new ReadableStream({start(value){controller=value;}});
  const body=JSON.stringify({choices:[{message:{content:JSON.stringify(good)}}]});
  const bytes=new TextEncoder().encode(body);
  queueMicrotask(()=>{
   options.onloadstart({response});
   controller.enqueue(bytes.slice(0,10));
   controller.enqueue(bytes.slice(10));
   setTimeout(()=>options.onload({status:200,finalUrl:options.url}),0);
  });
  return {abort(){}};
 };
 assert.deepEqual(await ask(q,custom,new AbortController().signal),good);
});
function setup(extra={}){let sel=[],submits=0,current=true;const session={question:q,current:()=>current,selected:()=>sel,choose:async id=>{sel.push(id);},submit:async()=>{submits++;},confirm:async()=>{},resume:async()=>{},...extra};const stages=[];const r=new Runner({acquire:async()=>session,answer:async()=>good,stage:x=>stages.push(x)});return {r,session,stages,submits:()=>submits,stale:()=>{current=false;}};}
test('single flight and successful question submitted once',async()=>{const a=setup();a.r.start();await Promise.all([a.r.tick(),a.r.tick()]);await a.r.tick();assert.equal(a.submits(),1);assert.ok(a.stages.includes('done'));});
test('submission outcome unknown cannot be retried automatically or manually',async()=>{const a=setup({confirm:async()=>{throw Error('failure');}});a.r.start();await a.r.tick();assert.equal(a.submits(),1);a.r.start();await a.r.tick();assert.equal(a.submits(),1);assert.equal(a.stages.at(-1),'SUBMISSION_UNCERTAIN');});
test('late reply after navigation never clicks',async()=>{let release,clicks=0;const a=setup();const stages=[];const r=new Runner({acquire:async()=>({...a.session,choose:async()=>{clicks++;}}),answer:()=>new Promise(r=>release=r),stage:x=>stages.push(x)});r.start();const task=r.tick();await new Promise(r=>setTimeout(r,0));a.stale();r.invalidate();release(good);await task;assert.equal(clicks,0);assert.equal(a.submits(),0);assert.equal(stages.at(-1),'NAVIGATED');});
test('manual or external selection prevents overwrite',async()=>{const a=setup({selected:()=>['option-2']});a.r.start();await a.r.tick();assert.equal(a.submits(),0);assert.equal(a.stages.at(-1),'EXTERNAL_SELECTION');});
test('pause cancels delayed answer and never submits',async()=>{let release;const a=setup();const r=new Runner({acquire:async()=>a.session,answer:()=>new Promise(r=>release=r),stage:()=>{}});r.start();const task=r.tick();await new Promise(r=>setTimeout(r,0));r.pause();release(good);await task;assert.equal(a.submits(),0);});
test('navigation cancels old task but continues on new unit without restart',async()=>{const a=setup();let release;let next=false;const r=new Runner({acquire:async()=>({...a.session,question:{...q,key:next?'unit-2':'unit-1'}}),answer:async()=>next?good:await new Promise(r=>release=r),stage:()=>{}});r.start();const old=r.tick();await new Promise(r=>setTimeout(r,0));r.invalidate();next=true;release(good);await old;assert.equal(a.submits(),0);assert.equal(r.running,true);await r.tick();assert.equal(a.submits(),1);});
test('HTTP status is preserved while raw body stays private',async()=>{for(const status of [400,401,403,404,429,500,502,503]){globalThis.GM_xmlhttpRequest=o=>{queueMicrotask(()=>o.onload({status,responseText:'fixture private body'}));return{abort(){}};};await assert.rejects(request(custom.base,new AbortController().signal),e=>!e.message.includes('private')&&e.code==='HTTP_'+status);}});
test('independent timeout aborts and preserves the timeout code',async()=>{
 let aborted=false;
 globalThis.GM_xmlhttpRequest=options=>({abort(){aborted=true;options.onabort();}});
 await assert.rejects(request(custom.base,new AbortController().signal,{},10),{code:'REQUEST_TIMEOUT'});
 assert.ok(aborted);
});
test('malformed API result and unexpected redirect stop',async()=>{globalThis.GM_xmlhttpRequest=o=>{queueMicrotask(()=>o.onload({status:200,responseText:'secret invalid'}));return{abort(){}};};await assert.rejects(ask(q,custom,new AbortController().signal),{code:'INVALID_API_RESPONSE'});globalThis.GM_xmlhttpRequest=o=>{queueMicrotask(()=>o.onload({status:200,finalUrl:'https://other.test/',responseText:'private'}));return{abort(){}};};await assert.rejects(ask(q,custom,new AbortController().signal),{code:'UNEXPECTED_REDIRECT'});});

test('Google temporary service failure tries its backup model once',async()=>{
 const calls=[];
 globalThis.GM_xmlhttpRequest=options=>{
  calls.push(options.url);
  const status=calls.length===1?503:200;
  queueMicrotask(()=>options.onload({status,responseText:JSON.stringify({
   candidates:[{content:{parts:[{text:'hidden reasoning',thought:true},{text:JSON.stringify(good)}]}}]
  })}));
  return {abort(){}};
 };
 const result=await ask(q,{...GOOGLE_AI_STUDIO,key:'fixture'},new AbortController().signal);
 assert.deepEqual(result,good);
 assert.match(calls[0],/gemini-3\.8-flash:generateContent$/);
 assert.match(calls[1],/gemini-3\.5-flash-lite:generateContent$/);
 assert.equal(calls.length,2);
});

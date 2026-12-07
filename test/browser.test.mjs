import {test,before,after} from 'node:test';import assert from 'node:assert/strict';import {chromium} from 'playwright';import {mkdir,readFile} from 'node:fs/promises';
let browser;
before(async()=>{await mkdir('test-artifacts',{recursive:true});browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH});});after(async()=>{await browser?.close();});
const html=`<style>body{margin:0}video{position:absolute;width:640px;height:400px;top:30px;left:0}.panel{position:absolute;top:60px;left:20px;width:500px;height:300px;background:white}li{padding:10px;list-style:none}</style><video></video><div class=panel><div class=u-questionItem><div class=j-title><div class=j-richTxt>合成判断题</div></div><ul class=choices><li><label><input type=radio name=q>A. 正确</label></li><li><label><input type=radio name=q>B. 错误</label></li></ul></div><button class=j-submit>提交</button></div>`;
async function page(content=html){const p=await browser.newPage();await p.route('https://fixture.test/**',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:content}));await p.goto('https://fixture.test/mooc/learn/demo');await p.addScriptTag({content:await readFile('dist/fixture-api.js','utf8')});return p;}
test('extract judgement and reject selected ambiguity',async()=>{const p=await page();const q=await p.evaluate(async()=>{const s=await FixtureAPI.scan(document);return s.question;});assert.equal(q.kind,'judgement');assert.equal(q.options.length,2);await p.evaluate(()=>document.querySelector('.j-richTxt').textContent='换题');assert.notEqual((await p.evaluate(async()=>(await FixtureAPI.scan(document)).question.key)),q.key);await p.close();});
test('multiple choice and image extraction preserves ownership',async()=>{const p=await page(html.replaceAll('type=radio','type=checkbox'));await p.evaluate(async()=>{const img=new Image();const canvas=document.createElement('canvas');canvas.width=10;canvas.height=10;canvas.getContext('2d').fillRect(0,0,10,10);img.src=canvas.toDataURL('image/png');await img.decode();document.querySelector('li label').append(img);});const r=await p.evaluate(async()=>{const s=await FixtureAPI.scan(document);return {q:s.question,h:await FixtureAPI.hydrateImages(s.question,new AbortController().signal)};});assert.equal(r.q.kind,'multiple');assert.equal(r.h.options[0].images.length,1);assert.equal(r.h.images.length,0);await p.close();});
test('missing or lazy image stops extraction',async()=>{const p=await page();await p.evaluate(()=>{const i=document.createElement('img');i.dataset.src='https://fixture.test/real.png';i.src='https://fixture.test/not-loaded.png';document.querySelector('.j-richTxt').append(i);});assert.equal(await p.evaluate(async()=>{try{await FixtureAPI.scan(document);}catch(e){return e.code;}}),'IMAGE_NOT_READY');await p.close();});
test('coordinate calculation rejects overlays',async()=>{const p=await page();const r=await p.evaluate(()=>{const li=document.querySelector('li');const pos=FixtureAPI.coordinates(li,window);const block=document.createElement('div');block.style='position:fixed;inset:0;background:red;z-index:100';document.body.append(block);try{FixtureAPI.coordinates(li,window);}catch(e){return {pos,code:e.code};}});assert.equal(r.code,'TARGET_OCCLUDED');assert.ok(r.pos[0]>0);await p.close();});
test('same origin iframe coordinates include frame border and position',async()=>{const p=await page('<iframe style="position:absolute;top:100px;left:200px;width:700px;height:500px;border:4px solid"></iframe>');await p.locator('iframe').evaluate((f,h)=>f.srcdoc=h,html);await p.waitForFunction(()=>document.querySelector('iframe').contentDocument?.querySelector('li'));const r=await p.evaluate(async()=>{const s=await FixtureAPI.scan(document);return {count:FixtureAPI.documents(document).docs.length,xy:FixtureAPI.coordinates(s.elements[0],window)};});assert.equal(r.count,2);assert.ok(r.xy[0]>200&&r.xy[1]>100);await p.close();});
test('sandbox-style top window with the same document does not become a cross-origin frame',async()=>{
 const p=await page();const r=await p.evaluate(()=>{const el=document.querySelector('label');const sandbox={document,innerWidth,innerHeight};return {direct:FixtureAPI.coordinates(el,window),wrapped:FixtureAPI.coordinates(el,sandbox)};});
 assert.deepEqual(r.wrapped,r.direct);await p.close();
});
test('sandbox-style window still converts same-origin iframe coordinates and rejects unrelated documents',async()=>{
 const p=await page('<iframe style="position:absolute;top:100px;left:200px;width:700px;height:500px;border:4px solid"></iframe>');await p.locator('iframe').evaluate((f,h)=>f.srcdoc=h,html);await p.waitForFunction(()=>document.querySelector('iframe').contentDocument?.querySelector('label'));
 const r=await p.evaluate(()=>{
  const el=document.querySelector('iframe').contentDocument.querySelector('label');const wrapped=FixtureAPI.coordinates(el,{document,innerWidth,innerHeight});const direct=FixtureAPI.coordinates(el,window);let code;
  try{FixtureAPI.coordinates(el,{document:document.implementation.createHTMLDocument(),innerWidth,innerHeight});}catch(e){code=e.code;}return {wrapped,direct,code};
 });assert.deepEqual(r.wrapped,r.direct);assert.ok(r.wrapped[0]>200&&r.wrapped[1]>100);assert.equal(r.code,'CROSS_ORIGIN_FRAME');await p.close();
});
test('ambiguous multiple popups and standalone quiz do not auto select',async()=>{const p=await page();await p.evaluate(()=>document.querySelector('.panel').append(document.querySelector('.u-questionItem').cloneNode(true)));assert.equal(await p.evaluate(async()=>{try{await FixtureAPI.scan(document);}catch(e){return e.code;}}),'AMBIGUOUS_QUESTION');await p.evaluate(()=>document.querySelector('video').remove());assert.equal(await p.evaluate(()=>FixtureAPI.scan(document)),null);await p.close();});
test('full fixture flow uses desktop protocol, confirms feedback and video progression',async()=>{const p=await page();let clicks=0;await p.exposeFunction('trustedFixtureClick',async(x,y)=>{clicks++;await p.mouse.click(x,y);});const result=await p.evaluate(async()=>{
 const video=document.querySelector('video');let time=0;Object.defineProperty(video,'paused',{get:()=>false});Object.defineProperty(video,'currentTime',{get:()=>time});const timer=setInterval(()=>time+=0.1,50);
 document.querySelector('.j-submit').onclick=()=>document.querySelector('.u-questionItem').remove();
 window.GM_xmlhttpRequest=o=>{queueMicrotask(()=>o.onload({status:200,responseText:'fixture-action-token'}));return{abort(){}};};
 const original=window.fetch;window.fetch=async(url,o)=>{if(url!='/ocs-script-actions')return original(url,o);if(o.headers['auth-token']!=='fixture-action-token')throw Error('auth');const data=JSON.parse(o.body);if(data.property!=='mouse.click')throw Error('unexpected action');await window.trustedFixtureClick(...data.args);return new Response('ok');};
 const d=new FixtureAPI.Desktop();await d.connect(new AbortController().signal);const snapshot=await FixtureAPI.scan(document);const stages=[];const runner=new FixtureAPI.Runner({acquire:async()=>FixtureAPI.session(snapshot,(el,s,guard)=>d.click(el,s,guard)),answer:async()=>({status:'answered',selectedOptionIds:['option-1']}),stage:x=>stages.push(x)});runner.start();await runner.tick();clearInterval(timer);return stages;
 });assert.equal(result.at(-1),'done');assert.equal(clicks,2);await p.close();});
test('installable release is scoped to course pages and excludes the fixture harness',async()=>{const release=await readFile('dist/mooc-popup-helper.user.js','utf8');assert.doesNotMatch(release,/window\.FixtureAPI|globalThis\.FixtureAPI/);assert.match(release,/@match +https:\/\/www\.icourse163\.org\/mooc\/learn\/\*/);assert.match(release,/@noframes/);assert.doesNotMatch(release,/@connect +\*/);});
test('invalid image bytes and oversized image data rejected',async()=>{const p=await page();const r=await p.evaluate(async()=>{const q={key:'image',kind:'single',title:'fixture',options:[],images:['data:image/png;base64,iVBORw==']};let a,b;try{await FixtureAPI.hydrateImages(q,new AbortController().signal);}catch(e){a=e.code;}q.images=['data:image/png;base64,'+'A'.repeat(15*1024*1024)];try{await FixtureAPI.hydrateImages(q,new AbortController().signal);}catch(e){b=e.code;}return[a,b];});assert.deepEqual(r,['IMAGE_DECODE_FAILED','IMAGE_TOO_LARGE']);await p.close();});
test('changed selection during desktop scroll delay cancels click',async()=>{const p=await page();const r=await p.evaluate(async()=>{let sends=0;window.GM_xmlhttpRequest=o=>{queueMicrotask(()=>o.onload({status:200,responseText:'fixture'}));return{abort(){}};};window.fetch=async()=>{sends++;return new Response('ok');};const d=new FixtureAPI.Desktop();const c=new AbortController();await d.connect(c.signal);const s=await FixtureAPI.scan(document);const task=FixtureAPI.session(s,(el,sig,guard)=>d.click(el,sig,guard)).choose('option-1',c.signal);setTimeout(()=>{document.querySelectorAll('input')[1].checked=true;},50);try{await task;}catch(e){return{code:e.code,sends};}});assert.deepEqual(r,{code:'EXTERNAL_SELECTION',sends:0});await p.close();});
test('unconfirmed submission and non-advancing video fail verification',async()=>{const p=await page();const r=await p.evaluate(async()=>{const s=await FixtureAPI.scan(document);const x=FixtureAPI.session(s,async()=>{});const a=new AbortController();setTimeout(()=>a.abort(),30);let confirm;try{await x.confirm(a.signal);}catch(e){confirm=e.code;}const b=new AbortController();setTimeout(()=>b.abort(),30);let resume;try{await x.resume(b.signal);}catch(e){resume=e.code;}return{confirm,resume};});assert.deepEqual(r,{confirm:'CANCELLED',resume:'CANCELLED'});await p.close();});
test('fresh release opens empty settings without network or page errors',async()=>{
 const p=await page();const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.evaluate(()=>{
  const attach=Element.prototype.attachShadow;
  Element.prototype.attachShadow=function(o){const root=attach.call(this,o);window.fixtureRoot=root;return root;};
  window.GM_getValue=(_,defaults)=>defaults;
  window.GM_registerMenuCommand=()=>{};
  window.apiCalls=0;
  window.GM_xmlhttpRequest=()=>{window.apiCalls++;};
 });
 await p.addScriptTag({content:await readFile('dist/mooc-popup-helper.user.js','utf8')});
 const settings=await p.evaluate(()=>({values:[...fixtureRoot.querySelectorAll('input')].map(input=>input.value),open:fixtureRoot.querySelector('details').open,calls:apiCalls}));
 assert.deepEqual(settings,{values:['','',''],open:true,calls:0});
 assert.deepEqual(errors,[]);await p.close();
});

test('Google AI Studio preset saves a new key and tests with a synthetic image',async()=>{
 const p=await page();
 await p.evaluate(()=>{
  const attach=Element.prototype.attachShadow;
  Element.prototype.attachShadow=function(options){
   const root=attach.call(this,options);
   window.fixtureRoot=root;
   return root;
  };
  window.GM_getValue=()=>({base:'https://api.example.com/v1',model:'example-model',key:'old-relay-key'});
  window.GM_setValue=(_,value)=>{window.savedConfig=value;};
  window.GM_registerMenuCommand=()=>{};
  window.GM_xmlhttpRequest=options=>{
   window.sentRequest=options;
   queueMicrotask(()=>options.onload({
    status:200,
    finalUrl:options.url,
    responseText:JSON.stringify({candidates:[{content:{parts:[
     {text:'{"status":"answered","selectedOptionIds":["option-1"]}'}
    ]}}]})
   }));
   return {abort(){}};
  };
 });
 const release=await readFile('dist/mooc-popup-helper.user.js','utf8');
 assert.match(release,/^\/\/ @connect +generativelanguage\.googleapis\.com$/m);
 await p.addScriptTag({content:release});

 const beforeSave=await p.evaluate(()=>{
  const $=id=>fixtureRoot.getElementById(id);
  $('google').click();
  $('save').click();
  return {
   base:$('base').value,model:$('model').value,key:$('key').value,
   rejected:$('status').textContent,saved:typeof window.savedConfig
  };
 });
 assert.deepEqual(beforeSave,{
  base:'https://generativelanguage.googleapis.com/v1beta/openai',
  model:'gemini-3.8-flash',key:'',
  rejected:'切换 API 地址后，请重新填写密钥',saved:'undefined'
 });

 await p.evaluate(()=>{
  const $=id=>fixtureRoot.getElementById(id);
  $('key').value='fixture-google-key';
  $('key').dispatchEvent(new Event('input'));
  $('save').click();
  $('test').click();
 });
 await p.waitForFunction(()=>fixtureRoot.getElementById('status').textContent.startsWith('合成图文请求通过'));
 const result=await p.evaluate(()=>{
  const {url,method,headers,data,timeout}=window.sentRequest;
  return {url,method,apiKey:headers['x-goog-api-key'],body:JSON.parse(data),timeout,savedConfig:window.savedConfig};
 });
 assert.equal(result.url,'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent');
 assert.equal(result.method,'POST');
 assert.equal(result.timeout,27000);
 assert.equal(result.apiKey,'fixture-google-key');
 assert.equal(result.body.generationConfig.responseMimeType,'application/json');
 const image=result.body.contents[0].parts.find(part=>part.inlineData).inlineData;
 assert.equal(image.mimeType,'image/png');
 assert.ok(image.data.startsWith('iVBOR'));
 assert.doesNotMatch(JSON.stringify(result.body),/合成判断题/);
 assert.deepEqual(result.savedConfig,{base:beforeSave.base,model:beforeSave.model,key:'fixture-google-key'});
 const downloads=[];
 p.on('download',download=>downloads.push(download.suggestedFilename()));
 await p.evaluate(()=>{
  window.showSaveFilePicker=async options=>{
   window.savePickerOptions=options;
   return {
    name:options.suggestedName,
    async createWritable(){
     return {
      async write(data){window.writtenReport=data;},
      async close(){window.closedReport=true;}
     };
    }
   };
  };
  fixtureRoot.getElementById('diag').click();
 });
 await p.waitForFunction(()=>fixtureRoot.getElementById('diagnostic-status').textContent.startsWith('已保存 '));
 const diagnostic=await p.evaluate(()=>{
  const output=fixtureRoot.getElementById('diagnostics');
  return {value:output.value,visible:!output.hidden,pickerOptions:window.savePickerOptions,
   written:window.writtenReport,closed:window.closedReport};
 });
 assert.ok(diagnostic.visible&&diagnostic.closed);
 assert.equal(diagnostic.pickerOptions.startIn,'desktop');
 assert.match(diagnostic.pickerOptions.suggestedName,/^mooc-helper-diagnostic-.+\.json$/);
 assert.equal(diagnostic.written,diagnostic.value+'\n');
 assert.deepEqual(downloads,[]);
 const {version}=JSON.parse(await readFile('package.json','utf8'));
 assert.equal(JSON.parse(diagnostic.value).version,version);
 assert.match(diagnostic.value,/合成图文请求通过/);
 assert.doesNotMatch(diagnostic.value,/fixture-google-key|old-relay-key/);
 await p.evaluate(()=>{
  window.showSaveFilePicker=async()=>{throw new DOMException('Cancelled','AbortError');};
  fixtureRoot.getElementById('diag').click();
 });
 await p.waitForFunction(()=>fixtureRoot.getElementById('diagnostic-status').textContent==='未保存诊断文件。');
 assert.equal(await p.evaluate(()=>fixtureRoot.getElementById('diag').disabled),false);
 await p.close();
});

test('custom API saves its own key and tests text without reusing a saved or draft key',async()=>{
 const p=await page();
 await p.evaluate(()=>{
  const attach=Element.prototype.attachShadow;
  Element.prototype.attachShadow=function(o){const root=attach.call(this,o);window.fixtureRoot=root;return root;};
  window.GM_getValue=()=>({base:'https://api.example.com/old/v1',model:'old-model',key:'old-key'});
  window.GM_setValue=(_,value)=>{window.savedConfig=value;};
  window.GM_registerMenuCommand=()=>{};
  window.GM_xmlhttpRequest=options=>{
   window.sentRequest=options;
   queueMicrotask(()=>options.onload({status:200,finalUrl:options.url,responseText:JSON.stringify({
    choices:[{message:{content:'{"status":"answered","selectedOptionIds":["option-1"]}'}}]
   })}));
   return {abort(){}};
  };
 });
 await p.addScriptTag({content:await readFile('dist/mooc-popup-helper.user.js','utf8')});
 const beforeSave=await p.evaluate(()=>{
  const $=id=>fixtureRoot.getElementById(id);
  const savedKeyValue=$('key').value;
  $('key').value='draft-old-key';
  $('key').dispatchEvent(new Event('input'));
  $('base').value='https://api.example.com/new/v1/chat/completions';
  $('base').dispatchEvent(new Event('input'));
  $('model').value='vendor/new-model';
  $('save').click();
  return {savedKeyValue,draftKeyValue:$('key').value,status:$('status').textContent,saved:window.savedConfig};
 });
 assert.deepEqual(beforeSave,{savedKeyValue:'',draftKeyValue:'',status:'切换 API 地址后，请重新填写密钥',saved:undefined});
 await p.evaluate(()=>{
  const $=id=>fixtureRoot.getElementById(id);
  $('key').value='new-key';
  $('key').dispatchEvent(new Event('input'));
  $('save').click();
  $('model').value='vendor/another-model';
  $('save').click();
  $('test-text').click();
 });
 await p.waitForFunction(()=>fixtureRoot.getElementById('status').textContent==='纯文本请求通过');
 const result=await p.evaluate(()=>({config:window.savedConfig,url:window.sentRequest.url,body:JSON.parse(window.sentRequest.data),authorization:window.sentRequest.headers.Authorization}));
 assert.deepEqual(result.config,{base:'https://api.example.com/new/v1/chat/completions',model:'vendor/another-model',key:'new-key'});
 assert.equal(result.url,result.config.base);
 assert.equal(result.body.model,result.config.model);
 assert.equal(typeof result.body.messages[1].content,'string');
 assert.equal(result.authorization,'Bearer new-key');
 await p.close();
});

const observed=()=>readFile('test/fixtures/observed-anchor.html','utf8');
test('observed anchor popup preserves all four multiple-choice options',async()=>{
 const p=await page(await observed());const r=await p.evaluate(async()=>{const s=await FixtureAPI.scan(document);return {q:s.question,stable:FixtureAPI.same(s),disabled:s.submit.matches(':disabled')};});
 assert.equal(r.q.kind,'multiple');assert.equal(r.q.title,'Which of these shapes have four sides? ( )');
 assert.deepEqual(r.q.options.map(o=>o.id),['option-1','option-2','option-3','option-4']);
 assert.deepEqual(r.q.options.map(o=>o.text),[
 'A. Square','B.Triangle','C.Pentagon','D.Rectangle'
 ]);assert.equal(r.q.images.length,0);assert.ok(r.stable&&r.disabled);await p.close();
});
test('observed popup supports radio judgement and preserves title/option image ownership',async()=>{
 const p=await page((await observed()).replaceAll('type="checkbox"','type="radio"'));const r=await p.evaluate(async()=>{
 const labels=[...document.querySelectorAll('.anchor-option')];labels.slice(2).forEach(e=>e.remove());
 labels[0].querySelector('.anchor-option-content').textContent='正确';labels[1].querySelector('.anchor-option-content').textContent='错误';
 const a=await FixtureAPI.scan(document);const canvas=document.createElement('canvas');canvas.width=4;canvas.height=4;
 for(const el of [document.querySelector('.rich-text-unit-renderer'),labels[1]]){const img=new Image();img.src=canvas.toDataURL();await img.decode();el.append(img);}
 const b=await FixtureAPI.scan(document);return {kind:a.question.kind,images:b.question.images.length,optionImages:b.question.options.map(o=>o.images.length)};
 });assert.deepEqual(r,{kind:'judgement',images:1,optionImages:[0,1]});await p.close();
});
test('observed popup snapshot invalidates on option reordering, title change and input type change',async()=>{
 const p=await page(await observed());const r=await p.evaluate(async()=>{
 const a=await FixtureAPI.scan(document);const list=document.querySelector('.mt-4');list.append(list.firstElementChild);const reordered=!FixtureAPI.same(a);
 const b=await FixtureAPI.scan(document);document.querySelector('.rich-text-unit-renderer').textContent='Next question';const changed=!FixtureAPI.same(b);
 const c=await FixtureAPI.scan(document);document.querySelector('input').type='radio';const typeChanged=!FixtureAPI.same(c);let code;
 try{await FixtureAPI.scan(document);}catch(e){code=e.code;}return {reordered,changed,typeChanged,code};
 });assert.deepEqual(r,{reordered:true,changed:true,typeChanged:true,code:'UNSUPPORTED_OPTIONS'});await p.close();
});
test('anchor classes without the observed video dialog are ignored',async()=>{
 const p=await page((await observed()).replace('role="dialog"','role="region"'));assert.equal(await p.evaluate(()=>FixtureAPI.scan(document)),null);await p.close();
});
test('observed popup single-choice label click is mapped and disabled submit is rejected',async()=>{
 const p=await page((await observed()).replaceAll('type="checkbox"','type="radio"'));const r=await p.evaluate(async()=>{
 const s=await FixtureAPI.scan(document);let target;const x=FixtureAPI.session(s,async el=>{target=el.tagName;el.click();});const sig=new AbortController().signal;
 await x.choose('option-3',sig);let submitCode;try{await x.submit(sig);}catch(e){submitCode=e.code;}
 return {kind:s.question.kind,target,selected:FixtureAPI.selected(s),submitCode};
 });assert.deepEqual(r,{kind:'single',target:'LABEL',selected:['option-3'],submitCode:'SUBMIT_UNAVAILABLE'});await p.close();
});
test('release preview has explicit status and visible output without AI or page clicks',async()=>{
 const p=await page(await observed());await p.evaluate(()=>{
 // Test-only interception permits assertions inside the release's closed shadow root.
 const attach=Element.prototype.attachShadow;Element.prototype.attachShadow=function(o){const r=attach.call(this,o);window.fixtureRoot=r;return r;};
 window.GM_getValue=(_,v)=>v;window.GM_setValue=()=>{};window.GM_deleteValue=()=>{};window.GM_registerMenuCommand=()=>{};
 window.GM_xmlhttpRequest=()=>{throw Error('Preview must not request');};window.fixtureClicks=0;
 document.querySelector('.mooc-video-player').addEventListener('click',()=>window.fixtureClicks++);
 });await p.addScriptTag({content:await readFile('dist/mooc-popup-helper.user.js','utf8')});
 await p.evaluate(()=>{fixtureRoot.querySelector('details').open=true;fixtureRoot.getElementById('preview').click();});
 await p.waitForFunction(()=>fixtureRoot.getElementById('status').textContent.startsWith('提取完成'));
 const r=await p.evaluate(()=>({output:JSON.parse(fixtureRoot.getElementById('output').textContent),open:fixtureRoot.querySelector('details').open,clicks:window.fixtureClicks,paused:fixtureRoot.getElementById('status').textContent.startsWith('提取完成'),outputFirst:Boolean(fixtureRoot.getElementById('output').compareDocumentPosition(fixtureRoot.querySelector('details'))&Node.DOCUMENT_POSITION_FOLLOWING)}));
 assert.equal(r.output.kind,'multiple');assert.equal(r.output.options.length,4);assert.deepEqual(r.output.alreadySelected,[]);assert.equal(r.open,false);assert.equal(r.clicks,0);assert.ok(r.paused&&r.outputFirst);
 await p.screenshot({path:'test-artifacts/observed-preview.png'});
 await p.evaluate(()=>{document.querySelector('.mooc-video-player__anchor-overlay').remove();fixtureRoot.getElementById('preview').click();});
 await p.waitForFunction(()=>fixtureRoot.getElementById('status').textContent==='未识别到弹题');await p.close();
});

async function calibrationPage({delayed=false,desktopFailure=false,retainPopup=false}={}){
 const p=await page(await observed());await p.exposeFunction('trustedCalibrationClick',(x,y)=>p.mouse.click(x,y));
 await p.evaluate(({delayed,desktopFailure,retainPopup})=>{
  const attach=Element.prototype.attachShadow;Element.prototype.attachShadow=function(o){const r=attach.call(this,o);window.fixtureRoot=r;return r;};
  window.GM_getValue=()=>({base:'https://api.example.com/v1',model:'example-model',key:'fixture-key'});window.GM_setValue=()=>{};window.GM_registerMenuCommand=()=>{};
  window.aiRequests=0;window.desktopRequests=0;window.courseClicks=0;window.submissions=0;
  document.querySelector('.mooc-video-player').addEventListener('click',()=>window.courseClicks++);
  window.GM_xmlhttpRequest=o=>{
   let aborted=false;const complete=()=>o.onload({status:200,responseText:JSON.stringify({choices:[{message:{content:JSON.stringify({status:'answered',selectedOptionIds:['option-1','option-4']})}}]})});
   if(o.url.includes('get-actions-key'))queueMicrotask(()=>o.onload({status:200,responseText:'fixture-action-auth'}));
   else{window.aiRequests++;if(delayed)window.releaseAnswer=complete;else queueMicrotask(complete);}
   return {abort(){aborted=true;window.requestAborted=aborted;}};
  };
  window.fetch=async(url,o)=>{
   if(url!='/ocs-script-actions'||o.headers['auth-token']!=='fixture-action-auth')throw Error('unexpected protocol');
   window.desktopRequests++;if(desktopFailure)return new Response('fail',{status:503});
   const data=JSON.parse(o.body);if(data.property!=='mouse.click')throw Error('unexpected action');await window.trustedCalibrationClick(...data.args);return new Response('ok');
  };
  const video=document.querySelector('video');window.fixtureTime=0;
  Object.defineProperty(video,'paused',{get:()=>false});Object.defineProperty(video,'currentTime',{get:()=>window.fixtureTime});setInterval(()=>window.fixtureTime+=0.2,40);
  document.querySelector('.mt-4').addEventListener('change',()=>{document.querySelector('button').disabled=!document.querySelector('input:checked');});
  document.querySelector('button').onclick=()=>{window.submissions++;if(!retainPopup)document.querySelector('.mooc-video-player__anchor-overlay').remove();};
 },{delayed,desktopFailure,retainPopup});
 await p.addScriptTag({content:await readFile('dist/mooc-popup-helper.user.js','utf8')});return p;
}
async function answerPreview(p){await p.evaluate(()=>fixtureRoot.getElementById('answer').click());await p.waitForFunction(()=>fixtureRoot.getElementById('status').textContent.startsWith('AI 答案已返回'));}
test('current-question AI preview maps IDs without course clicks and never runs on its own',async()=>{
 const p=await calibrationPage();await answerPreview(p);
 const r=await p.evaluate(()=>({answer:JSON.parse(fixtureRoot.getElementById('output').textContent),ai:aiRequests,clicks:courseClicks,desktop:desktopRequests,trial:fixtureRoot.getElementById('trial').disabled,start:fixtureRoot.getElementById('start').disabled}));
 assert.deepEqual(r.answer.selectedOptionIds,['option-1','option-4']);assert.match(r.answer.selectedOptions[1],/^D\./);assert.equal(r.ai,1);assert.equal(r.clicks,0);assert.equal(r.desktop,0);assert.equal(r.trial,false);assert.equal(r.start,false);
 await p.waitForTimeout(1100);assert.equal(await p.evaluate(()=>desktopRequests),0);await p.close();
});
test('single-question trial reuses reviewed answer, submits once, verifies playback and stays idle',async()=>{
 const p=await calibrationPage();await answerPreview(p);await p.evaluate(()=>{fixtureRoot.getElementById('trial').click();fixtureRoot.getElementById('trial').click();});
 await p.waitForFunction(()=>fixtureRoot.getElementById('status').textContent.startsWith('单题联调通过'));
 const r=await p.evaluate(()=>({ai:aiRequests,actions:desktopRequests,submissions,trial:fixtureRoot.getElementById('trial').disabled,start:fixtureRoot.getElementById('start').disabled}));
 assert.deepEqual(r,{ai:1,actions:3,submissions:1,trial:true,start:false});
 await p.evaluate(()=>{const old=document.querySelector('.mooc-video-player');old.insertAdjacentHTML('beforeend','<div class="mooc-video-player__anchor-overlay" role="dialog" aria-modal="true"><div class="rich-text-unit-renderer">Next question</div><label class="anchor-option"><input type="radio">A</label><label class="anchor-option"><input type="radio">B</label><button>提交</button></div>');});
 await p.waitForTimeout(1100);assert.equal(await p.evaluate(()=>desktopRequests),3);await p.close();
});
test('navigation cancels AI request and late answer cannot enable trial',async()=>{
 const p=await calibrationPage({delayed:true});await p.evaluate(()=>fixtureRoot.getElementById('answer').click());await p.waitForFunction(()=>aiRequests===1);
 await p.evaluate(()=>history.pushState({},'','/mooc/learn/other'));await p.waitForFunction(()=>window.requestAborted===true);
 await p.evaluate(()=>window.releaseAnswer());assert.equal(await p.evaluate(()=>fixtureRoot.getElementById('trial').disabled),true);assert.equal(await p.evaluate(()=>courseClicks),0);await p.close();
});
test('manual selection invalidates reviewed answer even before next poll',async()=>{
 const p=await calibrationPage();await answerPreview(p);await p.evaluate(()=>{document.querySelector('input').checked=true;fixtureRoot.getElementById('trial').click();});
 await p.waitForFunction(()=>fixtureRoot.getElementById('status').textContent==='EXTERNAL_SELECTION');assert.equal(await p.evaluate(()=>desktopRequests),0);await p.close();
});
test('desktop failure stops trial before selection or submission',async()=>{
 const p=await calibrationPage({desktopFailure:true});await answerPreview(p);await p.evaluate(()=>fixtureRoot.getElementById('trial').click());
 await p.waitForFunction(()=>fixtureRoot.getElementById('status').textContent==='DESKTOP_ACTION_FAILED');assert.deepEqual(await p.evaluate(()=>({actions:desktopRequests,submissions,selected:document.querySelectorAll('input:checked').length})),{actions:1,submissions:0,selected:0});await p.close();
});
test('pause during unknown submission prevents a second submit of the same question',async()=>{
 const p=await calibrationPage({retainPopup:true});await answerPreview(p);await p.evaluate(()=>fixtureRoot.getElementById('trial').click());await p.waitForFunction(()=>fixtureRoot.getElementById('status').textContent==='等待提交反馈');
 await p.evaluate(()=>fixtureRoot.getElementById('pause').click());await p.waitForFunction(()=>!fixtureRoot.getElementById('answer').disabled);
 await p.evaluate(()=>document.querySelectorAll('input').forEach(e=>e.checked=false));await answerPreview(p);await p.evaluate(()=>fixtureRoot.getElementById('trial').click());
 await p.waitForFunction(()=>fixtureRoot.getElementById('status').textContent==='SUBMISSION_UNCERTAIN');assert.equal(await p.evaluate(()=>submissions),1);await p.close();
});

test('automatic answering submits consecutive video popups and verifies playback each time',async()=>{
 const p=await calibrationPage();
 await p.evaluate(()=>{
  const player=document.querySelector('.mooc-video-player');
  const overlay=player.querySelector('.mooc-video-player__anchor-overlay');
  const next=overlay.cloneNode(true);
  next.querySelector('.rich-text-unit-renderer').textContent='Second independent video checkpoint';
  const submit=next.querySelector('button');
  submit.disabled=true;
  next.querySelector('.mt-4').addEventListener('change',()=>{
   submit.disabled=!next.querySelector('input:checked');
  });
  window.continueClicks=0;
  submit.addEventListener('click',()=>{
   window.submissions++;
   next.querySelectorAll('input').forEach(input=>{input.disabled=true;});
   submit.textContent='继续学习';
   submit.addEventListener('click',()=>{
    window.continueClicks++;
    next.remove();
   },{once:true});
  },{once:true});
  window.showNextCheckpoint=()=>player.append(next);
 });
 await p.evaluate(()=>fixtureRoot.getElementById('start').click());
 await p.waitForFunction(()=>window.submissions===1&&fixtureRoot.getElementById('status').textContent==='已答题并恢复播放');
 await p.evaluate(()=>window.showNextCheckpoint());
 await p.waitForFunction(()=>window.submissions===2&&fixtureRoot.getElementById('status').textContent==='已答题并恢复播放');
 const result=await p.evaluate(()=>({api:aiRequests,desktop:desktopRequests,submissions,continueClicks,
  running:fixtureRoot.getElementById('start').disabled}));
 assert.deepEqual(result,{api:2,desktop:0,submissions:2,continueClicks:1,running:true});
 await p.evaluate(()=>fixtureRoot.getElementById('pause').click());
 assert.equal(await p.evaluate(()=>fixtureRoot.getElementById('status').textContent),'已暂停');
 await p.close();
});

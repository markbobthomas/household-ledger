'use strict';
// Fictional, headless popup checks for desktop and Orion iPhone browsers.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../browser/amazon-ledger/popup.js'),'utf8');
const website='https://ledger.example.test';
const at='2026-11-28T21:30:00.000Z';
const ticks=()=>new Promise(resolve=>setTimeout(resolve,20));
async function boot({agent='iPhone',run=null,attempt=null,success=null,
 result=null,reply,failStatus=false,screenWidth=1440,touchPoints=0}={}){
 const controls=new Map();
 function element(id){
  if(!controls.has(id))controls.set(id,{
   id,disabled:false,hidden:false,value:'',textContent:'',title:'',
   listeners:{},addEventListener(name,fn){this.listeners[name]=fn}
  });
  return controls.get(id);
 }
 const storage={ledgerOrigin:website,autoEnabled:false,
  lastRunStatus:run,lastAutoAttempt:attempt,lastAutoSuccess:success,lastAutoResult:result};
 let onChange=null;
 const sent=[];
 const chrome={
  storage:{
   local:{async get(keys){const array=Array.isArray(keys)?keys:[keys];
    return Object.fromEntries(array.map(key=>[key,storage[key]]));
   },async set(data){Object.assign(storage,data);
    if(onChange&&data.lastRunStatus)
     onChange({lastRunStatus:{newValue:data.lastRunStatus}},'local');
   }},
   onChanged:{addListener(callback){onChange=callback}}
  },
  runtime:{async sendMessage(message){
   sent.push(message);
   if(message.type!=='LEDGER_AMAZON_STATUS')return {ok:true};
   if(failStatus)throw Error('Worker unavailable');
   return {ok:true,active:reply?.active||false,run:reply?.run===undefined?run:reply.run};
  }},
  permissions:{async request(){return true},async contains(){return true}}
 };
 const ctx={document:{getElementById:element},navigator:{userAgent:agent,maxTouchPoints:touchPoints},
  screen:{width:screenWidth},chrome,URL,Date,Promise,setTimeout,clearTimeout,console};
 vm.runInNewContext(source,ctx,{filename:'popup.js'});
 await ticks();
 return {el:element,storage,onChange,sent};
}
(async()=>{
 let p=await boot();
 assert.match(p.el('run-status').textContent,/No completed Amazon sync/);
 assert.equal(p.el('auto-toggle').disabled,true,'iPhone cannot enable untested automatic sync');
 assert.match(p.el('auto-details').textContent,/iPhone: background sync is unavailable/);
 assert.equal(p.el('run-now').hidden,false);

 p=await boot({attempt:at});
 assert.match(p.el('run-status').textContent,/Interrupted \/ not confirmed/);
 assert.match(p.el('run-details').textContent,/no recorded completion/);
 assert.doesNotMatch(p.el('run-details').textContent,/Notes saved: [1-9]/);

 const completed={status:'completed',startedAt:at,finishedAt:at,
  paymentsRead:4,ordersChecked:3,notes:2,possible:2,
  bankCandidates:5,pendingEligible:2,pendingMatched:1,pendingNotesSaved:1,
  pendingUnmatched:1,postedUnmatched:2,unreadable:1,truncated:true,
  protectedNotes:3,restored:1,notChecked:2,
  ambiguousCharges:1,combinedCharges:1,reviewDetails:[{date:'2026-11-24',amounts:[2000,1000],reason:'missing-or-ambiguous-amount'}],
  unmatchedDetails:[{date:'2026-11-24',amountCents:5641,pending:false,
    reason:'products-unreadable'}]};
 p=await boot({run:completed,reply:{run:completed,active:false}});
 assert.match(p.el('run-status').textContent,/Completed/);
 assert.match(p.el('run-details').textContent,/Payments read: 4/);
 assert.match(p.el('run-details').textContent,/Amazon entries needing review: 1/);
 assert.match(p.el('run-details').textContent,/Combined-order payments identified: 1/);
 assert.match(p.el('run-details').textContent,/Multiple or unclear amounts/);
 assert.match(p.el('run-details').textContent,/Notes saved: 2/);
 assert.match(p.el('run-details').textContent,/Possible matches: 2/);
 assert.match(p.el('run-details').textContent,/Pending eligible: 2/);
 assert.match(p.el('run-details').textContent,/Pending Notes newly saved: 1/);
 assert.match(p.el('run-details').textContent,/Pending still unmatched: 1/);
 assert.match(p.el('run-details').textContent,/Posted still unmatched: 2/);
 assert.match(p.el('run-details').textContent,/Existing personal Notes preserved: 3/);
 assert.match(p.el('run-details').textContent,/Recovered from earlier Amazon evidence: 1/);
 assert.match(p.el('run-details').textContent,/Payments beyond the 30-order scan limit: 2/);
 assert.match(p.el('run-details').textContent,/2026-11-24 · \$56\.41 · Amazon order products unreadable/);
 assert.match(p.el('run-details').textContent,/Only 30 linked orders checked/);
 assert.equal(p.el('run-now').disabled,false);

 const partial={...completed,coverage:false,coverageReason:'Payment page did not advance',
  oldest:'2026-12-01',pages:2,newPossible:0,previouslyNotedPossible:2,orderLimit:8,
  unmatchedDetails:[{date:'2026-12-20',amountCents:3082,pending:true,reason:'payment-not-read'}]};
 p=await boot({run:partial});
 assert.match(p.el('run-status').textContent,/Partial scan/);
 assert.match(p.el('run-details').textContent,/New Possible matches: 0/);
 assert.match(p.el('run-details').textContent,/Previously noted Possible matches rechecked: 2/);
 assert.match(p.el('run-details').textContent,/Oldest payment read: 2026-12-01/);
 assert.match(p.el('run-details').textContent,/Payments beyond the 8-order scan limit/);
 assert.match(p.el('run-details').textContent,/Amazon payment not found in partial scan/);
 const action={status:'needs-action',startedAt:at,finishedAt:at,
  stage:'Amazon Payments opened. Reopen extension and tap Sync now.'};
 p=await boot({run:action});
 assert.match(p.el('run-status').textContent,/Action needed/);
 assert.match(p.el('run-details').textContent,/Reopen extension/);
 assert.equal(p.el('run-now').disabled,false);
  const failed={status:'failed',startedAt:at,finishedAt:at,stage:'Amazon sign-in required'};
 p=await boot({run:failed});
 assert.match(p.el('run-status').textContent,/Failed/);
 assert.match(p.el('run-details').textContent,/Amazon sign-in required/);
 assert.match(p.el('run-details').textContent,/No new Notes were confirmed/);

 const running={status:'running',startedAt:new Date().toISOString(),
  stage:'Checking order details 2 of 4…'};
 p=await boot({run:running,reply:{run:running,active:true}});
 assert.match(p.el('run-status').textContent,/In progress/);
 assert.match(p.el('run-details').textContent,/Checking order details 2 of 4/);
 assert.equal(p.el('run-now').disabled,true,'Second Sync now cannot launch during active work');
 p.onChange({lastRunStatus:{newValue:completed}},'local');
 assert.match(p.el('run-details').textContent,/Notes saved: 2/,
  'Status display refreshes while popup stays open');

 p=await boot({run:running,failStatus:true});
 assert.match(p.el('run-details').textContent,/Status check unavailable/);
 assert.doesNotMatch(p.el('run-status').textContent,/Completed/);
 p=await boot({run:{status:'interrupted',startedAt:at,stage:'Browser stopped the scan'}});
 assert.match(p.el('run-status').textContent,/Interrupted/);
 assert.match(p.el('run-details').textContent,/Browser stopped the scan/);

 const spoofed=await boot({agent:'Macintosh Chrome desktop',screenWidth:390,touchPoints:5});
 assert.equal(spoofed.el('auto-toggle').disabled,true,
  'Orion iPhone spoofing a desktop user agent must not enable automatic sync');
 const stale=new Date(Date.now()-90000).toISOString();
 const stalled={status:'running',startedAt:stale,stageUpdatedAt:stale,stage:'Opening Amazon Payments…'};
 p=await boot({run:stalled,reply:{run:stalled,active:true}});
 assert.match(p.el('run-status').textContent,/Stalled/);
 assert.match(p.el('run-details').textContent,/No completed result is confirmed/);
 const desktop=await boot({agent:'Chrome desktop'});
 assert.equal(desktop.el('auto-toggle').disabled,false);
 await desktop.el('run-now').listeners.click();
 assert.equal(desktop.sent.find(x=>x.type==='LEDGER_AMAZON_CHECK_NOW')?.mode,'desktop');
 assert.equal(desktop.sent.find(x=>x.type==='LEDGER_AMAZON_CHECK_NOW')?.searchMissing,false);
 await desktop.el('search-missing').listeners.click();
 assert.equal(desktop.sent.filter(x=>x.type==='LEDGER_AMAZON_CHECK_NOW').at(-1)?.searchMissing,true);
 await spoofed.el('run-now').listeners.click();
 assert.equal(spoofed.sent.find(x=>x.type==='LEDGER_AMAZON_CHECK_NOW')?.mode,'foreground');
 console.log('Amazon extension popup: completed, failed, interrupted, in-progress, blocked worker and Orion iPhone automatic-off PASS');
})().catch(error=>{console.error(error);process.exitCode=1});

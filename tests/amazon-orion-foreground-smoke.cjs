'use strict';
// Fictional Orion-iPhone runtime fixture. Browser API support must still be
// verified on a real signed-in device; these tests guard the foreground flow.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../browser/amazon-ledger/background.js'),'utf8');
const id='113-1234567-7654321';
const origin='https://ledger.example.test';
const amazon='https://www.amazon.com/cpe/yourpayments/transactions';
(async()=>{
 const saved={ledgerOrigin:origin,autoEnabled:false};
 const tabs=new Map([[1,{id:1,url:origin+'/amazon-import',status:'complete',active:true}]]);
 const created=[],removed=[],scripts=[],stages=[];
 let nextId=1,listener;
 const chrome={
  runtime:{id:'orion-fixture',onMessage:{addListener(f){listener=f}},
   onStartup:{addListener(){}},onInstalled:{addListener(){}}},
  storage:{local:{async get(keys){
   return Object.fromEntries((Array.isArray(keys)?keys:[keys]).map(k=>[k,saved[k]]));
  },async set(x){Object.assign(saved,x);if(x.lastRunStatus)stages.push(x.lastRunStatus.stage)}}},
  permissions:{async contains(){return true}},
  alarms:{onAlarm:{addListener(){}},async clear(){},async create(){}},
  tabs:{
   async query(q={}){
    return [...tabs.values()].filter(tab=>!q.active||tab.active);
   },
   async create({url,active}){
    if(active)for(const tab of tabs.values())tab.active=false;
    const tab={id:++nextId,url,status:'complete',active};
    tabs.set(tab.id,tab);created.push(tab);return tab;
   },
   async get(id){return tabs.get(id)},
   async update(id,updates){
    if(updates?.active)for(const tab of tabs.values())tab.active=false;
    Object.assign(tabs.get(id),updates);return tabs.get(id);
   },
   async remove(id){removed.push(id);tabs.delete(id)},
   onUpdated:{addListener(){},removeListener(){}}
  },
  scripting:{async executeScript(opts){
   const tab=tabs.get(opts.target.tabId);
   assert.ok(tab,'Injected tab must exist');
   scripts.push({url:tab.url,files:opts.files,args:opts.args});
   if(opts.files)return [{result:true}];
   if(tab.url===amazon){
    if(!opts.args||typeof opts.args[0]==='boolean')return [{result:{complete:true,refunds:[],rows:[{
     transactionDate:'2026-11-22',amountCents:2950,orderId:id,
     kind:'charge',productScope:'order',titles:[]
    }]}}];
    assert.equal(opts.args[0],id);
    assert.match(String(opts.func),/DOMParser/,'Mobile fetch parses same-origin order HTML');
    return [{result:['Laundry detergent']}];
   }
   assert.equal(tab.url,origin+'/amazon-import');
   assert.equal(opts.args[0][0].amountCents,2950);
   assert.deepEqual(opts.args[0][0].titles,['Laundry detergent']);
   return [{result:{paymentRows:1,applied:1,savedNotes:1,
    possibleMatches:1,confirmedMatches:0,tinyFishAutomaticDisabled:true}}];
  }}
 };
 // Orion sometimes exposes a desktop Chrome user agent to its service worker.
 // Manual Sync now MUST still use foreground tabs without relying on UA.
 vm.runInNewContext(source,{chrome,navigator:{userAgent:'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/120.0'},
  URL,Date,Blob,setTimeout,clearTimeout,console},{filename:'background.js'});
 const send=(type)=>new Promise(resolve=>{
  const accepted=listener({type,mode:'foreground'},{id:'orion-fixture'},resolve);
  assert.equal(accepted,true);
 });
 const first=await send('LEDGER_AMAZON_CHECK_NOW');
 assert.equal(first.ok,true);
 assert.match(first.actionRequired,/Amazon Payments opened/);
 assert.equal(saved.lastRunStatus.status,'needs-action');
 assert.equal(saved.lastAutoSuccess,undefined);
 assert.equal(created.length,1);
 assert.equal(created[0].active,true,'Mobile must open Payments in foreground');
 assert.equal(created[0].url,amazon);
 assert.equal(scripts.length,0,'Mobile first tap must not launch a hidden scan');
 const second=await send('LEDGER_AMAZON_CHECK_NOW');
 assert.equal(second.ok,true);
 assert.equal(second.paymentsRead,1);
 assert.equal(second.notes,1);
 assert(stages.some(stage=>/Foreground scan: reading visible Amazon Payments/.test(stage)),
  'Manual Sync now must enter the foreground path despite desktop service-worker UA');
 assert(!stages.some(stage=>/Opening Amazon Payments/.test(stage)),
  'Desktop hidden-tab stage must be unreachable for any manual run');
 assert.equal(saved.lastRunStatus.status,'completed');
 assert.equal(saved.lastRunStatus.notes,1);
 assert.equal(created.length,1,'Mobile sync never opens inactive Amazon or Ledger tabs');
 assert.deepEqual(removed,[],'Existing browser tabs remain open');
 assert.equal(tabs.get(1).active,true,'Signed-in Ledger is brought to the foreground to save');
 const result=await send('LEDGER_AMAZON_STATUS');
 assert.equal(result.run.status,'completed');
 assert.equal(result.active,false);
 assert.equal(scripts.filter(x=>x.files?.[0]==='payment-scraper.js').length,1);
 const priorSuccess=saved.lastAutoSuccess;
 tabs.delete(1);
 // User returns to the already-open Payments tab before trying without Ledger.
 for(const tab of tabs.values())tab.active=tab.url===amazon;
 const missing=await send('LEDGER_AMAZON_CHECK_NOW');
 assert.equal(missing.ok,true);
 assert.equal(saved.lastRunStatus.status,'needs-action');
 assert.match(missing.actionRequired,/Open your signed-in Ledger/);
 assert.equal(saved.lastAutoSuccess,priorSuccess,'Action needed must not erase prior confirmed success');
 assert.equal(scripts.length,4,'Without Ledger tab no new payment read or upload');
 console.log('Orion desktop-spoofed UA: manual foreground two-tap, matching, status, no hidden tabs PASS');
})().catch(error=>{console.error(error);process.exitCode=1});

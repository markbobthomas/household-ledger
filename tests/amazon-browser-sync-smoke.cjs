'use strict';
const assert=require('node:assert/strict');
const S=require('../browser/amazon-ledger/scraper.js');
const fake=(text,products)=>{
 const links=products.map(p=>({textContent:p}));
 return {textContent:text,querySelectorAll:()=>links};
};
const id='113-1234567-7654321';
const text='ORDER PLACED Nov 22, 2026 ORDER TOTAL $29.50 ORDER # '+id+' Delivered';
const card=fake(text,['Laundry detergent, 50 oz']);
const out=S.parseCard(card);
assert.deepEqual(out.row,{orderId:id,date:'2026-11-22',title:'Laundry detergent, 50 oz',cents:2950});
assert.equal(S.parseDate('Feb 30, 2026'),'');
assert.equal(S.parseDate('September 9, 2026'),'2026-09-09');
assert.equal(S.parseMoney('$1,234.56'),123456);
assert.equal(S.parseMoney('$2.0'),null);
const ambiguous=S.parseCard(fake(text+' 2 items',['Laundry detergent','Kids jacket']));
assert.equal(ambiguous.reason,'multi-item-or-unreadable');
const multiOnlyOneTitle=S.parseCard(fake(text+' 3 items',['Laundry detergent']));
assert.equal(multiOnlyOneTitle.reason,'multi-item-or-unreadable');
const missingCharge=S.parseCard(fake('ORDER PLACED Nov 22, 2026 ORDER # '+id,['Laundry detergent']));
assert.equal(missingCharge.reason,'date-or-charge-unknown');
const duplicateOrders=S.parseCard(fake(text+' 113-9999999-9999999',['Laundry detergent']));
assert.equal(duplicateOrders.reason,'invalid-order');
const seen=new Set(),fixture={querySelectorAll:()=>[card,card,ambiguous]};
const extracted=S.scanDocument(fixture,seen);
assert.equal(extracted.rows.length,1);
assert.equal(extracted.seenCount,1);
const csv=S.toCSV([{...out.row,title:'Detergent, "Premium"\n100 oz'}]);
assert.match(csv,/"Detergent, ""Premium"" 100 oz"/);
const A=require('../pilot/amazon-import.cjs');
const rows=A.extractCSV(csv);
assert.equal(rows.length,1);
assert.equal(rows[0].cents,2950);
const match=A.match(rows,{t:{id:'t',merchant:'Amazon Marketplace',name:'AMAZON',date:'2026-11-24',amount:29.50,pending:false}},{categoryOverrides:{}},['Home & Maintenance','Uncategorized']);
assert.equal(match.matches.length,1);
assert.equal(match.matches[0].lines[0].category,'Home & Maintenance');
assert.equal(match.matches[0].lines.reduce((a,l)=>a+l.cents,0),2950);
const fs=require('node:fs'),path=require('node:path');
const manifest=JSON.parse(fs.readFileSync(path.join(__dirname,'../browser/amazon-ledger/manifest.json'),'utf8'));
assert.equal(manifest.manifest_version,3);
assert.ok(!manifest.permissions.includes('cookies'));
assert.ok(!manifest.host_permissions,'No always-on host permission');
const background=fs.readFileSync(path.join(__dirname,'../browser/amazon-ledger/background.js'),'utf8');
assert.ok(background.includes('new File([csv]'),'Uses existing authenticated import page');

assert(manifest.permissions.includes('alarms'),'Periodic sync must declare MV3 alarms');
assert.ok(!manifest.permissions.includes('cookies'),'No Amazon cookie API or stored credentials');
const vm=require('node:vm');
async function verifyFastPageLoadAndTimeout(){
 // Browser page may finish while the initial tabs.get Promise is pending.
 // The listener must be installed before that event and always cleaned up.
 const listeners=new Set();let issueComplete=true,getCalls=0;
 const chrome={
  runtime:{id:'race-fixture',onMessage:{addListener(){}},
   onStartup:{addListener(){}},onInstalled:{addListener(){}}},
  alarms:{onAlarm:{addListener(){}}},
  tabs:{
   onUpdated:{addListener(fn){listeners.add(fn)},removeListener(fn){listeners.delete(fn)}},
   get(id){
    getCalls++;
    if(issueComplete)Promise.resolve().then(()=>{
     for(const listener of [...listeners])
      listener(id,{status:'complete'},{id,status:'complete',url:'https://www.amazon.com/'});
    });
    return Promise.resolve({id,status:'loading'});
   }
  }
 };
 const ctx=vm.createContext({chrome,URL,Date,Blob,setTimeout,clearTimeout,console});
 vm.runInContext(background,ctx,{filename:'background.js'});
 const loaded=await vm.runInContext('loaded(42,100)',ctx);
 assert.equal(loaded.status,'complete','Fast page-completed event must not be missed');
 assert.equal(listeners.size,0,'Listener removed after completion');
 issueComplete=false;
 await assert.rejects(vm.runInContext('loaded(43,25)',ctx),
  /did not finish loading/,'A stalled page returns a bounded failure');
 assert.equal(listeners.size,0,'Timeout removes the registered listener');
 assert.equal(getCalls,2);
 assert(background.includes('loaded(tab.id,11000)'),
  'Individual order pages have a shorter load bound');
 console.log('Amazon extension: fast tab completion and bounded timeout cleanup PASS');
}
(async()=>{
 await verifyFastPageLoadAndTimeout();
 const fixtureCsv=csv;
 const payment={transactionDate:new Date().toISOString().slice(0,10),
  amountCents:2950,orderId:id,kind:'charge',productScope:'order',titles:[]};
 const saved={ledgerOrigin:'https://ledger.example.test',autoEnabled:false};
 const tabs=new Map(),created=[],removed=[],alarmCalls=[],uploads=[];
 let tabCounter=0,listener=null,alarmListener=null,onStartup=null,onInstalled=null,allowAmazon=true,amazonRedirect=false;
 let pauseNextAmazon=false,releaseAmazonPause=null;
 let existingPaymentTabs=[],expectedPaymentCount=1,historyFixture=false,targets=[];
 const scannedTabs=[],orderReads=[],historyPage=new Map(),searches=[];
 const digitalPayment={...payment,orderId:'D01-1234567-7654321',amountCents:771};
 const richPayment={...payment,transactionDate:new Date(Date.now()-15*86400000).toISOString().slice(0,10),orderId:'113-5555555-5555555',amountCents:2951};
 const oldPayment={...payment,transactionDate:new Date(Date.now()-48*86400000).toISOString().slice(0,10),orderId:'113-6666666-6666666',amountCents:2952};
 const fakeChrome={
  runtime:{id:'extension-fixture',onMessage:{addListener(fn){listener=fn}},
   onStartup:{addListener(fn){onStartup=fn}},onInstalled:{addListener(fn){onInstalled=fn}}},
  storage:{local:{
   async get(keys){
    return Object.fromEntries((Array.isArray(keys)?keys:[keys]).map(k=>[k,saved[k]]));
   },async set(obj){Object.assign(saved,obj)}
  }},
  permissions:{async contains({origins}){
   return origins.every(x=>x==='https://www.amazon.com/*'?allowAmazon:
    x==='https://ledger.example.test/*');
  }},
  alarms:{onAlarm:{addListener(fn){alarmListener=fn}},
   async clear(name){alarmCalls.push({action:'clear',name})},
   async create(name,params){alarmCalls.push({action:'create',name,...params})}
  },
  tabs:{
   async query(){return existingPaymentTabs.map(id=>tabs.get(id)).filter(Boolean)},
   async get(id){return tabs.get(id)},
   async create({url,active}){
    if(pauseNextAmazon&&url.includes('/cpe/yourpayments/transactions')){
     pauseNextAmazon=false;
     await new Promise(resolve=>{releaseAmazonPause=resolve});
    }
    const tab={id:++tabCounter,url:amazonRedirect&&url.includes('amazon.com')?
      'https://www.amazon.com/ap/signin':url,status:'complete',active};
    tabs.set(tab.id,tab);created.push(tab);return tab;
   },
   async remove(id){removed.push(id);tabs.delete(id)},
   async update(id){return tabs.get(id)},
   onUpdated:{addListener(){},removeListener(){}}
  },
  scripting:{async executeScript(options){
   const tab=tabs.get(options.target.tabId);
   assert.ok(tab,'Cannot inject into an unknown tab');
   if(options.files){
    assert(['scraper.js','payment-scraper.js'].includes(options.files[0]));
    return [{result:true}];
   }
   if(tab.url.includes('/cpe/yourpayments/transactions')){
    const page=historyPage.get(tab.id)||0;
    if(String(options.func).includes('Search by amount, order ID, or descriptor')){
     searches.push(...options.args);
     assert.equal(options.args.length,1,'Only the amount can be passed to Amazon');
     assert.equal(options.args[0],771);
     return [{result:{available:true,changed:true,rows:[digitalPayment],refunds:[{...digitalPayment,kind:'refund',status:'credited'}]}}];
    }
    if(String(options.func).includes('nextControl')){
     if(!historyFixture||page>=2)return [{result:false}];
     historyPage.set(tab.id,page+1);return [{result:true}];
    }
    scannedTabs.push(tab.id);
    return [{result:{complete:true,rows:historyFixture?[payment,richPayment,oldPayment].slice(page,page+1):[payment],
     refunds:historyFixture?[]:[{...payment,kind:'refund',amountCents:100,status:'credited',orderId:'113-7777777-7777777'}],pages:1,skipped:{}}}];
   }
   if(tab.url.includes('/gp/your-account/order-details')||tab.url.includes('/gp/digital/your-account/order-summary.html')){
    orderReads.push(new URL(tab.url).searchParams.get('orderID'));
    return [{result:['Laundry detergent, 50 oz']}];
   }
   if(tab.url.includes('amazon.com'))return [{result:await options.func()}];
   assert(tab.url.startsWith('https://ledger.example.test/amazon-import'));
   return [{result:await options.func(...(options.args||[]))}];
  }}
 };
 const fetch=async(url,options={})=>{
  if(url==='/api/ledger/amazon-review')return {ok:true,
   headers:{get:k=>k==='x-ledger-revision'?'a'.repeat(64):null},json:async()=>({browserTargets:targets})};
  if(url==='/api/ledger/amazon-browser-import'){
   uploads.push({url,options});
   assert.equal(options.method,'POST');
   assert.equal(options.credentials,'same-origin');
   assert.equal(options.headers['X-Pilot-Action'],'1');
   assert.equal(options.headers['X-Ledger-Revision'],'a'.repeat(64));
   const body=JSON.parse(options.body);
   const charges=body.payments.filter(p=>p.kind==='charge');
   assert.equal(charges.length,expectedPaymentCount);
   assert.equal(charges[0].orderId,id);
   assert.deepEqual(charges[0].titles,['Laundry detergent, 50 oz']);
   assert.equal(charges[0].productScope,'order');
   assert.equal(charges[0].detailStatus,'read');
   return {ok:true,json:async()=>({paymentRows:1,applied:1,savedNotes:1,
    possibleMatches:1,confirmedMatches:0,eligibleBankCharges:1,
    pendingEligibleBankCharges:0,pendingMatchedBankCharges:0,
    pendingNotesSaved:0,pendingUnmatchedBankCharges:0,
    postedUnmatchedBankCharges:0,unmatchedBankCharges:0,
    tinyFishAutomaticDisabled:true})};
  }
  throw Error('Unexpected private Ledger route: '+url);
 };
 vm.runInNewContext(background,{chrome:fakeChrome,URL,Date,Blob,fetch,setTimeout,
  clearTimeout,console,LedgerAmazonScraper:{scan:()=>({csv:fixtureCsv,items:1,pages:1,skipped:0})}},
  {filename:'background.js'});
 function send(type,extra={}){
  return new Promise((resolve,reject)=>{
   if(!listener({type,...extra},{id:'extension-fixture'},resolve))
    reject(Error('Extension did not accept '+type));
  });
 }
 onStartup();await new Promise(r=>setTimeout(r,0));
 assert.equal(alarmCalls.filter(c=>c.action==='create').length,0,'Automatic sync off by default');
 assert.equal((await send('LEDGER_AMAZON_AUTO_ENABLE')).enabled,true);
 assert.equal(saved.autoEnabled,true);
 assert.equal(alarmCalls.find(c=>c.action==='create')?.periodInMinutes,360);
 const first=await send('LEDGER_AMAZON_AUTO_NOW');
 assert.equal(first.ok,true);
 assert.equal(first.applied,1);
 assert.equal(uploads.length,1);
 assert.equal(created.length,3,'Browser reads payment, linked order and private Ledger tabs');
 assert.equal(removed.length,3,'All temporary tabs close after successful save');
 assert.ok(saved.lastAutoSuccess);
 assert.equal(saved.lastAutoResult.applied,1);
 assert.equal(saved.lastAutoResult.possible,1);
 assert.equal(saved.lastAutoError,'');
 assert.equal(saved.lastRunStatus.status,'completed','A completed run must persist explicit completion');
 assert.equal(saved.lastRunStatus.paymentsRead,1);
 assert.equal(saved.lastRunStatus.notChecked,0,'Refunds do not count against linked-order cap');
 assert.equal(saved.lastRunStatus.coverage,false,'Short history is explicitly partial');
 assert.equal(saved.lastRunStatus.pages,1);
 assert.equal(saved.lastRunStatus.notes,1,'Saved Notes are visible even after the popup closes');
 assert.equal(saved.lastRunStatus.bankCandidates,1);
 assert.equal(saved.lastRunStatus.pendingEligible,0);
 assert.equal(saved.lastRunStatus.unmatched,0);
 assert.equal(saved.lastRunStatus.restored,0);
 assert.equal(saved.lastRunStatus.unmatchedDetails.length,0);
 const completed=await send('LEDGER_AMAZON_STATUS');
 assert.equal(completed.ok,true);
 assert.equal(completed.run.status,'completed');
 assert.equal(completed.run.notes,1);
 assert.equal(completed.active,false);
 assert(!Object.hasOwn(saved,'amazonPassword'),'No Amazon password is persisted');
 assert(!Object.hasOwn(saved,'orderCsv'),'No order CSV is persisted');
 alarmListener({name:'ledger-amazon-every-six-hours'});
 await new Promise(r=>setTimeout(r,25));
 assert.equal(uploads.length,2,'Scheduled alarm imports without another click');
 amazonRedirect=true;
 const failed=await send('LEDGER_AMAZON_AUTO_NOW');
 assert.equal(failed.ok,false,'Amazon sign-in interruption is not a success');
 assert.match(failed.error,/sign-in or verification/);
 assert.match(saved.lastAutoError,/sign-in or verification/);
 assert.equal(saved.lastRunStatus.status,'failed','A failed scan must not appear completed');
 assert.match(saved.lastRunStatus.stage,/sign-in or verification/);
 assert.equal(removed.length,7,'Amazon tab closes even on failed sign-in');
 const prior=uploads.length;
 assert.equal((await send('LEDGER_AMAZON_AUTO_DISABLE')).enabled,false);
 assert.equal(saved.autoEnabled,false);
 alarmListener({name:'ledger-amazon-every-six-hours'});
 await new Promise(r=>setTimeout(r,10));
 assert.equal(uploads.length,prior,'No import occurs after disabling');
 assert.equal(created.length,7,'No new background tabs after disabling');
 assert.equal(typeof onInstalled,'function');
 // While a run is in progress, reopening the popup can obtain its persisted
 // stage; duplicate clicks must not start another charge scan.
 amazonRedirect=false;pauseNextAmazon=true;
 await send('LEDGER_AMAZON_AUTO_ENABLE');
 const inFlight=send('LEDGER_AMAZON_AUTO_NOW');
 await new Promise(resolve=>setTimeout(resolve,0));
 const active=await send('LEDGER_AMAZON_STATUS');
 assert.equal(active.active,true);
 assert.equal(active.run.status,'running');
 assert.match(active.run.stage,/Opening Amazon Payments/);
 const duplicate=await send('LEDGER_AMAZON_CHECK_NOW');
 assert.equal(duplicate.busy,true,'Repeated Sync now cannot overlap another run');
 assert.equal(saved.lastRunStatus.status,'running');
 assert.equal(typeof releaseAmazonPause,'function');
 releaseAmazonPause();
 const final=await inFlight;
 assert.equal(final.ok,true);
 assert.equal((await send('LEDGER_AMAZON_STATUS')).run.status,'completed');
 // A suspended/killed Orion worker may leave a persisted running snapshot.
 // If no in-memory job exists, mark it interrupted, never successful.
 saved.lastRunStatus={status:'running',startedAt:'2026-11-28T21:30:00Z',
  stage:'Checking orders…',ledgerOrigin:'https://ledger.example.test'};
 const interrupted=await send('LEDGER_AMAZON_STATUS');
 assert.equal(interrupted.active,false);
 assert.equal(interrupted.run.status,'interrupted');
 assert.match(interrupted.run.stage,/No new Notes are confirmed/);
 // Desktop Sync now must scan and save in one click with automatic sync OFF.
 assert.equal((await send('LEDGER_AMAZON_AUTO_DISABLE')).enabled,false);
 const beforeUploads=uploads.length,beforeCreated=created.length,beforeRemoved=removed.length;
 const desktopManual=await send('LEDGER_AMAZON_CHECK_NOW',{mode:'desktop'});
 assert.equal(desktopManual.ok,true);
 assert.equal(desktopManual.actionRequired,undefined,'No second click on desktop');
 assert.equal(desktopManual.paymentsRead,1);
 assert.equal(desktopManual.notes,1);
 assert.equal(uploads.length,beforeUploads+1,'Desktop manual reaches Ledger importer');
 assert.equal(created.length,beforeCreated+3,'Desktop opens Amazon/order/Ledger tabs');
 assert.equal(removed.length,beforeRemoved+3,'Desktop closes temporary tabs');
 assert(created.slice(beforeCreated).every(tab=>tab.active===false));
 assert.equal(saved.lastRunStatus.status,'completed');
 // Traverse three explicit pages, retain both in-range charges, and do
 // not alter or close any existing owner tabs. Prioritize the older missing Note.
 const initialTabs=created.length,initialRemoved=removed.length,initialUploads=uploads.length;
 const ownerTab={id:++tabCounter,url:'https://www.amazon.com/cpe/yourpayments/transactions',
  status:'complete',active:true};
 tabs.set(ownerTab.id,ownerTab);existingPaymentTabs=[ownerTab.id];
 historyFixture=true;expectedPaymentCount=2;
 targets=[{date:richPayment.transactionDate,amountCents:richPayment.amountCents}];
 const beforeReads=orderReads.length;
 const history=await send('LEDGER_AMAZON_CHECK_NOW',{mode:'desktop'});
 assert.equal(history.ok,true);
 assert.equal(history.paymentsRead,3,'All three pages accumulated including coverage boundary');
 assert.equal(history.pages,3);
 assert.equal(history.coverage,true);
 assert.equal(history.oldest,oldPayment.transactionDate);
 assert.equal(uploads.length,initialUploads+1);
 assert.equal(orderReads[beforeReads],richPayment.orderId,'Missing Note takes priority over newer order');
 assert.equal(created.length,initialTabs+4,'Dedicated Payments, two order details, Ledger');
 assert.equal(removed.length,initialRemoved+4,'Only temporary tabs close');
 assert(tabs.has(ownerTab.id)&&!scannedTabs.includes(ownerTab.id),'Owner tab preserved untouched');
 console.log('Desktop multi-page history, coverage and missing-Note priority PASS');
 historyFixture=false;targets=[{date:payment.transactionDate,amountCents:771}];
 expectedPaymentCount=1;
 await send('LEDGER_AMAZON_CHECK_NOW',{mode:'desktop'});
 assert.deepEqual(searches,[],'Normal sync does not send any bank-derived amounts to Amazon');
 expectedPaymentCount=2;
 const searched=await send('LEDGER_AMAZON_CHECK_NOW',{mode:'desktop',searchMissing:true});
 assert.equal(searched.ok,true,searched.error);
 assert.deepEqual(searches,[771]);
 assert.equal(searched.searchAttempts,1);
 assert.equal(searched.searchRecovered,2);
 assert.equal(searched.searchUnavailable,0);
 assert.equal(searched.paymentsRead,2);
 assert(orderReads.includes(digitalPayment.orderId),'Digital order read through its dedicated summary URL');
 const uploaded=JSON.parse(uploads.at(-1).options.body).payments;
 assert(uploaded.some(p=>p.kind==='charge'&&p.orderId===digitalPayment.orderId&&p.detailStatus==='read'));
 assert(uploaded.some(p=>p.kind==='refund'&&p.orderId===digitalPayment.orderId));
 assert.equal(saved.lastRunStatus.searchRecovered,2);
 assert(tabs.has(ownerTab.id),'Search never alters or closes owner tabs');
 console.log('Opt-in amount search, digital order lookup and charge/refund upload PASS');
 console.log('Desktop one-click payment/order/Notes save with auto OFF PASS');
 console.log('Payment-first six-hour Amazon sync: alarm, order details, private save, status, sign-in recovery, disable PASS');
})().catch(error=>{console.error(error);process.exitCode=1});

console.log('Amazon browser sync: conservative extraction, CSV interop, bank matching, extension permissions PASS');

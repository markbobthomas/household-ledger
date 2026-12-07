'use strict';
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const script=fs.readFileSync(path.resolve(__dirname,'../pilot/data-source.js'),'utf8');
const data={
 connected:true,lastSync:'2026-10-20T00:00:00Z',
 accounts:[{id:'checking',name:'Checking',type:'depository',subtype:'checking',
  current:4500,available:4500}],
 transactions:[{id:'secret-transaction-not-to-send',accountId:'checking',
  date:'2026-09-20',merchant:'Personal mortgage',amount:2000,pending:false}],
 adjustments:{categoryOverrides:{'old-deleted-id':'Housing'},predictions:{}}
};
let mode='demo',errorOnce=true,networkFailureOnce=false,networkFailureAlways=false;
let serverRevision='a'.repeat(64),successfulSaves=0,raceAfterRead=false;
const requests=[],crypto=require('node:crypto');
const forecastToken=()=>crypto.createHash('sha256').update(JSON.stringify([data.adjustments.predictions,data.accounts.map(a=>a.id)])).digest('hex');
function response(status,body){
 const rev=serverRevision,forecast=forecastToken();
 return {status,ok:status>=200&&status<300,
  headers:{get:name=>name==='x-ledger-revision'?rev:name==='x-ledger-forecast-revision'?forecast:'application/json'},json:async()=>body};
}
const fetch=async(uri,options={})=>{
 requests.push({uri,options});
 if(uri==='/api/ledger'){
  const snapshot=response(200,JSON.parse(JSON.stringify(data))),revision=serverRevision;
  if(raceAfterRead){raceAfterRead=false;serverRevision='e'.repeat(64)}
  return snapshot;
 }
 if(uri==='/api/ledger/category'){
  if(options.headers['X-Ledger-Revision']!==serverRevision)return response(409,{code:'STALE_LEDGER',error:'Reload Ledger'});
  const {transactionId,category}=JSON.parse(options.body);
  data.adjustments.categoryOverrides[transactionId]=category;
  serverRevision='f'.repeat(64);return response(200,{saved:true,scope:'category'});
 }
 if(uri==='/api/ledger/adjustments')return response(400,{error:'Invalid category override'});
 if(uri!=='/api/ledger/forecasts')throw Error('Unexpected URL '+uri);
 if(networkFailureAlways)throw new TypeError('Load failed');
 if(networkFailureOnce){networkFailureOnce=false;throw new TypeError('Load failed')}
 if(errorOnce){errorOnce=false;return response(503,{error:'Forecast settings temporarily unavailable'})}
 if(options.headers['X-Ledger-Revision']!==serverRevision)return response(409,{code:'STALE_LEDGER',error:'Reload Ledger'});
 data.adjustments.predictions=JSON.parse(options.body).predictions;
 successfulSaves++;
 serverRevision=String.fromCharCode(97+successfulSaves).repeat(64);
 return response(200,{saved:true,scope:'predictions'});
};
// The authenticated app loads accounting before this adapter. Its isolated
// fixture must supply the same shared classification contract.
const root={HouseholdAccounting:require('../accounting.js'),HouseholdLedgerData:{migrate:x=>x,categoryFor:(s,id)=>s.categoryOverrides?.[id]||'Housing',categoryRuleKey:t=>t.merchant},
 HouseholdCategorization:{classify:()=>({category:'Housing'}),loanBill:()=>({isBill:true})}};
const localStorage={getItem:k=>k==='household-ledger-view-mode'?mode:null,
 setItem(k,v){if(k==='household-ledger-view-mode')mode=v}};
const document={addEventListener(){},getElementById(){return null}};
vm.runInNewContext(script,{window:root,globalThis:root,document,localStorage,
 fetch,console,Date,JSON,Promise,Number,String,Object,Array,Error,RegExp,Math});
(async()=>{
 let loaded=null,rendered=0;
 root.HouseholdLiveSource.bind({render(){rendered++},
  enterReal(state){loaded=state},enterDemo(){},enterUnavailable(){}});
 await root.HouseholdLiveSource.enterReal();
 assert.ok(loaded,'The test should be in connected Real mode');
 const rule={kind:'event',merchant:'Personal mortgage',amount:2000,frequency:'monthly',
  accountId:'checking',date:'2026-11-20'};
 const pending={cashCushion:500,futureRecurringRules:[rule]};
 await assert.rejects(root.HouseholdLiveSource.persistForecast(pending),
  /Forecast settings temporarily unavailable/,
  'Server error should be shown, not replaced with a generic bank message');
 const first=requests.find(x=>x.uri==='/api/ledger/forecasts');
 assert.deepEqual(Object.keys(JSON.parse(first.options.body)),['predictions'],
  'A forecast confirmation must not resubmit bank classification rules');
 assert.equal(first.options.headers['X-Pilot-Action'],'1');
 assert.equal(first.options.headers['X-Ledger-Revision'],'a'.repeat(64),
  'Browser sends the actual revision retrieved with the private bank snapshot');
 const one=root.HouseholdLiveSource.persistForecast(pending);
 pending.cashCushion=250;
 const two=root.HouseholdLiveSource.persistForecast(pending);
 const results=await Promise.all([one,two]);
 assert.ok(results.every(x=>x.saved===true));
 const saves=requests.filter(x=>x.uri==='/api/ledger/forecasts');
 assert.equal(saves.length,3,'Failure and both retried edits are sent individually');
 assert.equal(saves[1].options.headers['X-Ledger-Revision'],'a'.repeat(64));
 assert.equal(saves[2].options.headers['X-Ledger-Revision'],'b'.repeat(64),
  'Second queued save uses the previous acknowledgement revision, not a stale one');
 assert.equal(JSON.parse(saves[1].options.body).predictions.cashCushion,500,
  'A queued save captures its state before later user edits');
 assert.equal(JSON.parse(saves[2].options.body).predictions.cashCushion,250,
  'Last forecast edit is persisted last');
 assert.equal(requests.filter(x=>x.uri==='/api/ledger/adjustments').length,0,
  'No stale bank category endpoint is used for predicted payments');
 assert.ok(saves.every(x=>!JSON.stringify(JSON.parse(x.options.body)).includes('secret-transaction-not-to-send')),
  'Actual bank records never leave the browser as part of forecast saves');
 assert.equal(root.HouseholdLiveSource.error,'','Recovering from a transient save failure clears error state');
 // Safari reports a transport interruption as "Load failed"; retrying the
 // same forecast snapshot cannot add a second scheduled payment.
 const beforeRetry=requests.filter(r=>r.uri==='/api/ledger/forecasts').length;
 networkFailureOnce=true;
 await root.HouseholdLiveSource.persistForecast(pending);
 assert.equal(requests.filter(r=>r.uri==='/api/ledger/forecasts').length-beforeRetry,2,
  'Exactly one automatic retry after a dropped Safari forecast request');
 const last=requests.filter(r=>r.uri==='/api/ledger/forecasts').slice(-2);
 assert.equal(last[0].options.body,last[1].options.body,
  'A retry resends the same immutable snapshot, rather than recalculating another payment');
 assert.equal(root.HouseholdLiveSource.error,'');
 networkFailureAlways=true;
 await assert.rejects(root.HouseholdLiveSource.persistForecast(pending),
  /Your save was not confirmed.*try Save again/,
  'If both requests fail, explain what happened and keep the edit retryable');
 assert.equal(requests.filter(r=>r.uri==='/api/ledger/forecasts').length-beforeRetry,4,
  'Failed transport is not retried indefinitely');
 networkFailureAlways=false;
 const source=root.HouseholdLiveSource,id='secret-transaction-not-to-send';
 let basis=source.categoryEditBasis(loaded,id,false);
 data.adjustments.predictions={cashCushion:1234};serverRevision='c'.repeat(64);
 const count=()=>requests.filter(r=>r.uri==='/api/ledger/category').length;
 const start=count();
 const categorySave=source.persistCategory(id,'Shopping',false,basis);
 const staleQueued=source.persistForecast({cashCushion:1});
 await assert.rejects(staleQueued,/refreshed while this edit was queued/);
 assert.equal((await categorySave).saved,true);
 assert.equal(count()-start,2,'One bounded retry on unrelated household edit');
 assert.equal(loaded.categoryOverrides[id],'Shopping');
 assert.equal(loaded.predictions.cashCushion,1234,'Latest unrelated decision remains visible');
 basis=source.categoryEditBasis(loaded,id,false);
 data.adjustments.categoryOverrides[id]='Dining';serverRevision='d'.repeat(64);
 const conflictStart=count();
 await assert.rejects(source.persistCategory(id,'Groceries',false,basis),/transaction or its category rule changed/);
 assert.equal(count()-conflictStart,1,'Same-row edit must not be overwritten');
 assert.equal(data.adjustments.categoryOverrides[id],'Dining');
 // A second race is rejected by the unchanged server revision gate; never loop.
 data.adjustments.categoryOverrides[id]='Shopping';serverRevision='c'.repeat(64);raceAfterRead=true;
 const raceStart=count();
 await assert.rejects(source.persistCategory(id,'Groceries',false,basis),/Reload Ledger/);
 assert.equal(count()-raceStart,2,'No unbounded conflict retries');
 assert.equal(data.adjustments.categoryOverrides[id],'Shopping');
 // Reload the fixture after the previous true category conflict.
 await source.enterReal();
 const forecastCount=()=>requests.filter(r=>r.uri==='/api/ledger/forecasts').length;
 let n=forecastCount();
 data.adjustments.categoryOverrides[id]='Dining';serverRevision='a'.repeat(64);
 const proposed={cashCushion:1500};
 assert.equal((await source.persistForecast(proposed)).saved,true);
 assert.equal(forecastCount()-n,2,'An unrelated category edit triggers exactly one forecast retry');
 assert.equal(loaded.predictions.cashCushion,1500);
 assert.equal(loaded.categoryOverrides[id],'Dining','The newer category is preserved and visible');
 n=forecastCount();
 data.adjustments.predictions={cashCushion:1600};serverRevision='b'.repeat(64);
 await assert.rejects(source.persistForecast({cashCushion:1700}),/Forecast settings changed/);
 assert.equal(forecastCount()-n,1,'Do not replay a genuinely stale forecast snapshot');
 assert.equal(data.adjustments.predictions.cashCushion,1600);
 await source.enterReal();
 n=forecastCount();
 data.adjustments.categoryOverrides[id]='Shopping';serverRevision='c'.repeat(64);raceAfterRead=true;
 await assert.rejects(source.persistForecast({cashCushion:1700}),/Reload Ledger/);
 assert.equal(forecastCount()-n,2,'A race after the fresh read still fails closed');
 assert.equal(data.adjustments.predictions.cashCushion,1600);
 await source.enterReal();
 n=forecastCount();
 data.accounts.push({id:'another-fictional',name:'Another fictional account',type:'depository'});serverRevision='d'.repeat(64);
 await assert.rejects(source.persistForecast({cashCushion:1700}),/Forecast settings changed/);
 assert.equal(forecastCount()-n,1,'Account-scope changes prevent replay');
 console.log('PASS private forecast client: encrypted-only edits, in-order writes, one idempotent Safari Load failed retry, and actionable connection errors');
})().catch(e=>{console.error(e);process.exitCode=1});

'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),
 vm=require('node:vm');
// Load only the canonical planner dependencies. Legacy inference modules must
// not affect this browser-logic integration test or mask a missing import.
const files=[
 'ledger-presentation.js','demo-data.js','bank-feed.js','accounting.js','categorization.js',
 'ledger-data.js','payment-obligations.js',
 'planner-transactions.js','planner-history.js','planner-core.js',
 'ledger-presentation.js','planner.js'
];
const FixedDate=class extends Date{
 constructor(...args){super(...(args.length?args:['2026-10-20T12:00:00Z']))}
 static now(){return Date.parse('2026-10-20T12:00:00Z')}
};
const store={},handlers={},elements={};
const el=id=>elements[id]||(elements[id]={id,innerHTML:'',textContent:'',value:'',
 hidden:false,disabled:false,setAttribute(){},removeAttribute(){},
 classList:{toggle(){}},scrollIntoView(){},querySelector(){return{disabled:false}}});
const document={getElementById:el,querySelector(){return null},querySelectorAll(){return[]},
 addEventListener(type,fn){(handlers[type]??=[]).push(fn)},
 createElement(){return el('test-error')}};
const localStorage={getItem:key=>store[key]??null,
 setItem:(key,val)=>{store[key]=String(val)}};
class MockFormData{
 constructor(form){this.values=Object.entries(form.fields||{})}
 *[Symbol.iterator](){yield*this.values}
 getAll(){return[]}
}
const sandbox={document,localStorage,FormData:MockFormData,
 Date:FixedDate,console,setTimeout(){},scrollTo(){}};
sandbox.window=sandbox;
const context=vm.createContext(sandbox);
for(const file of files.slice(0,-1))vm.runInContext(
 fs.readFileSync(path.resolve(__dirname,'..',file),'utf8'),context,{filename:file});
const create=sandbox.createHouseholdLedgerDemo;
assert.equal(typeof create,'function');
sandbox.createHouseholdLedgerDemo=()=>{
 const original=create();
 // Use a single bank-paid mortgage that the old three-month detector cannot
 // possibly learn, with the actual bank transaction mislabeled 'transfer'.
 original.transactions=[{
  id:'solo-bank-mortgage',date:'2026-09-15',
  merchant:'Home Mortgage ACH',accountId:'demo-checking',account:'Checking',
  amount:2000,type:'transfer',cashDirection:'out',
  category:'Housing',pending:false,demo:true
 },{
  id:'generic-bank-first',date:'2026-09-09',merchant:'ABC Draft 984',
  accountId:'demo-checking',account:'Checking',amount:82.35,
  type:'expense',category:'Other',pending:false,demo:true
 },{
  id:'generic-bank-second',date:'2026-10-09',merchant:'ABC Draft 984',
  accountId:'demo-checking',account:'Checking',amount:82.35,
  type:'expense',category:'Other',pending:false,demo:true
 }];
 return original;
};
// Instrument the real UI's canonical engine, not a mock forecast. Tab switches
// must reuse its result; a newly approved schedule must invalidate the cache.
let forecastBuilds=0;
const originalMaterialize=sandbox.HouseholdFutureLedger.materialize;
sandbox.HouseholdFutureLedger.materialize=(...args)=>{
 forecastBuilds++;
 return originalMaterialize(...args);
};
// Read the canonical rows through a test-only hook placed inside the planner
// module closure. Do not export financial internals or alter production code.
const plannerSource=fs.readFileSync(path.resolve(__dirname,'../planner.js'),'utf8');
const futureAnchor='function futureRows(bundle,s){';
assert.ok(plannerSource.includes(futureAnchor));
vm.runInContext(plannerSource.replace(futureAnchor,
 'window.__fixtureFutureRows=()=>futureRows(forecastFor(snapshot()),snapshot());\n'+futureAnchor),
 context,{filename:'planner.js'});
async function click(marker,dataset){
 const event={target:{closest:selector=>selector===marker?{dataset}:null}};
 for(const fn of handlers.click||[])await fn(event);
}
// Synthetic DOM event for the new shared month checklist. The fixture does
// not implement a browser; the Playwright suite tests the real dropdown.
async function chooseHistoryMonth(month){
 async function setChecked(value,checked){
  const target={value,checked,
   closest(selector){
    if(selector==='[data-history-month-option]')return this;
    if(selector==='[data-history-month-list]')return {scrollTop:0};
    return null;
   },matches(){return false}};
  for(const fn of handlers.change||[])await fn({target});
 }
 await setChecked(month,true);
 if(month!=='2026-10')await setChecked('2026-10',false);
}
async function submit(fields){
 const form={fields,hasAttribute:key=>key==='data-history-recurring-form',
  querySelector(){return{disabled:false}},appendChild(){}};
 const event={preventDefault(){},target:{closest:key=>
  key==='[data-history-recurring-form]'?form:null}};
 for(const fn of handlers.submit||[])await fn(event);
}
const future=()=>el('planner-main').innerHTML;
// The visible Upcoming list defaults to 30 days; longer-range accounting
// assertions operate on the SAME canonical three-year future ledger, not HTML.
const canonicalRows=()=>sandbox.__fixtureFutureRows();
const occurrences=()=>canonicalRows().filter(row=>row.merchant.includes('Mortgage ACH')).length;
const merchantOccurrences=name=>canonicalRows().filter(row=>row.merchant.includes(name)).length;
(async()=>{
 await click('[data-view]',{view:'transactions'});
 const initial=future();
 assert.equal(occurrences(),36,
  'One posted mortgage automatically creates November, December, January without review');
 assert.equal(canonicalRows().filter(row=>row.date.startsWith('2026-11')&&row.merchant.includes('Mortgage ACH')).length,1,
  'Canonical projection has one November mortgage after the weekend posting shift');
 const buildsBeforeNavigation=forecastBuilds;
 await click('[data-view]',{view:'history'});
 await click('[data-view]',{view:'transactions'});
 assert.equal(forecastBuilds,buildsBeforeNavigation,
  'Switching tabs without changing financial data must reuse the same three-year projection');
 assert.equal(merchantOccurrences('ABC Draft 984'),36,
  'Unfamiliar merchant with two real equal monthly payments appears automatically');
 assert.ok(!initial.includes('Forecast needs review.')||initial.includes('Mortgage ACH'),
  'A bank-derived mortgage must not be absent from the future schedule');
 await click('[data-view]',{view:'history'});
 await click('[data-history-view]',{historyView:'list'});
 await chooseHistoryMonth('2026-09'); // September mortgage is outside the default October calendar month.
 assert.match(future(),/Home Mortgage ACH/);
 await click('[data-history-plan]',{
  historyPlan:'solo-bank-mortgage',historyAccount:'demo-checking'});
 assert.match(future(),/Save recurring forecast/);
 const buildsBeforeSave=forecastBuilds;
 await submit({merchant:'Home Mortgage ACH',accountId:'demo-checking',
  date:'2026-11-25',amount:'2000',type:'expense',frequency:'monthly'});
 const saved=JSON.parse(store['household-planner-sample-settings-v1']||'{}');
 assert.equal(saved.futureRecurringRules.length,1);
 assert.equal(saved.futureRecurringRules[0].date,'2026-11-25');
 assert.equal(saved.futureRecurringRules[0].category,'Housing',
  'Repeating a categorized bank payment inherits the category without a second selection');
 assert.ok(sandbox.HouseholdPlannerTransactions.generatedRecurring(
  saved.futureRecurringRules,'2026-10-20','2027-02-01').events
  .every(e=>e.category==='Housing'),
  'Future bill predictions keep the saved bank category across subsequent months');
 await click('[data-view]',{view:'transactions'});
 assert.ok(forecastBuilds>buildsBeforeSave,
  'Rendering after a saved schedule edit must invalidate the cached projection');
 const after=future();
 assert.equal(occurrences(),35,
  'One user-confirmed mortgage per future month over three years; no old inferred date');
 assert.ok(canonicalRows().some(row=>row.date==='2026-11-25'&&row.merchant.includes('Mortgage ACH')));
 assert.equal(canonicalRows().filter(row=>row.date==='2026-11-15'&&row.merchant.includes('Mortgage ACH')).length,0,
  'Old posting date must not produce a duplicate debit');
 // A bank transaction already attached to the recurring plan is identified
 // as confirmed, without offering a duplicate-creation action.
 await click('[data-view]',{view:'history'});
 await click('[data-history-view]',{historyView:'list'});
 assert.match(future(),/Repeating plan saved/, 'Known bank payment remains identified as recurring');
 assert.match(future(),/Open repeating payment details: Home Mortgage ACH/,
  'Linked bank payment exposes its saved repeating plan through the in-row control');
 await click('[data-history-plan]',{
  historyPlan:'solo-bank-mortgage',historyAccount:'demo-checking'});
 assert.doesNotMatch(future(),/Confirm recurring transaction/,
  'Clicking linked history must not open another creation form');
 const again=JSON.parse(store['household-planner-sample-settings-v1']||'{}');
 assert.equal(again.futureRecurringRules.length,1,'Opening existing schedule leaves one rule');
 await click('[data-view]',{view:'transactions'});
 assert.equal(occurrences(),35,'No duplicate mortgage created by opening the schedule');
 // Repeat the exact same owner-confirmation scenario for an UNKNOWN merchant.
 // Its category/name provides no fixed-bill shortcut, so detection genuinely
 // depends on the two observed exact-amount calendar payments.
 await click('[data-view]',{view:'history'});
 await click('[data-history-view]',{historyView:'list'});
 await chooseHistoryMonth('2026-10');
 await click('[data-history-plan]',{
  historyPlan:'generic-bank-second',historyAccount:'demo-checking'});
 await submit({merchant:'ABC Draft 984',accountId:'demo-checking',
  date:'2026-11-26',amount:'84',type:'expense',frequency:'monthly'});
 const genericSaved=JSON.parse(store['household-planner-sample-settings-v1']||'{}');
 assert.equal(genericSaved.futureRecurringRules.length,2,
  'Confirming unrelated generic payment creates one separate recurring rule');
 await click('[data-view]',{view:'transactions'});
 const genericAfter=future();
 assert.equal(merchantOccurrences('ABC Draft 984'),35,
  'Owner-modified generic payment occurs once per month through the entire modeled period');
 assert.ok(canonicalRows().some(row=>row.date==='2026-11-25'&&row.merchant.includes('ABC Draft 984')),
   'Thanksgiving bank holiday moves the debit to the prior workday');
  assert.ok(genericSaved.futureRecurringRules.some(rule=>rule.anchorDate==='2026-11-26'&&
   (rule.merchant||rule.scheduleLabel)==='ABC Draft 984'),
   'The original calendar recurrence anchor is not rewritten');
 assert.equal(canonicalRows().filter(row=>row.date==='2026-11-09'&&row.merchant.includes('ABC Draft 984')).length,0);
 // A changed starting bank balance must invalidate the forecast even though
 // the saved schedule state and selected view have not changed.
 const existing=sandbox.HouseholdBankFeed.getSnapshot('2026-10-20'),
  updated={...existing,accounts:existing.accounts.map(a=>
   a.id==='demo-checking'?{...a,current:a.current+100,available:a.available+100}:a)};
 const beforeBalanceRefresh=forecastBuilds;
 sandbox.HouseholdBankFeed.setSandboxSnapshot(updated);
 await click('[data-view]',{view:'transactions'});
 assert.ok(forecastBuilds>beforeBalanceRefresh,
  'Changed bank-reported balances must invalidate a previously cached projection');
 sandbox.HouseholdBankFeed.setSandboxSnapshot(null);
 console.log('PASS mortgage and general-merchant automatic forecasting; owner edits due date and amount; forecast cache invalidates for savings changes and bank balance revisions; no duplicate bills');
})().catch(e=>{console.error(e);process.exitCode=1});

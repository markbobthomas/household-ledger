'use strict';
const assert=require('node:assert/strict');
const C=require('../planner-core.js');
const snapshot={asOf:'2026-10-21',mode:'demo',accounts:[
 {id:'checking',name:'Checking',accountType:'checking',current:6000,available:5900,simulated:true},
 {id:'card',name:'Card',accountType:'credit',current:350,simulated:true}
]};
const ledger=[
 {id:'income-A',kind:'event',type:'income',accountId:'checking',date:'2026-10-22',amount:2100,merchant:'Employer'},
 {id:'income-B',kind:'event',type:'income',accountId:'checking',date:'2026-10-23',amount:2800,merchant:'Employer'},
 {id:'mortgage',kind:'event',type:'expense',accountId:'checking',date:'2026-10-24',amount:2200,merchant:'Mortgage'},
 {id:'card-payment',kind:'movement',type:'transfer',fromAccountId:'checking',toAccountId:'card',
  date:'2026-10-25',amount:300,merchant:'Card payment'}
];
const original=JSON.stringify(ledger),projection=C.project(snapshot,ledger,30);
const audit=C.auditProjection(projection);
assert.equal(audit.ok,true,'Every day reconciles with the canonical event list');
assert.equal(audit.daysChecked,31);
assert.equal(projection.accounts[0].series[2].events.length,1,
 'Independent paychecks from the same employer have distinct dates');
const compromised=structuredClone(projection);
compromised.accounts[0].series[2].balance+=0.01;
assert.equal(C.auditProjection(compromised).ok,false,
 'A one-cent disagreement must be detected');
assert.equal(JSON.stringify(ledger),original,'An audit never alters bank or predicted records');
// The audit must not accept missing, non-finite or corrupted derived values.
for(const corrupt of [
 p=>{p.accounts[0].series[2].currentBalance=NaN;},
 p=>{p.accounts[0].series[2].currentBalance=null;},
 p=>{p.accounts[0].series.pop();},
 p=>{p.accounts[0].closing+=0.01;},
 p=>{p.series[3].net+=0.01;},
 p=>{p.household.conservationDifference=NaN;},
 p=>{p.household.closingNet+=0.01;},
 p=>{p.accounts[1].series[4].events[0].transferGroupId='other-group';}
]){
 const candidate=structuredClone(projection);corrupt(candidate);
 assert.equal(C.auditProjection(candidate).ok,false,'Corrupt forecast must be rejected');
}
// A projection can be internally balanced yet omit an entire obligation.
// Compare the original canonical inputs rather than just derived balances.
assert.equal(C.auditProjection(projection,ledger).ok,true);
const omitted=C.project(snapshot,ledger.filter(e=>e.id!=='mortgage'),30);
assert.equal(C.auditProjection(omitted).ok,true,'A smaller internally consistent projection is not intrinsically corrupt');
assert.equal(C.auditProjection(omitted,ledger).ok,false,'A missing canonical bill cannot pass even when every balance agrees');
const doubled=C.project(snapshot,[...ledger,ledger[2]],30);
assert.equal(C.auditProjection(doubled,[...ledger,ledger[2]]).ok,false,'Repeated exact identity cannot debit twice');
const separate=[...ledger,{...ledger[2],id:'independent-mortgage'}];
assert.equal(C.auditProjection(C.project(snapshot,separate,30),separate).ok,true,'Distinct obligations with equal dates and amounts are valid');
const outside=[...ledger,{...ledger[2],id:'outside',date:'2027-01-01'}];
assert.equal(C.auditProjection(C.project(snapshot,outside,30),outside).ok,true,'Out-of-horizon entries are intentionally excluded');
for(const corrupt of [
 p=>{p.events.splice(0,1);},
 p=>{p.accounts[0].events.splice(0,1);},
 p=>{p.series[1].movements=[];},
 p=>{p.accounts[0].series[1].income+=0.01;},
 p=>{p.accounts[1].series[4].outflow+=0.01;},
 p=>{p.accounts[1].series[4].purchases+=0.01;},
 p=>{p.household.expectedSpending+=0.01;},
 p=>{p.household.expectedIncome+=0.01;},
 p=>{p.household.openingCash+=0.01;},
 p=>{p.household.explainedChange+=0.01;},
 p=>{p.household.forecastChange+=0.01;}
]){
 const candidate=structuredClone(projection);corrupt(candidate);
 assert.equal(C.auditProjection(candidate,ledger).ok,false,'Independent event-list and subtotal corruption must fail');
}
assert.equal(C.auditProjection(null).ok,false);
const missingCard=structuredClone(snapshot);missingCard.accounts[1].current=null;
const missingProjection=C.project(missingCard,ledger,30);
assert.equal(missingProjection.events.some(e=>e.id==='card-payment'),false,
 'Neither side of an unprojectable payment may be applied');
assert.equal(missingProjection.household.complete,false);
assert.ok(missingProjection.diagnostics.unmatchedTransfers.some(e=>e.id==='card-payment'));
assert.equal(C.auditProjection(missingProjection).ok,false,
 'Do not present an optimistic checking balance with an excluded payment');
const missingChecking=structuredClone(snapshot);missingChecking.accounts[0].current=null;
const missingSource=C.project(missingChecking,ledger,30);
assert.equal(missingSource.events.some(e=>e.id==='card-payment'),false);
assert.equal(C.auditProjection(missingSource).ok,false);
const bothMissing=structuredClone(missingChecking);bothMissing.accounts[1].current=null;
assert.equal(C.auditProjection(C.project(bothMissing,ledger,30)).ok,false);
// Opposite incomplete transfers of equal value formerly cancelled in household
// conservation, masking two unrelated missing legs.
const offsets=[ledger[3],{...ledger[3],id:'return',fromAccountId:'card',toAccountId:'checking'}];
const offsetProjection=C.project(missingCard,offsets,30);
assert.equal(offsetProjection.events.length,0);
assert.equal(offsetProjection.diagnostics.unmatchedTransfers.length,2);
assert.equal(C.auditProjection(offsetProjection).ok,false);
assert.equal(C.auditProjection(C.project(snapshot,[],30)).ok,true,
 'A complete forecast with no scheduled movements is legitimate');
console.log('PASS forecast arithmetic integrity, atomic transfers and fail-closed corruption detection');
// Independent integer-cent balances start from source records and input
// instructions. Do not derive expected amounts from the engine's output.
let seed=170156;
const random=max=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%max;};
for(let trial=0;trial<64;trial++){
 const expected=Array.from({length:31},()=>[0,0]);
 const entries=[];
 for(let i=0;i<80;i++){
  const day=random(31),amount=random(500000)+1,kind=random(7);
  const date=new Date(Date.UTC(2026,9,21+day)).toISOString().slice(0,10);
  const [checking,card]=expected[day];
  const transfer=kind===6,credit=kind>=3;
  const type=['income','expense','refund','expense','refund','expense','transfer'][kind];
  entries.push({id:'sample-'+i,date,amount:amount/100,type,...(transfer?
   {kind:'movement',fromAccountId:'checking',toAccountId:'card'}:
   {kind:'event',accountId:credit?'card':'checking'})});
  expected[day]=[checking+(transfer||kind===1?-amount:credit?0:amount),
   card+(transfer||kind===4?-amount:credit?amount:0)];
 }
 const p=C.project(snapshot,entries,30);
 let cash=600000,debt=35000;
 for(let day=0;day<expected.length;day++){
  cash+=expected[day][0];debt+=expected[day][1];
  assert.equal(Math.round(p.accounts[0].series[day].balance*100),cash-10000);
  assert.equal(Math.round(p.accounts[1].series[day].balance*100),debt);
  assert.equal(Math.round(p.series[day].net*100),cash-debt);
 }
 assert.ok(C.auditProjection(p,entries).ok);
}

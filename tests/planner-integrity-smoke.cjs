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

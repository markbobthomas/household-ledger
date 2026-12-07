'use strict';
const assert=require('node:assert/strict');
const S=require('../pilot/purchase-split-storage.cjs');
function tests(S,assert){
 const categories=['Groceries','Shopping','Dining','Other','Transfer'];
 const raw={id:'fictional-charge',accountId:'fictional-account',amount:100.23,pending:true};
 const row={...raw,type:'expense',accountingKind:'purchase'};
 const state={accounts:[{id:raw.accountId}],transactions:{[raw.id]:raw},ledgerAdjustments:{
  predictions:{futureRecurringRules:[{id:'fictional-plan'}]},amazonAllocations:{[raw.id]:{lines:[{title:'Fictional item',cents:10023,category:'Other'}]}},amazonEvidence:{[raw.id]:{test:true}}
 }};
 const scope={kind:'lite',visibleIds:[raw.id]},choice={action:'save',id:raw.id,split:{amountCents:10023,remainder:'Groceries',lines:[{category:'Groceries',cents:7023},{category:'Shopping',cents:3000}]}};
 const initial=JSON.stringify(state),next=S.apply(state,row,choice,categories,scope);
 assert.equal(JSON.stringify(state),initial);assert.equal(next.predictions,state.ledgerAdjustments.predictions);
 assert.equal(next.amazonAllocations,state.ledgerAdjustments.amazonAllocations);assert.equal(next.amazonEvidence,state.ledgerAdjustments.amazonEvidence);
 assert.equal(next.categoryOverrides[raw.id],'Groceries');assert.equal(next.categoryProvenance[raw.id].source,'manual');
 assert.equal(S.status(next,row,categories).kind,'split');
 assert.equal(S.status(next,{...row,amount:100.24},categories).kind,'review');
 assert.equal(S.status(next,{...row,accountId:'another'},categories).kind,'review');
 assert.throws(()=>S.apply(state,row,choice,categories,{kind:'lite',visibleIds:[]}));
 assert.throws(()=>S.apply(state,{...row,amount:1},choice,categories,scope));
 assert.throws(()=>S.apply(state,{...row,type:'transfer'},choice,categories,scope));
 assert.throws(()=>S.apply(state,{...row,accountingKind:'card_payment'},choice,categories,scope));
 assert.throws(()=>S.apply(state,row,{...choice,amount:999},categories,scope));
 assert.throws(()=>S.apply(state,row,{...choice,split:{...choice.split,lines:[{category:'Transfer',cents:7023},{category:'Shopping',cents:3000}]}},categories,scope));
 const saved={...state,ledgerAdjustments:next};
 const removed=S.apply(saved,row,{action:'remove',id:raw.id,category:'Dining'},categories,{kind:'owner'});
 assert.equal(S.status(removed,row,categories).kind,'single');assert.equal(removed.categoryOverrides[raw.id],'Dining');
 assert.equal(removed.amazonEvidence,next.amazonEvidence);assert.equal(removed.amazonAllocations,next.amazonAllocations);
 assert.equal(S.status(next,row,categories).kind,'split');
 assert.throws(()=>S.apply({...state,ledgerAdjustments:{}},row,{action:'remove',id:raw.id,category:'Dining'},categories,{kind:'owner'}));
}
tests(S,assert);
console.log('PASS protected manual purchase split metadata');

'use strict';
// Fictional read-only refund linking and safe reporting.
const assert=require('node:assert/strict');
const M=require('../ledger-data.js'),Budget=require('../pilot/category-share-budget.cjs');
const tx=(id,name,amount,date,opts={})=>({
 transaction_id:id,account_id:opts.accountId||'checking',
 amount:opts.refund?-amount:amount,merchant_name:name,date,pending:!!opts.pending
});
const source=[
 tx('full','Fictional Mart',40,'2026-11-02'),
 tx('full-credit','Refund Fictional Mart',40,'2026-11-04',{refund:true}),
 tx('partial','Fictional Books',80,'2026-11-05'),
 tx('partial-a','Refund Fictional Books',15,'2026-11-06',{refund:true}),
 tx('partial-b','Refund Fictional Books',20,'2026-11-07',{refund:true}),
 tx('duplicate-a','Fictional Outlet',60,'2026-11-08'),
 tx('duplicate-b','Fictional Outlet',50,'2026-11-09'),
 tx('ambiguous-credit','Refund Fictional Outlet',25,'2026-11-10',{refund:true}),
 tx('pending','Fictional Pending',17,'2026-11-11',{pending:true}),
 tx('pending-credit','Refund Fictional Pending',17,'2026-11-12',{refund:true}),
 tx('other-account','Fictional Mart',40,'2026-11-02',{accountId:'card'}),
 tx('unrelated-credit','Refund Fictional Other',9,'2026-11-12',{refund:true})
];
const s=M.migrate({});
M.applyPlaidSync(s,{itemId:'fictional-item',accounts:[
 {account_id:'checking',type:'depository',subtype:'checking',name:'Fictional Checking'},
 {account_id:'card',type:'credit',subtype:'credit card',name:'Fictional Card'}
],added:source,modified:[],removed:[],nextCursor:'fixture'});
const before=JSON.stringify(s.transactions),rows=M.records(s);
const by=new Map(rows.map(t=>[t.source.providerTransactionId,t]));
assert.equal(by.get('full').refundStatus,'refunded');
assert.equal(by.get('full').refundedAmountCents,4000);
assert.equal(by.get('full-credit').refundStatus,'refund-credit');
assert.equal(by.get('full-credit').refundOfTransactionId,by.get('full').id);
assert.equal(by.get('partial').refundStatus,'partially-refunded');
assert.equal(by.get('partial').refundedAmountCents,3500);
assert.equal(by.get('partial-a').refundOfTransactionId,by.get('partial').id);
assert.equal(by.get('partial-b').refundOfTransactionId,by.get('partial').id);
assert.equal(by.get('duplicate-a').refundStatus,undefined);
assert.equal(by.get('duplicate-b').refundStatus,undefined);
assert.equal(by.get('ambiguous-credit').refundStatus,'refund-credit');
assert.equal(by.get('ambiguous-credit').refundOfTransactionId,undefined);
assert.equal(by.get('pending').refundStatus,'refunded');
assert.equal(by.get('pending-credit').refundOfTransactionId,by.get('pending').id);
assert.equal(by.get('other-account').refundStatus,undefined);
assert.equal(JSON.stringify(s.transactions),before,'Derived flags cannot modify source records');
assert.equal(by.get('full').spendingAmount,40);
assert.equal(by.get('full-credit').spendingAmount,-40);
assert.equal(rows.reduce((n,t)=>n+t.spendingAmount,0),161,
 'Refund indicators net bank-recorded pending purchases and refunds exactly once');
// Lite receives signed, read-only Plaid source amounts, not the normalized
// positive display amounts from model.records().
const privateRows=Object.fromEntries(source.filter(t=>t.account_id==='checking').map(t=>[
 t.transaction_id,{id:t.transaction_id,accountId:t.account_id,itemId:'fictional-item',
  name:t.merchant_name,merchant:t.merchant_name,amount:t.amount,
  date:t.date,pending:t.pending,category:null}]));
const household={items:[{id:'fictional-item'}],
 accounts:[{id:'checking',itemId:'fictional-item',type:'depository',
  subtype:'checking',name:'Fictional Checking',current:800,available:800}],
 transactions:privateRows,ledgerAdjustments:{predictions:{transactionNotes:{},
  categoryMonthlyBudgets:{Shopping:300}}}};
const budget=Budget.build(household,{asOf:'2026-11-20'});
assert.ok(budget,'Shared Budget from fictional records');
const entries=budget.rows.flatMap(g=>g.items);
assert.equal(entries.find(t=>t.id==='full')?.refundStatus,'refunded');
assert.equal(entries.find(t=>t.id==='partial')?.refundedAmountCents,3500);
assert.equal(entries.find(t=>t.id==='full-credit')?.refundStatus,'refund-credit');
console.log('PASS refund status: full/partial, ambiguous, pending, cross-account, net budget, Lite');

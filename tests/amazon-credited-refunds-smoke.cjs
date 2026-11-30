'use strict';
const assert=require('node:assert/strict'),R=require('../pilot/amazon-refunds.cjs'),
 M=require('../ledger-data.js');
const day='2026-11-21';
const order=id=>'123-0000000-'+String(id).padStart(7,'0');
const charge=(id,accountId,amount,date='2026-11-20')=>({
 id,accountId,merchant:'Amazon Marketplace',amount,date,pending:false});
const purchase=charge('single','card-a',50);
const sibling=charge('sibling','card-a',50,'2026-11-19');
const otherCard=charge('other-card','card-b',60);
const shared=charge('shared','card-a',40);
const sharedOther=charge('shared-other','card-b',45);
const transactions=Object.fromEntries([purchase,sibling,otherCard,shared,sharedOther]
 .map(t=>[t.id,t]));
const evidence={single:{version:1,source:'amazon-import',accountId:'card-a',
 amountCents:5000,orderId:order(1),match:'possible',
 choices:[{orderId:order(1),date:'2026-11-20',items:[{title:'Fictional book',cents:null}]}]},
 shared:{version:1,source:'amazon-import',accountId:'card-a',
 amountCents:4000,orderId:order(2),match:'possible',
 choices:[{orderId:order(2),date:'2026-11-20',items:[{title:'Fictional lamp',cents:null}]}]},
 'shared-other':{version:1,source:'amazon-import',accountId:'card-b',
 amountCents:4500,orderId:order(2),match:'possible',
 choices:[{orderId:order(2),date:'2026-11-20',items:[{title:'Fictional light',cents:null}]}]}};
const refund=(orderId,amountCents,date=day)=>({kind:'refund',status:'credited',
 transactionDate:date,amountCents,orderId,productScope:'order',titles:[]});
const state={transactions,ledgerAdjustments:{amazonEvidence:evidence}};
const original=JSON.stringify(transactions);
const one=R.prepare(state,[refund(order(1),2000),refund(order(1),1500,'2026-11-22'),
 refund(order(1),2000),refund(order(2),1500),refund(order(3),500)]);
assert.equal(one.read,5);
assert.equal(one.matched,3,'Repeated same refund and two legitimate partials are identified');
assert.equal(one.refunds.single.amountCents,3500,'Duplicate identical observation not double counted');
assert.equal(one.refunds.single.date,'2026-11-22');
assert.equal(one.refunds.shared,undefined,'Two bank purchases from one Amazon order stay ambiguous');
assert.equal(one.refunds['shared-other'],undefined);
assert.equal(one.unmatched,2);
assert.equal(JSON.stringify(transactions),original,'Amazon proof never mutates bank source');
const replay=R.prepare(state,[refund(order(1),2000),
 refund(order(1),1500,'2026-11-22')],{...state.ledgerAdjustments,amazonRefunds:one.refunds});
assert.equal(replay.changed,0,'A repeated scan does not rewrite the same settled evidence');
assert.equal(R.prepare(state,[refund(order(1),5100)]).changed,0,'Over-credit is not applied');
assert.equal(R.prepare(state,[refund(order(1),2000,'2026-11-01')]).changed,0,
 'A refund earlier than its bank purchase cannot be attached');
assert.equal(R.prepare(state,[refund(order(1),2000,'2027-06-01')]).changed,0,
 'Stale orders cannot be linked indefinitely');
const bank=charge('unique-without-evidence','card-a',47,'2026-11-20');
const chargeEvidence={kind:'charge',transactionDate:'2026-11-18',
 amountCents:4700,orderId:order(4),productScope:'order',titles:['Fictional desk']};
const found=R.prepare({transactions:{[bank.id]:bank},ledgerAdjustments:{}},
 [chargeEvidence,refund(order(4),3100)]);
assert.equal(found.refunds[bank.id].amountCents,3100,
 'Unique source payment independently identifies an otherwise unmatched purchase');
const ambiguous=R.prepare({transactions:{
 a:charge('a','card-a',47,'2026-11-20'),
 b:charge('b','card-a',47,'2026-11-20')},ledgerAdjustments:{}},
 [chargeEvidence,refund(order(4),3100)]);
assert.equal(Object.keys(ambiguous.refunds).length,0,'Repeated bank debits cannot be assigned arbitrarily');
const ledger=M.migrate({accounts:[{id:'card-a',name:'Fictional Card A',type:'credit'},{id:'card-b',name:'Fictional Card B',type:'credit'}],
 transactions:[{...purchase,type:'expense'}, {...otherCard,type:'expense'}],
 amazonRefunds:one.refunds});
const rows=M.records(ledger),labeled=rows.find(t=>t.id==='single');
assert.equal(labeled.refundStatus,'amazon-credited');
assert.equal(labeled.refundedAmountCents,3500);
assert.equal(labeled.spendingAmount,50,'Merchant evidence never nets unrecorded bank money');
assert.equal(rows.find(t=>t.id==='other-card').refundStatus,undefined);
M.remapTransactionMetadata(ledger,'card-a','single','posted-replacement');
assert.equal(ledger.amazonRefunds.single,undefined);
assert.equal(ledger.amazonRefunds['posted-replacement'].amountCents,3500);
console.log('PASS Amazon credited returns: uniqueness, partials, duplicate, stale, card, bank immutability');

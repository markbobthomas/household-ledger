'use strict';
// Reporting-only category spending must reconcile manual external payments
// without reclassifying actual bank facts or counting own-account transfers.
const assert=require('node:assert/strict');
const model=require('../ledger-data.js');
const history=require('../planner-history.js');
const accounts=[
 {id:'checking',name:'Fictional Checking',type:'checking'},
 {id:'savings',name:'Fictional Savings',type:'savings'},
 {id:'card',name:'Fictional Card',type:'credit'}
];
const row=(id,merchant,amount,type='transfer',extra={})=>({
 id,merchant,date:'2026-10-12',amount,type,accountId:'checking',
 category:'Other',source:{provider:'demo',verified:true,
  plaidAmount:extra.cashDirection==='in'?-amount:amount},...extra
});
const fixture=model.migrate({accounts,transactions:[
 row('bill','Zelle for daycare',95),
 row('savings-out','Transfer to savings',220,'transfer',{
  pairedTransactionId:'savings-in'}),
 row('savings-in','Transfer from checking',220,'transfer',{
  accountId:'savings',cashDirection:'in',pairedTransactionId:'savings-out'}),
 row('cardpay','Credit card payment',150),
 row('uncategorized','Other Zelle',15),
 row('deferred','Pending payment to school',45,'transfer',{pending:true}),
 row('ambiguous','Transfer to outside',40),
 row('income','Deposit from friend',75,'transfer',{cashDirection:'in'}),
 row('other','Other categorized payment',25),
 row('ordinary','Fictional grocer',32,'expense',{category:'Groceries'})
],categoryOverrides:{
 bill:'Childcare','savings-out':'Housing',cardpay:'Shopping',
 deferred:'Childcare',ambiguous:'Dining',income:'Dining',other:'Other'
}});
const actual=model.records(fixture),byId=id=>actual.find(t=>t.id===id);
const cents=row=>history.categorizedOutflowCents(row);
assert.equal(byId('bill').type,'transfer','Bank source accounting stays transfer');
assert.equal(byId('bill').method,'manual','Review saved category is authoritative');
assert.equal(cents(byId('bill')),9500,'Posted, manually categorized external Zelle bill enters spending budget');
assert.equal(cents(byId('uncategorized')),0,'Unreviewed outgoing transfer is not spending');
assert.equal(cents(byId('savings-out')),0,'Paired own-account transfer never becomes spending');
assert.equal(cents(byId('savings-in')),0,'Inbound half of transfer never becomes spending');
assert.equal(cents(byId('cardpay')),0,'Even manually categorized card payment is not a new purchase');
assert.equal(cents(byId('deferred')),4500,'Pending owner-categorized bill is bank-recorded spending');
assert.equal(cents({...byId('ambiguous'),reconciliationStatus:'ambiguous'}),0,
 'Ambiguous matching cannot double count an unknown bank transfer');
assert.equal(cents(byId('income')),0,'Incoming money is not spending');
assert.equal(cents(byId('other')),2500,'Explicitly confirmed Other can be legitimate spending');
assert.equal(cents(byId('ordinary')),0,'Ordinary purchases use the existing category purchase count, not a duplicate');
// The bank labels the checking debit simply "ACH PMT" and the card credit
// "ACCOUNT CREDIT": neither standalone label identifies a card settlement.
const cases=model.migrate({accounts,transactions:[
 row('ach-checking','ACH PMT 7700',400,'expense',{date:'2026-10-10'}),
 row('card-credit','ACCOUNT CREDIT 7700',400,'refund',
  {date:'2026-10-12',accountId:'card',cashDirection:'in'}),
 row('real-bill','Zelle daycare payment',125,'transfer',{date:'2026-10-17'}),
 row('real-refund','Refund from shop',30,'refund',
  {accountId:'card',date:'2026-10-18',cashDirection:'in'}),
 row('duplicate-a','ACH PMT 101',90,'expense',{date:'2026-10-20'}),
 row('duplicate-b','ACH PMT 102',90,'expense',{date:'2026-10-20'}),
 row('one-card-credit','ACCOUNT CREDIT 100',90,'refund',
  {date:'2026-10-22',accountId:'card',cashDirection:'in'}),
 row('unpaired-checking','ACH PMT 887',81,'expense',{date:'2026-10-26'}),
 row('unpaired-card','ACCOUNT CREDIT 887',80,'refund',
  {date:'2026-10-27',accountId:'card',cashDirection:'in'})
],categoryOverrides:{'ach-checking':'Shopping','real-bill':'Childcare'}});
const classified=model.records(cases),payments=history.budgetCardSettlementIds(classified),
 find=id=>classified.find(t=>t.id===id);
assert.deepEqual([...payments].sort(),['ach-checking','card-credit'],
 'Only unique cross-account debit/card-credit evidence identifies a disguised card payment');
assert.equal(find('ach-checking').type,'expense',
 'Reporting-only matching does not change the underlying checking transaction');
assert.equal(find('card-credit').accountType,'credit');
assert.equal(cents(find('real-bill')),12500,
 'A true external categorized payment still counts as budget spending');
assert.ok(!payments.has('real-bill'),
 'A real bill with the word payment, but no card credit match, stays spending');
assert.ok(!payments.has('real-refund'),
 'Merchant refunds are not considered card settlements');
assert.ok(!payments.has('duplicate-a')&&!payments.has('duplicate-b'),
 'Ambiguous same-dollar checking debits must not be guessed as repayments');
assert.ok(!payments.has('unpaired-checking'),
 'An unmatched card amount must not suppress a legitimate checking purchase');
const byOneAccount=classified.filter(t=>t.accountId==='checking');
assert.ok(!history.budgetCardSettlementIds(byOneAccount).has('ach-checking'),
 'Evidence must be drawn from all connected bank accounts, not a single-account filter');
const source=fixture.transactions.map(t=>({id:t.id,category:t.category,type:t.type,amount:t.amount}));
assert.deepEqual(fixture.transactions.map(t=>({id:t.id,category:t.category,type:t.type,amount:t.amount})),source,
 'Reporting classification never changes the bank source');
console.log('PASS bank-recorded external outflows count once; linked transfers and repayments excluded');

// Execute the real shared renderer aggregation with fictional reporting inputs.
const vm=require('node:vm'),fs=require('node:fs');
const code=fs.readFileSync(require.resolve('../planner.js'),'utf8');
const reporting=code.slice(code.indexOf('const reportMeasures='),code.indexOf('function statementHeading('));
const Accounting=require('../accounting.js');
const Presentation=require('../ledger-presentation.js');
const ctx=vm.createContext({window:{HouseholdPlannerHistory:history,HouseholdAccounting:Accounting},
 presentation:Presentation});
vm.runInContext(reporting,ctx);
const rows=[{id:'purchase',type:'expense',amount:100},{id:'refund',type:'refund',amount:20},
 {id:'pending',type:'expense',amount:30,pending:true},
 {id:'settlement',type:'expense',amount:500},byId('bill')];
const totals=ctx.budgetAggregation(rows,[{cents:4000},{cents:-500}],
 {Groceries:100,Unbudgeted:0,Income:999,Transfer:999,Empty:'',Null:null},2,new Set(['settlement']));
assert.equal(totals.postedCents,20500);
assert.equal(totals.pendingCents,0);
assert.equal(totals.expectedCents,3500);
assert.equal(totals.usedCents,24000);
assert.equal(totals.totalBudgetCents,20000);
assert.equal(totals.totalBudgetPercent,120);
assert.equal(Accounting.cardActivityCents(byId('bill')),0,'Purchase-only reports exclude categorized outward transfers');


// A fictional mortgage is bank-coded as a generic external transfer. It only
// becomes Budget spending after an unambiguous owner-confirmed recurring match.
const externalBill={id:'fictional-external-bill',date:'2026-10-12',amount:2345,
 accountId:'checking',accountType:'checking',type:'transfer',
 accountingKind:'internal_transfer',cashDirection:'out',category:'Transfer',pending:true};
const confirmedBill={verified:true,rule:{id:'fictional-mortgage',kind:'event',type:'expense',
 accountId:'checking',category:'Housing'},category:'Housing'};
assert.equal(Accounting.reportingMeasures(externalBill,new Set()).provisionalPendingSpendingCents,0,
 'An unmatched pending external transfer must not silently become an expense');
assert.equal(Accounting.reportingMeasures(externalBill,new Set(),confirmedBill).postedSpendingCents,234500,
 'A uniquely confirmed pending mortgage is actual Budget spending');
assert.equal(Accounting.reportingMeasures({...externalBill,pending:false},new Set(),confirmedBill).postedSpendingCents,234500,
 'The same mortgage counts once when posted, without modifying the bank source');
assert.equal(Accounting.reportingMeasures({...externalBill,pairedTransactionId:'internal-peer'},new Set(),confirmedBill).provisionalPendingSpendingCents,0,
 'A linked household transfer never becomes a mortgage expense');
assert.equal(Accounting.reportingMeasures(externalBill,new Set(['fictional-external-bill']),confirmedBill).provisionalPendingSpendingCents,0,
 'Verified card settlements remain excluded even with an obsolete bill link');
assert.equal(Accounting.reportingMeasures(externalBill,new Set(),{
 rule:{...confirmedBill.rule,accountId:'other-account'}}).provisionalPendingSpendingCents,0,
 'A saved bill from another account cannot reclassify an unrelated transfer');
const confirmedMap=new Map([[externalBill.id,confirmedBill]]);
const confirmedTotals=ctx.budgetAggregation([externalBill],[],{Housing:2345},1,new Set(),confirmedMap);
assert.equal(confirmedTotals.pendingCents,0);
assert.equal(confirmedTotals.postedCents,234500);
assert.equal(confirmedTotals.usedCents,234500);
assert.equal(ctx.budgetAggregation([{...externalBill,pending:false}],[],
 {Housing:2345},1,new Set(),confirmedMap).postedCents,234500,
 'An actual confirmed mortgage replaces the provisional amount rather than doubling it');
console.log('PASS confirmed external mortgage transfers bridge pending and posted Budget amounts');

// Full and Lite must present the SAME confirmed external recurring expense.
const Lite=require('../pilot/category-share-budget.cjs');
const externalId='fictional-service-bank-ach',serviceRule='fictional-service-plan';
const externalRaw={id:externalId,date:'2026-10-28',accountId:'checking',
 merchant:'Unrecognized bank ACH',name:'Unrecognized bank ACH',
 amount:2345,pending:true,
 category:{primary:'transfers',detailed:'transfers_other_transfer_out'}};
const liteState={
 items:[{id:'fictional-item',accountIds:['checking']}],
 accounts:[{id:'checking',name:'Fictional Checking',type:'depository',subtype:'checking'}],
 transactions:{[externalId]:externalRaw},
 ledgerAdjustments:{predictions:{categoryMonthlyBudgets:{Housing:2345},
  futureRecurringRules:[{id:serviceRule,kind:'event',type:'expense',
   accountId:'checking',merchant:'Fictional Recurring Home Service',
   amount:2345,frequency:'monthly',anchorDate:'2026-10-28',category:'Housing'}]}}
};
const liteForecast={asOf:'2026-10-28',bundle:{
 budgetBillMatches:[{bankId:externalId,ruleId:serviceRule,eventId:'forecast-service',status:'pending'}],
 projection:{events:[{id:'forecast-service',kind:'event',type:'expense',
   recurringRuleId:serviceRule,accountId:'checking',date:'2026-10-28',
   merchant:'Fictional Recurring Home Service',amount:2345,category:'Housing'}]}
}};
const liteBudget=Lite.build(liteState,liteForecast),
 housing=liteBudget.rows.find(r=>r.name==='Housing');
assert.equal(housing.spentCents,234500,
 'Lite Budget counts the real pending generic ACH under the confirmed recurring category');
assert.equal(housing.expectedCents,0,
 'The expected due-today charge cannot duplicate its linked pending bank payment');
assert.equal(housing.items.filter(r=>r.source==='pending').length,1);
const lateUnpaid=Lite.build({...liteState,transactions:{}},{
 asOf:'2026-10-28',bundle:{projection:liteForecast.bundle.projection}});
assert.equal(lateUnpaid.rows.find(r=>r.name==='Housing').expectedCents,234500,
 'A confirmed due-today bill appears as expected even with no bank charge');
const postedState={...liteState,transactions:{[externalId]:{...externalRaw,pending:false}}};
const postedForecast={...liteForecast,bundle:{...liteForecast.bundle,
 budgetBillMatches:[{bankId:externalId,ruleId:serviceRule,eventId:'forecast-service',status:'posted'}]}};
const postedLite=Lite.build(postedState,postedForecast);
assert.equal(postedLite.rows.find(r=>r.name==='Housing').spentCents,234500,
 'The same external recurring bill moves from provisional to posted exactly once');
assert.equal(postedLite.rows.find(r=>r.name==='Housing').usedCents,234500);
assert.equal(externalRaw.pending,true,'Reporting never mutates pending source bank facts');
console.log('PASS full and Lite Budget recognize generic recurring ACH and expected due-today bills');

// Cash-only adjustments reserve unreflected pending withdrawals in checking.
// They must not become expected spending on top of the same actual debit.
const heldEvent={id:'observed-pending|'+externalId,accountId:'checking',
 date:liteForecast.asOf,kind:'event',type:'expense',merchant:'Fictional ACH',
 amount:2345,bankObservedPending:true,source:'bank-observed'};
const pendingBudget=Lite.build(liteState,{...liteForecast,bundle:{...liteForecast.bundle,
 projection:{events:[heldEvent]}}});
assert.equal(pendingBudget.rows.reduce((sum,r)=>sum+r.expectedCents,0),0,
 'Cash reserve is not a second Lite expense');
assert.equal(pendingBudget.rows.reduce((sum,r)=>sum+r.spentCents,0),234500);

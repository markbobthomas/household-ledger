'use strict';
const assert=require('node:assert/strict'),P=require('../ledger-presentation.js');
assert.equal(P.escapeHTML('Tom\'s "Market" & <Coffee>'),'Tom&#39;s &quot;Market&quot; &amp; &lt;Coffee&gt;');
assert.equal(P.notePreview('Possible Amazon: Folding\n  chair'),'Folding chair');
assert.equal(P.accountName({id:'card',name:'Visa',mask:'1234'},
 {card:'Family purchases'},{mask:true}),'Family purchases');
assert.equal(P.accountName({id:'card',name:'Visa',mask:'1234'}, {},{mask:true}),'Visa ••1234');
assert.equal(P.budgetTargetCents({Food:45.321},'Food',3),13596);
assert.equal(P.budgetTargetCents({Food:''},'Food'),null);
assert.equal(P.budgetTargetCents({Food:-1},'Food'),null);
assert.equal(P.budgetUsedCents({cents:2500,pendingCents:800,expectedCents:700}),4000);
assert.equal(P.budgetUsedCents({spentCents:-300,expectedCents:100}),-200);
assert.equal(P.budgetOver({name:'Food',spentCents:3000,pendingCents:2000},{Food:49.99}),true);
assert.equal(P.budgetFillPercent(200,0),100);
assert.equal(P.budgetFillPercent(0,0),0);
assert.equal(P.budgetFillPercent(7000,4500),100);
assert.deepEqual(P.sortBudgetCategories([
 {name:'Zebra'},{name:'Income'},{name:'Housing'},{name:'Transfer'},{name:'Dining'}
],['Housing','Dining']).map(r=>r.name),['Housing','Dining','Zebra']);
assert.deepEqual(P.budgetTargetsTotal({Food:120,Dining:'',Income:1000,Transfer:500,Other:0}),
 {budgetSet:true,totalBudgetCents:12000});
assert.deepEqual(P.budgetLedgerTotals({postedCents:3000,pendingCents:900,expectedCents:100},
 {Food:50}),{postedCents:3000,pendingCents:900,expectedCents:100,
  usedCents:4000,totalBudgetCents:5000,budgetSet:true,totalBudgetPercent:80});
assert.equal(P.budgetLedgerTotals({postedCents:-700,pendingCents:200,expectedCents:100},
 {Food:0}).usedCents,-400,
 'A bank-recorded refund reverses spending and pending is still included');
const split=P.budgetParts({amazonAllocation:{lines:[
 {category:'Home',cents:720,title:'Lamp'},{category:'Shopping',cents:280,title:'Wire'}]}},
 1000,'Other');
assert.deepEqual(split,[
 {category:'Home',cents:720,title:'Lamp',lineIndex:0},
 {category:'Shopping',cents:280,title:'Wire',lineIndex:1}]);
assert.equal(split.reduce((n,p)=>n+p.cents,0),1000);
assert.deepEqual(P.budgetParts({amazonAllocation:{lines:[
 {category:'Home',cents:720,title:'Lamp'}]}},1000,'Shopping'),
 [{category:'Shopping',cents:1000,title:'',lineIndex:null}],
 'An incomplete item allocation cannot lose or duplicate bank spending');
assert.deepEqual(P.budgetParts({budgetRefundParts:[
 {category:'Home',cents:-250},{category:'Shopping',cents:-150}]},-400,'Other'),[
 {category:'Home',cents:-250,title:'',lineIndex:null},
 {category:'Shopping',cents:-150,title:'',lineIndex:null}]);
assert.deepEqual(P.budgetParts({pending:true},0,'Shopping'),
 [{category:'Shopping',cents:0,title:'',lineIndex:null}],
 'Pending activity is handled once, outside posted-only splits');
assert.equal(P.budgetMerchantLabel('Amazon','Bathroom towels'),'Amazon · Bathroom towels');
assert.equal(P.budgetMerchantLabel('Amazon','Amazon'),'Amazon');
assert.equal(P.budgetMerchantLabel('Amazon',''),'Amazon');
assert.deepEqual(P.transactionDisplay({id:'x',merchant:'Amazon',
 editableNote:'Possible Amazon: Garden hose',accountLabel:'Visa',source:'pending'}),
 {merchant:'Amazon',note:'Garden hose',source:'Pending',account:'Visa',editable:true});
const Accounting=require('../accounting.js');
const original={id:'p',type:'expense',date:'2026-12-01',amount:100.23,purchaseAllocation:{amountCents:10023,lines:[{category:'Groceries',cents:6023},{category:'Shopping',cents:4000}]}};
const credit={id:'r',type:'refund',date:'2026-12-02',amount:20,refundOfTransactionId:'p'};
let result=Accounting.manualRefundAttributions([original,credit]);
assert.deepEqual(result.get('r').parts,[{category:'Uncategorized',cents:-2000,title:''}]);
assert.equal(result.get('r').needsReview,true);
result=Accounting.manualRefundAttributions([original,{...credit,manualRefundCategory:'Shopping'}]);
assert.deepEqual(result.get('r').parts,[{category:'Shopping',cents:-2000,title:''}]);
assert.equal(result.get('r').needsReview,false);
const full=[original,{...credit,manualRefundCategory:'Shopping'},{...credit,id:'r2',amount:80.23,date:'2026-12-03'}];
result=Accounting.manualRefundAttributions(full);
const sum={};for(const x of result.values())for(const part of x.parts)sum[part.category]=(sum[part.category]||0)+part.cents;
assert.deepEqual(sum,{Shopping:-4000,Groceries:-6023});
assert.equal([...result.values()].some(x=>x.needsReview),false);
console.log('PASS shared Full/Lite presentation and manual split refund attribution');

// Fictional alternating payroll: one amount per stream, never three deposits.
const pay=(id,anchorDate,amount)=>({id,anchorDate,amount,kind:'event',type:'income',frequency:'every-4-weeks'});
const payroll=[pay('a','2026-11-06',2300.01),pay('b','2026-11-20',2700.02)];
const estimate=P.monthlyPaycheckIncome(payroll);
assert.deepEqual(estimate,{paychecksCents:[230001,270002],monthlyCents:500003});
assert.deepEqual(P.monthlyPaycheckIncome([...payroll,{...pay('bonus','2026-11-20',1000),frequency:'annual'}]),estimate);
assert.equal(P.monthlyPaycheckIncome([payroll[0]]),null);
assert.equal(P.monthlyPaycheckIncome([...payroll,pay('c','2026-11-13',300)]),null);
assert.equal(P.monthlyPaycheckIncome([payroll[0],pay('b','2026-11-07',2700)]),null);
assert.equal(P.monthlyPaycheckIncome([payroll[0],pay('b','2026-11-20',-1)]),null);
const assess=(used,target,months=1)=>P.budgetIncomeWarning({usedCents:used,totalBudgetCents:target,budgetSet:true},estimate,months);
assert.equal(assess(500003,500003),null);
assert.equal(assess(499999,500004),null,'Targets alone never trigger a warning');
assert.equal(assess(450001,450000),'yellow');
assert.equal(assess(450000,450000),null);
assert.equal(assess(500003,450000),'yellow','Exactly at income is not red');
assert.equal(assess(900001,900000,2),'yellow');
assert.equal(assess(500004,400000),'red');
assert.equal(assess(500004,600000),'red');
assert.equal(assess(1000006,1000006,2),null);
assert.equal(assess(1000007,1000006,2),'red');
assert.equal(P.budgetIncomeWarning({usedCents:900000,totalBudgetCents:900000,budgetSet:true},null),null);
assert.equal(P.budgetIncomeWarning({usedCents:900001,totalBudgetCents:900000,budgetSet:true},null),'yellow');
assert.equal(P.budgetIncomeWarning({usedCents:500004,totalBudgetCents:0,budgetSet:false},estimate),'red');
assert.equal(P.budgetIncomeWarning({usedCents:1,totalBudgetCents:0,budgetSet:false},estimate),null);
assert.equal(P.budgetIncomeWarning({usedCents:1,totalBudgetCents:0,budgetSet:true},estimate),'yellow');
const projected=P.budgetLedgerTotals({postedCents:300000,pendingCents:50000,expectedCents:120000},{Food:4500});
assert.equal(P.budgetIncomeWarning(projected,estimate),'yellow');
assert.equal(P.budgetIncomeWarning({...projected,usedCents:500004},estimate),'red');
console.log('PASS fixed two-paycheck income and budget warning boundaries');

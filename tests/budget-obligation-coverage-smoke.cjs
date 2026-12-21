'use strict';
// Fictional monthly Budget contract. All bank rows remain read-only.
const assert=require('node:assert/strict');
const T=require('../planner-transactions.js');
const asOf='2026-11-29',months=new Set(['2026-11']),accounts=[
 {id:'checking',name:'Fictional Checking',type:'depository'},
 {id:'savings',name:'Fictional Savings',type:'depository'},
 {id:'card',name:'Fictional Card',type:'credit'}
];
const rule=(id,anchorDate,amount,category,extra={})=>({
 id,kind:'event',type:'expense',accountId:'checking',frequency:'monthly',
 anchorDate,merchant:'Fictional '+id,amount,category,...extra
});
const mortgage=rule('Mortgage','2026-10-28',2100,'Housing');
const energy=rule('Electric','2026-10-20',160,'Utilities');
const daycare=rule('Childcare','2026-10-08',850,'Kids & Family');
const video=rule('Streaming','2026-10-26',24,'Subscriptions',{accountId:'card'});
const external=rule('External bill','2026-10-15',115,'Insurance',
 {type:'transfer',cashDirection:'out'});
const savings={id:'Savings Move',kind:'movement',type:'transfer',
 frequency:'monthly',anchorDate:'2026-10-15',
 fromAccountId:'checking',toAccountId:'savings',amount:700,category:'Savings'};
const posted={id:'electric-posted',accountId:'checking',date:'2026-11-20',
 merchant:'Fictional Electric',amount:160,type:'expense',category:'Utilities'};
const pending={id:'mortgage-pending',accountId:'checking',date:'2026-11-28',
 merchant:'Fictional unrelated bank transfer',amount:2100,type:'transfer',
 cashDirection:'out',accountingKind:'internal_transfer',category:'Transfer',pending:true};
const card={id:'video-card',accountId:'card',date:'2026-11-26',
 merchant:'Fictional Streaming',amount:24,type:'expense',category:'Subscriptions',pending:true};
const data={futureRecurringRules:[mortgage,energy,daycare,video,external,savings],
 futureTransactionAdds:[
  {id:'medical-oneoff',type:'expense',date:'2026-11-25',
   accountId:'checking',merchant:'Fictional clinic bill',amount:75,category:'Healthcare'},
  {id:'card-repayment',type:'transfer',date:'2026-11-25',
   fromAccountId:'checking',toAccountId:'card',amount:900,category:'Shopping'}
 ],futureTransactionEdits:{}};
function check({bankRows=[posted,pending,card],counted=['electric-posted','video-card'],
 projected=[],predictions=data,monthSelection=months,accountId='all',billMatches=[]}={}){
 const before=JSON.stringify({bankRows,predictions});
 const result=T.budgetObligationGaps({asOf,months:monthSelection,accountId,accounts,bankRows,
  countedBankIds:new Set(counted),projected,predictions,billMatches});
 assert.equal(JSON.stringify({bankRows,predictions}),before,
  'Budget reconciliation never mutates bank entries or saved forecasts');
 return result;
}
const gaps=check();
assert.deepEqual(gaps.map(x=>x.name).sort(),
 ['Housing','Kids & Family','Insurance','Healthcare'].sort(),
 'All types of unmet bills, including external scheduled expenses, reserve Budget');
assert.equal(gaps.reduce((n,x)=>n+x.cents,0),314000,
 'Exactly one reserved occurrence per unpaid bill and one-off');
assert.ok(!gaps.some(x=>x.name==='Shopping'||x.name==='Savings'),
 'Cash-to-card and internal savings transfers are never purchases');
const forecasted=check({projected:[{id:'user|Mortgage|2026-11-28',type:'expense'}]});
assert.ok(!forecasted.some(x=>x.name==='Housing'),
 'An actual displayed future forecast already covers the monthly Budget');
assert.ok(check({projected:[{id:'unrelated-different-id',type:'expense'}]})
 .some(x=>x.name==='Housing'),
 'An unrelated forecast cannot silently settle a bill');
assert.ok(check({counted:['electric-posted','video-card','mortgage-pending']})
 .some(x=>x.name==='Housing'),
 'An unconfirmed transfer, even falsely passed as counted, cannot settle the mortgage');
const manual={...pending,pending:false,type:'transfer',accountingKind:'confirmed_transfer',
 method:'manual',category:'Housing'};
assert.ok(!check({bankRows:[posted,manual,card],counted:['electric-posted','mortgage-pending','video-card']})
 .some(x=>x.name==='Housing'),
 'A uniquely owner-categorized same-amount bank debit replaces the expected amount once');
assert.ok(check({bankRows:[posted,{...manual,amount:1900},card],
 counted:['electric-posted','mortgage-pending','video-card']})
 .some(x=>x.name==='Housing'),
 'Category alone cannot guess a different-value loan debit');
assert.ok(check({monthSelection:new Set(['2026-10'])}).length===0,
 'The current-month reserve must not rewrite historical months');
assert.deepEqual(check({accountId:'card'}),[],
 'Account filters never borrow missing expenses from another account');
assert.deepEqual(check({accountId:'card',counted:[]}).map(x=>x.name),
 ['Subscriptions'],'A not-yet-counted recurring credit-card purchase still reserves its own budget');
const rolled={...data,futureRecurringRules:[{
 ...mortgage,anchorDate:'2026-12-28',sourceAnchorDate:'2026-10-28',
 sourceFrequency:'monthly'
}],futureTransactionAdds:[]};
assert.deepEqual(check({predictions:rolled,bankRows:[pending],counted:[]})
 .map(x=>x.name),['Housing'],
 'A future next-date anchor must not erase an independently evidenced current-month due payment');
const moved={...data,futureTransactionEdits:{
 [T.keyEvent('user|Mortgage|2026-11-28','checking')]:{date:'2026-12-02'},
 [T.keyEvent('medical-oneoff','checking')]:{skipped:true}
}};
const movedGaps=check({predictions:moved});
assert.ok(!movedGaps.some(x=>x.name==='Housing'||x.name==='Healthcare'),
 'Rescheduled and skipped expenses do not remain at their original date');
const multi={...data,futureRecurringRules:[{
 ...rule('Split rent','2026-10-05',300,'Housing', {frequency:'twice-monthly',secondDay:22})
}],futureTransactionAdds:[]};
assert.equal(check({predictions:multi,bankRows:[],counted:[]}).filter(x=>x.name==='Housing').length,2,
 'Both independent twice-monthly occurrences are reserved, never collapsed');
const competing={...data,futureRecurringRules:[
 rule('First','2026-10-28',2100,'Housing'),
 rule('Second','2026-10-28',2100,'Housing')],futureTransactionAdds:[]};
assert.equal(check({predictions:competing,
 bankRows:[manual],counted:['mortgage-pending']}).filter(x=>x.name==='Housing').length,2,
 'One generic matching charge cannot settle two ambiguous obligations');
// A provider may call a real pending bill an "external transfer". Only a
// canonical one-to-one bill ownership may replace the expected expense.
const canon=check({bankRows:[posted,pending,card],
 counted:['electric-posted','mortgage-pending','video-card'],
 billMatches:[{bankId:'mortgage-pending',eventId:'user|Mortgage|2026-11-28',
   ruleId:'Mortgage',status:'pending'}]});
assert.ok(!canon.some(x=>x.name==='Housing'),
 'The canonical pending bill match uses the counted bank debit, not a duplicate estimate');
// A second purchase from the same merchant must not reopen a settled bill.
for(const accountId of ['checking','card'])for(const pending of [false,true]){
 const bill=rule('Service','2026-10-18',90,'Utilities',{accountId});
 const early={...posted,id:'early',merchant:bill.merchant,accountId,pending,
  date:'2026-11-17',amount:89.80};
 const extra={...early,id:'extra',date:'2026-11-16',amount:19};
 const eventId='user|Service|2026-11-18';
 const sample={bankRows:[extra,early],counted:['early','extra'],
  predictions:{futureRecurringRules:[bill]},
  billMatches:[{bankId:early.id,eventId,ruleId:bill.id,status:pending?'pending':'posted'}]};
 assert.equal(check(sample).length,0,'An exact counted bank match outranks incidental purchases');
 assert.equal(check({...sample,bankRows:[early,extra]}).length,0,'Order does not affect the result');
 assert.equal(check({...sample,billMatches:[]}).length,1,'Ambiguous purchases alone cannot clear a bill');
 assert.equal(check({...sample,counted:[]}).length,1,'Uncounted transactions cannot clear a bill');
 assert.equal(check({...sample,bankRows:[early],billMatches:[{...sample.billMatches[0],
  eventId:'user|Service|2026-10-18'}]}).length,1,'An assigned bank row cannot clear a different cycle');
}
const current=rule('Due today','2026-10-29',44,'Utilities');
const today=check({predictions:{futureRecurringRules:[current]},
 bankRows:[],counted:[]});
assert.equal(today.length,1,'Today-due expected bills remain counted when no bank debit exists');
const synthetic=check({predictions:{futureRecurringRules:[current]},
 bankRows:[],counted:[],projected:[{id:'synthetic-day-event',
  type:'expense',kind:'event',date:'2026-11-29',accountId:'checking',
  recurringRuleId:current.id,amount:44}]});
assert.equal(synthetic.length,0,
 'A displayed forecast with a different internal event ID covers its exact saved due bill');
const oneoffPaid={...data,futureRecurringRules:[],
 futureTransactionAdds:[data.futureTransactionAdds[0]]};
assert.equal(check({predictions:oneoffPaid,bankRows:[{
 id:'medical-paid',accountId:'checking',date:'2026-11-25',type:'expense',
 amount:75,merchant:'Fictional clinic bill'}],counted:['medical-paid']}).length,0,
 'An exact one-off expense already counted by the bank is not counted twice');
console.log('PASS universal due-month Budget coverage, safe counted-bank replacement, manual transfer, pending, card, one-off, skipped, multi-cycle, scoped and immutable');

// The canonical cutoff must not be reintroduced by the shared Budget fallback.
const autoSkipBudget=T.budgetObligationGaps({asOf,months,accounts,
 predictions:{futureRecurringRules:[daycare]},overduePayments:[{id:'user|'+daycare.id+'|2026-11-08',autoSkipped:true}]});
assert.equal(autoSkipBudget.length,0);

assert.equal(T.budgetObligationGaps({asOf,months,accounts,
 predictions:{futureRecurringRules:[daycare]},overduePayments:[{id:'user|'+daycare.id+'|2026-11-08'}]}).length,1,
 'An ordinary overdue outcome does not suppress a still-reserved obligation');

// Monthly recurring bills uses the same canonical skip set as Budget.
const fs=require('node:fs'),vm=require('node:vm');
const uiSource=fs.readFileSync(require('node:path').join(__dirname,'../planner.js'),'utf8');
const from=uiSource.indexOf('function monthlyExpenseRows('),to=uiSource.indexOf('function billsMonthSelect(',from);
assert.ok(from>=0&&to>from);
const ctx={window:{HouseholdPlannerTransactions:T,HouseholdPlannerHistory:{budgetCardSettlementIds:()=>new Set()}},activeAccounts:()=>accounts,model:{records:()=>[]},state:()=>({predictions:{futureRecurringRules:[daycare]}}),postedScheduledBills:()=>[],futureRows:()=>[]};
vm.runInNewContext(uiSource.slice(from,to)+'\nthis.monthlyExpenseRows=monthlyExpenseRows;',ctx);
assert.equal(ctx.monthlyExpenseRows({overduePayments:[]},{asOf},asOf.slice(0,7)).length,1);
const skippedMonth=ctx.monthlyExpenseRows({overduePayments:[{id:'user|'+daycare.id+'|2026-11-08',autoSkipped:true}]},{asOf},asOf.slice(0,7));
assert.equal(skippedMonth.length,1,'Keep historical rule visible');
assert.equal(skippedMonth[0].source,'auto-skipped','Monthly bills cannot treat a skipped obligation as unpaid');

// Exercise actual engine output, including duplicate evidence from checking.
const Core=require('../planner-core.js'),Payments=require('../payment-obligations.js');
for(const accountId of ['checking','card'])for(const pending of [true,false]){
 const due='2026-12-01',eventId='user|Winter|'+due;
 const winter=rule('Winter',due,37,'Utilities',{accountId});
 const predictions={futureRecurringRules:[winter]};
 const accts=accounts.map(a=>({...a,accountType:a.type==='depository'?'checking':a.type,current:500,available:500}));
 const snapshot={accounts:accts,mode:'demo',asOf:due};
 for(const date of ['2026-11-30',due]){
  const bank={id:'winter-debit',date,accountId,pending,merchant:winter.merchant,amount:37,type:'expense'};
  const b=Core.materialize(snapshot,[bank],predictions,T,Payments,60);
  const links=b.budgetBillMatches;
  assert.ok(links.some(m=>m.eventId===eventId&&m.bankId===bank.id));
  const gaps=(billMatches,bankRows=[bank])=>T.budgetObligationGaps({asOf:due,
   months:new Set(['2026-12']),accounts:accts,predictions,bankRows,
   countedBankIds:new Set([bank.id]),billMatches});
  assert.equal(gaps(links).length,0,'A confirmed debit clears exactly its due occurrence across month boundaries');
  assert.equal(gaps([...links,...links]).length,0,'Repeated evidence of one assignment is consistent');
  assert.equal(gaps([...links,{...links[0],eventId:'user|Winter|2027-01-01'}]).length,1);
  assert.equal(gaps(links,[{...bank,accountId:'savings'}]).length,1);
  if(date<due)assert.equal(gaps([]).length,1,'Never infer an earlier month payment without an exact assignment');
 }
}
const billed={id:'user|Childcare|2026-11-08',kind:'event',type:'expense',
 recurringRuleId:daycare.id,merchant:daycare.merchant,amount:850,accountId:'checking',date:asOf};
ctx.futureRows=()=>[billed];
const rolledMonth=ctx.monthlyExpenseRows({},{asOf},'2026-11');
assert.equal(rolledMonth.length,1,'Rolled obligation cannot also count as unconfirmed');
assert.equal(rolledMonth[0].source,'prediction');
ctx.postedScheduledBills=(_rows,_s,_settlements,options)=>options?.includePending?
 [{row:{id:'child-bank',date:'2026-11-07',accountId:'checking',pending:true,merchant:daycare.merchant},
   amount:850,rule:daycare}]:[];
const actualMonth=ctx.monthlyExpenseRows({budgetBillMatches:[
 {bankId:'child-bank',eventId:billed.id,ruleId:daycare.id}]},{asOf},'2026-11');
assert.equal(actualMonth.length,1);
assert.equal(actualMonth[0].source,'actual');
assert.equal(actualMonth[0].status,'Pending');

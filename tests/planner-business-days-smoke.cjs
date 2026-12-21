'use strict';
const assert=require('node:assert/strict');
const Core=require('../planner-core.js'),Tools=require('../planner-transactions.js');
const Payments=require('../payment-obligations.js');
const accounts=[
 {id:'checking',name:'Main Checking',accountType:'checking',current:5000,available:5000,simulated:true},
 {id:'visa',name:'Visa',accountType:'credit',current:300,simulated:true}
];
const snapshot={mode:'demo',asOf:'2026-10-19',accounts};
const posted=[{id:'posted-weekend',date:'2026-10-18',accountId:'checking',
 amount:50,type:'expense',merchant:'Real posted Sunday',pending:false}];
const immutable=JSON.stringify(posted);
const extras=[
 {id:'sat-income',date:'2026-10-24',accountId:'checking',type:'income',amount:200,merchant:'Saturday income'},
 {id:'sun-out',date:'2026-10-25',accountId:'checking',type:'expense',amount:75,merchant:'Sunday bill'},
 {id:'card-sat',date:'2026-10-31',accountId:'visa',type:'expense',amount:100,merchant:'Card Saturday'},
 {id:'card-sun',date:'2026-11-01',accountId:'visa',type:'expense',amount:200,merchant:'Card Sunday'},
  {id:'thanksgiving-debit',date:'2026-11-26',accountId:'checking',type:'expense',
   amount:40,merchant:'Thanksgiving debit'},
  {id:'thanksgiving-deposit',date:'2026-11-26',accountId:'checking',type:'income',
   amount:65,merchant:'Thanksgiving deposit'},
  {id:'christmas-debit',date:'2026-12-25',accountId:'checking',type:'expense',
   amount:45,merchant:'Christmas debit'},
  {id:'christmas-deposit',date:'2026-12-25',accountId:'checking',type:'income',
   amount:60,merchant:'Christmas deposit'},
  {id:'newyear-debit',date:'2027-01-01',accountId:'checking',type:'expense',
   amount:50,merchant:'New Year debit'},
  {id:'newyear-deposit',date:'2027-01-01',accountId:'checking',type:'income',
   amount:70,merchant:'New Year deposit'}
];
const prefs={
 futureTransactionAdds:extras,
 futureRecurringRules:[
  {id:'payroll',kind:'event',anchorDate:'2026-10-24',accountId:'checking',
   type:'income',frequency:'weekly',amount:150,merchant:'Weekly payroll',scheduleLabel:'Weekly payroll'},
  {id:'utility',kind:'event',anchorDate:'2026-11-01',accountId:'checking',
   type:'expense',frequency:'monthly',amount:50,merchant:'Monthly utility',scheduleLabel:'Monthly utility'},
  {id:'zelle-out',kind:'event',anchorDate:'2026-11-01',accountId:'checking',
   type:'transfer',cashDirection:'out',frequency:'monthly',amount:75,
   merchant:'Fictional Zelle outgoing',scheduleLabel:'Fictional Zelle outgoing'},
  {id:'zelle-in',kind:'event',anchorDate:'2026-11-01',accountId:'checking',
   type:'transfer',cashDirection:'in',frequency:'monthly',amount:25,
   merchant:'Fictional Zelle incoming',scheduleLabel:'Fictional Zelle incoming'},
  {id:'unresolved-transfer',kind:'event',anchorDate:'2026-11-01',accountId:'checking',
   type:'transfer',frequency:'monthly',amount:55,
   merchant:'Fictional ambiguous transfer',scheduleLabel:'Fictional ambiguous transfer'}
 ],
 paymentRules:{visa:{
  billingStartDate:'2026-10-01',billingEndDate:'2026-10-31',closingDay:31,
  nextPaymentDate:'2026-11-22',nextDueDate:'2026-11-23',
  fromAccountId:'checking',autopayEnabled:true,method:'statement'
 }}
};
const business=Core.materialize(snapshot,posted,prefs,Tools,Payments,80,{weekendPolicy:'friday'});
const calendarDay=Core.materialize(snapshot,posted,prefs,Tools,Payments,80);
const where=(bundle,name)=>bundle.ledger.filter(e=>e.merchant===name).map(e=>e.date);
assert.deepEqual(where(business,'Saturday income'),['2026-10-26']);
assert.deepEqual(where(business,'Sunday bill'),['2026-10-23']);
assert.deepEqual(where(calendarDay,'Saturday income'),['2026-10-24'],
 'The frozen legacy model still retains its original fixture cadence');
assert.deepEqual(where(business,'Weekly payroll').slice(0,4),
 ['2026-10-26','2026-11-02','2026-11-09','2026-11-16'],
 'Each weekly income anchor moves to the following bank business day; no accumulating drift');
assert.deepEqual(where(business,'Monthly utility').slice(0,2),
 ['2026-10-30','2026-12-01'],
 'A monthly first-of-month Sunday moves into prior Friday, but December stays December 1');
assert.deepEqual(where(business,'Fictional Zelle outgoing').slice(0,2),
 ['2026-10-30','2026-12-01'],
 'Outgoing Zelle repeats debit checking on Friday but do not drift subsequent months');
assert.deepEqual(where(business,'Fictional Zelle incoming').slice(0,2),
 ['2026-11-02','2026-12-01'],
 'Incoming transfers use the following business day');
assert.deepEqual(where(business,'Fictional ambiguous transfer'),[],
 'A bank transfer with no cash direction is not silently guessed as a debit');
assert.ok(business.payments.warnings.some(w=>w.includes('Fictional ambiguous transfer')&&
 w.includes('cannot post')),'Unpostable confirmed transfers surface a warning');
const zelleFriday=business.projection.accounts.find(a=>a.id==='checking').series
 .find(p=>p.date==='2026-10-30');
assert.ok(zelleFriday.events.some(e=>e.merchant==='Fictional Zelle outgoing'&&e.kind==='expense'));
const zelleMonday=business.projection.accounts.find(a=>a.id==='checking').series
 .find(p=>p.date==='2026-11-02');
assert.ok(zelleMonday.events.some(e=>e.merchant==='Fictional Zelle incoming'&&e.kind==='income'),
 'Incoming money cannot be forecast before the following bank business day');
assert.deepEqual(where(business,'Card Saturday'),['2026-10-30']);
assert.deepEqual(where(business,'Card Sunday'),['2026-10-30']);
for(const [name,date] of [
 ['Thanksgiving debit','2026-11-25'],['Thanksgiving deposit','2026-11-27'],
 ['Christmas debit','2026-12-24'],['Christmas deposit','2026-12-28'],
 ['New Year debit','2026-12-31'],['New Year deposit','2027-01-04']])
 assert.deepEqual(where(business,name),[date],name+' uses the correct bank business day');
assert.equal(Tools.federalReserveHoliday('2026-11-26'),true);
assert.equal(Tools.federalReserveHoliday('2026-12-25'),true);
assert.equal(Tools.federalReserveHoliday('2027-07-05'),true,'Sunday July 4 closes Monday');
assert.equal(Tools.bankBusinessDay('2027-06-18'),true,'Reserve Banks open Friday before Saturday Juneteenth');
assert.equal(Tools.bankBusinessDay('2027-12-31'),true,'Reserve Banks open Friday before Saturday New Year');
assert.equal(Tools.forecastBusinessDate('2027-07-05','2027-07-01'),'2027-07-02');
assert.equal(Tools.forecastBusinessDate('2027-07-05','2027-07-01','in'),'2027-07-06');
assert.equal(Tools.forecastBusinessDate('2026-12-25','2026-12-24'),'2026-12-24',
 'An unpaid Christmas-day debit moves to the previous open day, even when that is today');
assert.equal(business.ledger.filter(e=>!Tools.bankBusinessDay(e.date)).length,0,
 'No modeled future event or linked transfer posts on a weekend or bank holiday');
const statement=business.payments.statements.find(s=>s.cardId==='visa');
assert.ok(statement,'Card statement is calculated');
assert.equal(statement.statementBalance,300,
 'The statement includes Sunday charges moved into the preceding Friday billing cycle');
assert.deepEqual(statement.predictedTransactions.map(t=>[t.merchant,t.date]),
 [['Card Saturday','2026-10-30'],['Card Sunday','2026-10-30']]);
assert.equal(statement.dueDate,'2026-11-23','Issuer due date must not be rewritten');
assert.equal(statement.withdrawalDate,'2026-11-20','Predicted withdrawal is on preceding Friday');
const linked=business.ledger.filter(x=>x.kind==='movement'&&x.toAccountId==='visa');
assert.equal(linked.length,1);
assert.equal(linked[0].date,'2026-11-20');
const friday=business.projection.accounts.find(a=>a.id==='checking').series.find(p=>p.date==='2026-10-23');
assert.ok(friday.events.some(x=>x.merchant==='Sunday bill'),'Friday forecast cash includes the early debit');
const monday=business.projection.accounts.find(a=>a.id==='checking').series.find(p=>p.date==='2026-10-26');
assert.ok(monday.events.some(x=>x.merchant==='Saturday income'),
 'Weekend payroll does not artificially raise Friday balance');
const sat=business.projection.accounts.find(a=>a.id==='checking').series.find(p=>p.date==='2026-10-24');
assert.equal(sat.events.length,0);
assert.equal(friday.balance,sat.balance,'Weekend has no new predicted cash changes');
assert.equal(Core.auditProjection(business.projection).ok,true,'Canonical accounts reconcile');
assert.equal(JSON.stringify(posted),immutable,'Actual Sunday bank transactions stay unchanged');
assert.deepEqual(prefs.futureTransactionAdds,extras,'Saved predicted dates remain unmodified');
assert.equal(Tools.forecastBusinessDate('2026-10-24','2026-10-23'),'2026-10-23',
 'An unsettled Saturday nominal debit stays on its prior-Friday forecast day');
assert.equal(Tools.forecastBusinessDate('2026-10-24','2026-10-24'),'2026-10-24',
 'Once Friday passes unpaid, a weekend debit rolls onto Saturday rather than Monday');
assert.equal(Tools.forecastBusinessDate('2026-12-25','2026-12-26'),'2026-12-26',
 'An unpaid holiday debit carries on Saturday, not the next bank business day');
// Cross-year manual card purchase: a nominal January 1 recurrence
// normally forecasts on December 31, but an explicit occurrence date wins.
// Prior posted bank facts and later automatic occurrences are unchanged.
const holidaySnapshot={...snapshot,asOf:'2026-12-21'};
const holidayRule={id:'fictional-holiday-card',kind:'event',type:'expense',
 accountId:'visa',frequency:'monthly',anchorDate:'2027-01-01',
 amount:87,merchant:'Fictional monthly service',category:'Other'};
const holidayPosted=[{id:'fictional-december-posted',date:'2026-12-02',
 accountId:'visa',type:'expense',amount:87,merchant:holidayRule.merchant,pending:false}];
const holidayState={predictions:{recurringForecastMode:'approved-only',futureRecurringRules:[holidayRule]}};
const holidayBuild=()=>Core.materialize(holidaySnapshot,holidayPosted,holidayState.predictions,
 Tools,Payments,75,{weekendPolicy:'friday'});
const holidayId='user|fictional-holiday-card|2027-01-01',holidayKey=Tools.keyEvent(holidayId,'visa');
assert.equal(holidayBuild().ledger.find(e=>e.id===holidayId).date,'2026-12-31',
 'Automatic card prediction still uses the previous business day');
Tools.saveEdit(holidayState,holidayKey,{date:'2027-01-01',type:'expense',
 merchant:holidayRule.merchant,amount:87,accountId:'visa'},accounts,holidaySnapshot.asOf);
const revisedHoliday=holidayBuild();
assert.equal(revisedHoliday.ledger.find(e=>e.id===holidayId).date,'2027-01-01',
 'Explicitly rescheduled card purchase remains on chosen holiday across the month boundary');
assert.equal(revisedHoliday.ledger.filter(e=>e.id===holidayId).length,1);
assert.equal(revisedHoliday.ledger.find(e=>e.id==='user|fictional-holiday-card|2027-02-01').date,'2027-02-01',
 'Changing one purchase does not affect its next installment');
assert.equal(holidayPosted[0].date,'2026-12-02');
assert.equal(Core.auditProjection(revisedHoliday.projection).ok,true);
assert.equal(Tools.occurrencePostingDate('2027-01-01','2026-12-21',
 {type:'expense',accountId:'checking'},accounts,true),'2026-12-31',
 'Explicit checking withdrawal still uses conservative bank-day policy');
console.log('PASS bank-day forecasts: earlier debits, later deposits, Fed holidays, weekend cutoff, card settlement and immutable history');

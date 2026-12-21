'use strict';
const assert=require('node:assert/strict');
const C=require('../planner-core.js'),T=require('../planner-transactions.js');
const P=require('../payment-obligations.js');
const accounts=[
 {id:'checking',name:'Main Checking',accountType:'checking',current:5000,available:4800,simulated:true},
 {id:'savings',name:'Savings',accountType:'savings',current:2500,available:2500,simulated:true},
 {id:'visa',name:'Visa',accountType:'credit',current:600,available:null,simulated:true}
],snapshot={accounts,mode:'demo',asOf:'2026-10-20'};
const tx=(id,date,merchant,amount,type='expense',accountId='checking',extra={})=>
 ({id,date,merchant,amount,type,accountId,pending:false,...extra});
const history=[
 tx('m1','2026-09-15','Mortgage ACH',2000,'transfer','checking',{cashDirection:'out'}),
 tx('generic1','2026-09-09','ABC Draft 984',82.35),
 tx('generic2','2026-10-09','ABC Draft 984',82.35),
 tx('pay1','2026-09-01','ACME Payroll',3000,'income'),
 tx('pay2','2026-10-01','ACME Payroll',3000,'income'),
 tx('visa1','2026-09-05','Netflix',18,'expense','visa'),
 tx('visa2','2026-10-05','Netflix',18,'expense','visa'),
 tx('grocer1','2026-09-08','Safeway',97),
 tx('grocer2','2026-10-08','Safeway',97),
 tx('transfer','2026-10-04','Transfer to Savings',100,'transfer','checking',
  {cashDirection:'out',pairedTransactionId:'counterpart'}),
 tx('pending','2026-10-16','Mystery Payment',350,'expense','checking',{pending:true})
];
const find=(bundle,merchant)=>bundle.ledger.filter(e=>e.merchant===merchant);
let b=C.materialize(snapshot,history,{},T,P,90);
assert.deepEqual(find(b,'Mortgage ACH').map(x=>x.date),
 ['2026-11-15','2026-12-15','2027-01-15']);
assert.deepEqual(find(b,'ABC Draft 984').map(x=>x.date),
 ['2026-11-09','2026-12-09','2027-01-09']);
assert.equal(find(b,'Safeway').length,0,
 'Shopping with just two monthly repeats must not automatically debit checking');
assert.equal(find(b,'Transfer to Savings').length,0,
 'Paired internal bank movement must never generate an additional expense');
assert.equal(find(b,'Mystery Payment').length,0,'Pending entries are not evidence');
assert.equal(find(b,'Netflix').every(x=>x.accountId==='visa'),true,
 'Credit-card purchases remain attached to their card');
assert.equal(b.projection.accounts.find(a=>a.id==='checking').openingAvailable,4800);
assert.equal(b.projection.accounts.find(a=>a.id==='visa').closing,600,
 'Unconfigured credit card keeps its bank-reported debt, but future charges are gated until setup');
assert.ok(b.historyCandidates.some(x=>x.merchant==='Safeway'),
 'Low-confidence patterns go to Reviews');
// Bank-history Auto-predict is a permission, not a manual recurring plan.
const automaticPolicy={predictions:{}},originalHistory=JSON.stringify(history);
assert.ok(find(C.materialize(snapshot,history,automaticPolicy.predictions,T,P,90),
 'ABC Draft 984').length>0,'Fixture contains actual automatically inferred payment');
T.setHistoryAutoPrediction(automaticPolicy,{
 accountId:'checking',type:'expense',merchant:'ABC Draft 984'},false);
const offForecast=C.materialize(snapshot,history,automaticPolicy.predictions,T,P,90);
assert.equal(find(offForecast,'ABC Draft 984').length,0,
 'Auto-predict Off removes engine-only future payments, not source History');
assert.equal(JSON.stringify(history),originalHistory,'Auto-predict Off leaves posted bank data untouched');
T.setHistoryAutoPrediction(automaticPolicy,{
 accountId:'checking',type:'expense',merchant:'ABC Draft 984'},true);
assert.ok(find(C.materialize(snapshot,history,automaticPolicy.predictions,T,P,90),
 'ABC Draft 984').length>0,'Turning On permits eligible automatic series again');
const source=JSON.stringify(history);
const bankCount=history.length;
const state={predictions:{}};
T.defineRecurring(state,{
 date:'2026-11-25',merchant:'Mortgage ACH',amount:2100,type:'expense',
 accountId:'checking',frequency:'monthly'
},accounts,snapshot.asOf,{
 kind:'event',accountId:'checking',type:'transfer',merchant:'Mortgage ACH',
 amount:2000,date:'2026-09-15'
},history,['m1']);
b=C.materialize(snapshot,history,state.predictions,T,P,90);
assert.equal(find(b,'Mortgage ACH').length,2,
 'Owner mortgage schedule replaces auto without two debits in one month');
assert.equal(find(b,'Mortgage ACH')[0].date,'2026-11-25');
assert.equal(find(b,'Mortgage ACH')[0].amount,2100);
T.defineRecurring(state,{
 date:'2026-11-27',merchant:'Mortgage ACH',amount:2100,type:'expense',
 accountId:'checking',frequency:'monthly'
},accounts,snapshot.asOf,{
 kind:'event',accountId:'checking',type:'transfer',merchant:'Mortgage ACH',
 amount:2000,date:'2026-09-15'
},history,['m1']);
assert.equal(state.predictions.futureRecurringRules.length,1,
 'Confirming another source row updates one rule instead of making duplicates');
b=C.materialize(snapshot,history,state.predictions,T,P,90);
assert.equal(find(b,'Mortgage ACH').length,2);
// A variable utility must still be recognized as the SAME confirmed plan,
// regardless of whether a particular posted amount differs from its default.
const utilityHistory=[
 tx('utility-old','2026-09-14','Valley Electric',105.45),
 tx('utility-new','2026-10-14','Valley Electric',167.82)];
const utilityState={predictions:{}};
const utility=T.defineRecurring(utilityState,{
 date:'2026-11-14',merchant:'Valley Electric',amount:140,
 type:'expense',accountId:'checking',frequency:'monthly'
},accounts,snapshot.asOf,{
 kind:'event',accountId:'checking',type:'expense',merchant:'Valley Electric',
 amount:105.45,date:'2026-09-14'
},utilityHistory,['utility-old']);
// Turning auto discovery Off beside an already confirmed utility bill leaves
// its exact saved amount/date and future balance unaffected.
const utilityBefore=C.materialize(snapshot,utilityHistory,utilityState.predictions,T,P,90);
T.setHistoryAutoPrediction(utilityState,{
 accountId:'checking',type:'expense',merchant:'Valley Electric'},false);
const utilityAfter=C.materialize(snapshot,utilityHistory,utilityState.predictions,T,P,90);
assert.deepEqual(find(utilityAfter,'Valley Electric'),find(utilityBefore,'Valley Electric'),
 'Auto-predict Off does not remove a saved repeating bill or change its amounts');
T.setHistoryAutoPrediction(utilityState,{
 accountId:'checking',type:'expense',merchant:'Valley Electric'},true);
const linkedUtility=T.historicalScheduleMatches(utilityHistory[1],accounts,
 utilityState.predictions.futureRecurringRules);
assert.equal(linkedUtility.length,1);
assert.equal(linkedUtility[0].id,utility.id,
 'Variable bill with different amount resolves to the confirmed schedule');
assert.equal(T.historicalScheduleMatches({
 ...utilityHistory[0],type:'transfer',cashDirection:null,merchant:'Provider renamed ACH'
},accounts,utilityState.predictions.futureRecurringRules)[0].id,utility.id,
 'Explicitly linked bank ID remains authoritative if Plaid renames or reclassifies it');
const beforeGuard=JSON.stringify(utilityState.predictions);
assert.throws(()=>T.defineRecurring(utilityState,{
 date:'2026-11-20',merchant:'Valley Electric',amount:168,
 type:'expense',accountId:'checking',frequency:'monthly',
 separateSchedule:'on'
},accounts,snapshot.asOf,{
 kind:'event',accountId:'checking',type:'expense',merchant:'Valley Electric',
 amount:167.82,date:'2026-10-14',bankTransactionId:'utility-new'
},utilityHistory,['utility-new']),/already belongs to a prediction/i,
 'No historical record can be used to create a conflicting separate schedule');
assert.equal(JSON.stringify(utilityState.predictions),beforeGuard,
 'Blocked creation must not mutate saved planning preferences');
assert.throws(()=>T.defineRecurring(utilityState,{
 date:'2026-11-20',merchant:'Valley Electric',amount:168,
 type:'expense',accountId:'checking',frequency:'monthly'
},accounts,snapshot.asOf,{
 kind:'event',accountId:'checking',type:'expense',merchant:'Valley Electric',
 amount:167.82,date:'2026-10-14',bankTransactionId:'utility-new'
},utilityHistory,['utility-new']),error=>error.code==='RECURRING_SCHEDULE_CHOICE',
 'Stale creation form must demand an existing schedule, not silently duplicate it');
// Two legitimate four-week streams from one employer remain independent.
const payrollHistory=[
 tx('wage-a','2026-09-18','Shared Employer',3100,'income'),
 tx('wage-b','2026-10-02','Shared Employer',2850,'income')];
const payrollState={predictions:{}};
const firstPay=T.defineRecurring(payrollState,{
 date:'2026-11-13',merchant:'Shared Employer',amount:3100,
 type:'income',accountId:'checking',frequency:'every-4-weeks'
},accounts,snapshot.asOf,{
 kind:'event',accountId:'checking',type:'income',
 merchant:'Shared Employer',amount:3100,date:'2026-09-18'
},payrollHistory,['wage-a']);
const secondPay=T.defineRecurring(payrollState,{
 date:'2026-10-30',merchant:'Shared Employer',amount:2850,
 type:'income',accountId:'checking',frequency:'every-4-weeks',
 separateSchedule:'on'
},accounts,snapshot.asOf,{
 kind:'event',accountId:'checking',type:'income',
 merchant:'Shared Employer',amount:2850,date:'2026-10-02'
},payrollHistory,['wage-b']);
assert.notEqual(firstPay.id,secondPay.id);
assert.equal(T.historicalScheduleMatches(payrollHistory[0],accounts,
 payrollState.predictions.futureRecurringRules)[0].id,firstPay.id);
assert.equal(T.historicalScheduleMatches(payrollHistory[1],accounts,
 payrollState.predictions.futureRecurringRules)[0].id,secondPay.id);
const duplicatePay=payrollHistory.map(t=>({...t,id:'unspecified-pay',date:'2026-10-01'}))[0];
assert.equal(T.historicalScheduleMatches(duplicatePay,accounts,[
 {...firstPay,frequency:'monthly',exampleIds:[]},
 {...secondPay,frequency:'monthly',exampleIds:[]}]).length,2,
 'Ambiguous same-merchant history must never silently select a schedule');

const generic=find(b,'ABC Draft 984')[0];
T.saveEdit(state,T.keyEvent(generic.id,generic.accountId),{
 date:'2026-11-13',merchant:'ABC Draft 984',amount:88,type:'expense',
 accountId:'checking'
},accounts,snapshot.asOf);
b=C.materialize(snapshot,history,state.predictions,T,P,90);
assert.equal(find(b,'ABC Draft 984')[0].date,'2026-11-13');
assert.equal(find(b,'ABC Draft 984')[0].amount,88);
assert.equal(find(b,'ABC Draft 984').length,3);
const firstKey=find(b,'ABC Draft 984')[0];
T.skip(state,T.keyEvent(firstKey.id,firstKey.accountId));
b=C.materialize(snapshot,history,state.predictions,T,P,90);
assert.equal(find(b,'ABC Draft 984').length,2,
 'Skipping one occurrence does not cancel the recurring series');
T.restore(state,T.keyEvent(firstKey.id,firstKey.accountId));
T.add(state,{date:'2026-11-19',merchant:'Unexpected fee',type:'expense',amount:75,accountId:'checking'},accounts,snapshot.asOf);
b=C.materialize(snapshot,history,state.predictions,T,P,90);
assert.equal(find(b,'Unexpected fee').length,1);
assert.equal(JSON.stringify(history),source,'Building projections must never mutate Plaid rows');
assert.equal(history.length,bankCount);
assert.equal(b.projection.household.conservationDifference,0,
 'Expenses and incomes reconcile with change in household net worth');
const transferState={predictions:{}};
T.add(transferState,{date:'2026-11-10',type:'transfer',merchant:'Move to savings',
 amount:150,fromAccountId:'checking',toAccountId:'savings'},accounts,snapshot.asOf);
const transferred=C.materialize(snapshot,[],transferState.predictions,T,P,90);
assert.equal(transferred.projection.plans.length,1,
 'One linked transfer, not two independent charges');
assert.equal(transferred.projection.accounts.find(a=>a.id==='checking').closing,4850);
assert.equal(transferred.projection.accounts.find(a=>a.id==='savings').closing,2650);
assert.equal(transferred.projection.household.conservationDifference,0);
const uncertain=C.analyze([tx('ordinary','2026-10-18','Restaurant 94',35)],accounts,snapshot.asOf);
assert.equal(uncertain.automatic.length,0);
assert.equal(uncertain.review.length,0,'A one-off restaurant purchase does not clutter Reviews');
const repeatGrocery=[
 tx('s1','2026-09-08','Safeway',97),
 tx('s2','2026-10-08','Safeway',97)];
const repeatReview=C.analyze(repeatGrocery,accounts,snapshot.asOf);
assert.equal(repeatReview.review.length,1);
const dismissed={historyPatternDecisions:{[repeatReview.review[0].key]:'dismissed'}};
assert.equal(C.analyze(repeatGrocery,accounts,snapshot.asOf,dismissed).review.length,0,
 'Dismissed patterns stay dismissed');
const twiceMonthly=[
 tx('t1','2026-09-01','Employer Payroll',1400,'income'),
 tx('t2','2026-09-15','Employer Payroll',1400,'income'),
 tx('t3','2026-10-01','Employer Payroll',1400,'income'),
 tx('t4','2026-10-15','Employer Payroll',1400,'income')
];
const twice=C.materialize(snapshot,twiceMonthly,{},T,P,90);
assert.deepEqual(find(twice,'Employer Payroll').slice(0,4).map(x=>x.date),
 ['2026-11-01','2026-11-15','2026-12-01','2026-12-15'],
 'Twice-monthly payroll retains two calendar dates, never drifts biweekly');
const historicalCardSettlements=[
 tx('cardpaid1','2026-09-10','Credit card payment',600),
 tx('cardpaid2','2026-10-10','Credit card payment',600)
];
const unpairedCard=C.analyze(historicalCardSettlements,accounts,snapshot.asOf);
assert.equal(unpairedCard.automatic.length,0,
 'A payment to a linked card is never fabricated as an additional ordinary expense');
assert.equal(unpairedCard.review.length,0,
 'Card payment rows are reconciliation evidence, never duplicate bill suggestions');
const cardAutopaySource=[
 tx('card-pmt-a','2026-09-10','Visa Autopay',600,'transfer','checking',
  {cashDirection:'out',accountingKind:'card_payment'}),
 tx('card-pmt-b','2026-10-10','Visa Autopay',600,'transfer','checking',
  {cashDirection:'out',accountingKind:'card_payment'}),
 tx('utility-a','2026-09-09','Example Utility Autopay',72),
 tx('utility-b','2026-10-09','Example Utility Autopay',72)
];
const configuredCard={paymentRules:{visa:{autopayEnabled:true,fromAccountId:'checking'}}};
const noDuplicates=C.analyze(cardAutopaySource,accounts,snapshot.asOf,configuredCard);
assert.equal(noDuplicates.review.filter(x=>/Visa Autopay/i.test(x.merchant)).length,0,
 'Already modeled card autopay cannot also enter recurring Review');
assert.equal(noDuplicates.automatic.filter(x=>/Visa Autopay/i.test(x.merchant)).length,0);
assert(noDuplicates.automatic.some(x=>x.merchant==='Example Utility Autopay'),
 'Normal scheduled utility autopay remains eligible');
const cardState={predictions:{paymentRules:{visa:{
 fromAccountId:'checking',method:'statement',closingDay:18,
 billingStartDate:'2026-09-19',billingEndDate:'2026-10-18',
 nextPaymentDate:'2026-11-12',nextDueDate:'2026-11-14',
 lastStatementBalance:600,autopayEnabled:true
}}}};
const card=C.materialize(snapshot,history,cardState.predictions,T,P,90);
assert.equal(card.projection.plans.filter(p=>p.toAccountId==='visa').length>0,true);
assert.equal(card.projection.events.filter(e=>e.transferGroupId&&e.accountId==='checking').length,
 card.projection.plans.filter(p=>p.toAccountId==='visa').length,
 'Checking pays the card once per planned autopay');
const autopays=card.projection.plans.filter(p=>p.toAccountId==='visa');
assert.ok(autopays.every(p=>p.cadence==='monthly'&&p.seriesKey==='autopay|visa'),
 'Card payment occurrences retain one monthly recurring series key');
const revisedCard={predictions:structuredClone(cardState.predictions)};
T.saveSeriesEdit(revisedCard,autopays[0].seriesKey,autopays[0].baseDate,{
 date:autopays[0].date,amount:675,merchant:'Visa autopay',
 fromAccountId:'checking',toAccountId:'visa'
},accounts,snapshot.asOf,'monthly','movement');
const adjustedCard=C.materialize(snapshot,history,revisedCard.predictions,T,P,90);
assert.ok(adjustedCard.projection.plans.filter(p=>p.toAccountId==='visa')
 .every(p=>p.amount===675),
 'Editing card autopay for all future dates replaces each linked payment amount once');

// A bank deposit posting before its predicted payday has ALREADY changed the
// immutable opening bank balance. Never add the same cash again on its due day.
const earlyAsOf={...snapshot,asOf:'2026-11-26',accounts:accounts.map(a=>
 a.id==='checking'?{...a,current:8200,available:8200}:a)};
const payRules=[
 {id:'wage-a',kind:'event',accountId:'checking',originalAccountId:'checking',
  type:'income',merchant:'Cedar Payroll',originalMerchant:'Cedar Payroll',
  matchNames:['cedar payroll'],frequency:'every-4-weeks',
  anchorDate:'2026-11-27',amount:3200},
 {id:'wage-b',kind:'event',accountId:'checking',originalAccountId:'checking',
  type:'income',merchant:'Cedar Payroll',originalMerchant:'Cedar Payroll',
  matchNames:['cedar payroll'],frequency:'every-4-weeks',
  anchorDate:'2026-12-11',amount:2800}
];
const futurePay=(records,rules=payRules,extras=[])=>C.materialize(earlyAsOf,records,{
 recurringForecastMode:'approved-only',futureRecurringRules:rules,
 futureTransactionAdds:extras},T,P,55);
const earlyPay=tx('posted-pay-early','2026-11-25','Renamed ACH Deposit',3200,'income');
const paidEarly=futurePay([earlyPay]);
assert(!paidEarly.ledger.some(e=>e.ruleId==='wage-a'&&e.date==='2026-11-27'),
 'A renamed paycheck posted two days early must not be counted a second time');
assert(paidEarly.ledger.some(e=>e.ruleId==='wage-b'&&e.date==='2026-12-11'),
 'Early paycheck reconciliation must preserve the other four-week payroll stream');
assert(paidEarly.ledger.some(e=>e.ruleId==='wage-a'&&e.date==='2026-12-25'),
 'Only the paid occurrence disappears; later installments continue');
assert(paidEarly.paymentReconciliations.some(e=>
 e.bankId==='posted-pay-early'&&e.status==='posted'),
 'Actual deposit should be traceable to its reconciled forecast occurrence');
assert.equal(earlyPay.amount,3200,'Bank facts remain immutable');
assert.equal(paidEarly.projection.accounts.find(a=>a.id==='checking').openingCurrent,8200,
 'A settled deposit stays in actual cash, not the future projection');
// Preserve the settled early-pay check when the as-of date advances ONTO the
// promised payday (and then to Saturday). This regressed when same-day bills
// were allowed back into the future projection.
const onPayday={...earlyAsOf,asOf:'2026-11-27'};
const fridayPay=C.materialize(onPayday,[earlyPay],{
 recurringForecastMode:'approved-only',futureRecurringRules:payRules
},T,P,55,{weekendPolicy:'friday'});
assert(!fridayPay.ledger.some(e=>e.ruleId==='wage-a'&&e.date==='2026-11-27'),
 'PAYROLL/MORTGAGE INTEGRATION: a Wednesday paid paycheck is not added on Friday as-of payday');
assert(fridayPay.ledger.some(e=>e.ruleId==='wage-b'&&e.date==='2026-12-11'),
 'The independently confirmed alternating paycheck must remain forecast');
assert.equal(fridayPay.projection.accounts.find(a=>a.id==='checking').series[0].income,0,
 'Friday opening cash already incorporates the posted early paycheck');
const saturdayPay=C.materialize({...earlyAsOf,asOf:'2026-11-28'},[earlyPay],{
 recurringForecastMode:'approved-only',futureRecurringRules:payRules
},T,P,55,{weekendPolicy:'friday'});
assert(!saturdayPay.ledger.some(e=>e.ruleId==='wage-a'&&e.date<='2026-11-28'),
 'Advancing one calendar day must not resurrect the settled paycheck');
// Holiday-week income may arrive five days before a weekend-shifted payday.
const fiveDaysEarly={...earlyPay,id:'wages-five-days-before',
 date:'2026-11-22',amount:3200};
const fiveDayPlan=C.materialize(onPayday,[fiveDaysEarly],{
 recurringForecastMode:'approved-only',futureRecurringRules:payRules
},T,P,55,{weekendPolicy:'friday'});
assert(!fiveDayPlan.ledger.some(e=>e.ruleId==='wage-a'&&e.date==='2026-11-27'),
 'An early renamed paycheck must be reconciled throughout the six-day payroll window');
assert(fiveDayPlan.ledger.some(e=>e.ruleId==='wage-b'&&e.date==='2026-12-11'),
 'The second independent paycheck must remain forecast after the first one settles');
assert(fiveDayPlan.paymentReconciliations.some(x=>x.bankId===fiveDaysEarly.id&&
 x.status==='posted'),'Early settled bank income must be traceable');
const changedDescriptor={...earlyPay,id:'wages-variable-amount',
 merchant:'Unnamed ACH Credit',amount:3372,
 personal_finance_category:{detailed:'INCOME_WAGES'}};
const variedOnDay=C.materialize(onPayday,[changedDescriptor],{
 recurringForecastMode:'approved-only',futureRecurringRules:payRules
},T,P,55,{weekendPolicy:'friday'});
assert(!variedOnDay.ledger.some(e=>e.ruleId==='wage-a'&&e.date==='2026-11-27'),
 'Renamed variable net payroll is already included in observed bank cash');
const variedOnly={...earlyPay,id:'wages-small-change',amount:3296};
const smallVariance=C.materialize(onPayday,[variedOnly],{
 recurringForecastMode:'approved-only',futureRecurringRules:payRules
},T,P,55,{weekendPolicy:'friday'});
assert(!smallVariance.ledger.some(e=>e.ruleId==='wage-a'&&e.date==='2026-11-27'),
 'Small payroll net-pay variance with a changed ACH label must not inflate Friday cash');
const unrelatedHigh={...earlyPay,id:'unrelated-credit-higher',
 amount:1800,merchant:'Unknown Reimbursement'};
const unmatchedDifferent=C.materialize(onPayday,[unrelatedHigh],{
 recurringForecastMode:'approved-only',futureRecurringRules:payRules
},T,P,55,{weekendPolicy:'friday'});
assert(unmatchedDifferent.ledger.some(e=>e.ruleId==='wage-a'&&e.date==='2026-11-27'),
 'An uncorrelated credit must never erase a confirmed paycheck');
const duplicateSimilarDeposits=C.materialize(onPayday,[
 {...earlyPay,id:'duplicate-a'},{...earlyPay,id:'duplicate-b'}],{
 recurringForecastMode:'approved-only',futureRecurringRules:payRules
},T,P,55,{weekendPolicy:'friday'});
assert(duplicateSimilarDeposits.ledger.some(e=>e.ruleId==='wage-a'&&e.date==='2026-11-27'),
 'Two equally plausible cash deposits must require review, not silently hide salary');
// Cross-feature: settled early income and unpaid day-zero mortgage must
// coexist without a phantom deposit or pushing the housing bill to Monday.
const joined=C.materialize(onPayday,[changedDescriptor],{
 recurringForecastMode:'approved-only',futureRecurringRules:[
 ...payRules,{id:'housing-day-zero',kind:'event',accountId:'checking',
 originalAccountId:'checking',type:'expense',merchant:'Example Rent ACH',
 originalMerchant:'Example Rent ACH',matchNames:['example rent ach'],
 frequency:'monthly',anchorDate:'2026-11-27',amount:1926}
 ]},T,P,55,{weekendPolicy:'friday'});
const todayEvents=joined.projection.accounts.find(a=>a.id==='checking')
 .series.find(x=>x.date==='2026-11-27').events;
assert.deepEqual(todayEvents.map(e=>e.merchant),['Example Rent ACH'],
 'Early payroll reconciles while unposted mortgage-like bill still debits today');
assert.equal(joined.projection.accounts.find(a=>a.id==='checking').series[0].income,0);
// These bank descriptions/types have no knowledge of the forecast category.
// What matters is a settled CASH movement, not the app's label.
const postedUnclassified={...earlyPay,id:'posted-uncategorized-ach',
 type:'unclassified_credit',merchant:'Incoming bank transfer'};
const unclassifiedForecast=C.materialize(onPayday,[postedUnclassified],{
 recurringForecastMode:'approved-only',futureRecurringRules:payRules
},T,P,55,{weekendPolicy:'friday'});
assert(!unclassifiedForecast.ledger.some(e=>e.ruleId==='wage-a'&&e.date==='2026-11-27'),
 'A posted uncategorized cash credit settles the same scheduled income exactly once');
assert(unclassifiedForecast.paymentReconciliations.some(x=>
 x.bankId===postedUnclassified.id&&x.status==='posted'));
const incomingTransfer={...earlyPay,id:'posted-incoming-transfer',
 type:'transfer',cashDirection:'in',merchant:'Internal ACH credit'};
const incomingTransferForecast=C.materialize(onPayday,[incomingTransfer],{
 recurringForecastMode:'approved-only',futureRecurringRules:payRules
},T,P,55,{weekendPolicy:'friday'});
assert(!incomingTransferForecast.ledger.some(e=>e.ruleId==='wage-a'&&e.date==='2026-11-27'),
 'An unpaired ACH categorized as incoming transfer must not duplicate posted income');
const dueRefund={id:'return-due',date:'2026-11-27',amount:83.25,
 type:'refund',merchant:'Return expected',accountId:'checking'};
const bankClassifiedCredit={...earlyPay,id:'refund-classed-income',
 date:'2026-11-25',amount:83.25,merchant:'Unidentified credit'};
const cashRefund=C.materialize(onPayday,[bankClassifiedCredit],{
 recurringForecastMode:'approved-only',futureTransactionAdds:[dueRefund]
},T,P,55,{weekendPolicy:'friday'});
assert(!cashRefund.ledger.some(e=>e.id===dueRefund.id),
 'An early posted bank income credit can settle a predicted refund without a second deposit');
const dueOneOff={id:'utility-due',date:'2026-11-27',amount:218.50,
 type:'expense',merchant:'Fictional Utility',accountId:'checking'};
const debitBank={...earlyPay,id:'utility-posted',amount:218.50,type:'expense',
 merchant:'Unidentified ACH debit'};
const paidUtility=C.materialize(onPayday,[debitBank],{
 recurringForecastMode:'approved-only',futureTransactionAdds:[dueOneOff]
},T,P,55,{weekendPolicy:'friday'});
assert(!paidUtility.ledger.some(e=>e.id===dueOneOff.id),
 'A renamed bank debit also settles its uniquely matched one-time expense');
const pendingUnclassified=C.materialize(onPayday,[
 {...postedUnclassified,pending:true}],{
 recurringForecastMode:'approved-only',futureRecurringRules:payRules
},T,P,55,{weekendPolicy:'friday'});
assert(!pendingUnclassified.ledger.some(e=>e.ruleId==='wage-a'&&e.date==='2026-11-27'),
 'A bank-recorded pending credit replaces the expected deposit date');
// Distinguish a real paycheck from moving the same dollars between two
// linked bank accounts. An internal transfer NEVER settles wages or housing.
const savingsMovement=[
 tx('move-checking','2026-11-25','Opaque account move',3200,
  'transfer','checking',{cashDirection:'out',pairedTransactionId:'move-savings'}),
 tx('move-savings','2026-11-25','Opaque account move',3200,
  'transfer','savings',{cashDirection:'in',pairedTransactionId:'move-checking'})
];
const notWages=C.materialize(onPayday,savingsMovement,{
 recurringForecastMode:'approved-only',futureRecurringRules:payRules
},T,P,55,{weekendPolicy:'friday'});
assert(notWages.ledger.some(e=>e.ruleId==='wage-a'&&e.date==='2026-11-27'),
 'An internal transfer into savings is not evidence that payroll was paid');
const transferIntoChecking=[
 tx('savings-debit','2026-11-25','Opaque account move',3200,
  'transfer','savings',{cashDirection:'out',pairedTransactionId:'checking-credit'}),
 tx('checking-credit','2026-11-25','Opaque account move',3200,
  'transfer','checking',{cashDirection:'in',pairedTransactionId:'savings-debit'})
];
const cashMovedNotWages=C.materialize(onPayday,transferIntoChecking,{
 recurringForecastMode:'approved-only',futureRecurringRules:payRules
},T,P,55,{weekendPolicy:'friday'});
assert(cashMovedNotWages.ledger.some(e=>e.ruleId==='wage-a'&&e.date==='2026-11-27'),
 'Even a same-amount internal credit INTO checking must not masquerade as early payroll');
const linkedMovementRule={id:'bank-transfer-plan',kind:'movement',
 fromAccountId:'checking',toAccountId:'savings',
 originalAccountId:'checking',frequency:'monthly',anchorDate:'2026-11-27',
 merchant:'Internal Movement Plan',amount:3200};
const paidMovement=C.materialize(onPayday,savingsMovement,{
 recurringForecastMode:'approved-only',futureRecurringRules:[linkedMovementRule]
},T,P,55,{weekendPolicy:'friday'});
assert(!paidMovement.ledger.some(e=>e.recurringRuleId==='bank-transfer-plan'&&
 e.date==='2026-11-27'),
 'A posted paired transfer settles the corresponding linked movement exactly once');
assert(paidMovement.ledger.some(e=>e.recurringRuleId==='bank-transfer-plan'&&
 e.date==='2026-12-24'),'The next linked movement still respects the initial bank-holiday adjustment');
const depositNotYetPosted=futurePay([{...earlyPay,pending:true}]);
assert(!depositNotYetPosted.ledger.some(e=>e.ruleId==='wage-a'&&e.date==='2026-11-27'),
 'A bank-recorded pending paycheck replaces the later expected paycheck');
assert(depositNotYetPosted.paymentReconciliations.some(e=>e.bankId===earlyPay.id&&e.status==='pending'),
 'The pending paycheck is linked to its one expected occurrence, not counted twice');

// The bank can make a Friday paycheck AVAILABLE on Wednesday while still
// labeling the original ACH as pending. Its CURRENT balance has not changed;
// its AVAILABLE balance already includes the money. Reforecasting the income
// from the available opening balance creates an inflated second paycheck.
const pendingWage={...earlyPay,id:'pending-early-credit',amount:3060,
 merchant:'ORIG CO NAME: FICTIONAL WORK',type:'transfer',
 cashDirection:'in',pending:true};
const pendingCashSnapshot={...onPayday,accounts:accounts.map(a=>
 a.id==='checking'?{...a,current:5000,available:8060}:a)};
const pendingCreditForecast=C.materialize(pendingCashSnapshot,[pendingWage],{
 recurringForecastMode:'approved-only',futureRecurringRules:payRules
},T,P,55,{weekendPolicy:'friday'});
assert(!pendingCreditForecast.ledger.some(e=>e.ruleId==='wage-a'&&
 e.date==='2026-11-27'),
 'A pending paycheck already INCLUDED in bank available cash must not be forecast a second time');
assert(pendingCreditForecast.ledger.some(e=>e.ruleId==='wage-b'&&
 e.date==='2026-12-11'),
 'Credited pending payroll must preserve the other independent four-week schedule');
const creditCash=pendingCreditForecast.projection.accounts.find(a=>a.id==='checking');
assert.equal(creditCash.openingCurrent,5000,
 'Bank-reported CURRENT is never changed to pretend a pending ACH settled');
assert.equal(creditCash.openingAvailable,8060,
 'Bank-reported AVAILABLE already reflects the early pending paycheck');
assert.equal(creditCash.series[0].income,0,
 'No phantom income may be added to the available-balance projection');
assert(pendingCreditForecast.paymentReconciliations.some(e=>
 e.bankId===pendingWage.id&&e.status==='pending'&&
 e.includedInAvailable===true),
 'Pending early deposit is linked as bank-available, not falsely labeled POSTED');
const pendingNotAvailable=C.materialize({...pendingCashSnapshot,accounts:
 accounts.map(a=>a.id==='checking'?{...a,current:5000,available:5000}:a)},
 [pendingWage],{recurringForecastMode:'approved-only',
 futureRecurringRules:payRules},T,P,55,{weekendPolicy:'friday'});
assert(!pendingNotAvailable.ledger.some(e=>e.ruleId==='wage-a'&&
 e.date==='2026-11-27'),
 'An observed pending deposit replaces its later expected-date forecast');
const pendingBillRule={id:'another-housing',kind:'event',accountId:'checking',
 originalAccountId:'checking',type:'expense',merchant:'Example Housing ACH',
 originalMerchant:'Example Housing ACH',matchNames:['example housing ach'],
 frequency:'monthly',anchorDate:'2026-11-27',amount:160};
const pendingBill=tx('reserved-housing','2026-11-27','Example Housing ACH',160,
 'expense','checking',{pending:true});
const netPending=C.materialize({...pendingCashSnapshot,accounts:
 accounts.map(a=>a.id==='checking'?{...a,current:5000,available:7900}:a)},
 [pendingWage,pendingBill],{recurringForecastMode:'approved-only',
 futureRecurringRules:[...payRules,pendingBillRule]},T,P,55,
 {weekendPolicy:'friday'});
assert(!netPending.ledger.some(e=>e.ruleId==='wage-a'&&e.date==='2026-11-27'),
 'Net available cash includes the pending credit even when a debit is reserved');
assert(!netPending.ledger.some(e=>e.ruleId==='another-housing'&&
 e.date==='2026-11-27'),
 'A pending debit already netted from available cash must not be deducted twice');
assert.deepEqual(netPending.projection.diagnostics.balanceMismatches,[],
 'Net pending credits and debits preserve the canonical balance audit');
const unrelatedPendingAccount=C.materialize(pendingCashSnapshot,
 [{...pendingWage,accountId:'savings'}],{
 recurringForecastMode:'approved-only',futureRecurringRules:payRules
 },T,P,55,{weekendPolicy:'friday'});
assert(unrelatedPendingAccount.ledger.some(e=>e.ruleId==='wage-a'&&
 e.date==='2026-11-27'),
 'A deposit to savings cannot satisfy a checking paycheck');
const pendingUncertainBalance=C.materialize({...pendingCashSnapshot,accounts:
 accounts.map(a=>a.id==='checking'?{...a,current:5000,available:6400}:a)},
 [pendingWage],{recurringForecastMode:'approved-only',
 futureRecurringRules:payRules},T,P,55,{weekendPolicy:'friday'});
assert(!pendingUncertainBalance.ledger.some(e=>e.ruleId==='wage-a'&&
 e.date==='2026-11-27'),
 'An observed pending deposit replaces the forecast even if available-balance arithmetic is ambiguous');
const pendingBankCopy=JSON.stringify(pendingWage);
assert.equal(JSON.stringify(pendingWage),pendingBankCopy,
 'Pending bank source records remain immutable');
const pendingAmbiguous=C.materialize(pendingCashSnapshot,[pendingWage],{
 recurringForecastMode:'approved-only',futureRecurringRules:[
 payRules[0],{...payRules[0],id:'independent-equal-pay'}
 ]},T,P,55,{weekendPolicy:'friday'});
assert.equal(pendingAmbiguous.ledger.filter(e=>e.type==='income'&&
 e.date==='2026-11-27').length,2,
 'An available pending credit cannot silently clear two indistinguishable paychecks');
assert(pendingAmbiguous.postedMatchReview.some(r=>r.bankId===pendingWage.id&&
 r.candidates.length===2),
 'Ambiguous pending-available deposits must request the correct prediction in Review');
const pendingRefundBank={...pendingWage,id:'pending-return',amount:73.25,
 type:'income',merchant:'Unknown credited refund'};
const pendingRefundPlan={id:'expected-return',date:'2026-11-27',
 amount:74.50,type:'refund',merchant:'Fictional Return',accountId:'checking'};
const pendingRefund=C.materialize({...pendingCashSnapshot,accounts:
 accounts.map(a=>a.id==='checking'?{...a,current:5000,available:5073.25}:a)},
 [pendingRefundBank],{recurringForecastMode:'approved-only',
 futureTransactionAdds:[pendingRefundPlan]},T,P,55,{weekendPolicy:'friday'});
assert(!pendingRefund.ledger.some(e=>e.id==='expected-return'),
 'Refund forecasts also cannot double count bank-available pending credits');
const variablePay=futurePay([tx('variable-pay','2026-11-22',
 'Cedar Payroll Processing',3657.33,'income')]);
assert(!variablePay.ledger.some(e=>e.ruleId==='wage-a'&&e.date==='2026-11-27'),
 'Named payroll that posts five days early must reconcile despite a variable amount');
assert(variablePay.ledger.some(e=>e.ruleId==='wage-b'&&e.date==='2026-12-11'));
const unrelatedPay=futurePay([tx('unrelated','2026-11-25',
 'Unrelated ACH Credit',675,'income')]);
assert(unrelatedPay.ledger.some(e=>e.ruleId==='wage-a'&&e.date==='2026-11-27'),
 'An unrelated deposit must not erase a scheduled paycheck');
const twoSameDay=[payRules[0],{...payRules[0],id:'independent-pay'}];
const ambiguousPay=futurePay([earlyPay],twoSameDay);
assert.equal(ambiguousPay.ledger.filter(e=>e.date==='2026-11-27').length,2,
 'One posted deposit cannot settle two indistinguishable independent plans');
assert(ambiguousPay.postedMatchReview.some(r=>r.bankId==='posted-pay-early'&&
 r.candidates.length===2),'Two plausible payroll streams appear in Review rather than guessed settlement');
const narrowEarly=futurePay([earlyPay],[{...payRules[0],
 matchDaysBefore:0,matchDaysAfter:0}]);
assert(narrowEarly.ledger.some(e=>e.ruleId==='wage-a'&&e.date==='2026-11-27'),
 'A saved strict posting window must take precedence over general early-pay tolerance');
const wrongChecking=futurePay([{...earlyPay,accountId:'savings'}]);
assert(wrongChecking.ledger.some(e=>e.ruleId==='wage-a'&&e.date==='2026-11-27'),
 'A deposit to another bank account must not settle the expected paycheck');
const priorAutoPay=[
 tx('auto-p1','2026-10-02','Pine Payroll',3200,'income'),
 tx('auto-p2','2026-10-16','Pine Payroll',3200,'income'),
 tx('auto-p3','2026-10-30','Pine Payroll',3200,'income'),
 tx('auto-p4','2026-11-13','Pine Payroll',3200,'income')
];
const autoProjected=C.materialize(earlyAsOf,priorAutoPay,{},T,P,55);
assert(autoProjected.ledger.some(e=>e.type==='income'&&e.date==='2026-11-27'),
 'An inferred paycheck is forecast when no new actual deposit exists');
const autoSettled=C.materialize(earlyAsOf,priorAutoPay.concat(
 tx('posted-new-descriptor','2026-11-25','Updated ACH Deposit',3200,'income')),{},T,P,55);
assert(!autoSettled.ledger.some(e=>e.type==='income'&&e.date==='2026-11-27'),
 'Automatically inferred income must also reconcile against an early renamed deposit');

const autoPending=C.materialize({...earlyAsOf,asOf:'2026-11-27',
 accounts:accounts.map(a=>a.id==='checking'?{...a,current:5000,
 available:8200}:a)},priorAutoPay.concat({...earlyPay,
 id:'auto-credit-pending',pending:true}),{},T,P,55,{weekendPolicy:'friday'});
assert(!autoPending.ledger.some(e=>e.type==='income'&&
 e.date==='2026-11-27'),
 'Inferred (not owner-confirmed) payroll must also honor credited pending bank income');
const refundPlan={id:'one-refund',date:'2026-11-27',amount:57.41,
 type:'refund',merchant:'River Return',accountId:'checking'};
const refunded=futurePay([tx('return-posted','2026-11-25',
 'River Return',57.41,'refund')],[],[refundPlan]);
assert(!refunded.ledger.some(e=>e.merchant==='River Return'),
 'A posted refund must not also remain as an expected cash credit');
const debitPlan={id:'one-debit',date:'2026-11-27',amount:120,
 type:'expense',merchant:'West Insurance',accountId:'checking'};
const paidDebit=futurePay([tx('debit-posted','2026-11-25',
 'West Insurance',120)],[],[debitPlan]);
assert(!paidDebit.ledger.some(e=>e.merchant==='West Insurance'),
 'The universal settlement guard must preserve existing expense coverage');

// Early card charges must be removed before computing statement debt.
// All records below are fictional, including the two same-price merchants.
const cardEarlyDate={...snapshot,asOf:'2026-10-20'};
const cardPlan={id:'fictional-subscription',date:'2026-10-20',amount:24.19,
 type:'expense',merchant:'Blue Cloud',accountId:'visa'};
const cardPosted=tx('fictional-card-posted','2026-10-19','BlueCloud',24.19,'expense','visa');
const cardCase=(rows,extras=[cardPlan])=>C.materialize(cardEarlyDate,rows,
 {...cardState.predictions,futureTransactionAdds:extras},T,P,90);
assert(find(cardCase([]),'Blue Cloud').length===1,
 'Unpaid same-day manual card purchase remains predicted');
for(const pending of [false,true]){
 const bank={...cardPosted,pending},before=JSON.stringify(bank);
 assert.equal(find(cardCase([bank]),'Blue Cloud').length,0,
  'A uniquely matched early card purchase, pending or posted, removes its forecast');
 assert.equal(JSON.stringify(bank),before,'Source card activity is immutable');
}
assert.equal(find(cardCase([{...cardPosted,merchant:'Red Cloud'}]),'Blue Cloud').length,1,
 'A different merchant at the same price does not settle the subscription');
assert.equal(find(cardCase([{...cardPosted,accountId:'checking'}]),'Blue Cloud').length,1,
 'A charge from another account never settles this card purchase');
assert.equal(find(cardCase([cardPosted],[cardPlan,{...cardPlan,id:'second-subscription'}]),'Blue Cloud').length,2,
 'One actual charge cannot erase two competing forecasts');
const inferredCardHistory=[
 tx('fictional-aug','2026-08-21','Blue Cloud',24.19,'expense','visa'),
 tx('fictional-sep','2026-09-21','Blue Cloud',24.19,'expense','visa')];
const inferredCard=(rows)=>C.materialize(cardEarlyDate,rows,cardState.predictions,T,P,90);
assert(find(inferredCard(inferredCardHistory),'Blue Cloud').some(e=>e.date==='2026-10-21'));
const pendingCard=inferredCard([...inferredCardHistory,{...cardPosted,pending:true}]);
assert(!find(pendingCard,'Blue Cloud').some(e=>e.date==='2026-10-21'),
 'Early pending purchase clears the inferred occurrence before card statements');
assert(find(pendingCard,'Blue Cloud').some(e=>e.date==='2026-11-21'),
 'Only the matched installment disappears; the next cycle remains');
const cardStatement=pendingCard.payments.statements.find(s=>s.cardId==='visa'&&s.periodEnd==='2026-11-18');
assert(cardStatement,'Fixture includes the billing period of the early charge');
assert(!cardStatement.predictedTransactions.some(t=>t.merchant==='Blue Cloud'),
 'A settled occurrence is not counted again in statement forecasting');
assert.equal(cardStatement.bankPurchases,24.19,'Pending card activity counts exactly once in the statement');
const cardBudget=cardCase([cardPosted]);
assert(cardBudget.budgetBillMatches.some(m=>m.eventId===cardPlan.id&&m.bankId===cardPosted.id),
 'Budget receives the same verified one-to-one match as the forecast');


// Confirmed card bills survive a missed date until matched or auto-skipped.
const lateRule={id:'blue-monthly',kind:'event',type:'expense',merchant:'Blue Cloud',
 originalMerchant:'Blue Cloud',accountId:'visa',category:'Utility',amount:24.19,
 anchorDate:'2026-09-15',frequency:'monthly'};
const lateCard=(rows=[],prefs={})=>C.materialize(cardEarlyDate,[
 tx('previous-blue','2026-09-16','Blue Cloud',21,'expense','visa'),...rows],
 {...cardState.predictions,futureRecurringRules:[lateRule],...prefs},T,P,90);
const overdueCard=lateCard(),lateId='user|blue-monthly|2026-10-15';
assert.deepEqual(find(overdueCard,'Blue Cloud').slice(0,2).map(e=>e.date),
 ['2026-10-20','2026-11-15']);
assert.deepEqual(overdueCard.overduePayments.map(e=>[e.id,e.expectedDate]),
 [[lateId,'2026-10-15']]);
const blueStatement=b=>b.payments.statements.find(s=>s.periodEnd==='2026-11-18');
assert.equal(blueStatement(overdueCard).predictedTransactions.filter(t=>t.merchant==='Blue Cloud').length,2);
for(const pending of [true,false]){
 const paidCard=lateCard([{...cardPosted,pending,amount:22}]);
 assert.equal(paidCard.overduePayments.length,0);
 assert.equal(find(paidCard,'Blue Cloud')[0].date,'2026-11-15');
 assert(paidCard.budgetBillMatches.some(m=>m.eventId===lateId&&m.bankId===cardPosted.id));
}
assert.equal(lateCard([{...cardPosted,merchant:'Red Cloud'}]).overduePayments.length,1);
const incidental={...cardPosted,id:'incidental',amount:5,date:'2026-10-14'};
for(const pending of [true,false]){
 const resolved=lateCard([incidental,{...cardPosted,pending}]);
 assert.equal(resolved.overduePayments.length,0);
 assert.deepEqual(resolved.budgetBillMatches.filter(m=>m.eventId===lateId).map(m=>m.bankId),[cardPosted.id]);
}
assert.equal(lateCard([{...incidental,amount:24},cardPosted]).overduePayments.length,1,
 'Multiple similar charges still require review');
const expiredCard=lateCard([],{overdueSkipDays:5});
assert.equal(expiredCard.overduePayments[0].autoSkipped,true);
assert.equal(find(expiredCard,'Blue Cloud')[0].date,'2026-11-15');
assert.equal(blueStatement(expiredCard).predictedTransactions.filter(t=>t.merchant==='Blue Cloud').length,1);

const reviewKey=overdueCard.overduePayments[0].key;
const skippedCard=lateCard([],{futureTransactionEdits:{[reviewKey]:{skipped:true}}});
assert.equal(skippedCard.overduePayments.length,0);
assert.equal(find(skippedCard,'Blue Cloud')[0].date,'2026-11-15');
for(const overdueSkipDays of [5,9]){
 const cash=C.materialize(cardEarlyDate,[],{overdueSkipDays,
  futureRecurringRules:[{...lateRule,accountId:'checking',anchorDate:'2026-10-15'}]},T,P,90);
 const outcomes=b=>b.overduePayments.map(o=>[o.expectedDate,o.proposedDate,o.autoSkipped,o.skipDays]);
 assert.deepEqual(outcomes(lateCard([],{overdueSkipDays})),outcomes(cash));
}

const priorTZ=process.env.TZ;
try {
 for(const zone of ['America/Los_Angeles','Asia/Tokyo','America/New_York']){
 process.env.TZ=zone;
 const real={asOf:'2026-10-22',mode:'plaid',connected:true,accounts:[
  {id:'income',name:'Income checking',accountType:'checking',current:5000,
   available:4800,balanceAsOf:'2026-10-23T04:22:00.000Z'}]};
 const local=C.project(real,[],2).accounts[0];
 assert.equal(local.balanceStatus,'fresh',
  'Evening Pacific observation must not be flagged as tomorrow in UTC');
 const future=C.project({...real,accounts:[{...real.accounts[0],
  balanceAsOf:'2026-10-24T04:22:00.000Z'}]},[],2).accounts[0];
 assert.equal(future.balanceStatus,'future-dated',
  'A genuinely future local balance observation remains unverified');
 }
} finally {
 if(priorTZ===undefined)delete process.env.TZ;else process.env.TZ=priorTZ;
}
console.log('PASS unified future ledger: automatic recurrence, reviews, immutable Plaid, owner overrides, one-time edits, linked transfers, cash/card balances, and autopay');

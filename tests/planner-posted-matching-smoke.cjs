'use strict';
const assert=require('node:assert/strict');
const T=require('../planner-transactions.js'),Core=require('../planner-core.js');
const asOf='2026-10-22';
const accounts=[{id:'checking',name:'Fictional Checking',accountType:'checking',
 current:8000,available:8000,simulated:true},
 {id:'other',name:'Fictional Other',accountType:'checking',
 current:3000,available:3000,simulated:true}];
const snapshot={asOf,accounts,mode:'demo'};
const post=(id,merchant,amount,date='2026-10-21',accountId='checking')=>
 ({id,merchant,amount,date,accountId,type:'expense',pending:false});
function newRule(state,merchant,amount,date='2026-10-24'){
 return T.defineRecurring(state,{
   date,merchant,amount,type:'expense',accountId:'checking',frequency:'monthly',
   separateSchedule:'on',category:'Utility'
  },accounts,asOf);
}
function cover(state,records,through='2026-11-30'){
 const rules=state.predictions.futureRecurringRules;
 return T.postedCoverage(T.generatedRecurring(rules,asOf,through),
  rules,records,accounts,asOf);
}
const unique={predictions:{}};
const utility=newRule(unique,'Fictional Power',125);
const posted=post('posted-renamed','Unrecognizable Bank ACH',200);
const id=T.linkPostedToSchedule(unique,posted.id,utility.id,[posted],accounts);
assert.equal(id,utility.id);
assert.ok(unique.predictions.futureRecurringRules[0].exampleIds.includes(posted.id));
const covered=cover(unique,[posted]);
assert.ok(!covered.events.some(e=>e.date==='2026-10-24'),
 'Explicit bank transaction ID prevents double counting even if Plaid renamed the merchant and bill amount changed');
assert.ok(covered.events.some(e=>e.date==='2026-11-24'),
 'Only the matching future occurrence is suppressed; later utility bills remain');
assert.ok(covered.matchedBillLinks.some(m=>m.bankId===posted.id&&m.ruleId===utility.id),
 'The authoritative posted matcher exposes the exact confirmed bill ownership');
const verified=Core.materialize(snapshot,[posted],unique.predictions,T,null,70);
assert.equal(verified.postedMatchReview.length,0);
assert.ok(!verified.ledger.some(e=>e.ruleId===utility.id&&e.date==='2026-10-24'));
assert.ok(verified.ledger.some(e=>e.ruleId===utility.id&&e.date==='2026-11-24'));
assert.ok(verified.projection.diagnostics.balanceMismatches.length===0);
const independent={predictions:{}},water=newRule(independent,'Fictional Water',100),
 irrigation=newRule(independent,'Fictional Water',200);
const uncertain=post('posted-uncertain','Fictional Water',150);
const before=cover(independent,[uncertain]);
assert.equal(before.review.length,1,'Competing similarly timed bills with uncertain amounts need one actionable review');
assert.deepEqual(new Set(before.review[0].candidates.map(c=>c.ruleId)),
 new Set([water.id,irrigation.id]));
assert.equal(before.events.filter(e=>e.date==='2026-10-24').length,2,
 'Uncertain posted bank payment does not silently erase an independent obligation');
const bankCopy=JSON.stringify(uncertain);
T.linkPostedToSchedule(independent,uncertain.id,irrigation.id,[uncertain],accounts);
assert.equal(JSON.stringify(uncertain),bankCopy,'Confirming a bank link never alters bank facts');
const decided=cover(independent,[uncertain]);
assert.equal(decided.review.length,0);
assert.ok(decided.events.some(e=>e.ruleId===water.id&&e.date==='2026-10-24'),
 'The unrelated independent bill remains due');
assert.ok(!decided.events.some(e=>e.ruleId===irrigation.id&&e.date==='2026-10-24'),
 'Confirmed posted payment suppresses exactly its intended schedule occurrence');
assert.equal(decided.events.filter(e=>e.date==='2026-11-24').length,2);
assert.equal(independent.predictions.futureRecurringRules.length,2,
 'Review choices link existing schedules, never create new ones');
const clear={predictions:{}},low=newRule(clear,'Fictional Water',100),
 high=newRule(clear,'Fictional Water',200);
const unambiguous=cover(clear,[post('clear','Fictional Water',100)]);
assert.equal(unambiguous.review.length,0,
 'Strong exact-amount evidence may disambiguate independent streams without adding a review');
assert.ok(!unambiguous.events.some(e=>e.ruleId===low.id&&e.date==='2026-10-24'));
assert.ok(unambiguous.events.some(e=>e.ruleId===high.id&&e.date==='2026-10-24'));
const otherAccount=cover(unique,[post('bad-account','Unrecognizable Bank ACH',200,'2026-10-21','other')]);
assert.ok(otherAccount.events.some(e=>e.date==='2026-10-24'),
 'A payment on another account never covers a checking schedule');
assert.throws(()=>T.linkPostedToSchedule(unique,'bad-account',utility.id,
 [post('bad-account','Unrecognizable Bank ACH',200,'2026-10-21','other')],accounts),/Bank account/);
const pending={...posted,pending:true};
assert.ok(cover(unique,[pending]).events.some(e=>e.date==='2026-10-24'),
 'Pending transactions do not prematurely suppress confirmed predictions');
const distant={predictions:{}};
newRule(distant,'Fictional Service',175,'2026-10-30');
assert.ok(cover(distant,[post('distant','Fictional Service',175,'2026-10-01')]).events
 .some(e=>e.date==='2026-10-30'),'A distant earlier payment in the same calendar month must not remove a later bill');
// Regression: a skipped estimate must remain actionable without reserving
// fictitious cash. Keep the next occurrence, and reconcile real bank facts first.
const reviewDate='2026-10-28',liveSnap={asOf:reviewDate,mode:'demo',accounts},
 lateRule={id:'fictional-monthly-overdue',kind:'event',
  originalAccountId:'checking',accountId:'checking',type:'expense',
  frequency:'monthly',anchorDate:'2026-10-15',merchant:'Fictional Housing ACH',
  originalMerchant:'Fictional Housing ACH',matchNames:['fictional housing ach'],
  amount:1200,exampleIds:[]},latePrefs={futureRecurringRules:[lateRule]},
 policy={weekendPolicy:'friday'};
const missed=Core.materialize(liveSnap,[],latePrefs,T,null,70,policy);
assert.equal(missed.overduePayments.length,1,'Thirteen-day-old missed bill remains actionable');
assert.equal(missed.overduePayments[0].expectedDate,'2026-10-15');
assert.deepEqual(missed.ledger.filter(e=>e.ruleId===lateRule.id).map(e=>e.date).slice(0,2),
 ['2026-11-13','2026-12-15'],
 'The skipped withdrawal disappears; future monthly anchors remain intact');
assert.equal(missed.overduePayments[0].autoSkipped,true);
assert.deepEqual(missed.overduePayments.filter(e=>e.autoSkipped).map(e=>e.id),['user|'+lateRule.id+'|2026-10-15']);
assert.equal(Object.hasOwn(missed,'skippedExpectedIds'),false,'Review is the single skipped-outcome registry');
assert.equal(missed.projection.accounts.find(a=>a.id==='checking').series
 .find(e=>e.date==='2026-10-28').balance,8000,
 'The auto-skipped debit no longer reduces projected cash');
const dayEight=Core.materialize({...liveSnap,asOf:'2026-10-23'},[],latePrefs,T,null,70,policy);
assert.ok(dayEight.ledger.some(e=>e.ruleId===lateRule.id&&e.date==='2026-10-23'));
assert.equal(Boolean(dayEight.overduePayments[0].autoSkipped),false);
const dayNine=Core.materialize({...liveSnap,asOf:'2026-10-24'},[],latePrefs,T,null,70,policy);
assert.equal(dayNine.overduePayments[0].autoSkipped,true);
assert.equal(dayNine.overduePayments[0].skipDays,9);
const extended=Core.materialize({...liveSnap,asOf:'2026-10-24'},[],{...latePrefs,overdueSkipDays:15},T,null,70,policy);
assert.equal(Boolean(extended.overduePayments[0].autoSkipped),false);
assert.ok(extended.ledger.some(e=>e.ruleId===lateRule.id&&e.date==='2026-10-24'));
const shortened=Core.materialize({...liveSnap,asOf:'2026-10-23'},[],{...latePrefs,overdueSkipDays:3},T,null,70,policy);
assert.equal(shortened.overduePayments[0].skipDays,3);
assert.ok(!shortened.ledger.some(e=>e.ruleId===lateRule.id&&e.date==='2026-10-23'));
for(const invalid of [null,0,-1,61,9.5,'9',NaN])assert.equal(Core.overdueSkipDays({overdueSkipDays:invalid}),9);
assert.equal(Core.overdueSkipDays({overdueSkipDays:60}),60);
assert.ok(!dayNine.ledger.some(e=>e.ruleId===lateRule.id&&e.date==='2026-10-24'));
const weekly={...lateRule,id:'fictional-weekly',frequency:'weekly',anchorDate:'2026-10-15'};
const weeklyResult=Core.materialize({...liveSnap,asOf:'2026-10-24'},[],{futureRecurringRules:[weekly]},T,null,30,policy);
assert.equal(weeklyResult.overduePayments.filter(e=>e.autoSkipped).length,1);
assert.equal(weeklyResult.overduePayments.filter(e=>!e.autoSkipped).length,1);
assert.ok(weeklyResult.ledger.some(e=>e.id==='user|fictional-weekly|2026-10-29'));
assert.ok(!weeklyResult.ledger.some(e=>e.id==='user|fictional-weekly|2026-10-15'));
const stillPending=Core.materialize(liveSnap,[{...post('pending-housing',
 'Fictional Housing ACH',1275,'2026-10-18'),pending:true}],latePrefs,T,null,70,policy);
assert.equal(stillPending.overduePayments.length,0,'Bank-observed pending withdrawal clears the expected alert');
assert.ok(stillPending.projection.events.some(e=>e.bankObservedPending&&e.amount===1275&&e.date===reviewDate),
 'Without an available-balance hold, the observed pending amount reserves cash today once');
assert.ok(!stillPending.ledger.some(e=>e.ruleId===lateRule.id&&e.date===reviewDate),
 'The original expected bill is replaced, not displayed alongside the actual bank debit');
const paidLate=Core.materialize(liveSnap,[post('actual-late',
 'Fictional Housing ACH',1275,'2026-10-19')],latePrefs,T,null,70,policy);
assert.equal(paidLate.overduePayments.length,0,
 'Bank payment three business days late and slightly higher amount clears overdue');
assert.ok(!paidLate.ledger.some(e=>e.ruleId===lateRule.id&&e.date==='2026-10-29'),
 'Posting is already included in the actual balance: no double subtraction');
assert.ok(paidLate.ledger.some(e=>e.ruleId===lateRule.id&&e.date==='2026-11-13'),
 'The next monthly due remains in the forecast');
// An explicit skip must not produce another automatic skip warning.
const explicitlySkipped=Core.materialize(liveSnap,[],{...latePrefs,futureTransactionEdits:{
 [T.keyEvent('user|'+lateRule.id+'|2026-10-15','checking')]:{skipped:true}
}},T,null,70,policy);
assert.equal(explicitlySkipped.overduePayments.length,0);
assert.ok(!explicitlySkipped.ledger.some(e=>e.id==='user|'+lateRule.id+'|2026-10-15'));
// A matched pending debit remains authoritative even after the cutoff.
assert.ok(stillPending.ledger.some(e=>e.bankObservedPending&&e.amount===1275));
assert.equal(paidLate.overduePayments.some(e=>e.autoSkipped),false);

 // A manually moved late prediction remains THE SAME occurrence when it posts.
 // Match the immutable original due date OR the edited date. Do not debit it
 // again merely because the moved date is now in the future.
const moveDate=(date,rule=lateRule)=>({
 futureRecurringRules:[rule],futureTransactionEdits:{
  [T.keyEvent('user|'+rule.id+'|2026-10-15','checking')]:{
   date,merchant:rule.merchant,amount:1200,type:'expense',accountId:'checking'
  }
 }
});
const movedUnpaid=Core.materialize(liveSnap,[],moveDate('2026-11-04'),
 T,null,70,policy);
assert.deepEqual(movedUnpaid.ledger.filter(e=>e.ruleId===lateRule.id).map(e=>e.date).slice(0,2),
 ['2026-11-04','2026-11-13'],
 'Moving the unpaid current bill does not erase it or change the next monthly due');
const movedPaid=Core.materialize(liveSnap,[post('late-but-posted',
 'Fictional Housing ACH',1250,'2026-10-19')],moveDate('2026-11-04'),
 T,null,70,policy);
assert.equal(movedPaid.overduePayments.length,0,
 'Actual posted withdrawal resolves a predicted payment moved into the future');
assert.deepEqual(movedPaid.ledger.filter(e=>e.ruleId===lateRule.id).map(e=>e.date),
 ['2026-11-13','2026-12-15'],
 'Already-posted bill must not be subtracted again at its moved date');
const postedNearMoved=Core.materialize(liveSnap,[post('near-moved',
 'Fictional Housing ACH',1205,'2026-10-27')],moveDate('2026-10-30'),
 T,null,70,policy);
assert.equal(postedNearMoved.ledger.some(e=>e.ruleId===lateRule.id&&e.date==='2026-10-30'),false,
 'Bank posting near moved date covers the original obligation when original posting window has passed');
const movedPending=Core.materialize(liveSnap,[{...post('pending-moved',
 'Fictional Housing ACH',1200,'2026-10-19'),pending:true}],
 moveDate('2026-11-04'),T,null,70,policy);
assert.ok(!movedPending.ledger.some(e=>e.ruleId===lateRule.id&&e.date==='2026-11-04'),
 'A bank-observed pending payment immediately replaces the moved expected occurrence');
const movedOtherAccount=Core.materialize(liveSnap,[post('wrong-account-moved',
 'Fictional Housing ACH',1200,'2026-10-19','other')],
 moveDate('2026-11-04'),T,null,70,policy);
assert.ok(movedOtherAccount.ledger.some(e=>e.ruleId===lateRule.id&&e.date==='2026-11-04'),
 'Posting from another account cannot settle a moved checking withdrawal');
const movedUnrelated=Core.materialize(liveSnap,[post('unrelated-old',
 'Fictional Housing ACH',1200,'2026-10-01')],
 moveDate('2026-11-04'),T,null,70,policy);
assert.ok(movedUnrelated.ledger.some(e=>e.ruleId===lateRule.id&&e.date==='2026-11-04'),
 'Distant posted debit does not erase a separately owed moved prediction');
const twin={...lateRule,id:'another-equal-bill'};
const movedAmbiguous=Core.materialize(liveSnap,[post('single-bank-payment',
 'Fictional Housing ACH',1200,'2026-10-19')],
 {futureRecurringRules:[lateRule,twin],futureTransactionEdits:{
   ...moveDate('2026-11-04',lateRule).futureTransactionEdits,
   ...moveDate('2026-11-04',twin).futureTransactionEdits
  }},T,null,70,policy);
assert.equal(movedAmbiguous.ledger.filter(e=>e.date==='2026-11-04').length,2,
 'One ambiguous posted payment must not erase two independent equal-amount bills');
assert.ok(movedPaid.projection.diagnostics.balanceMismatches.length===0,
 'Moved-posting reconciliation preserves daily balance integrity');

// Pending cash withdrawals are provisional evidence, not settled bank facts.
// A pending withdrawal already reserved in AVAILABLE must not be subtracted
// again from the future calendar, even if the prediction was moved.
const pendingBank=Object.freeze({...post('pending-provisional','Opaque ACH Descriptor',
 1200,'2026-10-17'),pending:true});
const availableHeld={...liveSnap,accounts:accounts.map(a=>
 a.id==='checking'?{...a,current:9000,available:7800}:a)};
const pendingProvisional=Core.materialize(availableHeld,[pendingBank],
 moveDate('2026-11-04'),T,null,70,policy);
assert.equal(pendingProvisional.overduePayments.length,0,
 'A uniquely matched pending withdrawal covered by available balance is not an overdue unpaid bill');
assert.equal(pendingProvisional.ledger.some(e=>
 e.ruleId===lateRule.id&&e.date==='2026-11-04'),false,
 'A pending withdrawal already reserved by the bank must not be deducted at the moved forecast date');
assert.equal(pendingProvisional.pendingPaymentMatches.length,1,
 'Pending matching is reported provisionally, without claiming a posted bank transaction');
assert.ok(pendingProvisional.budgetBillMatches.some(m=>
 m.bankId==='pending-provisional'&&m.ruleId===lateRule.id&&m.status==='pending'),
 'An authorized pending recurring bill is exposed as provisional Budget coverage');
assert.equal(pendingProvisional.pendingPaymentMatches[0].status,'pending');
assert.ok(pendingProvisional.ledger.some(e=>e.ruleId===lateRule.id&&
 e.date==='2026-11-13'),
 'The following monthly obligation survives a pending match');
assert.equal(pendingProvisional.projection.accounts.find(a=>a.id==='checking')
 .series.find(p=>p.date==='2026-11-04').balance,7800,
 'Available funds already reserve the pending payment, so calendar does not subtract it again');
const pendingNotReserved=Core.materialize({...availableHeld,
 accounts:accounts.map(a=>a.id==='checking'?{...a,current:9000,available:9000}:a)},
 [pendingBank],moveDate('2026-11-04'),T,null,70,policy);
assert.equal(pendingNotReserved.pendingPaymentMatches.length,1);
assert.ok(!pendingNotReserved.ledger.some(e=>e.ruleId===lateRule.id&&
 e.date==='2026-11-04'),
 'A pending bank debit replaces its future expected date even without an available hold');
assert.equal(pendingNotReserved.projection.accounts.find(a=>a.id==='checking')
 .series.find(p=>p.date==='2026-11-04').balance,7800,
 'A bank not yet reserving a pending debit needs the forecast to subtract it');
const pendingUnknownAvailable=Core.materialize({...availableHeld,
 accounts:accounts.map(a=>a.id==='checking'?{...a,available:null}:a)},
 [pendingBank],moveDate('2026-11-04'),T,null,70,policy);
assert.ok(!pendingUnknownAvailable.ledger.some(e=>e.ruleId===lateRule.id&&
 e.date==='2026-11-04'),
 'A matching bank debit replaces its future expected date even when available balance is unknown');
const pendingInadequateAvailable=Core.materialize({...availableHeld,
 accounts:accounts.map(a=>a.id==='checking'?{...a,available:8800}:a)},
 [pendingBank],latePrefs,T,null,70,policy);
assert.equal(pendingInadequateAvailable.overduePayments.length,0,
 'A bank-observed pending payment clears an overdue bill independent of available-balance hold');
const pendingDisappeared=Core.materialize(availableHeld,[],
 moveDate('2026-11-04'),T,null,70,policy);
assert.ok(pendingDisappeared.ledger.some(e=>e.ruleId===lateRule.id&&
 e.date==='2026-11-04'),
 'A pending bank record that disappears without posting automatically restores the prediction');
const pendingPosted=Core.materialize({...availableHeld,
 accounts:accounts.map(a=>a.id==='checking'?{...a,current:7800,available:7800}:a)},
 [{...pendingBank,id:'new-provider-posted-id',pending:false,
  source:{pendingTransactionId:pendingBank.id}}],
 moveDate('2026-11-04'),T,null,70,policy);
assert.equal(pendingPosted.pendingPaymentMatches.length,0,
 'When Plaid replaces the pending ID, the match becomes final posted reconciliation');
assert.ok(!pendingPosted.ledger.some(e=>e.ruleId===lateRule.id&&
 e.date==='2026-11-04'),'Posted replacement is not charged again');
assert.equal(JSON.stringify(pendingBank),JSON.stringify({...post('pending-provisional',
 'Opaque ACH Descriptor',1200,'2026-10-17'),pending:true}),
 'Provisional matching never mutates source bank transactions');
const pendingCompetitors=Core.materialize({...availableHeld,
 accounts:accounts.map(a=>a.id==='checking'?{...a,available:6600}:a)},
 [pendingBank,{...pendingBank,id:'unrelated-pending',
  merchant:'Completely Separate ACH',date:'2026-10-18'}],
 moveDate('2026-11-04'),T,null,70,policy);
assert.equal(pendingCompetitors.pendingPaymentMatches.length,0,
 'Two similar pending bank debits must not be guessed as one exact mortgage obligation');
const pendingTwinRules=Core.materialize(availableHeld,[pendingBank],
 {futureRecurringRules:[lateRule,{...lateRule,id:'other-identical-housing'}]},
 T,null,70,policy);
assert.equal(pendingTwinRules.pendingPaymentMatches.length,0,
 'One pending payment cannot silently clear independent equal-amount obligations');
assert.equal(pendingTwinRules.overduePayments.length,2);
const pendingOtherBank=Core.materialize(availableHeld,
 [{...pendingBank,accountId:'other'}],latePrefs,T,null,70,policy);
assert.equal(pendingOtherBank.overduePayments.length,1,
 'A pending debit to a different account does not settle the mortgage');
const pendingWrongAmount=Core.materialize(availableHeld,
 [{...pendingBank,amount:950}],latePrefs,T,null,70,policy);
assert.equal(pendingWrongAmount.overduePayments.length,1,
 'A significantly different pending amount is never a provisional match');
const pendingWrongDate=Core.materialize(availableHeld,
 [{...pendingBank,date:'2026-10-23'}],latePrefs,T,null,70,policy);
assert.equal(pendingWrongDate.overduePayments.length,1,
 'An unrelated pending debit outside original and edited dates does not settle the bill');
assert.deepEqual(pendingProvisional.projection.diagnostics.balanceMismatches,[],
 'Pending matches preserve the canonical checking balance audit');
// Provider renames a previously pending bank debit, so there is no merchant
// alias or persisted bank-ID link. The same posted cash debit must still settle
// exactly one uniquely evidenced scheduled obligation, not charge it twice.
const renamedPost=post('plaid-renamed','Opaque ACH Descriptor',1200,'2026-10-17');
const renamedPaid=Core.materialize(liveSnap,[renamedPost],
 {futureRecurringRules:[lateRule]},T,null,70,policy);
assert.equal(renamedPaid.overduePayments.length,0,
 'A single same-account, same-direction, near-date, near-exact posted debit settles a renamed recurring installment');
assert.ok(!renamedPaid.ledger.some(e=>e.ruleId===lateRule.id&&e.date==='2026-10-29'),
 'A renamed posted bank debit must not be subtracted from a second future day');
assert.ok(renamedPaid.ledger.some(e=>e.ruleId===lateRule.id&&e.date==='2026-11-13'),
 'Later scheduled payments are preserved after a renamed match');
const renamedMoved=Core.materialize(liveSnap,[renamedPost],
 moveDate('2026-11-04'),T,null,70,policy);
assert.ok(!renamedMoved.ledger.some(e=>e.ruleId===lateRule.id&&e.date==='2026-11-04'),
 'A previously moved installment is cleared even when bank posted merchant is different');
const renamedPending=Core.materialize(liveSnap,[{...renamedPost,pending:true}],
 {futureRecurringRules:[lateRule]},T,null,70,policy);
assert.equal(renamedPending.overduePayments.length,0,
 'A unique matching pending bank debit resolves the renamed recurring obligation immediately');
const renamedDifferentAccount=Core.materialize(liveSnap,
 [{...renamedPost,accountId:'other'}],{futureRecurringRules:[lateRule]},T,null,70,policy);
assert.equal(renamedDifferentAccount.overduePayments.length,1,
 'Matching dollars and timing cannot settle a bill from another bank account');
const renamedWrongAmount=Core.materialize(liveSnap,
 [{...renamedPost,amount:1080}],{futureRecurringRules:[lateRule]},T,null,70,policy);
assert.equal(renamedWrongAmount.overduePayments.length,1,
 'An unrelated similar-dollar bank debit cannot clear a renamed schedule');
const renamedWrongDate=Core.materialize(liveSnap,
 [{...renamedPost,date:'2026-10-23'}],{futureRecurringRules:[lateRule]},T,null,70,policy);
assert.equal(renamedWrongDate.overduePayments.length,1,
 'A same-dollar posted debit outside the strict fallback timing is not enough');
const renamedTwins=Core.materialize(liveSnap,[renamedPost],
 {futureRecurringRules:[lateRule,{...lateRule,id:'second-equal-obligation'}]},T,null,70,policy);
assert.equal(renamedTwins.overduePayments.length,2,
 'One name-unknown bank posting cannot erase two plausible independent recurring bills');
const renamedTwoDebits=Core.materialize(liveSnap,[renamedPost,
 {...renamedPost,id:'another-debit',merchant:'Other ACH Descriptor',date:'2026-10-18'}],
 {futureRecurringRules:[lateRule]},T,null,70,policy);
assert.equal(renamedTwoDebits.overduePayments.length,1,
 'Multiple same-size near-date posted bank rows require identity evidence, not a guessed match');
const renamedExternalACH=Core.materialize(liveSnap,
 [{...renamedPost,type:'transfer',cashDirection:'out'}],
 {futureRecurringRules:[lateRule]},T,null,70,policy);
assert.equal(renamedExternalACH.overduePayments.length,0,
 'A bank-classified external cash-out ACH remains eligible when uniquely evidenced');
assert.ok(renamedExternalACH.budgetBillMatches.some(m=>
 m.bankId==='plaid-renamed'&&m.ruleId===lateRule.id),
 'Any uniquely evidenced external recurring bill, regardless of bank label, enters Budget ownership');
assert.equal(renamedTwins.budgetBillMatches.some(m=>m.bankId==='plaid-renamed'),false,
 'Ambiguous equal-amount bills never become confidently categorized transfers');
assert.equal(renamedDifferentAccount.budgetBillMatches.some(m=>m.bankId==='plaid-renamed'),false,
 'The wrong account cannot claim the scheduled expense');
assert.equal(renamedPaid.projection.diagnostics.balanceMismatches.length,0,
 'Renamed debit matching preserves daily checking arithmetic');
const wrongAccount=Core.materialize(liveSnap,[post('wrong-account',
 'Fictional Housing ACH',1275,'2026-10-19','other')],latePrefs,T,null,70,policy);
assert.equal(wrongAccount.overduePayments.length,1,'A payment from the wrong account cannot clear bill');
const wrongDay=Core.materialize(liveSnap,[post('wrong-day',
 'Fictional Housing ACH',1275,'2026-10-28')],latePrefs,T,null,70,policy);
assert.equal(wrongDay.overduePayments.length,1,
 'An unrelated later payment beyond the matching date tolerance cannot clear a bill');
const twice={futureRecurringRules:[{...lateRule,id:'twice-housing',anchorDate:'2026-09-15'}]};
const twoMissed=Core.materialize(liveSnap,[],twice,T,null,70,policy);
assert.equal(twoMissed.overduePayments.length,2,
 'Every missing monthly occurrence remains actionable, not only the last one');
assert.equal(twoMissed.ledger.filter(e=>e.ruleId==='twice-housing'&&e.date==='2026-10-28').length,0,
 'Neither expired installment reserves cash');
assert.equal(twoMissed.overduePayments.filter(e=>e.autoSkipped).length,2,
 'Two distinct skipped installments retain independent alerts');
const separate={futureRecurringRules:[lateRule,{
 ...lateRule,id:'fictional-second-bill',amount:280}]};
const distinct=Core.materialize(liveSnap,[post('one-cleared',
 'Fictional Housing ACH',290,'2026-10-17')],separate,T,null,70,policy);
assert.equal(distinct.overduePayments.length,1,
 'Distinct independent same-payee bills are disambiguated by amount');
assert.equal(distinct.overduePayments[0].ruleId,lateRule.id);
const ambiguous={futureRecurringRules:[lateRule,{...lateRule,id:'other-same-value'}]};
const undecided=Core.materialize(liveSnap,[post('ambiguous-bank',
 'Fictional Housing ACH',1205,'2026-10-16')],ambiguous,T,null,70,policy);
assert.equal(undecided.overduePayments.length,2,
 'One ambiguous bank posting never clears two separately confirmed bills');

// Fictional regression: two same-merchant utility estimates and two posted
// withdrawals must reconcile as a complete group without guessing a specific
// bank-to-rule mapping or compromising the next monthly cycle.
const equalRules=[{...lateRule,id:'fictional-grid-a',
 merchant:'Fictional Grid Utility',originalMerchant:'Fictional Grid Utility',
 matchNames:['fictional grid utility'],anchorDate:'2026-10-15',amount:200},
 {...lateRule,id:'fictional-grid-b',
 merchant:'Fictional Grid Utility',originalMerchant:'Fictional Grid Utility',
 matchNames:['fictional grid utility'],anchorDate:'2026-10-16',amount:200}];
const equalBank=[post('grid-post-a','Fictional Grid Utility',207,'2026-10-16'),
 post('grid-post-b','Fictional Grid Utility',193,'2026-10-17')];
const equalSettled=Core.materialize(liveSnap,equalBank,
 {futureRecurringRules:equalRules},T,null,70,policy);
assert.equal(equalSettled.overduePayments.length,0,
 'Two posted utility debits cover two independently confirmed bills');
assert.equal(equalSettled.ledger.filter(e=>equalRules.some(r=>r.id===e.ruleId)&&
 e.date==='2026-10-29').length,0,'Both paid bills are excluded from future cash');
assert.equal(equalSettled.ledger.filter(e=>equalRules.some(r=>r.id===e.ruleId)&&
 e.date.startsWith('2026-11')).length,2,'Both next monthly utility bills remain');
assert.deepEqual(equalSettled.projection.diagnostics.balanceMismatches,[],
 'Group settlement preserves daily account arithmetic');
assert.equal(Core.materialize(liveSnap,[equalBank[0]],
 {futureRecurringRules:equalRules},T,null,70,policy).overduePayments.length,2,
 'One ambiguous bank payment cannot erase two bills');
assert.equal(Core.materialize(liveSnap,[equalBank[0],
 {...equalBank[1],merchant:'Unrelated Repair'}],
 {futureRecurringRules:equalRules},T,null,70,policy).overduePayments.length,2,
 'An unrelated second debit does not establish two paid utility bills');
const futureEqual=[{...equalRules[0],anchorDate:'2026-10-24'},
 {...equalRules[1],anchorDate:'2026-10-25'}];
const futureBank=[post('early-grid-a','Fictional Grid Utility',207,'2026-10-21'),
 post('early-grid-b','Fictional Grid Utility',193,'2026-10-22')];
const futureCovered=T.postedCoverage(T.generatedRecurring(futureEqual,
 '2026-10-20','2026-11-30'),futureEqual,futureBank,accounts,asOf);
assert.equal(futureCovered.events.filter(e=>e.date.startsWith('2026-10')).length,0,
 'Two posted bank debits each satisfy one future-dated same-merchant estimate');
assert.equal(futureCovered.events.filter(e=>e.date.startsWith('2026-11')).length,2,
 'Next-month bills are not suppressed by prior postings');
assert.equal(futureCovered.review.length,0,'Complete matched groups need no review');
const futureSingle=T.postedCoverage(T.generatedRecurring(futureEqual,
 '2026-10-20','2026-11-30'),futureEqual,[futureBank[0]],accounts,asOf);
assert.equal(futureSingle.review.length,1,
 'One bank debit against two future scheduled bills remains ambiguous');

// A shared descriptor word is not a payee identity: unrelated posted grocery
// spending must never clear a separate near-date planned cash withdrawal.
const collision=Core.materialize(liveSnap,
 [post('grocery-near-bill','Fictional Grocery',40,'2026-10-27')],
 {futureTransactionAdds:[{id:'fictional-unpaid-planned-bill',
  merchant:'Fictional Planned Bill',accountId:'checking',type:'expense',
  amount:60,date:'2026-10-30'}]},T,null,70,policy);
assert.ok(collision.ledger.some(e=>e.merchant==='Fictional Planned Bill'),
 'Unrelated payees sharing generic description words cannot cancel a future bill');

const changed={predictions:{futureRecurringRules:[{...lateRule,anchorDate:'2026-09-15'}]}},
 current=changed.predictions.futureRecurringRules[0],
 nextWhen=T.recurrenceDates(current,reviewDate,'2026-12-31')[0];
const reSaved=T.defineRecurring(changed,{
 date:nextWhen,merchant:current.merchant,accountId:'checking',
 type:'expense',amount:1200,frequency:'monthly',category:'Housing'
},accounts,reviewDate,{
 kind:'event',recurringRuleId:current.id,sourceAccountId:'checking',
 originalMerchant:current.merchant,originalType:'expense',
 sourceAmount:1200,date:current.anchorDate
});
assert.equal(reSaved.anchorDate,'2026-09-15',
 'Saving unchanged next-date settings keeps original recurrence anchor');
assert.equal(Core.materialize(liveSnap,[],changed.predictions,T,null,70,policy).overduePayments.length,2,
 'Both unpaid monthly payments survive ordinary edits with no manual windows');
const ach={futureRecurringRules:[{...lateRule,id:'fictional-ACH',type:'transfer',
 cashDirection:'out'}]};
assert.equal(Core.materialize(liveSnap,[],ach,T,null,70,policy).overduePayments.length,1,
 'External outgoing recurring bank transfers have an unposted payment alert');
assert.equal(Core.materialize(liveSnap,[{...post('ach-out',
 'Fictional Housing ACH',1210,'2026-10-17'),type:'transfer',
 cashDirection:'out'}],ach,T,null,70,policy).overduePayments.length,0,
 'A posted outgoing ACH transfer can clear its own expected withdrawal');
const oneOff={futureTransactionAdds:[{id:'future-add|fictional-utility',
 date:'2026-10-24',accountId:'checking',merchant:'Fictional Utility',
 type:'expense',amount:200}]};
const missedOne=Core.materialize(liveSnap,[],oneOff,T,null,60,policy);
assert.equal(missedOne.overduePayments.length,1,'One-off withdrawal cannot disappear after due date');
assert.equal(missedOne.ledger.filter(e=>e.id==='future-add|fictional-utility').length,1);
const postedOne=Core.materialize(liveSnap,[
 post('utility-posted','Fictional Utility',217,'2026-10-27')],oneOff,T,null,60,policy);
assert.equal(postedOne.overduePayments.length,0,'A slightly different posted amount clears one-off payment');
// Recurring transfer classified as external ACH remains a cash obligation.
const transferPost={...post('outgoing-cash','Fictional Housing ACH',1210,'2026-10-17'),
 type:'transfer',cashDirection:'out'};
assert.equal(T.historicalScheduleMatches(transferPost,accounts,
 ach.futureRecurringRules).length,1,
 'External outgoing ACH bank row must match user-confirmed cash-out transfer');
assert.equal(T.historicalScheduleMatches(transferPost,accounts,
 [{...lateRule,id:'classified-expense',type:'expense'}]).length,1,
 'The same outgoing Plaid transfer can settle an explicitly categorized expense');
const lateWithWindow={...lateRule,matchDaysAfter:14,matchDaysBefore:14};
const paidByWindow=Core.materialize(liveSnap,[post('late-window',
 'Fictional Housing ACH',1500,'2026-10-25')],{futureRecurringRules:[lateWithWindow]},
 T,null,70,policy);
assert.equal(paidByWindow.overduePayments.length,0,
 'User-confirmed matching window can settle a variable posted debit late');
const preserve={predictions:{futureRecurringRules:[{...lateRule,anchorDate:'2026-09-15',
 matchDaysBefore:5,matchDaysAfter:10}]}};
const currentRule=preserve.predictions.futureRecurringRules[0];
const unchangedDue=T.recurrenceDates(currentRule,reviewDate,'2026-12-31')[0];
const updatedRule=T.defineRecurring(preserve,{
 date:unchangedDue,merchant:currentRule.merchant,accountId:'checking',
 type:'expense',amount:1200,frequency:'monthly',category:'Housing',
 matchDaysBefore:4,matchDaysAfter:9
},accounts,reviewDate,{
 kind:'event',recurringRuleId:currentRule.id,sourceAccountId:'checking',
 originalMerchant:currentRule.merchant,originalType:'expense',
 sourceAmount:1200,date:currentRule.anchorDate
});
assert.equal(updatedRule.anchorDate,'2026-09-15',
 'Saving unchanged next payment date cannot erase older unpaid occurrences');
assert.equal(updatedRule.matchDaysAfter,9,'Only matching bounds change on save');
assert.equal(Core.materialize(liveSnap,[],preserve.predictions,T,null,70,policy)
 .overduePayments.length,2,'Prior due payments remain visible after non-date edits');
// Universal reconciliation across any confirmed monthly cash-out stream:
// a saved next-month anchor does not erase an expected prior-month payment
// when posted bank history proves the same phase. Nothing is persisted.
const recoveredRule={...lateRule,id:'synthetic-lost-anchor',
 anchorDate:'2026-11-26',sourceAnchorDate:'2026-11-26',
 merchant:'Fictional Monthly Provider',originalMerchant:'Fictional Monthly Provider',
 matchNames:['fictional monthly provider'],exampleIds:['prior-proof']};
const historicalEvidence=[post('prior-proof','Fictional Monthly Provider',1200,'2026-09-26')];
assert.equal(T.reconciliationAnchor(recoveredRule,historicalEvidence,accounts,reviewDate),
 '2026-09-26','Confirmed posted history restores the full prior monthly cycle');
const effective=T.reconciliationAnchor(recoveredRule,historicalEvidence,accounts,reviewDate);
assert.equal(recoveredRule.anchorDate,'2026-11-26','Historic recovery does not mutate saved rule');
const rolled=Core.materialize(liveSnap,historicalEvidence,
 {futureRecurringRules:[recoveredRule]},T,null,75,policy);
assert.equal(rolled.overduePayments.length,1,
 'The missed recurring October debit is recognized from historical evidence');
assert.equal(rolled.overduePayments[0].expectedDate,'2026-10-26');
assert.deepEqual(rolled.ledger.filter(e=>e.ruleId===recoveredRule.id).map(e=>e.date).slice(0,2),
 ['2026-10-28','2026-11-25'],
 'Missing cash debit reserved once, Thanksgiving debit moved to prior banking day without changing the saved recurrence anchor');
const paidRecovery=Core.materialize(liveSnap,[...historicalEvidence,
 post('paid-recovery','Fictional Monthly Provider',1210,'2026-10-27')],
 {futureRecurringRules:[recoveredRule]},T,null,75,policy);
assert.equal(paidRecovery.overduePayments.length,0,
 'A later matching posted bank transaction resolves the recovered occurrence');
const pendingRecovery=Core.materialize(liveSnap,[...historicalEvidence,
 {...post('pending-recovery','Fictional Monthly Provider',1200,'2026-10-27'),pending:true}],
 {futureRecurringRules:[recoveredRule]},T,null,75,policy);
assert.equal(pendingRecovery.overduePayments.length,0,
 'The bank-recorded pending charge fulfills its confirmed recovered obligation');
const noProof={...recoveredRule,exampleIds:[]};
assert.equal(T.reconciliationAnchor(noProof,[],accounts,reviewDate),'2026-11-26',
 'A brand-new forward-only schedule is never backdated without bank evidence');
assert.equal(T.reconciliationAnchor(noProof,historicalEvidence,accounts,reviewDate),'2026-11-26',
 'One unrelated same-merchant posting is insufficient to backdate a new plan');
const sourceAnchorRule={...noProof,sourceAnchorDate:'2026-09-24',
 sourceFrequency:'monthly'};
assert.equal(T.reconciliationAnchor(sourceAnchorRule,[],accounts,reviewDate),
 '2026-09-26','Old source date reconstructs missing cycle without needing an exact posting day');
// Saving recurring amount/next date preserves its original audit anchor.
const sourceState={predictions:{futureRecurringRules:[{...lateRule,
 id:'persistent-original-date',anchorDate:'2026-09-26'}]}};
const sourceRef=sourceState.predictions.futureRecurringRules[0];
const nextForEdit=T.recurrenceDates(sourceRef,reviewDate,'2026-12-31')[0];
T.defineRecurring(sourceState,{date:nextForEdit,merchant:sourceRef.merchant,
 accountId:'checking',amount:1350,type:'expense',frequency:'monthly'},
 accounts,reviewDate,{kind:'event',recurringRuleId:sourceRef.id,
 sourceAccountId:'checking',originalMerchant:sourceRef.merchant,
 originalType:sourceRef.type,sourceAmount:1200,date:sourceRef.anchorDate});
assert.equal(sourceState.predictions.futureRecurringRules[0].reconciliationAnchorDate,
 '2026-09-26','Original audit anchor survives future schedule edits');
// Today is a forecasting date, not a completed bank statement day.
// Fictional Friday after Thanksgiving: an unpaid mortgage stays Friday,
// not Monday. The bank-reported opening cash remains read-only.
const today='2026-11-27',todayAccounts=accounts.map(a=>
 a.id==='checking'?{...a,current:8000,available:8000}:a);
const todaySnap={asOf:today,mode:'demo',accounts:todayAccounts};
const todayRule={...lateRule,id:'today-housing',anchorDate:today,
 amount:1827.31,merchant:'Example Housing ACH',originalMerchant:'Example Housing ACH',
 matchNames:['example housing ach']};
const todayPrefs={futureRecurringRules:[todayRule]};
const todayBundle=Core.materialize(todaySnap,[],todayPrefs,T,null,45,policy);
assert.equal(T.bankBusinessDay(today),true,'Friday after Thanksgiving is a bank business day');
assert.deepEqual(todayBundle.ledger.filter(x=>x.ruleId===todayRule.id)
 .map(x=>x.date).slice(0,2),[today,'2026-12-24'],
 'Unposted current-day mortgage remains on Friday with its next monthly recurrence');
assert.equal(todayBundle.overduePayments.length,0,
 'The mortgage must not be flagged overdue before Friday ends');
assert.equal(todayBundle.projection.accounts.find(x=>x.id==='checking').openingCurrent,8000);
const todayPoint=todayBundle.projection.accounts.find(x=>x.id==='checking')
 .series.find(x=>x.date===today);
assert.equal(todayPoint.balance,6172.69,
 'Today end-of-day forecast deducts the still-unposted mortgage from actual starting cash');
assert.equal(todayPoint.events.length,1,'The day-zero forecast includes the scheduled mortgage');
const paidToday=Core.materialize(todaySnap,[
 post('paid-today','Example Housing ACH',1827.31,today)],todayPrefs,T,null,45,policy);
assert.equal(paidToday.ledger.some(x=>x.ruleId===todayRule.id&&x.date===today),false,
 'A posted same-day mortgage is already in current cash and must not be deducted again');
assert.equal(paidToday.projection.accounts.find(x=>x.id==='checking').series[0].balance,8000);
const pendingToday=Core.materialize(todaySnap,[{
 ...post('pending-today','Example Housing ACH',1827.31,today),pending:true
}],todayPrefs,T,null,45,policy);
assert.equal(pendingToday.ledger.some(x=>x.ruleId===todayRule.id&&x.date===today),false,
 'Same-day pending debit replaces expected mortgage even without an available-balance hold');
assert.ok(pendingToday.ledger.some(x=>x.bankObservedPending&&x.date===today&&x.amount===1827.31),
 'A pending debit not reflected in available cash must reserve the bank amount exactly once');
const shiftedWeekend={futureRecurringRules:[{...todayRule,id:'weekend-housing',
 anchorDate:'2026-11-28'}]};
const shifted=Core.materialize(todaySnap,[],shiftedWeekend,T,null,45,policy);
assert.equal(T.forecastBusinessDate('2026-11-28',today),'2026-11-27',
 'A weekend debit shifted onto today must not be delayed until Monday');
assert.equal(shifted.ledger.filter(x=>x.ruleId==='weekend-housing')[0].date,today,
 'The weekend-adjusted mortgage remains visible on its Friday posting date');
const movedToday={futureRecurringRules:[{...todayRule,id:'moved-housing',
 anchorDate:'2026-11-25'}],
 futureTransactionEdits:{
  [T.keyEvent('user|moved-housing|2026-11-25','checking')]:{
   date:today,merchant:'Example Housing ACH',amount:1827.31,
   type:'expense',accountId:'checking'
  }
 }};
const moved=Core.materialize(todaySnap,[],movedToday,T,null,45,policy);
assert.equal(moved.ledger.filter(x=>x.ruleId==='moved-housing')[0].date,today,
 'An individually postponed bill explicitly moved onto today must remain today');
assert.equal(moved.overduePayments.length,0,
 'A manually revised today date is not yet overdue');
const oneOffToday={futureTransactionAdds:[{id:'fictional-today-only',date:today,
 accountId:'checking',type:'expense',merchant:'Example Water',amount:104.61}]};
assert.equal(Core.materialize(todaySnap,[],oneOffToday,T,null,45,policy)
 .ledger.filter(x=>x.merchant==='Example Water')[0].date,today,
 'A manually scheduled one-time bill for today must not roll to Monday');
assert.equal(Core.materialize(todaySnap,[],oneOffToday,T,null,45,policy)
 .overduePayments.length,0);

// A date edit can move an originally future installment into the overdue
// window, or move an originally past one-off back into the future.
const backdatedRule={...todayRule,id:'backdated-housing',anchorDate:'2026-12-01'};
const backdated={futureRecurringRules:[backdatedRule],futureTransactionEdits:{
 [T.keyEvent('user|backdated-housing|2026-12-01','checking')]:{date:'2026-11-25'}
}};
const backdatedResult=Core.materialize(todaySnap,[],backdated,T,null,45,policy);
assert.equal(backdatedResult.ledger.find(x=>x.ruleId===backdatedRule.id).date,today,
 'An unpaid installment edited from the future into the past must carry forward');
assert.equal(backdatedResult.overduePayments.find(x=>x.ruleId===backdatedRule.id).expectedDate,'2026-11-25');
const postponedOne={futureTransactionAdds:[{id:'fictional-postponed-once',date:'2026-11-24',
 accountId:'checking',type:'expense',merchant:'Example Water',amount:104.61}],
 futureTransactionEdits:{[T.keyEvent('fictional-postponed-once','checking')]:{date:'2026-12-03'}}};
const postponed=Core.materialize(todaySnap,[],postponedOne,T,null,45,policy);
assert.equal(postponed.ledger.find(x=>x.id==='fictional-postponed-once').date,'2026-12-03',
 'A postponed one-off is not lost when its original date passes');
const broughtForward={futureTransactionAdds:[{...postponedOne.futureTransactionAdds[0],date:'2026-12-03'}],
 futureTransactionEdits:{[T.keyEvent('fictional-postponed-once','checking')]:{date:today}}};
const alreadyPaid=Core.materialize(todaySnap,[post('settled-once','Example Water',104.61,today)],broughtForward,T,null,45,policy);
assert.ok(!alreadyPaid.ledger.some(x=>x.id==='fictional-postponed-once'),
 'The original future date cannot resurrect a one-off settled on its edited date');
const saturdaySnap={...todaySnap,asOf:'2026-11-28'};
const saturday=Core.materialize(saturdaySnap,[],todayPrefs,T,null,45,policy);
assert.equal(saturday.ledger.filter(x=>x.ruleId===todayRule.id)[0].date,'2026-11-28',
 'Friday mortgage without a posting carries to Saturday (not Monday)');
assert.equal(saturday.overduePayments[0].proposedDate,'2026-11-28',
 'Review must identify Saturday as the next expected date after Friday');
assert.equal(saturday.projection.accounts.find(x=>x.id==='checking')
 .series.find(x=>x.date==='2026-11-28').balance,6172.69,
 'Saturday projected closing cash already reserves the missed Friday mortgage');
const sunday=Core.materialize({...todaySnap,asOf:'2026-11-29'},
 [],todayPrefs,T,null,45,policy);
assert.equal(sunday.ledger.filter(x=>x.ruleId===todayRule.id)[0].date,'2026-11-29',
 'Still-unpaid mortgage continues Sunday if Saturday also passes');
const weekendCarried=Core.materialize(saturdaySnap,[],shiftedWeekend,T,null,45,policy);
assert.equal(weekendCarried.ledger.filter(x=>x.ruleId==='weekend-housing')[0].date,'2026-11-28',
 'A nominal Saturday bill moves to prior Friday, then rolls to Saturday only if missed');
const holidayRule={...todayRule,id:'holiday-housing',anchorDate:'2026-11-26'};
const holidayBefore=Core.materialize({...todaySnap,asOf:'2026-11-24'},[],
 {futureRecurringRules:[holidayRule]},T,null,5,policy);
assert.equal(holidayBefore.ledger.filter(x=>x.ruleId==='holiday-housing')[0].date,
 '2026-11-25','Thanksgiving initial scheduled debit moves backward to Wednesday');
const holidayMissed=Core.materialize({...todaySnap,asOf:'2026-11-26'},[],
 {futureRecurringRules:[holidayRule]},T,null,5,policy);
assert.equal(holidayMissed.ledger.filter(x=>x.ruleId==='holiday-housing')[0].date,
 '2026-11-26','Unpaid Wednesday debit carries onto Thanksgiving, without a Monday jump');
const oneOffSaturday=Core.materialize(saturdaySnap,[],oneOffToday,T,null,45,policy);
assert.equal(oneOffSaturday.ledger.filter(x=>x.merchant==='Example Water')[0].date,
 '2026-11-28','A missed one-off debit also follows daily calendar carry-forward');
assert.equal(T.forecastBusinessDate('2026-11-28','2026-11-28'),'2026-11-28',
 'A Saturday overdue debit is not shifted forward to Monday');
const olderDay={...todaySnap,asOf:'2026-11-30'};
const missedOlder=Core.materialize(olderDay,[],todayPrefs,T,null,45,policy);
assert.equal(missedOlder.overduePayments.length,1,
 'A still-unposted payment from a prior date continues to be protected as overdue');
assert.equal(missedOlder.ledger.filter(x=>x.ruleId===todayRule.id)[0].date,'2026-11-30',
 'Missed Friday payment continues on the current calendar day, not Tuesday');
assert.equal(Core.materialize(todaySnap,[],todayPrefs,T,null,45,policy).projection
 .diagnostics.balanceMismatches.length,0,'Same-day projection retains arithmetic integrity');
console.log('PASS posted matching: overdue per occurrence, one-off, pending, ACH, saved anchors, manual matching windows and immutable bank facts');

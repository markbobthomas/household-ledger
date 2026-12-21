/* Household Ledger: unified future ledger.
 * Historical Plaid facts never mutate. Every future cash movement comes from
 * exactly one canonical ledger. Balance projection only reads that ledger.
 */
(function(root){
'use strict';
// Shared account, merchant and calendar primitives; no change to forecasting policy.
const shared=root.HouseholdPlannerTransactions||
 (typeof require==='function'?require('./planner-transactions.js'):null);
if(!shared)throw Error('Planner scheduling helpers are required');
const norm=shared.merchantKey;
const cents=n=>Math.round(Number(n)*100);
const money=n=>cents(n)/100;
const valid=s=>/^\d{4}-\d{2}-\d{2}$/.test(String(s||''))&&
 new Date(s+'T12:00:00Z').toISOString().slice(0,10)===s;
const add=shared.shift;
const diff=shared.daysBetween;
const validOverdueSkipDays=value=>Number.isInteger(value)&&value>=1&&value<=60;
const overdueSkipDays=prefs=>validOverdueSkipDays(prefs?.overdueSkipDays)?prefs.overdueSkipDays:9;
const index=s=>Number(s.slice(0,4))*12+Number(s.slice(5,7));
const month=(s,n)=>new Date(Date.UTC(+s.slice(0,4),+s.slice(5,7)-1+n,1,12)).toISOString().slice(0,7);
const monthDate=(s,n,day=+s.slice(8,10))=>shared.monthAt(s,n,day);
const twiceDates=(from,slots,end)=>{const dates=[];
 for(let m=0;m<8;m++)for(const day of slots){
  const d=monthDate(from,m,day);if(d>from&&d<=end)dates.push(d);
 }return dates.sort();};
const next=(s,f,n)=>f==='weekly'?add(s,n*7):f==='biweekly'?add(s,n*14):
 f==='every-4-weeks'?add(s,n*28):
 monthDate(s,n*({monthly:1,quarterly:3,semiannual:6,annual:12}[f]||1));
const phaseOf=date=>Math.floor(Date.parse(date+'T12:00:00Z')/86400000)%28;
const phaseDistance=(a,b)=>{const n=Math.abs(phaseOf(a)-phaseOf(b));return Math.min(n,28-n)};
const phaseMatch=(a,b)=>valid(a)&&valid(b)&&phaseDistance(a,b)<=3;
const signature=(accountId,type,merchant)=>[accountId,type,norm(merchant)].map(encodeURIComponent).join('|');
const isExcludedPattern=(prefs,accountId,type,merchant)=>Boolean(
 prefs?.futureRecurrenceExclusions?.[signature(accountId,type,merchant)]);
const suppressedRecurrence=(prefs,e)=>{
 // History Auto-predict OFF never suppresses a separately confirmed schedule.
 // Old manual "not recurring" exclusions continue to govern deleted plans,
 // but a historyOptOut applies only to engine-inferred future payments.
 if(e.source==='user-recurring'||e.ruleId||
  String(e._seriesKey||'').startsWith('user-series|'))return false;
 // Removing a mistaken inferred income series must not hide owner-confirmed
 // schedules with the same employer, account and cash direction.
 if(e.source==='historical'&&e._seriesKey&&
  prefs?.futureRecurrenceExclusions?.['auto-series|'+encodeURIComponent(e._seriesKey)])return true;
 const account=e._forecastOriginalAccountId||e.accountId,
  type=e._forecastOriginalType||e.type,
  merchant=e._forecastOriginalMerchant||e.merchant;
 if(isExcludedPattern(prefs,account,type,merchant))return true;
 const prefix=signature(account,type,merchant)+'|phase';
 return Object.entries(prefs?.futureRecurrenceExclusions||{}).some(([key,item])=>
  key.startsWith(prefix)&&valid(item.phaseDate)&&valid(e.date)&&
  phaseDistance(item.phaseDate,e.date)<=3);
};
const billName=/\b(?:mortgage|mtg|home loan|rent|lease payment|loan payment|auto loan|car payment|subscription|membership|autopay|recurring|monthly fee|insurance premium|netflix|spotify|hulu|daycare|tuition)\b/i;
const variableName=/\b(?:safeway|costco|walmart|amazon|grocery|supermarket|target|restaurant|coffee|starbucks|fuel|gas station|shell|chevron|uber|lyft)\b/i;
const internalName=/\b(?:transfer to|transfer from|savings transfer|account transfer|xfer|credit card payment|payment to visa|payment to mastercard)\b/i;
const metadata=t=>t.personal_finance_category||t.source?.personalFinanceCategory||{};
// Shared card-payment filter is used by the forecast and History/Review.
const cardSettlementHistory=t=>shared.cardPaymentSource(t);
const trusted=t=>billName.test(String(t.merchant||''))||
 /(?:MORTGAGE|SUBSCRIPTION|RECURRING|RENT_PAYMENT|RENT_AND_UTILITIES_RENT|AUTO_LOAN|LOAN_PAYMENT)/.test(String(metadata(t).detailed||'').toUpperCase());
const cadence=(a,b)=>shared.recurrenceCadence([a,b],'forecast');
const horizon=(s,days)=>add(s,days);
const accountId=(row,accounts)=>
 shared.accountRef(row.accountId||row.account||row.fromAccountId,accounts);
const direction=t=>t.type==='expense'||t.type==='income'?t.type:
 t.type==='transfer'&&!t.pairedTransactionId&&t.cashDirection==='out'?'expense':null;
function analyze(rows,accounts,asOf,prefs={},days=90){
 const end=horizon(asOf,days),excluded=prefs.plannerRoutineDecisions||{},
  dismiss=prefs.historyPatternDecisions||{},rules=prefs.futureRecurringRules||[];
 const groups=shared.recurrenceEvidence(rows,accounts,asOf,{
  eligible:t=>!t.pending&&valid(t.date)&&t.date<=asOf&&Number(t.amount)>0&&
   !t.pairedTransactionId&&!cardSettlementHistory(t)&&
   !['unclassified_credit','unclassified_card_credit','confirmed_transfer',
    'internal_transfer'].includes(t.accountingKind)&&
   // Unpaired transfers without a known bill kind need reconciliation, not
   // a new inferred bill. Bank-evidenced loans normalize to expense upstream.
   !(t.type==='transfer'&&t.accountingKind!=='loan_payment'&&
     !/\b(?:mortgage|mtg|home\s+loan)\b/i.test(t.merchant||'')),
  typeOf:(t,acct)=>{
   if(String(acct.type||acct.accountType||'').toLowerCase()==='loan')return null;
   return direction(t)||(t.type==='refund'?'refund':
    t.type==='transfer'&&t.cashDirection==='in'?'income':null);
  }
 });
 const automatic=[],review=[],conflicts=[];
 for(const g of groups.values()){
  g.rows.sort((a,b)=>a.date.localeCompare(b.date));
  const t=g.rows.at(-1),age=diff(asOf,t.date),amount=cents(t.amount),
   latest=g.rows.slice(-3),lastTwo=g.rows.slice(-2),lastFour=g.rows.slice(-4),
   // Payroll that posts every 14 days can temporarily resemble two fixed
   // calendar dates per month. Prioritize the observed interval, not the
   // accidental calendar alignment, to avoid inventing 1st/15th paydays.
   biweeklyIncome=g.kind==='income'&&lastFour.length===4&&
    lastFour.slice(1).every((r,i)=>Math.abs(diff(r.date,lastFour[i].date)-14)<=1),
   twice=lastFour.length===4&&
    lastFour[0].date.slice(0,7)===lastFour[1].date.slice(0,7)&&
    lastFour[2].date.slice(0,7)===lastFour[3].date.slice(0,7)&&
    index(lastFour[2].date)-index(lastFour[0].date)===1&&
    Math.abs(+lastFour[0].date.slice(-2)-+lastFour[2].date.slice(-2))<=2&&
    Math.abs(+lastFour[1].date.slice(-2)-+lastFour[3].date.slice(-2))<=2,
   slots=twice?[+lastFour[2].date.slice(-2),+lastFour[3].date.slice(-2)]:null,
   f=biweeklyIncome?'biweekly':twice?'twice-monthly':
    lastTwo.length===2?cadence(lastTwo[0].date,lastTwo[1].date):null,
   f3=g.rows.length>=3&&f&&cadence(g.rows.at(-3).date,g.rows.at(-2).date)===f,
   recent={weekly:17,biweekly:31,monthly:66,quarterly:125,semiannual:215,annual:400},
   spaced=Boolean(f)&&age<=(f==='twice-monthly'?40:recent[f])&&
    (f==='twice-monthly'||g.rows.length<3||f3),
   one=g.rows.length===1&&age<=50&&trusted(t)&&g.kind==='expense'&&
    !internalName.test(g.merchant),
   category=String(metadata(t).detailed||'').toUpperCase(),
   unpairedTransfer=g.rows.some(r=>r.type==='transfer'),
   transferRisk=internalName.test(g.merchant)||
    unpairedTransfer&&(g.kind==='income'||/TRANSFER/.test(category)&&!trusted(t)),
   multiCycle=f&&!['weekly','biweekly','twice-monthly'].includes(f)&&
    g.rows.filter(r=>r.date.slice(0,7)===t.date.slice(0,7)).length>1,
   varying=latest.some(r=>cents(r.amount)!==amount),
   // Detect an A/B/A/B biweekly payroll pattern only when two full cycles
   // show the same amount on each phase. Near-equal A and B are distinct
   // if their phase difference is meaningful compared with pay variability.
   payroll=/(payroll|paycheck|salary|wage|employer|direct deposit)/i.test(g.merchant)||
    /INCOME_WAGES/.test(String(metadata(t).detailed||'').toUpperCase()),
   lastPaychecks=g.rows.slice(-4),
   payA=lastPaychecks.length===4?money((Number(lastPaychecks[0].amount)+
    Number(lastPaychecks[2].amount))/2):0,
   payB=lastPaychecks.length===4?money((Number(lastPaychecks[1].amount)+
    Number(lastPaychecks[3].amount))/2):0,
   typicalPay=(payA+payB)/2,
   pairTolerance=Math.max(3,typicalPay*.003),
   semiMonthlyExact=Boolean(g.kind==='income'&&f==='twice-monthly'&&
    lastFour.length===4&&
    Math.abs(Number(lastFour[0].amount)-Number(lastFour[2].amount))<=pairTolerance&&
    Math.abs(Number(lastFour[1].amount)-Number(lastFour[3].amount))<=pairTolerance),
   alternating=Boolean(g.kind==='income'&&payroll&&f==='biweekly'&&
    lastPaychecks.length===4&&f3&&
    Math.abs(Number(lastPaychecks[0].amount)-Number(lastPaychecks[2].amount))<=pairTolerance&&
    Math.abs(Number(lastPaychecks[1].amount)-Number(lastPaychecks[3].amount))<=pairTolerance&&
    Math.abs(payA-payB)>=Math.max(2,typicalPay*.004)),
   // Other variable bill amounts use one rolling average.
   estimate=money(latest.reduce((total,r)=>total+Number(r.amount),0)/latest.length),
   // Never infer variable purchases at grocery/retail merchants merely
   // because they occurred near the same day three months in a row.
   // Inferred income must use a bank-posted paycheck amount. A real 1st/15th
   // salary is allowed only when BOTH calendar slots repeat their own amount;
   // all other unstable payroll is reviewed rather than averaged.
   enough=one||spaced&&!transferRisk&&
    (g.kind==='income'?(f==='twice-monthly'?semiMonthlyExact:
      f==='biweekly'?(!varying||alternating):f3||!varying):
     variableName.test(g.merchant)?!varying&&f3:
     (twice||f3||!varying)),
   planDate=next(t.date,f||'monthly',1);
  const aliases=[g.accountId,g.accountName,t.account,t.accountId].map(String).filter(Boolean);
  const blocked=aliases.some(a=>[g.kind,t.type].some(type=>{
   const d=excluded[[type,a,norm(g.merchant)].join('|')];
   return d?.status==='excluded'&&Math.abs(cents(d.amount)-amount)<=1;
  }))||[g.kind,t.type].some(type=>dismiss[
   [g.accountId,type,norm(g.merchant),String(amount)].map(encodeURIComponent).join('|')
  ]==='dismissed')||(prefs.mortgageReviewDismissals||[]).includes(
   ['mortgage',g.accountId,norm(g.merchant),String(amount)].map(encodeURIComponent).join('|'));
  if(blocked||isExcludedPattern(prefs,g.accountId,g.kind,g.merchant))continue;
  const owners=rules.filter(r=>r.kind==='event'&&
   String(r.originalAccountId||r.accountId)===g.accountId&&
   (!r.type||r.type===g.kind)&&
   (r.matchNames||[norm(r.originalMerchant||r.merchant)]).includes(norm(g.merchant)));
  // A confirmed recurring rule OWNS the entire historical stream. Different
  // amounts are normal for utilities and payroll and must not create another
  // forecast or a false warning for every monthly statement.
  // A confirmed four-week paycheck owns only its own payday phase;
  // the other paycheck may still be inferred as an independent stream.
  if(owners.some(r=>r.frequency!=='every-4-weeks'))continue;
  // The same merchant/month may contain two genuine bills. Do not pick one
  // automatically or erase a competing charge because its name is similar.
  if(multiCycle){conflicts.push({merchant:g.merchant,reason:'Multiple same-merchant payments this cycle'});}
  if(g.kind==='expense'||g.kind==='income'){
   const auto=Boolean(one||spaced)&&enough&&!multiCycle&&
    !transferRisk&&g.kind!=='refund';
   if(auto){
    const rootSeries='series|'+g.id+'|',freq=f||'monthly';
    // Two alternating biweekly deposits are two independent four-week
    // schedules, 14 days apart. Each has its own ID, phase and dollar amount.
    const dates=freq==='twice-monthly'?twiceDates(t.date,slots,end):
     Array.from({length:Math.ceil(days/7)+12},(_,i)=>next(t.date,freq,i+1)).filter(d=>d<=end);
    for(const when of dates){
     if(when<asOf)continue;
     const steps=freq==='biweekly'?Math.round(diff(when,t.date)/14):0,
      fourWeekPhase=alternating,
      semiSlot=semiMonthlyExact?slots.findIndex(day=>monthDate(when,0,day)===when):-1,
      series=rootSeries+(fourWeekPhase?'every-4-weeks|phase'+phaseOf(when):
       semiSlot>=0?'twice-monthly|slot'+slots[semiSlot]:freq),
      forecastAmount=fourWeekPhase?(steps%2===1?payA:payB):
       semiSlot>=0?money(lastFour[semiSlot+2].amount):
       g.kind==='income'?money(t.amount):estimate;
     automatic.push({id:'auto|'+series+'|'+when,date:when,amount:forecastAmount,
      merchant:g.merchant,accountId:g.accountId,type:g.kind,category:t.category||'Other',
      source:'historical',cadence:fourWeekPhase?'every-4-weeks':freq,
      _seriesKey:series,_seriesDate:when,
      planConfidence:one?'identified-single-bill':'observed-recurring-pattern',
      amountEstimate:fourWeekPhase?'four-week-paycheck':
       semiSlot>=0?'bank-posted-calendar-paycheck':
       g.kind==='income'?'bank-posted-income':
       varying?'recent-history-average':'last-posted-amount',
      historicalIds:(fourWeekPhase?
       lastPaychecks.filter(x=>phaseMatch(x.date,when)):
       semiSlot>=0?[lastFour[semiSlot],lastFour[semiSlot+2]]:latest)
       .map(x=>String(x.id||''))});
    }
    continue;
   }
  }
  // Reviews represent candidates only. Nothing here changes a balance.
  if(age<=(g.rows.length===1&&!trusted(t)?45:recent[f||'monthly']||75)&&
   (g.rows.length>=2||trusted(t)))
   review.push(reviewItem(g,g.rows,f,t,planDate));
 }
 review.sort((a,b)=>b.priority-a.priority||b.occurrences-a.occurrences||
  b.lastDate.localeCompare(a.lastDate));
 return {automatic,review:review.slice(0,80).map(({priority,...p})=>p),conflicts};
}
function reviewItem(g,same,f,t,planDate){
 return {key:[g.accountId,g.kind,norm(g.merchant),String(cents(t.amount))].map(encodeURIComponent).join('|'),
 accountId:g.accountId,accountName:g.accountName,merchant:g.merchant,type:g.kind,
 amount:money(t.amount),frequency:f||'monthly',nextDate:planDate,
 confidence:f?'Low':'Needs confirmation',occurrences:same.length,lastDate:t.date,
 examples:same.slice(-6).reverse().map(r=>({id:String(r.id||''),date:r.date,
  amount:Number(r.amount),merchant:String(r.merchant||'')})),
 reason:f?'Some repeating evidence, but the schedule requires confirmation':
  'Recurrence is not established; confirm only if you expect another payment',
 priority:f?3:trusted(t)?2:1};
}
const eventKey=(tools,e)=>tools.keyEvent(e.id,e.accountId);
function materialize(snapshot,rows,prefs={},tools,paymentEngine,days=90,options={}){
 const asOf=snapshot.asOf,end=horizon(asOf,days),accounts=snapshot.accounts||[];
 if(!valid(asOf)||!tools||!Array.isArray(accounts))throw Error('Valid snapshot and forecast tools required');
 const configuredCard=id=>{
  const account=accounts.find(a=>String(a.id)===String(id));
  if(!account||String(account.accountType||account.type||'').toLowerCase()!=='credit')
   return true;
  return Boolean(paymentEngine?.ready?.(
   (prefs.paymentRules||{})[String(id)],account,accounts));
 };
 // Legacy estimates remain included until the owner completes a guarded
 // migration. Afterwards, history detection supplies suggestions only.
 const approvedOnly=prefs.recurringForecastMode==='approved-only';
 const detected=analyze(rows,accounts,asOf,prefs,days),
  rules=(prefs.futureRecurringRules||[]).filter(r=>{
   const account=r.originalAccountId||r.accountId||r.fromAccountId,
    kind=r.kind==='movement'?'transfer':r.type,merchant=r.originalMerchant||r.merchant,
    block=prefs.futureRecurrenceExclusions?.[signature(account,kind,merchant)];
   // An opt-out from *automatic* forecasting must not discard an explicitly
   // confirmed plan, even with the same payee/account/direction.
   return !block||Boolean(block.historyOptOut);
  }),
  series=prefs.futureSeriesEdits||{},edits=prefs.futureTransactionEdits||{},
  extras=prefs.futureTransactionAdds||[],entries=[],ids=new Set(),checks=[],warnings=[];
 const seen=(e)=>{if(ids.has(e.id)){checks.push({id:e.id,reason:'Duplicate future ledger ID'});return}
  ids.add(e.id);entries.push(e)};
 const ownerFor=(e)=>rules.some(r=>r.kind==='event'&&
  String(r.originalAccountId||r.accountId)===String(e.accountId)&&
  (!r.type||r.type===e.type||r.type==='transfer'&&
   (r.cashDirection==='out'?'expense':r.cashDirection==='in'?'income':null)===e.type)&&
  (r.matchNames||[norm(r.originalMerchant||r.merchant)]).includes(norm(
   e._forecastOriginalMerchant||e.merchant))&&
  (r.frequency!=='every-4-weeks'||!e.date||phaseMatch(r.anchorDate,e.date)));
 // Explicit rules come first, and always own their original bank series.
 const auditRules=rules.map(r=>{
  const recovered=tools.reconciliationAnchor?.(r,rows,accounts,asOf);
  return recovered&&recovered<r.anchorDate?{...r,anchorDate:recovered}:r;
 });
 const generated=tools.generatedRecurring(auditRules,add(asOf,-93),add(end,32));
 // Explicitly confirmed card schedules can be included without card autopay
 // setup. Unconfirmed automatic card-spend inference remains gated below.
 const ownerEntries=generated.events.map(e=>{
  const base=e._seriesDate||e.date,changed=tools.applySeries(e,base,e._seriesKey,series),
   rule=rules.find(r=>r.id===e.ruleId);
  return {...changed,_seriesDate:base,
   _forecastOriginalMerchant:rule?.originalMerchant||e.merchant,
   _forecastOriginalAccountId:rule?.originalAccountId||e.accountId,
   _forecastOriginalType:rule?.type||e.type,_forecastOriginalAmount:rule?.matchAmount||e.amount};
 });
 // User rules are filtered for posted coverage using existing bank facts.
 const covered=tools.postedCoverage({events:ownerEntries,plans:generated.plans},rules,rows,accounts,asOf);
 // Weekend/holiday-adjusted scheduled payments may have a future recurrence anchor
 // but a past effective Friday posting. Treat those as overdue, not as a
 // future entry which would shadow the carried-forward payment's stable ID.
 const expectedPosting=e=>options.weekendPolicy==='friday'?
  tools.forecastBusinessDate(e.date,add(e.date,-7)):e.date;
 // An as-of snapshot is the bank's REAL current balance. A forecast due
 // yesterday is not necessarily in that balance: it must be carried forward
 // if the bank has not posted it, or the future checking projection is too
 // optimistic. Never rewrite the bank observation or the recurrence anchor.
 // Reconcile each independent overdue occurrence over the last 90 days.
 // The configurable missed expense cutoff is applied AFTER bank reconciliation.
 // A missed obligation rolls one CALENDAR day at a time. At the next
 // daily snapshot it belongs on that day, including Saturday or Sunday.
 // Bank-day adjustment applies only to the original scheduled occurrence.
 const overduePayments=[],overdueCandidates=new Map(),nextPosting=asOf,
  cardIds=new Set(accounts.filter(a=>
   String(a.accountType||a.type||'').toLowerCase()==='credit').map(a=>String(a.id))),
  cashIds=new Set(accounts.filter(a=>
   String(a.accountType||a.type||'').toLowerCase()!=='credit')
   .map(a=>String(a.id))),
  postedByRule=new Map(),ruleMap=new Map(rules.map(r=>[String(r.id),r]));

 // The earlier seven-day/latest-only check lost overdue debits after a week.
 // Reconcile EACH recent due occurrence with only bank-posted evidence.
 const dueOf=e=>{
  const edit=edits[eventKey(tools,e)];
  return valid(edit?.date)?edit.date:expectedPosting(e);
 };
 const isDebit=e=>(cashIds.has(String(e.accountId))||cardIds.has(String(e.accountId))&&e.type==='expense')&&
  (e.type==='expense'||e.type==='transfer'&&e.cashDirection==='out')&&
  e.source==='user-recurring'&&valid(e.date)&&
  !edits[eventKey(tools,e)]?.skipped;
 // An occurrence moved into the future still represents its ORIGINAL bill.
 // A late bank posting may settle that obligation around its original date,
 // even when it is outside the manually postponed date's matching window.
 // Never use another recurrence's date as proof of this one.
 const postingDates=e=>{
  const revised=edits[eventKey(tools,e)]?.date;
  return valid(revised)?[dueOf(e),expectedPosting(e)]:[dueOf(e)];
 };
 const dueEntries=ownerEntries.filter(e=>cashIds.has(String(e.accountId))&&isDebit(e)&&
  postingDates(e).some(d=>d<=asOf&&d>=add(asOf,-90)))
  .sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id));
 const bankRows=rows.filter(t=>!t.pending&&valid(t.date)&&t.date<=asOf&&
  Number(t.amount)>0&&String(t.id||'')).sort((a,b)=>
  a.date.localeCompare(b.date)||String(a.id).localeCompare(String(b.id)));
 const paid=new Set(),usedBank=new Set(),ambiguousPosted=new Set(),
  directBillMatches=[];
 // A bank can rename an outgoing debit when pending becomes posted. If there
 // is NO saved-name or linked-ID match, accept strong bank evidence only when
 // BOTH the debit and the due occurrence are unique: same source checking
 // account, cash-out direction, near the original/edited due date and nearly
 // identical cents. Keep unclear cases unpaid rather than deleting a bill.
 const closeAmount=(actual,expected)=>Math.abs(Number(actual)-Number(expected))<=
  Math.max(2,Number(expected)*.003);
 const closePosting=(t,e)=>postingDates(e).some(d=>
  d>=add(asOf,-90)&&d<=add(asOf,14)&&Math.abs(diff(t.date,d))<=3);
 for(const t of bankRows){
  const candidates=tools.historicalScheduleMatches?.(t,accounts,rules)||[],
   explicit=candidates.filter(r=>(r.exampleIds||[]).some(id=>String(id)===String(t.id))),
   eligible=explicit.length?explicit:candidates;
  const matches=dueEntries.flatMap(e=>{
   const rule=ruleMap.get(String(e.ruleId));
   if(paid.has(e.id)||!rule||tools.bankDirection(t)!=='expense'||
    String(tools.accountRef(t.accountId||t.account,accounts))!==String(e.accountId))return [];
   const named=eligible.some(r=>String(r.id)===String(rule.id)),
    // Never override evidence that this bank row belongs to a DIFFERENT rule.
    fallback=!candidates.length&&closeAmount(t.amount,e.amount)&&closePosting(t,e);
   if(!named&&!fallback)return [];
   const dates=postingDates(e).filter(d=>d<=add(asOf,14)&&d>=add(asOf,-90)&&
    (fallback?Math.abs(diff(t.date,d))<=3:
     tools.postedWithinMatchWindow(rule,t,d,e.amount,
      explicit.some(r=>String(r.id)===String(rule.id)),true)));
   if(!dates.length)return [];
   const gap=Math.min(...dates.map(d=>Math.abs(diff(t.date,d)))),
    variance=Math.abs(Number(t.amount)-Number(e.amount))/Math.max(1,Number(e.amount));
   return [{e,rule,gap,variance,fallback,
    explicit:explicit.some(r=>String(r.id)===String(rule.id)),
    score:(fallback?100:0)+gap+Math.min(variance,2)*5}];
  }).sort((a,b)=>a.score-b.score||a.e.id.localeCompare(b.e.id));
  if(!matches.length)continue;
  const [best,next]=matches;
  if(best.fallback){
   // A one-to-one amount/date match is NOT evidence if two independent bills
   // or two similar bank withdrawals could represent this installment.
   if(next||bankRows.some(other=>String(other.id)!==String(t.id)&&
    tools.bankDirection(other)==='expense'&&
    String(tools.accountRef(other.accountId||other.account,accounts))===
     String(best.e.accountId)&&
    closeAmount(other.amount,best.e.amount)&&closePosting(other,best.e))){
    ambiguousPosted.add(String(t.id));continue;
   }
  }else if(next&&!(best.explicit&&!next.explicit||
    best.variance<=.18&&(next.variance-best.variance>.18||
     next.gap-best.gap>=3))){ambiguousPosted.add(String(t.id));continue;}
  // One posted bank withdrawal pays at most one obligation. Keep future
  // recurrences intact; the actual bank balance already contains this debit.
  paid.add(best.e.id);usedBank.add(String(t.id));
  directBillMatches.push({bankId:String(t.id),ruleId:String(best.e.ruleId),
   eventId:String(best.e.id),status:'posted'});
 }

 // Two independently posted, named utility debits may settle two same-payee
 // obligations even if either bank row individually fits either bill. Require
 // a CLOSED one-to-one group; never guess using an amount/date-only fallback.
 if(ambiguousPosted.size&&tools.completePostedAssignments){
  const candidates=[];
  for(const t of bankRows){
   if(usedBank.has(String(t.id)))continue;
   const eligible=tools.historicalScheduleMatches?.(t,accounts,rules)||[];
   for(const e of dueEntries){
    if(paid.has(e.id)||tools.bankDirection(t)!=='expense'||
     String(tools.accountRef(t.accountId||t.account,accounts))!==String(e.accountId))continue;
    const rule=ruleMap.get(String(e.ruleId));
    if(!rule||!eligible.some(r=>String(r.id)===String(rule.id)))continue;
    const explicit=eligible.some(r=>String(r.id)===String(rule.id)&&
     (r.exampleIds||[]).some(id=>String(id)===String(t.id)));
    const dates=postingDates(e).filter(d=>d>=add(asOf,-90)&&d<=add(asOf,14)&&
     tools.postedWithinMatchWindow(rule,t,d,e.amount,explicit,true));
    if(!dates.length)continue;
    const gap=Math.min(...dates.map(d=>Math.abs(diff(t.date,d))));
    candidates.push({p:String(t.id),index:String(e.id),score:gap});
   }
  }
  for(const match of tools.completePostedAssignments(candidates,ambiguousPosted)){
   paid.add(String(match.index));usedBank.add(String(match.p));
   const entry=dueEntries.find(e=>String(e.id)===String(match.index));
   if(entry)directBillMatches.push({bankId:String(match.p),
    ruleId:String(entry.ruleId),eventId:String(entry.id),status:'posted'});
  }
 }
 // PENDING is not POSTED. It can, however, provisionally account for the
 // same forecast obligation when the bank's AVAILABLE balance has already
 // reserved every currently pending outflow on this cash account. If the
 // balance does not demonstrate that coverage, keep one conservative
 // forecast debit rather than claim the money was already deducted.
 const pendingRows=rows.filter(t=>t.pending&&valid(t.date)&&t.date<=asOf&&
  Number(t.amount)>0&&String(t.id||'')&&
  tools.bankDirection(t)==='expense'&&
  cashIds.has(String(tools.accountRef(t.accountId||t.account,accounts))));
 const pendingCoveredAccounts=new Set();
 for(const a of accounts){
  if(!cashIds.has(String(a.id))||a.current==null||a.available==null||
   !Number.isFinite(Number(a.current))||!Number.isFinite(Number(a.available)))continue;
  const outstanding=pendingRows.filter(t=>
   String(tools.accountRef(t.accountId||t.account,accounts))===String(a.id))
   .reduce((n,t)=>n+Number(t.amount),0);
  if(outstanding>0&&Number(a.current)-Number(a.available)+.01>=outstanding)
   pendingCoveredAccounts.add(String(a.id));
 }
 // Recognize the bank transaction as soon as it exists. Balance-availability
 // evidence decides only whether a separate cash reserve is still needed.
 const pendingPaymentMatches=[],pendingDebitAdjustments=[],
  pendingDueEntries=ownerEntries.filter(e=>cashIds.has(String(e.accountId))&&isDebit(e)&&
   postingDates(e).some(d=>d>=add(asOf,-90)&&d<=add(asOf,7)));
 for(const t of pendingRows){
  const account=String(tools.accountRef(t.accountId||t.account,accounts));
  // Do not provisionally clear anything if a corresponding posted bank row
  // exists concurrently; posted matching is authoritative.
  if(bankRows.some(b=>tools.bankDirection(b)==='expense'&&
   String(tools.accountRef(b.accountId||b.account,accounts))===account&&
   closeAmount(b.amount,t.amount)&&Math.abs(diff(b.date,t.date))<=3))continue;
  const candidates=tools.historicalScheduleMatches?.(t,accounts,rules)||[],
   linked=candidates.filter(r=>(r.exampleIds||[]).some(id=>String(id)===String(t.id))),
   eligible=linked.length?linked:candidates;
  const matches=pendingDueEntries.filter(e=>{
   if(paid.has(e.id)||String(e.accountId)!==account||
    !closeAmount(t.amount,edits[eventKey(tools,e)]?.amount??e.amount))return false;
   const rule=ruleMap.get(String(e.ruleId));
   if(!rule)return false;
   const named=eligible.some(r=>String(r.id)===String(rule.id));
   if(!named&&candidates.length)return false;
   return postingDates(e).some(d=>d>=add(asOf,-90)&&d<=add(asOf,14)&&
    (named?tools.postedWithinMatchWindow(rule,t,d,e.amount,
     linked.some(r=>String(r.id)===String(rule.id)),true):
     Math.abs(diff(t.date,d))<=3));
  });
  if(matches.length!==1)continue;
  const [e]=matches;
  // Matching must be one pending payment to one obligation, never an equal-
  // dollar guess when another pending payment might be the real owner.
  const competitors=pendingRows.some(other=>String(other.id)!==String(t.id)&&
   String(tools.accountRef(other.accountId||other.account,accounts))===account&&
   closeAmount(other.amount,t.amount)&&
   Math.abs(diff(other.date,t.date))<=3);
  if(competitors)continue;
  paid.add(e.id);usedBank.add(String(t.id));
  const reservedInAvailable=pendingCoveredAccounts.has(account);
  pendingPaymentMatches.push({id:e.id,ruleId:String(e.ruleId),
   accountId:account,bankId:String(t.id),status:'pending',
   reservedInAvailable});
  if(!reservedInAvailable)pendingDebitAdjustments.push({bankId:String(t.id),
   accountId:account,amount:Number(t.amount),merchant:String(t.merchant||e.merchant)});
 }
 // The as-of bank snapshot is an observation DURING today, not proof that
 // every payment scheduled later today has posted. Preserve a still-unpaid
 // occurrence on today's date; carry forward only earlier missed obligations.
 // Include weekend-adjusted bills whose effective Friday is today.
 const coveredEventIds=new Set(covered.events.map(e=>String(e.id)));
 for(const e of covered.events)if(!paid.has(e.id)&&e.date>=asOf&&e.date<=end&&
  expectedPosting(e)>=asOf&&(!isDebit(e)||dueOf(e)>=asOf))seen(e);
 for(const e of ownerEntries){
  if(!isDebit(e)||paid.has(e.id)||!coveredEventIds.has(String(e.id)))continue;
  const due=dueOf(e);
  if(due>asOf){
   if(expectedPosting(e)<asOf)
    seen({...e,date:due,_unpostedEstimated:true});
   continue;
  }
  if(due===asOf){
   // An edited due date can be today even when the original recurrence anchor
   // was in the past. Add it once, without generating an overdue warning.
   if(!ids.has(e.id))seen(e);
   continue;
  }
  if(due<add(asOf,-90))continue;
  const key=eventKey(tools,e),edit=edits[key];
  seen({...e,date:nextPosting,_overdueFrom:due,_unpostedEstimated:true});
  overdueCandidates.set(String(e.id),{key,id:e.id,ruleId:String(e.ruleId),accountId:e.accountId,
   merchant:e.merchant,amount:Number(edit?.amount??e.amount),
   expectedDate:due,proposedDate:nextPosting,dueDate:nextPosting});
 }
 // A bank-observed one-off withdrawal may settle an expected one-off as well;
 // preserve distinct IDs and do not reuse its bank record for another bill.
 const oneOffs=extras.filter(e=>e.type==='expense'&&valid(e.date)&&
  cashIds.has(String(e.accountId))&&!rules.some(r=>r.sourceAddedId===e.id))
  .map(e=>({e,edit:edits[eventKey(tools,e)]||{}}))
  .filter(x=>!x.edit.skipped)
  .map(x=>({...x,due:valid(x.edit.date)?x.edit.date:x.e.date}))
  .filter(x=>x.due<=asOf&&x.due>=add(asOf,-90));
 const byOne=new Map(),bankUses=new Map(),settledOneOffIds=new Set();
 for(const x of oneOffs){
  const matches=bankRows.filter(t=>!usedBank.has(String(t.id))&&
   String(tools.accountRef(t.accountId||t.account,accounts))===String(x.e.accountId)&&
   tools.bankDirection(t)==='expense'&&norm(t.merchant||t.name)===norm(x.e.merchant)&&
   Math.abs(diff(t.date,x.due))<=7&&
   Math.abs(Number(t.amount)-Number(x.edit.amount??x.e.amount))<=
    Math.max(15,Number(x.e.amount)*.35));
  byOne.set(x.e.id,matches);
  for(const t of matches)bankUses.set(String(t.id),(bankUses.get(String(t.id))||0)+1);
 }
 for(const {e,edit,due} of oneOffs){
  const matches=byOne.get(e.id)||[];
  if(matches.length===1&&bankUses.get(String(matches[0].id))===1){
   usedBank.add(String(matches[0].id));settledOneOffIds.add(String(e.id));continue;
  }
  const key=eventKey(tools,e);
  if(due===asOf){
   seen({...e,...edit,date:asOf,source:'manual',_forecastExtra:true});
   continue;
  }
  seen({...e,...edit,date:nextPosting,source:'manual',_forecastExtra:true,
   _unpostedEstimated:true,_overdueFrom:due});
  overdueCandidates.set(String(e.id),{key,id:e.id,ruleId:null,accountId:e.accountId,
   merchant:e.merchant,amount:Number(edit.amount??e.amount),expectedDate:due,
   proposedDate:nextPosting,dueDate:nextPosting});
 }
 for(const event of approvedOnly?[]:detected.automatic){
  if(!configuredCard(event.accountId)||
   ownerFor(event)||suppressedRecurrence(prefs,event))continue;
  const base=event.date,adjusted=tools.applySeries(event,base,event._seriesKey,series);
  if(adjusted.date<asOf||adjusted.date>end)continue;
  seen({...adjusted,_seriesDate:base,_forecastOriginalMerchant:event.merchant,
   _forecastOriginalAccountId:event.accountId,_forecastOriginalType:event.type,
   _forecastOriginalAmount:event.amount});
 }
 // One-off forecast additions are independent of Plaid facts.
 for(const e of extras){
  if(e.type==='transfer'||
   rules.some(r=>r.sourceAddedId===e.id))continue;
  const edit=edits[eventKey(tools,e)],due=valid(edit?.date)?edit.date:e.date;
  if(!valid(due)||due<asOf||due>end||edit?.skipped||
   // Same-day and overdue one-off withdrawals were already resolved above.
   settledOneOffIds.has(String(e.id))||
   due===asOf&&e.type==='expense'&&cashIds.has(String(e.accountId))||ids.has(e.id))continue;
  // A one-time explicit payment from the same payee is NOT the recurring
  // schedule. Only an explicitly promoted sourceAddedId replaces that entry.
  const clash=entries.find(a=>a.accountId===e.accountId&&
   norm(a.merchant)===norm(e.merchant)&&a.type===e.type&&
   a.date.slice(0,7)===e.date.slice(0,7)&&Math.abs(diff(a.date,e.date))<=7);
  if(clash){
   if(clash.source==='historical'){ids.delete(clash.id);entries.splice(entries.indexOf(clash),1);
    checks.push({id:clash.id,keptId:e.id,reason:'Explicit user entry replaces auto estimate'});}
   else {warnings.push('Several explicit entries for '+e.merchant+' need review');}
  }
  seen({...e,source:'manual',_forecastExtra:true});
 }
 // Preserve recurrence anchors and durable event identities: only the
 // effective dated occurrence moves. Card statements read these same dates.
 // Explicitly opt in at the application's single forecast entry point. The
 // historical frozen reference remains available for exact regression parity.
 const effective=(when,entry)=>options.weekendPolicy==='friday'?
  tools.forecastBusinessDate(when,asOf,
   entry&&(entry.type==='income'||entry.type==='refund'||
    entry.type==='transfer'&&entry.cashDirection==='in')?'in':'out'):when;
 function adjust(list){
  return list.flatMap(e=>{
   const edit=edits[eventKey(tools,e)];
   if(edit?.skipped)return [];
   const result=edit?{...e,...edit}:e;
   // Expired one-off postponements retain their original rule identity:
   // never silently discard an unpaid mortgage after its revised day passes.
   if(e._unpostedEstimated&&result.date<asOf)result.date=nextPosting;
   if(result.date<asOf||result.date>end)return [];
   const date=options.weekendPolicy==='friday'?
    tools.occurrencePostingDate(result.date,asOf,result,accounts,valid(edit?.date)):
    result.date;
   return date>=asOf&&date<=end?[date===result.date?result:{...result,date}]:[];
  });
 }
 const closeToBank=e=>[e.originalDueDate,e.baseDate,e.anchorDate,
  e._seriesDate,e.date].some(d=>valid(d)&&d>=add(asOf,-90)&&d<=add(asOf,7));
 // A deposit/refund can be classified differently by different bank feeds.
 // Reconciliation uses ACTUAL cash direction first; transaction categories
 // remain unchanged in bank history and budget reporting.
 const cashDirectionOf=kind=>kind==='income'||kind==='refund'?'in':
  kind==='expense'?'out':null;
 const bankCashDirection=t=>{
  const kind=tools.bankDirection(t);
  return kind==='transfer'&&['in','out'].includes(t.cashDirection)?
   t.cashDirection:cashDirectionOf(kind);
 };
 const bankText=t=>String(t.merchant||'')+' '+String(t.description||'');
 const issuerName=s=>{
  const v=String(s||'').toLowerCase();
  return /\b(?:amex|american express)\b/.test(v)?'amex':
   /\bchase\b/.test(v)?'chase':
   /\bciti(?:bank)?\b/.test(v)?'citi':
   /\bdiscover\b/.test(v)?'discover':
   /\bcapital one\b/.test(v)?'capital-one':
   /\bbarclays\b/.test(v)?'barclays':'';
 };
 const cardDebit=t=>t.accountingKind==='card_payment'||
  /\b(?:credit\s*(?:card|crd)|cardmember|(?:card|crd)\s*(?:payment|pmt|autopay)|(?:visa|mastercard|amex|discover)\s*(?:payment|pmt|autopay))\b/i.test(bankText(t));
 const samePayee=(a,b,strict=false)=>{
  const left=norm(a),right=norm(b);
  if(!left||!right)return false;
  if(left===right||left.replace(/\s+/g,'')===right.replace(/\s+/g,''))return true;
  if(strict)return false;
  // A generic shared word cannot establish that two payees are identical.
  // Distinct single-word names can match a longer descriptor, while two
  // multiword names require at least two significant matching words.
  const ignore=new Set(['payment','autopay','transfer','monthly','credit','card',
   'bill','account','scheduled','estimated','fictional','sample','demo',
   'online','bank','banking','withdrawal','check','checking','ach','debit',
   'transaction','services','service']);
  const tokens=s=>[...new Set(s.split(/\s+/).filter(w=>w.length>=4&&!ignore.has(w)))];
  const words=tokens(left),other=tokens(right);
  if(!words.length||!other.length)return false;
  const common=words.filter(w=>other.includes(w));
  return common.length>=2||common.length===1&&(words.length===1||other.length===1);
 };
 const knownBankById=new Map(rows.filter(t=>t?.id).map(t=>[String(t.id),t]));
 function matchingPairs(candidatesForReconcile,priorBankMatches,eligibleAccounts){
 const reconciliableRows=rows.filter(t=>t&&t.id&&!priorBankMatches.has(String(t.id))&&
  valid(t.date)&&t.date<=asOf&&t.date>=add(asOf,-90)&&Number(t.amount)>0&&
  // Pending and posted are equally real bank activity for matching.
  // Bank available/current evidence governs only whether the observed cash
  // should be added to the opening forecast; it does not create a second bill.
  bankCashDirection(t)&&
  eligibleAccounts.has(String(tools.accountRef(t.accountId||t.account,accounts))));
 const pairs=[],byAccount=new Map();
 for(const item of candidatesForReconcile){
  const list=byAccount.get(item.account)||[];
  list.push(item);byAccount.set(item.account,list);
 }
 for(const bank of reconciliableRows){
  const from=String(tools.accountRef(bank.accountId||bank.account,accounts)),
   bankKind=tools.bankDirection(bank),
   // A bank posting already identified as belonging to a different owner
   // schedule cannot be borrowed by an unrelated prediction.
   assignedRules=tools.historicalScheduleMatches?.(bank,accounts,rules)||[];
  for(const item of byAccount.get(from)||[]){
   if(item.creditPurchase&&(bank.pairedTransactionId||cardSettlementHistory(bank)||bank.type!==item.direction))continue;
   if(item.account!==from||
    cashDirectionOf(item.direction)!==bankCashDirection(bank))continue;
   // A paired internal transfer is not outside income or a paid bill.
   // It can settle only a linked movement with the SAME destination account.
   // Never borrow a transfer between savings/checking to erase salary or rent.
   if(bank.pairedTransactionId){
    if(item.kind!=='movement')continue;
    const counter=knownBankById.get(String(bank.pairedTransactionId)),
     destination=counter?tools.accountRef(
      counter.accountId||counter.account,accounts):bank.toAccountId;
    if(!destination||String(destination)!==String(item.e.toAccountId))continue;
   }
   const planned=item.e,ruleId=String(planned.ruleId||planned.recurringRuleId||''),
    rule=ruleMap.get(ruleId);
   if(assignedRules.length&&(!ruleId||
    !assignedRules.some(r=>String(r.id)===ruleId)))continue;
   // A carried-forward overdue forecast uses its ORIGINAL unpaid due date
   // for matching, not the future placeholder date assigned to the carry.
   // Otherwise a random recent posting could falsely settle an old bill.
   const reference=(planned._unpostedEstimated?
    [planned._overdueFrom,planned.originalDueDate,planned.baseDate,
     planned.anchorDate,planned._seriesDate]:
    [planned.originalDueDate,planned.baseDate,planned.anchorDate,
     planned._seriesDate,planned.date]).filter(valid);
   if(!reference.length)continue;
   const gap=Math.min(...reference.map(d=>Math.abs(diff(bank.date,d))));
   // Short streams must never borrow a previous/next installment. Monthly or
   // four-week deposits can legitimately arrive several business days early.
   const cadence=planned.cadence||planned.frequency||'',
    maxGap=bankKind==='income'||bankKind==='refund'?
     cadence==='weekly'?2:cadence==='biweekly'?4:6:3;
   // Late card bills use the same original-date window as missed cash bills.
   if(item.creditPurchase&&planned._overdueFrom&&rule){
    if(!tools.postedWithinMatchWindow(rule,bank,planned._overdueFrom,planned.amount,false,true))continue;
   }else if(gap>maxGap)continue;
   const bounds=rule&&tools.matchWindow?.(rule);
   if(bounds&&(bounds.customDays||bounds.min!==null||bounds.max!==null)&&
    !reference.some(d=>tools.postedWithinMatchWindow(rule,bank,d,
     planned.amount,false,true)))continue;
   if(item.cardId){
    if(!cardDebit(bank))continue;
    const card=accounts.find(a=>String(a.id)===String(item.cardId));
    const named=issuerName(card?.name),observed=issuerName(bankText(bank));
    if(named&&observed&&named!==observed)continue;
    // An issuer-specific bank description is allowed to differ from the
    // estimated card amount. Without issuer evidence, require a unique
    // nearby due occurrence; the one-to-one check below enforces this.
   }else{
    // General recurring bills already have the mature mortgage/ACH amount
    // fallback above. In this *second* pass require a merchant identity;
    // a dollars-and-date-only guess could reuse unrelated same-size debits.
    const named=[planned.merchant,planned._forecastOriginalMerchant,
     rule?.originalMerchant,...(rule?.matchNames||[])]
     .some(name=>samePayee(bank.merchant||bank.name,name,item.creditPurchase)||
      samePayee(bankText(bank)+' '+String(bank.name||''),name,item.creditPurchase));
    // Universal posted/forecast reconciliation: verified bank cash can
    // settle ONE anticipated occurrence regardless of its source (inferred,
    // confirmed, or one-off), without depending on a stable payee descriptor.
    // A strict amount match allows early posting across the cadence window.
    // Small net CREDIT changes are also expected, but never use that relaxed
    // tolerance to erase a still-owed expense. Account/direction/date,
    // unique one-to-one assignment and owner-specific windows still apply.
    const variance=Math.abs(Number(bank.amount)-Number(planned.amount))/
      Math.max(1,Number(planned.amount)),
     unchangedAmount=variance<=.005&&gap<=6,
     changedCashCredit=bankCashDirection(bank)==='in'&&gap<=3&&variance<=.08,
     strongUnnamed=unchangedAmount||changedCashCredit;
    // Card accounts contain many incidental equal-price purchases; identity
    // is required there, while the existing cash fallback is preserved.
    if((!named&&(item.creditPurchase||!strongUnnamed))||bank.accountingKind==='card_payment')continue;
   }
   pairs.push({bank,item,gap});
  }
 }
 return pairs;
 }
 function indexMatches(pairs){
  // Index once for both the ambiguity review and final assignment. Keep the
  // original one-to-one eligibility test; never pick a winner by array order.
  const byBank=new Map(),byBill=new Map();
  for(const pair of pairs){
   const bankId=String(pair.bank.id),billId=String(pair.item.e.id);
   const bank=byBank.get(bankId)||[];bank.push(pair);byBank.set(bankId,bank);
   const bill=byBill.get(billId)||{count:0,close:0};
   bill.count++;
   if(closeAmount(pair.bank.amount,pair.item.e.amount))bill.close++;
   byBill.set(billId,bill);
  }
  const unique=pairs.filter(pair=>{
   if(byBank.get(String(pair.bank.id)).length!==1)return false;
   const bill=pair.item.e,options=byBill.get(String(bill.id));
   // A second purchase at the same merchant need not obscure a missed bill.
   // Require exactly one close amount and never break a tie between schedules.
   return options.count===1||!!bill._overdueFrom&&bill.type==='expense'&&
    closeAmount(pair.bank.amount,bill.amount)&&options.close===1;
  });
  return {byBank,unique};
 }
 // One matcher for card purchases, cash events and linked movements.
 // Card activity must be resolved before statement calculation; cash and
 // transfers run afterwards because the adapter produces autopay plans.
 const adjustedCandidates=adjust(entries),
  alreadyMatched=new Set([...usedBank,...(covered.matchedBankIds||[])].map(String)),
  cardCandidates=adjustedCandidates.filter(e=>cardIds.has(String(e.accountId))&&
   ['expense','refund'].includes(e.type)&&closeToBank(e)).map(e=>({
    e,kind:'event',direction:e.type,account:String(e.accountId),creditPurchase:true})),
  cardPairs=matchingPairs(cardCandidates,alreadyMatched,cardIds),
  cardMatches=indexMatches(cardPairs).unique,
  settledCardEvents=new Set(cardMatches.map(pair=>String(pair.item.e.id))),
  cardBillLinks=cardMatches.map(({bank,item})=>({bankId:String(bank.id),
   eventId:String(item.e.id),ruleId:String(item.e.ruleId||''),status:bank.pending?'pending':'posted'}));
 // Apply the same cutoff after matching each account type. Card estimates
 // must expire before they can increase statement debt or linked autopay.
 const skipDays=overdueSkipDays(prefs),cutoff=add(asOf,-skipDays);
 function keepUnmatched(e){
  const candidate=overdueCandidates.get(String(e.id));
  if(!candidate||!e._unpostedEstimated||e.bankObservedPending)return true;
  const autoSkipped=candidate.expectedDate<=cutoff;
  overduePayments.push({...candidate,merchant:e.merchant,amount:Number(e.amount),
   accountId:e.accountId,...(autoSkipped?{autoSkipped,skipDays,proposedDate:add(asOf,1)}:{})});
  return !autoSkipped;
 }
 const adjusted=adjustedCandidates.filter(e=>!settledCardEvents.has(String(e.id))&&
  (!cardIds.has(String(e.accountId))||keepUnmatched(e)));
 const payment=paymentEngine?.build?paymentEngine.build(snapshot,rows,adjusted,prefs,{days,effectiveDate:effective,
  bankBusinessDay:tools.bankBusinessDay}):
  {plans:[],billEvents:[],warnings:[],statements:[],suppressedExpectedIds:[]};
 const suppressed=new Set((payment.suppressedExpectedIds||[]).map(String));
 // Direction-confirmed, single-account Zelle/ACH transfers to an external
 // payee are money out/in, not paired internal transfers. Earlier versions
 // dropped every transfer-type event, including user-confirmed repeat rules.
 // Normalize only one-account cash transactions with explicit direction;
 // linked transfers are separate movement plans later in materialization.
 const finalized=adjust(adjusted.filter(e=>!suppressed.has(String(e.id)))
  .concat((payment.billEvents||[]).filter(e=>!ownerFor(e))))
  .filter(e=>e.source==='manual'||!suppressedRecurrence(prefs,e));
 let finalEvents=[];
 for(const e of finalized){
  if(e.type!=='transfer'){finalEvents.push(e);continue}
  const account=accounts.find(a=>String(a.id)===String(e.accountId));
  const cashAccount=account&&String(account.accountType||account.type||'').toLowerCase()!=='credit';
  if(cashAccount&&!e.fromAccountId&&!e.toAccountId&&['out','in'].includes(e.cashDirection)){
   finalEvents.push({...e,type:e.cashDirection==='out'?'expense':'income',
    _forecastOriginalType:e._forecastOriginalType||'transfer'});
  }else if(e.source==='user-recurring'||e.ruleId){
   warnings.push('Confirmed payment '+(e.merchant||'Transfer')+
    ' cannot post: specify money in/out on one cash account, or both accounts of a linked transfer.');
  }
 }
 // All account-to-account movements use ONE linked record.
 const movementRules=covered.plans.map(m=>({...m,date:m.anchorDate,
  fromAccountId:m.fromAccountId,toAccountId:m.toAccountId,
  recurringRuleId:m.seriesRuleId,seriesKey:tools.manualSeriesKey(m.seriesRuleId),
  baseDate:m.anchorDate}));
 const plans=[...movementRules,...(payment.plans||[]).filter(p=>
  !movementRules.some(m=>m.fromAccountId===p.fromAccountId&&
   m.toAccountId===p.toAccountId&&m.date.slice(0,7)===(p.originalDueDate||p.anchorDate).slice(0,7)))
  .map(p=>({...p,date:p.anchorDate,seriesKey:tools.seriesPlan(p),
   // Statement autopay is a monthly series, even though each generated
   // occurrence enters the ledger as a one-time linked movement.
   cadence:p.cadence||(p.origin==='card-autopay'?'monthly':
    p.frequency==='once'?null:p.frequency||null),
   baseDate:p.originalDueDate||p.anchorDate,recurringRuleId:p.seriesRuleId||null}))];
 for(const e of extras.filter(x=>x.type==='transfer'&&x.date>=asOf&&x.date<=end)){
  // An explicit one-off transfer to a credit card supersedes a provisional
  // same-cycle history estimate. It must not create two checking withdrawals.
  const provisional=plans.findIndex(p=>p.origin==='card-history-estimate'&&
   String(p.fromAccountId)===String(e.fromAccountId)&&
   String(p.toAccountId)===String(e.toAccountId)&&
   p.date.slice(0,7)===e.date.slice(0,7));
  if(provisional>=0){checks.push({id:plans[provisional].id,keptId:e.id,
   reason:'Explicit card payment replaces provisional payment estimate'});
   plans.splice(provisional,1);}
  plans.push({...e,id:'future|'+e.id,fromAccountId:e.fromAccountId,toAccountId:e.toAccountId,
   source:'manual'});
 }
 const finalPlans=[];
 for(const p of plans){
  const moved=tools.applySeries(p,p.baseDate||p.date,p.seriesKey,series);
  const edit=edits[tools.keyMovement(moved.id)];
  if(edit?.skipped)continue;
  const v=edit?{...moved,...edit}:moved;
  // A manually postponed but still-unpaid card transfer must not expire.
  if(v._unpostedEstimated&&v.date<asOf)v.date=nextPosting;
  if(v.date>=asOf&&v.date<=end){
   const date=effective(v.date,v);
   if(date>=asOf&&date<=end)finalPlans.push(date===v.date?v:{...v,date});
  }
 }
 // Reconcile every remaining future cash withdrawal with uniquely attributable
 // bank evidence. The older general bill matcher and card-specific estimates
 // run first, but neither may double-count a pending ACH whose bank amount
 // differs from a forecast. This final pass applies to events AND transfers.
 //
 // POSTED: the source balance already reflects the withdrawal, so remove its
 // forecast occurrence. PENDING: the bank may or may not reserve it in
 // available cash. If fully reserved, remove the forecast; otherwise retain
 // exactly one future entry for the bank's observed pending amount, rather
 // than the outdated estimate. Neither case rewrites a source transaction.
 const paymentReconciliations=[];
 const priorBankMatches=new Set([
  ...[...usedBank,...(covered.matchedBankIds||[])].map(bankId=>({bankId})),
  ...pendingPaymentMatches,...(payment.pendingPaymentMatches||[]),
  ...(payment.statements||[]).flatMap(s=>s.actualPayments||[])
 ].map(m=>String(m.bankId||m.id||'')));
 // Every settled cash movement (in OR out) must be reconciled once against
 // the bank balance. Early payroll and refunds need the same protection as
 // debits; a pending deposit is NOT proof of money in the current balance.
 const candidatesForReconcile=[
  ...finalEvents.filter(e=>['expense','income','refund'].includes(e.type)&&
   cashIds.has(String(e.accountId))&&closeToBank(e)).map(e=>({e,kind:'event',
   direction:e.type,account:String(e.accountId),cardId:null})),
  ...finalPlans.filter(closeToBank).map(e=>({e,kind:'movement',direction:'expense',
   account:String(e.fromAccountId),
   cardId:accounts.find(a=>String(a.id)===String(e.toAccountId)&&
    String(a.accountType||a.type).toLowerCase()==='credit')?.id||null}))
 ];
 // Confirmed recurring rules already received their own posted-bank evidence
 // above. A later generic fallback must not reuse that bank debit to clear a
 // second independent same-payee schedule (house / garden, multiple loans).
 // The available bank balance can ALREADY contain a pending ACH credit
 // even when the posted/current balance and Plaid's transaction record do not.
 // For example, Wednesday payroll can be spendable on Wednesday while still
 // pending on Friday. Re-adding it to the available-based forecast would count
 // the SAME CASH twice. Verify the account-level pending net from immutable
 // bank-reported current/available balances before crediting pending income.
 //
 // Also account for reserved pending withdrawals in that net, so a credited
 // deposit and a reserved debit do not each get subtracted/added twice.
 // If only some pending items are reflected, or an unrelated bank hold
 // prevents exact reconciliation, do NOT guess which credit has settled.
 const pendingCashByAccount=new Map();
 for(const t of rows){
  if(!t?.pending||!valid(t.date)||t.date>asOf||!(Number(t.amount)>0)||
   t.pairedTransactionId)continue;
  const aid=String(tools.accountRef(t.accountId||t.account,accounts)),
   dir=bankCashDirection(t);
  if(!cashIds.has(aid)||!['in','out'].includes(dir))continue;
  const totals=pendingCashByAccount.get(aid)||{credits:0,debits:0};
  totals[dir==='in'?'credits':'debits']+=cents(t.amount);
  pendingCashByAccount.set(aid,totals);
 }
 const pendingCreditsAvailable=new Set(),heldAccounts=new Set();
 for(const account of accounts){
  const aid=String(account.id),totals=pendingCashByAccount.get(aid);
  if(!totals||!cashIds.has(aid)||account.current==null||
   account.available==null||!Number.isFinite(Number(account.current))||
   !Number.isFinite(Number(account.available)))continue;
  const delta=cents(Number(account.available)-Number(account.current)),
   credits=totals.credits,debits=totals.debits,
   near=(a,b)=>Math.abs(a-b)<=2,
   netReconciled=credits>0&&near(delta,credits-debits),
   creditOnly=credits>0&&near(delta,credits);
  if(netReconciled||creditOnly)pendingCreditsAvailable.add(aid);
  if(debits>0&&(netReconciled||-delta+1>=debits))
   heldAccounts.add(aid);
 }
 const pairs=matchingPairs(candidatesForReconcile,priorBankMatches,cashIds);
 // If a settled deposit could belong to two confirmed streams, retain both
 // until the owner chooses the correct rule. Reuse the existing Review action
 // rather than hide an unexplained duplicate income prediction.
 const fallbackPostedReview=[],{byBank:pairsByBank,unique:cashMatches}=indexMatches(pairs);
 for(const [bankId,matches] of pairsByBank){
  const candidateBank=matches[0].bank;
  if(matches.length<2||candidateBank.pending&&
   !pendingCreditsAvailable.has(String(tools.accountRef(
    candidateBank.accountId||candidateBank.account,accounts)))||
   (covered.review||[]).some(r=>String(r.bankId)===bankId))continue;
  const ruleIds=matches.map(x=>String(x.item.e.ruleId||x.item.e.recurringRuleId||''));
  if(matches.some(x=>x.item.kind!=='event')||ruleIds.some(id=>!id)||
   new Set(ruleIds).size!==matches.length){
   warnings.push('A posted transaction may match multiple future predictions. Confirm the correct occurrence before relying on the forecast.');
   continue;
  }
  const bank=matches[0].bank;
  fallbackPostedReview.push({bankId,merchant:String(bank.merchant||bank.name||'Bank transaction'),
   amount:Number(bank.amount),date:bank.date,
   accountId:String(tools.accountRef(bank.accountId||bank.account,accounts)),
   candidates:matches.map((match,i)=>{
    const rule=rules.find(r=>String(r.id)===ruleIds[i]);
    return {ruleId:ruleIds[i],date:match.item.e._seriesDate||match.item.e.date,
     amount:Number(match.item.e.amount),label:String(rule?.scheduleLabel||
      rule?.merchant||match.item.e.merchant||'Predicted transaction')};
   })});
 }

 const usedPredicted=new Set(),usedActual=new Set();
 for(const pair of cashMatches){
  const id=String(pair.item.e.id),bankId=String(pair.bank.id);
  if(usedPredicted.has(id)||usedActual.has(bankId))continue;
  usedPredicted.add(id);usedActual.add(bankId);
  const pending=Boolean(pair.bank.pending),
   held=pending&&bankCashDirection(pair.bank)==='out'&&
    heldAccounts.has(pair.item.account),
   credited=pending&&bankCashDirection(pair.bank)==='in'&&
    pendingCreditsAvailable.has(pair.item.account);
  const actualAmount=money(pair.bank.amount),planned=pair.item.e;
  const record={id,bankId,accountId:pair.item.account,
   ...(pair.item.kind==='event'&&planned.ruleId?{ruleId:String(planned.ruleId)}:{}),
   ...(pair.item.cardId?{cardId:pair.item.cardId}:{}),
   // Public exports may include only these separately whitelisted facts;
   // original bank and forecast identifiers remain private to the backend.
   date:pair.bank.date,
   expectedDate:planned.originalDueDate||planned._seriesDate||
    planned.anchorDate||planned.baseDate||planned.date,
   merchant:String(planned.merchant||'Scheduled payment'),
   amount:actualAmount,
   status:pending?'pending':'posted',
   reservedInAvailable:Boolean(held),includedInAvailable:Boolean(credited),
   actualAmount,forecastAmount:money(planned.amount),
   difference:money(actualAmount-Number(planned.amount))};
  paymentReconciliations.push(record);
  const list=pair.item.kind==='event'?finalEvents:finalPlans,
   index=list.findIndex(x=>String(x.id)===id);
  if(index<0)continue;
  if(!pending||held||credited)list.splice(index,1);
  else if(pair.item.kind==='movement')list[index]={...list[index],
   id:'observed-pending|'+bankId,date:asOf,amount:actualAmount,
   recurringRuleId:null,bankObservedPending:true,
   _bankPendingId:bankId,_pendingEstimated:true};
  else if(bankCashDirection(pair.bank)==='out'){
   list.splice(index,1);
   pendingDebitAdjustments.push({bankId,accountId:pair.item.account,
    amount:actualAmount,merchant:String(pair.bank.merchant||planned.merchant)});
  }else list[index]={id:'observed-pending|'+bankId,kind:'event',
   accountId:pair.item.account,date:asOf,amount:actualAmount,
   type:planned.type,merchant:String(pair.bank.merchant||planned.merchant),
   source:'bank-observed',bankObservedPending:true,
   _bankPendingId:bankId};
  // A pending ACH isn't a posted card payment. Keep that distinction in
  // the statement summary even if its cash has been reserved by the bank.
  if(pair.item.cardId){
   const statement=(payment.statements||[]).find(s=>
    // Match the exact planned cycle, not its delayed provisional posting
    // date. A stale plan can be rolled forward by weeks after it was due.
    String(s.id)===id&&
    String(s.cardId)===String(pair.item.cardId)&&
    String(s.fromAccountId)===String(pair.item.account));
   if(statement){
    // This is one bank-observed payment whether pending or posted. A pending
    // item is received for this statement, but is never labeled posted.
    statement.alreadyPaid=true;
    statement.paymentStatus=pending?'pending':'posted';
    statement.actualPaymentDate=pair.bank.date;
    statement.actualPaymentAmount=actualAmount;
    if(pending){statement.pendingReserved=Boolean(held);
     statement.pendingPaymentAmount=actualAmount;}
    else{
     statement.actualPayments=[...(statement.actualPayments||[]),
      {id:bankId,date:pair.bank.date,amount:actualAmount,checkingOnly:true}];
     statement.lastPostedPayment={id:bankId,date:pair.bank.date,amount:actualAmount};
    }
   }
   const detail=(payment.paymentDetails||[]).find(d=>String(d.id)===id);
   if(detail){
    detail.pendingPaymentAmount=pending?actualAmount:null;
    detail.bankMatched=true;
    if(pending&&!held)detail.amount=actualAmount;
   }
  }
  // A uniquely matched pending debit already has one correct cash reserve.
  // This is routine bank settlement, not an actionable forecast exception:
  // retain pending status in paymentReconciliations, not the red Review banner.
  if(!pending&&pair.item.direction==='expense'&&
   Math.abs(actualAmount-Number(planned.amount))>.01)
   warnings.push('A posted bank withdrawal matches '+String(planned.merchant||'a planned payment')+
    ' but differs from the estimate. Review the amount, not a second withdrawal.');
 }
 // The same surviving unmatched occurrence drives Review and Budget.
 // Do not create or maintain a second matching/skip registry: posted and
 // pending reconciliation above has already removed/replaced covered rows.
 // Only estimated rolled withdrawals can expire; bank-observed reserves and
 // linked movements remain untouched. Keep the original occurrence key.
 finalEvents=finalEvents.filter(e=>!cashIds.has(String(e.accountId))||keepUnmatched(e));
 // Reuse the existing missed-payment review and skip/ignore controls for
 // card transfers while retaining each original statement's due date.
 for(const p of finalPlans)if(p._unpostedEstimated&&valid(p._overdueFrom)){
  overduePayments.push({key:tools.keyMovement(p.id),id:p.id,kind:'movement',
   ruleId:null,accountId:p.fromAccountId,toAccountId:p.toAccountId,
   merchant:p.merchant,amount:Number(p.amount),expectedDate:p._overdueFrom,
   proposedDate:p.date,dueDate:p.date});
 }
 // If bank AVAILABLE does not yet include the observed pending debit,
 // reserve the precise bank amount today. It is bank activity, not a second
 // expected bill, and Budget filters this cash-only forecast adjustment.
 for(const row of pendingDebitAdjustments)
  finalEvents.push({id:'observed-pending|'+row.bankId,kind:'event',
   accountId:row.accountId,date:asOf,amount:row.amount,type:'expense',
   merchant:row.merchant,source:'bank-observed',bankObservedPending:true});
 const bySignature=new Map();
 const ledger=[];
 for(const e of finalEvents){
  const key=String(e.accountId)+'|'+e.date+'|'+norm(e.merchant)+'|'+e.type;
  // Independent user schedules (and intentional one-offs) may share the
  // merchant, date, account and even amount. Dedupe by durable IDs, not payee.
  // The earlier explicit-versus-inferred cleanup still applies above.
  if(bySignature.has(key)&&bySignature.get(key).source!==e.source)
   warnings.push('Same-day entries for '+e.merchant+' are included separately');
  bySignature.set(key,e);
  ledger.push({...e,kind:'event'});
 }
 for(const p of finalPlans){
  if(!accounts.some(a=>String(a.id)===String(p.fromAccountId))||
   !accounts.some(a=>String(a.id)===String(p.toAccountId))||
   p.fromAccountId===p.toAccountId||!(Number(p.amount)>0)){
   warnings.push('Transfer '+(p.merchant||p.id)+' has invalid linked accounts');continue;
  }
  if(ledger.some(e=>e.kind==='movement'&&e.fromAccountId===p.fromAccountId&&
   e.toAccountId===p.toAccountId&&Math.abs(diff(e.date,p.date))<=3&&
   Math.abs(cents(e.amount)-cents(p.amount))<=1&&
   // Two distinct unpaid card billing cycles can share a rolled date.
   !(e.originalDueDate&&p.originalDueDate&&e.originalDueDate!==p.originalDueDate)&&
   // Two separately confirmed linked obligations must never collapse.
   !(e.recurringRuleId&&p.recurringRuleId&&e.recurringRuleId!==p.recurringRuleId))){
   checks.push({id:p.id,reason:'Already represented as a linked account movement'});continue;
  }
  ledger.push({...p,kind:'movement'});
 }
 ledger.sort((a,b)=>a.date.localeCompare(b.date)||String(a.id).localeCompare(String(b.id)));
 const projection=project(snapshot,ledger,days);
 const integrity=auditProjection(projection,ledger);
 projection.diagnostics.balanceMismatches=integrity.errors;
 if(!integrity.ok)throw Error('Forecast integrity check failed; inconsistent daily balances were not displayed');
 // These are active, unsaved historical forecasts, not persisted future rows.
 // One representative per independent stream, including alternating payroll.
 const legacySeries=[...new Map(ledger.filter(e=>e.source==='historical'&&e._seriesKey)
  .map(e=>[e._seriesKey,e])).values()].map(e=>({
  seriesKey:e._seriesKey,accountId:e.accountId,type:e.type,
  merchant:e._forecastOriginalMerchant||e.merchant,
  amount:e._forecastOriginalAmount||e.amount,date:e.date,
  cadence:e.cadence,historicalIds:e.historicalIds||[]
 }));
 return {ledger,projection,rows,events:ledger.filter(e=>e.kind==='event'),
  recurrenceMigration:{approvedOnly,legacySeries},
  payments:{...payment,warnings:[...(payment.warnings||[]),...warnings]},
  forecast:{suppressedDuplicates:checks},routines:{events:[],review:[],warnings:[],
   counts:{confirmed:ownerEntries.length,suggested:detected.automatic.length,excluded:0}},
  missingMortgages:[],historyCandidates:detected.review,
  automaticRecurrence:{events:detected.automatic,review:[]},
  duplicateChecks:checks,duplicateConflicts:detected.conflicts,
  postedMatchReview:[...(covered.review||[]),...fallbackPostedReview],
  // Canonical one-to-one matches let Budget count a bank-coded outside
  // transfer as the same confirmed expense, without inventing bank facts.
  budgetBillMatches:[...(covered.matchedBillLinks||[]),...directBillMatches,...cardBillLinks,
   ...pendingPaymentMatches.filter(m=>m.ruleId).map(m=>({
    bankId:String(m.bankId),ruleId:String(m.ruleId),eventId:String(m.id),status:'pending'})),
   ...paymentReconciliations.filter(m=>m.ruleId&&!m.cardId).map(m=>({
    bankId:String(m.bankId),ruleId:String(m.ruleId),eventId:String(m.id),
    status:m.status}))],
  pendingPaymentMatches:pendingPaymentMatches.concat(payment.pendingPaymentMatches||[],
   paymentReconciliations.filter(m=>m.status==='pending'&&m.reservedInAvailable)),
  paymentReconciliations,overduePayments};
}
/* Fail-closed arithmetic audit: every day uses only its canonical ledger event legs. */
function auditProjection(projection,ledger){
 const errors=[],round=n=>Math.round((Number(n)+Number.EPSILON)*100)/100;
 const finite=n=>typeof n==='number'&&Number.isFinite(n);
 const equal=(a,b)=>finite(a)&&finite(b)&&Math.abs(round(a-b))<=.001;
 const fail=(reason,accountId,date)=>errors.push({reason,...(accountId===undefined?{}:{accountId}),...(date===undefined?{}:{date})});
 const days=projection?.series;
 if(!Array.isArray(days)||!Number.isInteger(projection?.days)||projection.days<0||
    days.length!==projection.days+1||!Array.isArray(projection.accounts)||!projection.household){
  fail('Forecast projection is incomplete');
  return {ok:false,errors,daysChecked:Array.isArray(days)?days.length:0};
 }
 const totals=Array.from({length:days.length},(_,i)=>({date:add(projection.asOf,i),cash:0,debt:0})),groups=new Map();
 // Verify the same financial legs appear in each projection representation.
 // Identity is account/date/id/kind, not merchant or amount: independent
 // schedules with matching amounts remain separate.
 const legKey=e=>JSON.stringify([String(e.id),String(e.accountId),e.date,e.kind,e.amount]);
 const identity=e=>JSON.stringify([String(e.id),String(e.accountId),e.date,e.kind]);
 const count=(map,key)=>map.set(key,(map.get(key)||0)+1);
 const same=(a,b)=>a.size===b.size&&[...a].every(([key,n])=>b.get(key)===n);
 const flat=new Map(),daily=new Map(),accountLegs=new Map(),householdLegs=new Map(),ids=new Set();
 const accounts=new Set(),validAccounts=new Map();
 let openingCash=0,openingDebt=0,earned=0,spent=0;
 if(!Array.isArray(projection.events))fail('Forecast event list missing');
 else for(const e of projection.events){
  if(!e||typeof e!=='object'){fail('Invalid forecast event list entry');continue;}
  const key=identity(e);
  if(ids.has(key))fail('Duplicate projected event identity',e.accountId,e.date);
  ids.add(key);count(flat,legKey(e));
 }
 for(const a of projection.accounts){
  if(accounts.has(a.id))fail('Duplicate account in projection',a.id);
  accounts.add(a.id);
  if(!a.valid)continue;
  let current=a.openingCurrent,available=a.openingAvailable;
  if(!finite(current)||(available!==null&&!finite(available))||
     !Array.isArray(a.series)||a.series.length!==days.length){
   fail('Account projection is incomplete',a.id);continue;
  }
  validAccounts.set(String(a.id),a);
  if(a.type==='credit')openingDebt+=current;else openingCash+=current;
  if(!Array.isArray(a.events))fail('Account event list missing',a.id);
  else for(const e of a.events){
   if(!e||e.accountId!==a.id){fail('Invalid account event list entry',a.id);continue;}
   count(accountLegs,legKey(e));
  }
  for(let i=0;i<a.series.length;i++){
   const point=a.series[i];
   if(!point||point.date!==totals[i].date||!Array.isArray(point.events)){
    fail('Account projection date or events missing',a.id,days[i]?.date);continue;
   }
   let delta=0,income=0,outflow=0,purchases=0;
   for(const e of point.events){
    if(!e||!finite(e.amount)||e.amount<0||e.accountId!==a.id||e.date!==point.date||
       !['card_purchase','card_refund','expense','income','refund','transfer_out','transfer_in'].includes(e.kind)){
     fail('Invalid projected event leg',a.id,point.date);continue;
    }
    if(e.kind==='transfer_out'||e.kind==='transfer_in'){
     if(e.transferGroupId==null){fail('Transfer leg lacks a group',a.id,point.date);}
     else {const legs=groups.get(e.transferGroupId)||[];legs.push(e);groups.set(e.transferGroupId,legs);}
    }
    const sign=a.type==='credit'?
     (['card_purchase','transfer_out'].includes(e.kind)?1:-1):
     (['income','refund','transfer_in'].includes(e.kind)?1:-1);
    delta=round(delta+sign*e.amount);
    count(daily,legKey(e));
    if(sign<0)outflow+=e.amount;
    else if(a.type==='credit')purchases+=e.amount;
    else income+=e.amount;
    if(e.kind==='expense'||e.kind==='card_purchase')spent+=e.amount;
    if(e.kind==='refund'||e.kind==='card_refund')spent-=e.amount;
    if(e.kind==='income')earned+=e.amount;
   }
   current=round(current+delta);
   if(available!==null)available=round(available+delta);
   const expected=a.type==='credit'?current:available??current;
   if(!equal(point.balance,expected)||!equal(point.currentBalance,current))
    fail('Daily account balance does not reconcile',a.id,point.date);
   if(!equal(point.income,round(income))||!equal(point.outflow,round(outflow))||
      !equal(point.purchases,round(purchases)))
    fail('Daily account subtotals do not reconcile',a.id,point.date);
   totals[i][a.type==='credit'?'debt':'cash']+=current;
  }
  if(!equal(a.closing,current)||(a.type==='cash'&&
     (available===null?a.closingAvailable!==null:!equal(a.closingAvailable,available))))
   fail('Closing account balance does not reconcile',a.id);
 }
 for(const legs of groups.values()){
  const out=legs.find(e=>e.kind==='transfer_out'),incoming=legs.find(e=>e.kind==='transfer_in');
  if(legs.length!==2||!out||!incoming||out.accountId===incoming.accountId||
     out.date!==incoming.date||!equal(out.amount,incoming.amount))
   fail('Transfer legs do not reconcile');
 }
 for(let i=0;i<days.length;i++){
  const point=days[i],{cash,debt}=totals[i];
  if(!Array.isArray(point?.movements))fail('Household daily event list missing',undefined,point?.date);
  else for(const e of point.movements){
   if(!e||e.date!==point.date){fail('Invalid household daily event',undefined,point.date);continue;}
   count(householdLegs,legKey(e));
  }
  if(!point||point.date!==totals[i].date||!equal(point.cash,round(cash))||
     !equal(point.debt,round(debt))||!equal(point.net,round(cash-debt)))
   fail('Daily household balance does not reconcile',undefined,point?.date);
 }
 if(!same(flat,daily)||!same(flat,accountLegs)||!same(flat,householdLegs))
  fail('Forecast event representations do not reconcile');
 // The canonical input is independent of the derived lists above. Check
 // eligible entries against their projected legs, even when a missing
 // entry would otherwise leave every displayed total internally balanced.
 // Preserve the existing diagnostics policy for unsupported/unavailable
 // input and the existing atomic-transfer failure rule below.
 if(Array.isArray(ledger)){
  const expected=new Map(),end=add(projection.asOf,projection.days);
  for(const e of ledger){
   if(!valid(e.date)||e.date<projection.asOf||e.date>end||!(Number(e.amount)>0))continue;
   const put=(aid,kind)=>count(expected,legKey({
    id:e.id,accountId:String(aid),date:e.date,kind,amount:cents(e.amount)/100}));
   if(e.kind==='movement'){
    const f=validAccounts.get(String(e.fromAccountId)),t=validAccounts.get(String(e.toAccountId));
    if(f&&t&&f.id!==t.id){put(f.id,'transfer_out');put(t.id,'transfer_in');}
   }else{
    const a=validAccounts.get(String(e.accountId));
    if(!a)continue;
    const kind=e.type==='expense'?(a.type==='credit'?'card_purchase':'expense'):
     e.type==='income'?'income':e.type==='refund'?(a.type==='credit'?'card_refund':'refund'):null;
    if(kind)put(a.id,kind);
   }
  }
  if(!same(expected,flat))fail('Canonical future ledger does not reconcile with projected event legs');
 }
 const h=projection.household,last=days.at(-1);
 const openingNet=round(openingCash-openingDebt);
 if(!equal(h.openingCash,round(openingCash))||!equal(h.openingDebt,round(openingDebt))||
    !equal(h.openingNet,openingNet)||!equal(h.expectedSpending,round(spent))||
    !equal(h.expectedIncome,round(earned))||!equal(h.explainedChange,round(earned-spent))||
    (last&&!equal(h.forecastChange,round(last.net-openingNet))))
  fail('Household forecast subtotals do not reconcile');
 if(!last||!equal(h.closingCash,last.cash)||!equal(h.closingDebt,last.debt)||
    !equal(h.closingNet,last.net)||!equal(h.conservationDifference,0))
  fail('Household money movement fails conservation check');
 // An excluded transfer with an unavailable balance may represent a known
 // outgoing payment. Preserve fail-closed behavior instead of overstating cash.
 if((projection.diagnostics?.unmatchedTransfers||[]).some(x=>x.reason==='Transfer account balance unavailable'))
  fail('Forecast transfer cannot be calculated without both account balances');
 return {ok:errors.length===0,errors,daysChecked:days.length};
}
function project(snapshot,ledger,days=90){
 const asOf=snapshot.asOf,end=horizon(asOf,days),accounts=[],byId=new Map(),
  diagnostics={unassigned:[],unmatchedTransfers:[],unverifiedAccounts:[],
   suppressedDuplicates:[],pairedMovements:[],staleSnapshots:[],missingTimestamps:[],
   ambiguousMovements:[],duplicateEvents:[],statementWarnings:[],statementChecks:[]};
 const round=n=>cents(n)/100,live=snapshot.connected||snapshot.mode==='plaid'||snapshot.mode==='connected';
 for(const a of snapshot.accounts||[]){
  const id=String(a.id),credit=String(a.accountType||a.type||'').toLowerCase()==='credit',
   current=a.current==null?null:Number(a.current),avail=a.available==null?null:Number(a.available),
   validBalance=Number.isFinite(current),type=credit?'credit':'cash',
   observation=String(a.balanceAsOf||''),
   // The server records observations as UTC instants, but the forecast's
   // asOf date is the browser's local calendar day.
   observationDate=observation.includes('T')&&Number.isFinite(Date.parse(observation))?
    (()=>{const parts=new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',
     year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(observation));
     const part=type=>parts.find(p=>p.type===type)?.value||'';
     return part('year')+'-'+part('month')+'-'+part('day')})():observation.slice(0,10),
   age=valid(observationDate)?diff(asOf,observationDate):null,
   status=!validBalance?'unavailable':a.simulated||snapshot.mode==='demo'?'simulated':
    !live?'unverified':age===null?'unknown-age':age>2?'stale':age<0?'future-dated':'fresh',
   x={id,name:a.name||id,type,valid:validBalance,balanceStatus:status,
    opening:validBalance?current:null,openingCurrent:validBalance?current:null,
    openingAvailable:!credit&&Number.isFinite(avail)?avail:null,
    closing:null,closingAvailable:null,series:[],events:[],minimum:null,lowestDate:null,
    source:a,_current:current,_available:Number.isFinite(avail)?avail:null};
  if(status==='stale')diagnostics.staleSnapshots.push({accountId:id});
  if(status==='unknown-age')diagnostics.missingTimestamps.push({accountId:id});
  accounts.push(x);byId.set(id,x);
 }
 const scheduled=new Map(),posted=[],plans=[];
 const put=(entry,aid,kind,group=null)=>{
  const account=byId.get(String(aid));
  if(!account||!account.valid){diagnostics.unassigned.push({id:entry.id,accountId:aid});return;}
  const x={id:entry.id,accountId:String(aid),date:entry.date,amount:round(entry.amount),
   merchant:entry.merchant||'Future payment',type:entry.type||'transfer',kind,
   category:entry.category||null,
   sourceAccountId:entry._forecastOriginalAccountId||entry.accountId||entry.fromAccountId||null,
   sourceMerchant:entry._forecastOriginalMerchant||entry.merchant||null,
   sourceType:entry._forecastOriginalType||entry.type||null,
   transferGroupId:group,predictionKey:group?null:'event|'+encodeURIComponent(String(entry.id))+'|'+encodeURIComponent(String(aid)),
   seriesKey:entry._seriesKey||entry.seriesKey||null,baseDate:entry._seriesDate||entry.baseDate||entry.date,
   amountEstimate:entry.amountEstimate||null,
   bankObservedPending:Boolean(entry.bankObservedPending),
   cadence:entry.cadence||null,recurringRuleId:entry.ruleId||entry.recurringRuleId||null,
   fromAccountId:entry.fromAccountId||null,toAccountId:entry.toAccountId||null};
  if(!scheduled.has(x.date))scheduled.set(x.date,[]);scheduled.get(x.date).push(x);
  posted.push(x);
 };
 for(const e of ledger||[]){
  if(!valid(e.date)||e.date<asOf||e.date>end||!(Number(e.amount)>0))continue;
  if(e.kind==='movement'){
   const f=byId.get(String(e.fromAccountId)),t=byId.get(String(e.toAccountId));
   if(!f||!t||f.id===t.id){diagnostics.unmatchedTransfers.push({id:e.id});continue;}
   // A transfer is atomic. Never project only one leg or present an unpaid
   // obligation as free cash when the other account has no usable balance.
   if(!f.valid||!t.valid){
    diagnostics.unmatchedTransfers.push({id:e.id,reason:'Transfer account balance unavailable'});
    if(!f.valid)diagnostics.unassigned.push({id:e.id,accountId:f.id});
    if(!t.valid)diagnostics.unassigned.push({id:e.id,accountId:t.id});
    continue;
   }
   put(e,f.id,'transfer_out',e.id);put(e,t.id,'transfer_in',e.id);
   const p={...e,kind:t.type==='credit'||f.type==='credit'?'card_payment':'internal_transfer'};
   plans.push(p);diagnostics.pairedMovements.push(p);
  }else{
   const a=byId.get(String(e.accountId));
   if(!a){diagnostics.unassigned.push({id:e.id});continue;}
   const kind=e.type==='expense'?(a.type==='credit'?'card_purchase':'expense'):
    e.type==='income'?'income':e.type==='refund'?(a.type==='credit'?'card_refund':'refund'):null;
   if(!kind){diagnostics.unassigned.push({id:e.id,reason:'Unsupported future transaction type'});continue;}
   put(e,a.id,kind);
  }
 }
 const series=[],openingCash=round(accounts.filter(a=>a.valid&&a.type==='cash').reduce((v,a)=>v+a.opening,0)),
  openingDebt=round(accounts.filter(a=>a.valid&&a.type==='credit').reduce((v,a)=>v+a.opening,0));
 let earned=0,spent=0;
 for(let n=0;n<=days;n++){
  const day=add(asOf,n),rows=scheduled.get(day)||[];
  let cash=0,debt=0;
  for(const a of accounts){
   const mine=rows.filter(e=>e.accountId===a.id);
   let income=0,outflow=0,purchases=0;
   if(a.valid)for(const t of mine){
    const amount=round(t.amount);
    let signed;
    if(a.type==='credit'){
     signed=['card_purchase','transfer_out'].includes(t.kind)?amount:-amount;
     if(signed>0)purchases+=signed;else outflow-=signed;
    }else{
     signed=['income','refund','transfer_in'].includes(t.kind)?amount:-amount;
     if(signed>0)income+=signed;else outflow-=signed;
    }
    a._current=round(a._current+signed);
    if(a._available!==null)a._available=round(a._available+signed);
    if(t.kind==='expense'||t.kind==='card_purchase')spent+=amount;
    if(t.kind==='refund'||t.kind==='card_refund')spent-=amount;
    if(t.kind==='income')earned+=amount;
   }
   if(a.valid){
    const balance=a.type==='credit'?a._current:(a._available??a._current);
    if(a.minimum===null||balance<a.minimum){a.minimum=balance;a.lowestDate=day;}
    a.series.push({date:day,balance,currentBalance:a._current,
     income:round(income),outflow:round(outflow),purchases:round(purchases),events:mine});
    a.events.push(...mine);
    if(a.type==='credit')debt+=a._current;else cash+=a._current;
   }
  }
  series.push({date:day,cash:round(cash),debt:round(debt),net:round(cash-debt),movements:rows});
 }
 for(const a of accounts){a.closing=a.valid?round(a._current):null;
  a.closingAvailable=a.valid&&a.type==='cash'?a._available:null;
  delete a._current;delete a._available;}
 const endRow=series.at(-1)||{},net0=round(openingCash-openingDebt);
 return {asOf,through:end,days,accounts,events:posted,plans,series,
  diagnostics,household:{openingCash,closingCash:endRow.cash,openingDebt,closingDebt:endRow.debt,
   openingNet:net0,closingNet:endRow.net,expectedSpending:round(spent),expectedIncome:round(earned),
   forecastChange:round(endRow.net-net0),explainedChange:round(earned-spent),
   conservationDifference:round(endRow.net-net0-(earned-spent)),
   complete:diagnostics.unassigned.length===0&&diagnostics.unmatchedTransfers.length===0}};
}
// Backtesting uses the SAME historical prediction engine as the live plan.
// It never applies today's saved overrides to earlier months.
function backtest(records,accounts,asOf,account,months=6){
 const target=String(account),input=(records||[]).filter(r=>!r.pending&&valid(r.date)&&r.date<=asOf),
  accountRows=input.filter(r=>accountId(r,accounts)===target),
  totals={predicted:0,eligible:0,matched:0,changed:0,missed:0,extra:0,duplicates:0,drift:0},
  issues=[],windows=[],endMonth=month(asOf,-1);
 let excludedWindows=0,cardSettlements=0;
 for(let offset=Math.max(1,months)-1;offset>=0;offset--){
  const current=month(endMonth,-offset),cutoff=monthDate(current,0,1);
  const prior=add(cutoff,-1),end=monthDate(current,1,1),endDate=add(end,-1),
   training=accountRows.filter(r=>r.date<=prior),
   actual=accountRows.filter(r=>r.date>=cutoff&&r.date<=endDate),
   historyMonths=new Set(training.map(r=>r.date.slice(0,7)));
  if(historyMonths.size<2||!actual.length){excludedWindows++;continue;}
  const detected=analyze(training,accounts,prior,{},diff(endDate,prior)),
   candidates=detected.automatic.filter(e=>e.accountId===target),
   eligibleNames=new Set([...detected.review,...candidates].map(e=>
    signature(e.accountId,e.type||e.kind,e.merchant)));
  const eligible=actual.filter(r=>
   ['income','expense'].includes(direction(r))&&
   eligibleNames.has(signature(target,direction(r),r.merchant)));
  const used=new Set();let matched=0,changed=0,missed=0,drift=0;
  for(const row of eligible){
   const compare=candidates.map((e,j)=>({e,j,days:Math.abs(diff(e.date,row.date)),
    dollars:Math.abs(cents(e.amount)-cents(row.amount))}))
    .filter(x=>!used.has(x.j)&&norm(x.e.merchant)===norm(row.merchant)&&
     x.e.type===direction(row)&&x.days<=5)
    .sort((a,b)=>a.days-b.days||a.dollars-b.dollars);
   if(!compare.length){missed++;issues.push({kind:'missed',merchant:row.merchant,
     date:row.date,actual:row.amount});continue;}
   const best=compare.find(x=>x.dollars<=1)||compare[0];used.add(best.j);
   if(best.dollars<=1){matched++;if(best.days>2)drift++;}
   else {changed++;issues.push({kind:'amount changed',merchant:row.merchant,
    date:row.date,actual:row.amount,expected:best.e.amount});}
  }
  let extra=0,duplicates=0;
  for(let i=0;i<candidates.length;i++)if(!used.has(i)){
   const pred=candidates[i],duplicate=candidates.some((other,j)=>j!==i&&
    norm(other.merchant)===norm(pred.merchant)&&other.date===pred.date&&
    Math.abs(cents(other.amount)-cents(pred.amount))<=1);
   if(duplicate)duplicates++;else extra++;
   issues.push({kind:duplicate?'duplicate':'unmatched forecast',merchant:pred.merchant,
    date:pred.date,expected:pred.amount});
  }
  totals.predicted+=candidates.length;totals.eligible+=eligible.length;
  totals.matched+=matched;totals.changed+=changed;totals.missed+=missed;
  totals.extra+=extra;totals.duplicates+=duplicates;totals.drift+=drift;
  cardSettlements+=actual.filter(r=>r.type==='transfer'&&
   /card payment|payment to visa|payment thank you/i.test(r.merchant||'')).length;
  windows.push({month:current,predicted:candidates.length,eligible:eligible.length,
   matched,changed,missed,extra,duplicates});
 }
 const status=windows.length&&(totals.predicted||totals.eligible)?'evaluated':'insufficient-history';
 return {status,accountId:target,periods:windows.map(w=>w.month),windows,excludedWindows,
  totals,matchRate:totals.predicted?Math.round(totals.matched/totals.predicted*100):null,
  coverageRate:totals.eligible?Math.round(totals.matched/totals.eligible*100):null,
  issues:issues.slice(0,12),issueCount:issues.length,cardSettlements};
}
const api={analyze,materialize,project,auditProjection,backtest,accountId,cadence,validOverdueSkipDays,overdueSkipDays};
root.HouseholdFutureLedger=api;
if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof window!=='undefined'?window:globalThis);

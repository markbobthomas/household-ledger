'use strict';
const assert=require('node:assert/strict');
global.document={addEventListener(){}};
require('../planner-summary.js');
const tool=global.HouseholdPlannerSummary;
const iso=(offset)=>{const d=new Date('2026-10-21T12:00:00Z');d.setUTCDate(d.getUTCDate()+offset);return d.toISOString().slice(0,10)};
const series=Array.from({length:1096},(_,i)=>({
 date:iso(i),balance:5000+(i*20)-(i>=120?2000:0)-(i>=300?1500:0),
 events:i===120?[{merchant:'Property tax',amount:2000}]:[]
}));
const derived={balanceStatus:'fresh',type:'cash',events:[
 {date:iso(120),amount:2000,merchant:'Property tax'},
 {date:iso(300),amount:1500,merchant:'Insurance'}],series};
const snapshot={asOf:iso(0),accounts:[{id:'checking',name:'Checking',type:'depository'}]};
const opts={snapshot,chosen:snapshot.accounts[0],derived,bundle:{historyCandidates:[],
 missingMortgages:[],duplicateConflicts:[],payments:{warnings:[]},
 routines:{warnings:[]},projection:{diagnostics:{unassigned:[],unmatchedTransfers:[]}}},
 prefs:{cashCushion:500},accounts:snapshot.accounts,fresh:true,ready:()=>true};
for(const days of [1095]){
 const html=tool.render({...opts,days});
 assert.doesNotMatch(html,/Long-term outlook|3-year low/,
  'Calendar omits distant metrics; the separate Balance Trend remains available');
 assert.doesNotMatch(html,/calendar-balance-explainer/,
  'Redundant explanation does not consume space above calendar');
 assert.doesNotMatch(html,/data-summary-days|Major payments|Payment checklist/);
 assert.doesNotMatch(html,/data-summary-low-date/,
  'No distant balance disclosure between monthly metrics and the date grid');
 assert.doesNotMatch(html,/data-summary-plot|summary-extras/,
  'Calendar no longer embeds the Balance Trend chart or disclosure');
 assert.match(html,/data-calendar-stage/);
 assert.match(html,/data-summary-month-low/);
 assert.match(html,/data-summary-month-low-value/);
 assert.match(html,/data-calendar-month-low/);
 assert.match(html,/month-minimum/);
 assert.match(html,/Lowest in shown month/);
 assert.match(html,/data-summary-month-low-value>\$5,000\.00<\/strong>/,
  'The shown October includes its starting $5,000 projected balance');
 assert.match(html,/data-calendar-month-low="2026-10-21"/,
  'The selected-month minimum links to its forecast date');
 assert.match(html,/data-calendar-day="2026-10-21"[^>]*month-minimum|month-minimum[^>]*data-calendar-day="2026-10-21"/,
  'The calendar highlights the low in the displayed month');
 assert.match(html,/data-calendar-day="2026-10-21"/);
 assert.match(html,/class="summary-heading calendar-toolbar"/,
  'Account and month controls share the same compact Calendar header');
 assert.match(html,/class="calendar-navigation" data-calendar-header/,
  'Month navigation lives in the account header');
 assert.match(html,/aria-label="October 2026 forecast calendar"/,
  'The calendar grid retains its accessible month and forecast description');
 assert.equal((html.match(/class="calendar-navigation"/g)||[]).length,1,
  'No duplicate month toolbar remains below the balance metrics');
 assert.match(html,/calendar-day-detail/);
 assert.doesNotMatch(html,/class="calendar-math"/,
  'An empty day must not repeat the unchanged balance via a zero-only breakdown');
 assert.match(html,/End-of-day balance/);
 assert.match(html,/calendar-day-ending/,
  'Single balance footer comes after daily transactions and actions');
 assert.equal((html.match(/calendar-math-total/g)||[]).length,1,
  'A selected date has one end-of-day total in its panel footer');
 assert.doesNotMatch(html,/calendar-detail-balance/,
  'Do not repeat end-of-day balance in the selected date header');
 assert.equal((html.match(/No transactions predicted for this day/g)||[]).length,1,
  'An empty selected day explains its absence of payments once');
 assert.doesNotMatch(html,/Expand ↓/,
  'Native monthly disclosure should not also print a redundant expand prompt');
 assert.match(html,/data-calendar-add/,'Add an existing-day transaction without a tab change');
 assert.doesNotMatch(html,/Balance trend<\/summary>|summary-trend-ranges/,
  'The trend belongs exclusively on the More-menu page');
 assert.equal(tool.getPoints(derived,iso(0),days).length,days+1);
 assert.match(html,/calendar-day-balance/);
 assert.match(html,/data-calendar-nav="1"/);
 assert.match(html,/End-of-day balance/);
}
// Current-day Activity rows must remain visible in Calendar's bank overlay,
// even though the canonical opening projection is already bank reported.
// Never re-add posted/pending activity to that starting balance.
global.HouseholdPlannerTransactions={...require('../planner-transactions.js'),historicalScheduleMatches:()=>[]};
tool.setCalendarScope('all',false);
const todayRows=[
 {id:'today-posted-fixture',date:iso(0),accountId:'checking',type:'expense',
  cashDirection:'out',amount:21,merchant:'Fictional Today Posted',pending:false},
 {id:'today-pending-fixture',date:iso(0),accountId:'checking',type:'expense',
  cashDirection:'out',amount:9,merchant:'Fictional Today Pending',pending:true},
 {id:'prior-fixture',date:iso(-1),accountId:'checking',type:'expense',
  cashDirection:'out',amount:7,merchant:'Fictional Yesterday',pending:false}
];
const todayInput={...opts,days:1095,bundle:{...opts.bundle,rows:todayRows}};
const todayRowsBefore=JSON.stringify(todayRows);
const todayHTML=tool.render(todayInput);
const nicknamedCalendar=tool.render({...todayInput,prefs:{...opts.prefs,
 accountNicknames:{checking:'Household main checking'}}});
assert.match(nicknamedCalendar,/Household main checking/,
 'Calendar and its bank activity use the user-selected account nickname');
assert.match(todayHTML,/data-calendar-today-actual/,
 'Today keeps a separate bank-activity section in the Calendar day detail');
assert.match(todayHTML,/Fictional Today Posted/);
assert.match(todayHTML,/Fictional Today Pending/);
assert.match(todayHTML,/Pending/,'Pending Activity rows stay visible on today');
assert.match(todayHTML,/See all October 2026 activity and predictions/,
 'Current-month list includes actual bank history without disguising it as forecasts');
assert.match(todayHTML,/Predicted deposits: <strong>/,
 'Summary totals remain labeled as predictions, not all activity');
assert.match(todayHTML,/data-calendar-day="2026-10-21"[\s\S]*?calendar-actual-event/,
 'Today cell displays bank activity without modifying the canonical prediction');
assert.match(todayHTML,/data-calendar-math-total|calendar-math-total/,
 'Displayed bank history never replaces the canonical balance footer');
assert.match(todayHTML,/data-calendar-day="2026-10-21"/);
assert.equal(JSON.stringify(todayRows),todayRowsBefore,
 'Calendar bank overlay never rewrites the source records');
const nextDayHTML=tool.render({...todayInput,snapshot:{...snapshot,asOf:iso(1)},
 derived:{...derived,series:series.slice(1)}});
assert.doesNotMatch(nextDayHTML,/data-calendar-today-actual[^>]*>[\s\S]*?Fictional Today Posted/,
 'Yesterday bank records do not remain in a new day forecast overlay');
tool.render({...opts,days:1095}); // Restore the earlier fixture for subsequent assertions.
// Plaid checking accounts can report accountType=depository and
// subtype=checking. All accounts must never accidentally select the savings
// balance merely because savings appears first in the linked account list.
const reordered=[
 {id:'savings-first',name:'Fictional Savings',accountType:'depository',
  subtype:'savings',available:100,current:100},
 {id:'checking-main',name:'Fictional Checking',accountType:'depository',
  subtype:'checking',available:5000,current:5000}
];
tool.setCalendarScope('all',false);
const checkingWithSubtype=tool.render({...opts,days:1095,accounts:reordered,chosen:reordered[0],
 prefs:{...opts.prefs,primaryAccountId:'checking-main'},
 bundle:{...opts.bundle,projection:{...opts.bundle.projection,accounts:[
  {...derived,id:'checking-main',balanceStatus:'fresh'}
 ]}}});
assert.match(checkingWithSubtype,/Main checking.*available today/i,
 'All accounts explicitly shows the main checking available balance');
assert.match(checkingWithSubtype,/data-bank-available-value>\$5,000\.00<\/strong>/,
 'The All reference is a Plaid checking subtype, not the first savings account');
assert.doesNotMatch(checkingWithSubtype,/data-bank-available-value>\$100\.00<\/strong>/);

// History is the bank's posted TRANSACTIONS, not a bank-verified daily
// balance series. Rewind from current posted balance, omit pending items,
// isolate the selected account, and never calculate when inputs are untrusted.
const account={id:'fictional-checking',type:'checking',current:1000},
 otherAccount={id:'fictional-card',type:'credit',current:300},
 posted=(date,amount,direction,accountId=account.id,extra={})=>({
  id:date+'|'+accountId+'|'+amount,date,amount,cashDirection:direction,
  accountId,type:direction==='in'?'income':'expense',pending:false,...extra
 }),
 historyRows=[
  posted('2026-09-30',300,'in'),
  posted('2026-10-03',50,'out'),
  posted('2026-10-15',100,'in'),
  posted('2026-10-31',70,'out'),
  posted('2026-11-01',40,'in'),
  posted('2026-11-03',20,'out'),
  posted('2026-11-04',500,'out',account.id,{pending:true}),
  posted('2026-10-18',900,'out',otherAccount.id)
 ];
const unchanged=JSON.stringify(historyRows),
 indexed=tool.reconstructedHistory(account,{balanceStatus:'fresh'},
  historyRows,'2026-11-05','2026-09-01',t=>t.accountId,[account,otherAccount]);
assert.equal(indexed.get('2026-10-31').balance,980,
 'October closing balance is reconstructed from actual posted activity after month end');
assert.equal(indexed.get('2026-10-14').balance,950,
 'Reconstructed daily low reflects dated transactions and credit/debit signs');
assert.equal(indexed.get('2026-10-01').balance,1000,
 'A complete prior month can be reconstructed with bank history preceding it');
assert.equal(indexed.get('2026-11-04').balance,1000,
 'Pending holds never alter posted historical reconstruction');
assert.equal(JSON.stringify(historyRows),unchanged,
 'Backward reconstruction must never mutate Plaid transaction rows');
assert.equal(tool.reconstructedHistory({...account,current:null},
 {balanceStatus:'fresh'},historyRows,'2026-11-05','2026-09-01',
 t=>t.accountId,[account]).size,0,'Missing actual current balance disallows history');
assert.equal(tool.reconstructedHistory(account,{balanceStatus:'stale'},
 historyRows,'2026-11-05','2026-09-01',t=>t.accountId,[account]).size,0,
 'Stale balance must not anchor historical money values');
const unclassified=historyRows.concat(posted('2026-11-02',20,'unknown'));
assert.equal(tool.reconstructedHistory(account,{balanceStatus:'fresh'},
 unclassified,'2026-11-05','2026-09-01',t=>t.accountId,[account]).size,0,
 'Unknown transaction direction must not yield a confident month low');
const creditHistory=tool.reconstructedHistory(otherAccount,{balanceStatus:'fresh'},
 [posted('2026-09-30',20,'out',otherAccount.id),
  posted('2026-10-15',50,'out',otherAccount.id),
  posted('2026-11-01',10,'out',otherAccount.id)],
 '2026-11-05','2026-09-01',t=>t.accountId,[account,otherAccount]);
assert.equal(creditHistory.get('2026-10-31').balance,290,
 'Reconstruct card liabilities using the reverse cash sign');
assert.equal(creditHistory.get('2026-10-14').balance,240,
 'Card spending increases debt while repayments and refunds reduce it');

// Lower future-month or day-91 balances must never replace October's low.
const rolling=series.map((p,i)=>({...p,balance:i===65?1200:i===91?100:p.balance}));
const rollingView=tool.render({...opts,days:1095,derived:{...derived,series:rolling}});
assert.match(rollingView,/data-summary-month-low-value>\$5,000\.00<\/strong>/,
 'Future-month balances do not replace the displayed October low');
assert.match(rollingView,/data-calendar-month-low="2026-10-21"/,
 'The low date belongs to the selected October');
assert.match(rollingView,/month-minimum/,
 'The minimum of the shown month is highlighted in its own calendar grid');
assert.doesNotMatch(rollingView,/data-summary-month-low-value>\$1,200\.00<\/strong>/,
 'The old 90-day low must no longer appear in the selected-month card');
const shortForecast=tool.render({...opts,days:5,derived:{...derived,series:rolling}});
assert.match(shortForecast,/data-summary-month-low-value>Not projected<\/strong>/,
 'Do not claim a complete-month low if the projection ends before month end');
const completeCurrentMonth=tool.render({...opts,days:30,derived:{...derived,series:rolling}});
assert.match(completeCurrentMonth,/data-summary-month-low-value>\$5,000\.00<\/strong>/,
 'A completed current-month forecast does not need 90 days of future data');
// A Saturday low counts independently of calendar display order. The date link
// must still target the actual selected-month date rather than a weekday.
const saturday=series.map((p,i)=>({...p,balance:i===10?250:p.balance}));
const saturdayView=tool.render({...opts,days:1095,derived:{...derived,series:saturday}});
assert.match(saturdayView,/data-summary-month-low-value>\$250\.00<\/strong>/);
assert.match(saturdayView,/data-calendar-month-low="2026-10-31"/);

const long=tool.render({...opts,days:1095});
assert.doesNotMatch(long,/data-summary-plot|data-trend-days/,
 'Calendar excludes detailed trend inspection');
assert.match(long,/calendar-grid/);
assert.match(long,/aria-label="Next forecast month"/);
const trend=tool.render({...opts,days:1095,view:'trend'});
assert.match(trend,/class="planner-page summary-page trend-page"/);
assert.match(trend,/<h2>Balance Trend<\/h2>/);
assert.match(trend,/data-summary-plot/);
assert.match(trend,/Property tax|Insurance|No dated transactions that day/,
 'Trend page continues to expose future movement details');
assert.match(trend,/Illustration, not a guaranteed minimum/);
assert.match(trend,/everyday unplanned spending is excluded/);
assert.match(trend,/low estimate far in the future is especially uncertain/i);
assert.doesNotMatch(trend,/data-calendar-stage|class="calendar-grid"/);
assert.match(trend,/id="summary-account"/);
assert.equal((trend.match(/data-summary-plot/g)||[]).length,1,
 'Only one interactive forecast chart is rendered on the trend page');
const short=tool.render({...opts,days:30});
assert.match(short,/Add a prediction →/);
assert.match(short,/data-view="schedules"/,
 'An empty forecast should invite schedule setup instead of claiming accuracy');
const caution=tool.render({...opts,days:180,bundle:{
 historyCandidates:[{accountId:'checking'}],missingMortgages:[],duplicateConflicts:[],
 payments:{warnings:[]},routines:{warnings:[]},
 projection:{diagnostics:{unassigned:[],unmatchedTransfers:[]}}
}});
assert.doesNotMatch(caution,/Major payments|Payment checklist/,
 'Forecast uncertainty must not reintroduce ambiguous automatic coverage UI');
const bad=tool.render({...opts,days:90,fresh:false});
assert.match(bad,/Calendar needs attention/);
assert.match(bad,/data-repair-refresh/);
assert.match(bad,/data-repair-close/);
assert.match(bad,/Bank connections/);
assert.doesNotMatch(bad,/data-summary-plot/);
assert.doesNotMatch(bad,/data-calendar-stage/);
assert.equal(tool.getPoints(derived,iso(0),1095).at(-1).date,iso(1095),
 'The full three-year forecast is modeled rather than truncated to one year');
const liveView=tool.render({...opts,days:1095,chosen:{...opts.chosen,current:5650.25,available:5400.25},
 snapshot:{...opts.snapshot,connected:true},isReal:true});
assert.ok(liveView.includes('data-bank-available-value>$5,400.25<'));
assert.match(liveView,/Available today/);
assert.doesNotMatch(liveView,/Current:|Actual Current Balance|5,650\.25/,
 'Checking Calendar shows available only, never the bank current balance');
const pendingDisplayed=tool.render({...opts,days:1095,
 chosen:{...opts.chosen,current:6800,available:5600},
 snapshot:{...opts.snapshot,connected:true},isReal:true});
const postedDisplayed=tool.render({...opts,days:1095,
 chosen:{...opts.chosen,current:5600,available:5600},
 snapshot:{...opts.snapshot,connected:true},isReal:true});
assert.match(pendingDisplayed,/data-bank-available-value>\$5,600\.00</);
assert.match(postedDisplayed,/data-bank-available-value>\$5,600\.00</,
 'Pending-to-posted settlement leaves the visible available balance consistent');
assert.doesNotMatch(pendingDisplayed,/6,800\.00/,
 'Pending account current balance is not shown as extra cash');
const missingAvailable=tool.render({...opts,days:1095,
 chosen:{...opts.chosen,current:6000,available:null},
 snapshot:{...opts.snapshot,connected:true},isReal:true});
assert.match(missingAvailable,/Available today/);
assert.match(missingAvailable,/data-bank-available-value>Not reported</);
assert.doesNotMatch(missingAvailable,/6,000\.00/,
 'Missing bank available cash must not silently fall back to current');
const cardView=tool.render({...opts,days:1095,
 chosen:{...opts.chosen,type:'credit',current:1234.56,available:9000},
 snapshot:{...opts.snapshot,connected:true},isReal:true});
assert.match(cardView,/Actual Current Balance/);
assert.match(cardView,/data-bank-current-value>\$1,234\.56</,
 'Credit-card debt must not be mislabeled as available checking cash');
for(const n of [10,30,90,180,360,1095])
 assert.ok(trend.includes('data-trend-days="'+n+'"'));
assert.doesNotMatch(liveView,/data-trend-days|data-summary-plot/);
const unavailableTrend=tool.render({...opts,days:90,fresh:false,view:'trend'});
assert.match(unavailableTrend,/A verified starting balance is needed for the trend/);
assert.doesNotMatch(unavailableTrend,/data-summary-plot|data-calendar-stage/);
const noCurrent=tool.render({...opts,days:1095,chosen:{...opts.chosen,current:null,available:5000}});
assert.ok(noCurrent.includes('data-bank-available-value>$5,000.00<'));
console.log('PASS shown-month lowest balance Summary: correct month range, weekend low, and unverified suppression');

const weekendRows=[{id:'weekend-sat',accountId:'checking',date:'2026-10-17',type:'expense',amount:12,merchant:'Fictional Saturday'},
 {id:'weekend-sun',accountId:'checking',date:'2026-10-18',type:'income',amount:34,merchant:'Fictional Sunday'}];
const weekendBefore=JSON.stringify(weekendRows),balanceBefore=JSON.stringify(series);
const weekendHTML=tool.render({...opts,days:1095,bundle:{...opts.bundle,rows:weekendRows}});
assert.match(weekendHTML,/data-calendar-actual-day="2026-10-17"/);
assert.match(weekendHTML,/data-calendar-actual-day="2026-10-18"/);
assert.match(weekendHTML,/class="calendar-day actual weekend" data-calendar-actual-day="2026-10-17"/);
assert.match(weekendHTML,/class="calendar-day actual weekend" data-calendar-actual-day="2026-10-18"/);
assert.doesNotMatch(weekendHTML,/data-calendar-weekend-activity/,
 'Weekend bank history appears in dated tiles, never a detached list');
assert.match(weekendHTML,/>Sun<\/div><div class="calendar-weekday" aria-hidden="true">Mon<\/div>/,
 'Sunday appears first in the seven-day calendar');
assert.match(weekendHTML,/>Fri<\/div><div class="calendar-weekday" aria-hidden="true">Sat<\/div>/,
 'Saturday appears last in the seven-day calendar');
assert.equal(JSON.stringify(weekendRows),weekendBefore);
assert.equal(JSON.stringify(series),balanceBefore,'Weekend navigation does not shift bank dates or forecast balances');
const title=require('../planner-transactions.js').transactionTitle('<Shop>','bank:key','<Private note>');
assert.match(title,/transaction-title-line/);assert.match(title,/&lt;Private note&gt;/);
assert.doesNotMatch(title,/<small/,'Same shared inline note markup in Calendar and Activity');


 // Cross-year weekend/holiday bank shifting must not make a January card
 // obligation appear to belong to December. Use only fictional aliases.
tool.setCalendarScope('all',false);
const renamedAccounts=[
 {id:'cash-fixture',name:'Family Checking',accountType:'checking',type:'depository',
  current:5000,available:5000},
 {id:'card-fixture',name:'Household Rewards',accountType:'credit',type:'credit',current:250}
];
const cardMove={
 id:'autopay|card-fixture|2027-01-02',accountId:'cash-fixture',date:'2026-12-31',
 amount:125,merchant:'ACCOUNT ••0000 Credit-card payment (autopay)',
 kind:'transfer_out',transferGroupId:'autopay|card-fixture|2027-01-02',
 toAccountId:'card-fixture',fromAccountId:'cash-fixture',amountEstimate:'estimated-statement'
};
const billPoints=Array.from({length:45},(_,i)=>{
 const d=new Date('2026-12-31T12:00:00Z');d.setUTCDate(d.getUTCDate()+i);
 return {date:d.toISOString().slice(0,10),balance:4875,events:i===0?[cardMove]:[]};
});
const nicknameProjection={id:'cash-fixture',type:'cash',balanceStatus:'fresh',
 openingAvailable:5000,openingCurrent:5000,series:billPoints,events:[cardMove]};
const fakePayment={
 id:cardMove.transferGroupId,cardId:'card-fixture',cardName:'ACCOUNT ••0000',
 scheduledPaymentDate:'2027-01-02',dueDate:'2027-01-02',
 withdrawalDate:'2026-12-31',amount:125,statementBalance:125,alreadyPaid:false
};
const nicknameInput={
 snapshot:{asOf:'2026-12-31',accounts:[
  renamedAccounts[0],{...renamedAccounts[1],name:'ACCOUNT ••0000'}]},
 chosen:renamedAccounts[0],derived:nicknameProjection,days:44,fresh:true,view:'calendar',
 prefs:{primaryAccountId:'cash-fixture',accountNicknames:{'card-fixture':'Household Rewards'},
  cashCushion:500},
 accounts:renamedAccounts,
 bundle:{rows:[],projection:{accounts:[nicknameProjection,
  {id:'card-fixture',type:'credit',balanceStatus:'fresh',series:billPoints.map(p=>({
   ...p,balance:250,events:[]})),events:[]}]},
  payments:{statements:[fakePayment],paymentDetails:[fakePayment],cardEstimates:[],warnings:[]}}
};
const beforeCardLabel=JSON.stringify([cardMove,fakePayment]);
const renamedHtml=tool.render(nicknameInput);
assert.match(renamedHtml,/Household Rewards · January 2027 payment \(withdraws Dec 31\)/,
 'Calendar cell and monthly list show saved card nickname and intended January payment month');
assert.match(renamedHtml,/Scheduled Jan 2, 2027 · withdraws Dec 31, 2026/,
 'Day and month details explain the original date separately from the earlier withdrawal');
assert.doesNotMatch(renamedHtml,/calendar-event-name">ACCOUNT ••0000/,
 'Raw issuer account description never replaces a configured display nickname');
assert.match(renamedHtml,/\$125\.00/,
 'Display-only calendar changes preserve the original forecast cash amount');
assert.equal(JSON.stringify([cardMove,fakePayment]),beforeCardLabel,
 'Rendering card names and billing months must not mutate the canonical forecast data');

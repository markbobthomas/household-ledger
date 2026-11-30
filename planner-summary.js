/* One quiet, inspectable balance forecast derived ONLY from the canonical future ledger.
   No new financial data source, confidence score, or automatic prediction is invented. */
(function(root){
'use strict';
let series=[],trendSeries=[],selected=0,trendDays=1095,trendContext=null;
const range=(n,a,b)=>Math.max(a,Math.min(b,n));
const plotWidth=920,plotLeft=20,plotRight=900,top=18,bottom=274;
// One warning limit for low-balance styling, cushion flags and settings.
 // New canonical setting wins; honor an older custom red limit on migration.
 const alertThreshold=prefs=>{
  for(const value of [prefs?.warnBelow,prefs?.lowAlertThreshold,prefs?.cashCushion]){
   if(value!==null&&value!==undefined&&value!==''&&Number.isFinite(Number(value))&&Number(value)>=0)
    return Number(value);
  }
  return 500;
 };
// Cash forecast severity: red below zero, orange below the saved limit.
const balanceRiskClass=(balance,prefs)=>
 !Number.isFinite(balance)?'':balance<0?' summary-low-negative':
 balance<alertThreshold(prefs)?' summary-low-alert':'';
const money=n=>Number.isFinite(n)?new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(n):'Unverified';
const dateLabel=d=>new Date(d+'T12:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
const shortDate=d=>new Date(d+'T12:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:'UTC'});
const presentation=root.HouseholdLedgerPresentation||
 (typeof require==='function'?require('./ledger-presentation.js'):null);
const esc=presentation?.escapeHTML;
if(!esc)throw Error('Shared Ledger display helpers are required');
const validDay=d=>/^\d{4}-\d{2}-\d{2}$/.test(String(d||''))&&
 !Number.isNaN(Date.parse(d+'T12:00:00Z'));
function addDay(iso,offset){
 const date=new Date(iso+'T12:00:00Z');date.setUTCDate(date.getUTCDate()+offset);
 return date.toISOString().slice(0,10);
}
function historicalCalendarStart(asOf,rows){
 const limit=new Date(asOf+'T12:00:00Z');limit.setUTCMonth(limit.getUTCMonth()-24);
 const earliestLimit=limit.toISOString().slice(0,7)+'-01';
 const previousMonth=new Date(asOf.slice(0,7)+'-15T12:00:00Z');
 previousMonth.setUTCMonth(previousMonth.getUTCMonth()-1);
 const prior=previousMonth.toISOString().slice(0,7)+'-01';
 const oldest=(rows||[]).filter(t=>validDay(t.date)&&t.date<asOf)
  .reduce((d,t)=>!d||t.date<d?t.date:d,'');
 return [earliestLimit,[prior,oldest?oldest.slice(0,7)+'-01':prior]
  .reduce((a,b)=>a<b?a:b)].reduce((a,b)=>a>b?a:b);
}
// Actual transactions are trustworthy *activity*, not daily bank balances.
// Plaid supplies a current posted balance but no per-day historical snapshots.
// A daily history estimate is therefore reconstructed backward from CURRENT,
// using only non-pending posted transactions on the chosen account. Never
// describe this calculated balance as a bank-verified historical actual.
function reconstructedHistory(account,derived,rows,asOf,start,accountOf,accounts){
 const history=new Map(),current=account?.current;
 if(current===null||current===undefined||current===''||
  !Number.isFinite(Number(current))||
  !['fresh','simulated'].includes(derived?.balanceStatus))return history;
 const mine=(rows||[]).filter(t=>validDay(t.date)&&t.date<=asOf&&
  String(accountOf?.(t,accounts)||t.accountId||'')===String(account.id)&&
  !t.pending),
  first=mine.reduce((d,t)=>!d||t.date<d?t.date:d,'');
 if(!first)return history;
 const changes=new Map();
 let unknown=false;
 const card=String(account.accountType||account.type).toLowerCase()==='credit';
 for(const t of mine){
  const amount=Number(t.amount);
  const direction=['in','out'].includes(t.cashDirection)?t.cashDirection:
   t.cashDirection==='unknown'?'':
   Number.isFinite(Number(t.source?.plaidAmount))&&
   t.source?.plaidAmount!==undefined&&t.source?.plaidAmount!==null?
    (Number(t.source.plaidAmount)>0?'out':Number(t.source.plaidAmount)<0?'in':''):
   ['income','refund'].includes(t.type)?'in':
   t.type==='expense'?'out':'';
  if(!Number.isFinite(amount)||amount<0||!direction){unknown=true;break}
  const sign=card?(direction==='out'?1:-1):(direction==='in'?1:-1);
  changes.set(t.date,(changes.get(t.date)||0)+sign*Math.round(amount*100));
 }
 if(unknown)return history;
 let cents=Math.round(Number(current)*100);
 for(let date=asOf;date>=start;date=addDay(date,-1)){
  if(date<asOf&&date>=first)
   history.set(date,{date,balance:cents/100,kind:'reconstructed'});
  cents-=changes.get(date)||0;
 }
 return history;
}

function getPoints(derived,asOf,days){
 const end=new Date(asOf+'T12:00:00Z');end.setUTCDate(end.getUTCDate()+days);
 const through=end.toISOString().slice(0,10);
 return (derived?.series||[]).filter(x=>x.date>=asOf&&x.date<=through);
}

/* Daily calendar uses ONLY the same per-account daily projection and its
 * movements as the Summary balance graph and the Predictions tab. */
let calendarMonth='',calendarDate='',calendarAccount='',calendarAsOf='',calendarContext=null;
let calendarScope='all',calendarRenderInput=null;
let calendarEditor=null,calendarNotice='',calendarFocus=null,reviewOpen=false,cardBreakdownId='';
let calendarMonthExpanded=false;
let calendarTipHidden=false;
try{calendarTipHidden=typeof localStorage!=='undefined'&&
 localStorage.getItem('household-ledger-calendar-tip-hidden-v1')==='1'}catch{}
const monthName=m=>new Date(m+'-15T12:00:00Z').toLocaleDateString('en-US',
 {month:'long',year:'numeric',timeZone:'UTC'});
const signed=(e,card)=>card?
 (['card_purchase','transfer_out'].includes(e.kind)?1:-1):
 (['income','refund','transfer_in'].includes(e.kind)?1:-1);
const fullSigned=(e,card)=>(signed(e,card)>0?'+':'−')+money(Number(e.amount));
const shortMoney=n=>new Intl.NumberFormat('en-US',{
 style:'currency',currency:'USD',notation:'compact',maximumFractionDigits:1}).format(n);
const dayShort=d=>String(Number(d.slice(-2)));

const norm=s=>String(s??'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const calendarTypes={expense:'Withdrawal',income:'Deposit',refund:'Refund',transfer:'Account transfer'};
const dateDelta=(a,b)=>Math.round((Date.parse(a+'T12:00:00Z')-Date.parse(b+'T12:00:00Z'))/86400000);
function knownGaps(prefs,asOf,through,accountId,points){
 const dates=new Map(),tools=root.HouseholdPlannerTransactions;
 if(!tools?.recurrenceDates)return dates;
 const rules=(prefs?.futureRecurringRules||[]).filter(r=>
  r.kind!=='movement'&&['income','expense'].includes(r.type)&&
  String(r.accountId)===String(accountId)&&r.id);
 if(!rules.length)return dates;
 // Index only eventful forecast days once. The old implementation scanned
 // all 1,096 daily points separately for every recurrence due date.
 // A payment counts as present within exactly the same +/-6 day window.
 const byDay=new Map(),dayNumber=d=>Date.parse(d+'T12:00:00Z')/86400000;
 for(const point of points||[]){
  if(!point.events?.length)continue;
  const day=dayNumber(point.date);
  if(!byDay.has(day))byDay.set(day,[]);
  byDay.get(day).push(...point.events);
 }
 for(const r of rules){
  const id=String(r.id),merchant=norm(r.originalMerchant||r.merchant);
  for(const due of tools.recurrenceDates(r,asOf,through)){
   if(dateDelta(due,asOf)<=7)continue;
   const day=dayNumber(due);
   let exists=false;
   for(let offset=-6;offset<=6&&!exists;offset++){
    exists=Boolean(byDay.get(day+offset)?.some(e=>e.kind===r.type&&
     (String(e.recurringRuleId||'')===id||
      norm(e.sourceMerchant||e.merchant)===merchant)));
   }
   const skipped=Boolean(prefs?.futureTransactionEdits?.[
    tools.keyEvent('user|'+r.id+'|'+due,accountId)]?.skipped);
   if(exists||skipped)continue;
   const matches=dates.get(due)||[];
   matches.push({date:due,merchant:r.merchant||'Recurring payment',
    amount:Number(r.amount),type:r.type,accountId:String(accountId)});
   dates.set(due,matches);
  }
 }
 return dates;
}
const accountOptions=(accounts,chosen)=>accounts.map(a=>
 '<option value="'+esc(a.id)+'"'+(String(a.id)===String(chosen)?' selected':'')+
 '>'+esc(a.name||a.id)+'</option>').join('');
function quickEditor(){
 if(!calendarEditor)return '';
 const {mode,row,accountId,accounts,asOf,through}=calendarEditor;
 const entry=mode==='edit'?row:calendarEditor.preset||{},
  transfer=mode==='edit'?row.kind==='movement':entry.type==='transfer',
  kind=transfer?'transfer':entry.type||'expense',
  first=accountId||accounts[0]?.id,other=accounts.find(a=>String(a.id)!==String(first))?.id||first;
 const choices=mode==='add'?'<label>Type<select name="type" data-calendar-type>'+
  Object.entries(calendarTypes).filter(([k])=>k!=='transfer'||accounts.length>1)
   .map(([k,name])=>'<option value="'+k+'"'+(kind===k?' selected':'')+'>'+
    name+'</option>').join('')+'</select></label>':
   '<label>Type<strong>'+esc(transfer?'Account transfer':calendarTypes[kind]||'Payment')+
    '</strong><input type="hidden" name="type" value="'+esc(kind)+'"></label>';
 const repeatable=mode==='edit'&&row.seriesKey&&
  ['weekly','biweekly','every-4-weeks','monthly','quarterly','semiannual','annual','twice-monthly','twice monthly','every 2 weeks'].includes(row.cadence);
 return '<form data-calendar-quick-form="'+mode+'" class="calendar-quick-form"'+
  ' data-calendar-quick-key="'+esc(row?.key||'')+'" data-quick-kind="'+kind+'">'+
  '<div class="calendar-quick-head"><strong>'+(mode==='edit'?'Edit prediction':'Add prediction')+
   '</strong></div>'+
  '<p>Forecast only · No changes to bank records</p>'+
  '<div class="calendar-quick-fields">'+choices+
   '<label>Description<input name="merchant" maxlength="160" placeholder="e.g. Insurance" value="'+
    esc(entry.merchant||'')+'" required></label>'+
   '<label>Amount ($)<input type="number" inputmode="decimal" name="amount" min=".01" max="999999999" step=".01" value="'+
    esc(entry.amount??'')+'" placeholder="0.00" required></label>'+
   '<label>Date<input type="date" name="date" min="'+esc(asOf)+'" max="'+esc(through)+
    '" value="'+esc(entry.date||calendarDate)+'" required></label>'+
   '<label class="calendar-single-account">Account<select name="accountId">'+
    accountOptions(accounts,entry.accountId||first)+'</select></label>'+
   '<label class="calendar-transfer-field">From<select name="fromAccountId">'+
    accountOptions(accounts,entry.fromAccountId||first)+'</select></label>'+
   '<label class="calendar-transfer-field">To<select name="toAccountId">'+
    accountOptions(accounts,entry.toAccountId||other)+'</select></label>'+
   (mode==='add'?'<label>Repeat<select name="frequency">'+
    [['once','One time'],['weekly','Weekly'],['biweekly','Every 2 weeks'],
    ['every-4-weeks','Every 4 weeks'],['monthly','Monthly'],
    ['quarterly','Every 3 months'],['annual','Every year']]
     .map(([v,name])=>'<option value="'+v+'">'+name+'</option>').join('')+
    '</select></label>':'')+'</div>'+
  (mode==='add'?'<details class="calendar-advanced"><summary>Additional separate bill (advanced)</summary>'+
   '<label class="schedule-separate-choice"><input type="checkbox" name="separateSchedule"> This is another independent bill from the same merchant</label></details>':'')+
  (repeatable?'<fieldset class="calendar-quick-scope"><legend>Apply to</legend>'+
   '<label><input type="radio" name="scope" value="one" checked> This payment only</label>'+
   '<label><input type="radio" name="scope" value="all"> This and all future payments</label></fieldset>':'')+
  '<div class="calendar-quick-actions"><button class="btn primary" type="submit">'+
   (mode==='edit'?'Save changes':'Add to forecast')+'</button>'+
  '<button class="btn" type="button" data-calendar-cancel>Cancel</button>'+
  (mode==='edit'?'<button class="btn" type="button" data-calendar-skip>Skip payment</button>':'')+
  '</div><p class="calendar-quick-error" role="alert" data-calendar-error></p></form>';
}


function calendarTitle(name,key){return (root.HouseholdPlannerTransactions||require('./planner-transactions.js')).transactionTitle(name,key,calendarNote(key))}
function postedEntries(date){
 const rows=calendarContext.actual.get(date)||[];
 return rows.map(t=>{
  const account=String(root.HouseholdPlannerHistory?.accountOf?.(t,calendarContext.accounts)||
   t.accountId||calendarContext.chosen),
   accountName=presentation.accountName(calendarContext.accounts.find(a=>String(a.id)===account),
    calendarContext.prefs?.accountNicknames,{unavailable:account});
  const incoming=['income','refund'].includes(t.type)||t.type==='transfer'&&t.cashDirection==='in',
   matches=root.HouseholdPlannerTransactions.historicalScheduleMatches(
    t,calendarContext.accounts,calendarContext.prefs?.futureRecurringRules||[]),
   action=matches.length===1?'View prediction':matches.length>1?'Choose prediction':'Make recurring';
  return '<div class="calendar-detail-item calendar-actual-row ledger-transaction-row">'+
   '<span class="ledger-transaction-date">'+esc(shortDate(date))+'</span>'+
   '<span class="calendar-transaction-name ledger-transaction-identity">'+
   calendarTitle(t.merchant||'Bank transaction','bank:'+JSON.stringify([account,String(t.id)]))+
   '<small>'+(t.pending?'Pending':'Posted')+
    (calendarContext.scope==='all'?' · '+esc(accountName):'')+'</small></span>'+
   '<strong class="ledger-transaction-amount '+(incoming?'in':'out')+'">'+(incoming?'+':'−')+money(Number(t.amount))+
   '</strong><button type="button" class="calendar-item-edit ledger-transaction-action" data-calendar-history-plan="'+
   esc(t.id)+'" data-history-account="'+esc(account)+'">'+action+'</button></div>';
 }).join('');
}
function postedDay(date){
 const rows=calendarContext.actual.get(date)||[],
  history=calendarContext.history?.get(date),body=postedEntries(date);
 return '<section class="calendar-day-detail calendar-actual-detail" data-calendar-detail>'+
  '<div class="calendar-detail-heading"><div><span>BANK HISTORY · NOT A PREDICTION</span><strong>'+
   esc(dateLabel(date))+'</strong></div></div>'+
  (rows.length?'<div class="calendar-detail-items">'+body+'</div>':
   '<p class="calendar-empty">No bank transactions recorded on this date.</p>')+
  (history?'<div class="calendar-day-ending calendar-reconstructed-ending" data-calendar-reconstructed-balance>'+
   '<span>Reconstructed end-of-day balance</span><strong>'+money(history.balance)+'</strong></div>':'')+
  '<p class="calendar-actual-note">'+(history?
   'Calculated from the latest posted bank balance and available posted transactions; this is not a bank-verified daily balance.':
   'Posted activity is actual. A past daily balance cannot be verified from the available bank history.')+
   ' Bank records remain unchanged.</p>'+
  '<button type="button" class="calendar-edit" data-view="activity">All bank history →</button></section>';
}
function calendarNote(key){
 const stored=calendarContext?.prefs?.transactionNotes;
 return stored&&typeof stored[key]==='string'?stored[key]:'';
}
// Account nicknames and nominal billing months are presentation data only.
 // Resolve card payments by immutable movement identity, never by a merchant substring.
function calendarPaymentLabel(event){
 const item=calendarContext?.cardPaymentById?.get(String(event?.transferGroupId||''));
 if(item){
  const card=calendarContext.accounts.find(a=>String(a.id)===String(item.cardId));
  const name=card?.name||item.cardName||'Credit card';
  const scheduled=String(item.scheduledPaymentDate||item.dueDate||'');
  const withdraw=String(item.withdrawalDate||event.date||'');
  if(validDay(scheduled)){
   const movedMonth=validDay(withdraw)&&withdraw.slice(0,7)!==scheduled.slice(0,7);
   return {name:name+' · '+monthName(scheduled.slice(0,7))+' payment'+
     (movedMonth?' (withdraws '+shortDate(withdraw)+')':''),
    detail:validDay(withdraw)&&withdraw!==scheduled?
     'Scheduled '+dateLabel(scheduled)+' · withdraws '+dateLabel(withdraw):''};
  }
  return {name:name+' · Credit-card payment',detail:''};
 }
 // Other explicit checking-to-card transfers should show the saved card name
 // even when their source merchant is a generic "ACCOUNT ••xxxx" label.
 const card=calendarContext?.accounts?.find(a=>String(a.id)===String(event?.toAccountId)&&
  String(a.accountType||a.type||'').toLowerCase()==='credit');
 if(card&&event?.transferGroupId&&['transfer_out','transfer_in'].includes(event.kind))
  return {name:card.name+' · Card payment',detail:''};
 return {name:event?.merchant||'Predicted payment',detail:''};
}
function paymentDetail(event){
 const id=String(event?.transferGroupId||'');
 return calendarContext?.paymentDetails?.find(x=>String(x.id)===id)||null;
}
function predictionIdentity(e){
 const tools=root.HouseholdPlannerTransactions;
 return e.transferGroupId?tools.keyMovement(e.transferGroupId):
  e.predictionKey||tools.keyEvent(e.id,e.accountId);
}
// The selected account's projection remains the *only* balance authority.
// Foreign-account activity is a read-only display overlay, indexed once when
// opening Calendar; a card charge must not debit checking a second time.
function outsideDay(date){return calendarContext?.outside?.get(date)||[]}
function outsideLabel(e){
 const type=e.kind==='card_purchase'?'Card purchase':
  e.kind==='card_refund'?'Card refund':'Other account';
 return type+' · '+String(e._calendarAccount||'Account')+' · no selected-balance change';
}
function predictionEntry(date,e,index,card,selected=false,other=false){
 const d=paymentDetail(e),label=calendarPaymentLabel(e),key=esc(predictionIdentity(e));
 const entry='<button type="button" class="calendar-monthly-row calendar-detail-item ledger-transaction-row" '+
  'data-calendar-list-date="'+date+'" data-calendar-list-index="'+index+
  '" data-open-transaction="'+key+'" aria-expanded="false" aria-label="'+
  esc('Edit '+label.name+' on '+shortDate(date))+'">'+
  '<span class="calendar-monthly-date ledger-transaction-date">'+esc(shortDate(date))+'</span>'+
  '<span class="calendar-monthly-name ledger-transaction-identity">'+
  calendarTitle(label.name,'forecast:'+predictionIdentity(e))+
  (label.detail?'<small class="calendar-payment-timing">'+esc(label.detail)+'</small>':'')+
  (e.amountEstimate?'<small>Estimated</small>':'')+
  (other?'<small class="calendar-account-context">'+esc(outsideLabel(e))+'</small>':'')+'</span>'+
  '<strong class="ledger-transaction-amount '+(other?'external':signed(e,card)>0?'in':'out')+'">'+
   (other&&e.kind==='card_purchase'?money(Number(e.amount)):fullSigned(e,card))+'</strong>'+
  '<span class="calendar-monthly-view ledger-transaction-action" aria-hidden="true">›</span></button>';
 return '<div class="calendar-monthly-entry calendar-detail-entry'+
  (selected?' selected-date':'')+'" data-calendar-entry-date="'+date+
  '" data-inline-row-wrapper>'+entry+
  (d?'<button type="button" class="card-breakdown-action" data-open-card-payment="'+esc(d.id)+
   '">Payment calculation →</button>':'')+'</div>';
}
function dayDetail(point,card){
 const events=point.events||[],other=outsideDay(point.date),
  // The as-of date is already represented by a bank-reported starting balance,
  // yet its posted/pending rows must remain visible alongside future forecasts.
  todayActivity=point.date===calendarContext.asOf?
   calendarContext.actual.get(point.date)||[]:[],
  cardSpending=other.filter(e=>e.kind==='card_purchase')
   .reduce((sum,e)=>sum+Number(e.amount||0),0),
  first=calendarContext.points[0],
  previousIndex=calendarContext.points.indexOf(point)-1,
  previous=previousIndex>=0?calendarContext.points[previousIndex].balance:
   calendarContext.startingBalance??point.balance,
  gaps=calendarContext.gaps.get(point.date)||[],
  // Sum the exact signed amounts displayed in the editable rows. Integer
  // cents avoid rounding drift; this is presentation only, not forecast math.
  netCents=events.reduce((sum,e)=>sum+
   signed(e,card)*Math.round(Number(e.amount||0)*100),0),
  netSign=netCents>0?'+':netCents<0?'−':'';

 // Display exactly one arithmetic trail: yesterday's balance, each signed
 // canonical predicted movement, and the canonical end-of-day balance.
 // The transaction rows remain the same editable rows used elsewhere.
 const activity=events.length||other.length?
  '<div class="calendar-day-reconciliation" data-calendar-reconciliation>'+
   '<div class="calendar-day-opening"><span>'+
    (previousIndex<0?'Reported starting balance':'Yesterday')+
    '</span><strong>'+money(previous)+'</strong></div>'+
   '<div class="calendar-day-transactions" aria-label="Predictions for selected date">'+
    
    (events.length?events.map((e,i)=>predictionEntry(point.date,e,i,card,true)).join(''):
     '<p class="calendar-empty">No change to the selected account.</p>')+
   '</div>'+
   (other.length?'<div class="calendar-outside-activity" data-calendar-outside-activity>'+
    '<strong>Other accounts · excluded from this balance</strong>'+
    '<div class="calendar-day-transactions" aria-label="Predictions on other accounts">'+
    other.map((e,i)=>predictionEntry(point.date,e,i,Boolean(e._calendarCard),true,true)).join('')+
    '</div>'+
    (cardSpending?'<div class="calendar-outside-total" data-calendar-day-card-spending>'+
     '<span>On other credit cards</span><strong>'+money(cardSpending)+'</strong></div>':'')+
    '</div>':'')+
   '<div class="calendar-day-net" data-calendar-net-change data-net-cents="'+netCents+'">'+
    '<span>'+(calendarContext.scope==='all'?'Main checking change':
      card?'Card debt change':'Selected account change')+
    '</span><strong>'+netSign+money(Math.abs(netCents)/100)+'</strong></div>'+
   '</div>':
  '<p class="calendar-empty">No transactions predicted for this day.</p>';
 return '<section class="calendar-day-detail" data-calendar-detail aria-label="Selected day predictions">'+
  '<div class="calendar-detail-heading"><div><strong>'+
   esc(dateLabel(point.date))+'</strong></div>'+
   '<div class="calendar-detail-actions">'+
   '<button type="button" class="calendar-whatif" data-calendar-whatif'+
    (point.date<=calendarContext.asOf||card?' disabled':'')+'>Try what-if</button>'+
   '<button type="button" class="calendar-add" data-calendar-add'+
    (point.date===first.date?' disabled':'')+'>+ Add prediction</button></div></div>'+
  (todayActivity.length?'<div class="calendar-today-actual" data-calendar-today-actual>'+
   '<strong>BANK ACTIVITY · NOT FORECAST AGAIN</strong>'+
   '<div class="calendar-detail-items">'+postedEntries(point.date)+'</div>'+
   '<small>Posted and pending bank records are shown for reference, not added to the forecast a second time.</small>'+
   '</div>':'')+
  (todayActivity.length&&!events.length&&!other.length?'':activity)+
  (gaps.length?'<div class="calendar-gaps"><strong>Expected, not predicted</strong>'+
   gaps.map((g,i)=>'<div><span>'+esc(g.merchant)+' · '+money(g.amount)+
    '</span><button type="button" data-calendar-fill-gap="'+i+'">Review and add</button></div>').join('')+
   '<small>Only confirmed predictions. These items do not change your balance.</small></div>':'')+
  (calendarNotice?'<p class="calendar-notice" role="status">'+esc(calendarNotice)+'</p>':'')+
  (calendarEditor?'<button type="button" class="calendar-editor-backdrop" data-calendar-cancel aria-label="Close editor"></button>':'')+
  quickEditor()+
  '<div class="calendar-math-total calendar-day-ending"><span>'+(card?'End-of-day card debt':'End-of-day balance')+
  '</span><strong class="'+(!card?balanceRiskClass(point.balance,calendarContext?.prefs).trim():'')+'">'+money(point.balance)+'</strong></div>'+
 '</section>';
}

function monthlyActuals(state){
 const rows=[...state.actual.entries()].filter(([day])=>
  day.startsWith(calendarMonth)).flatMap(([date,items])=>
   items.map(t=>({date,t}))).sort((a,b)=>a.date.localeCompare(b.date));
 const accountName=t=>presentation.accountName(state.accounts.find(a=>
  String(a.id)===String(t.accountId)),state.prefs?.accountNicknames);
 const body=rows.map(({date,t})=>{
  const incoming=['income','refund'].includes(t.type)||
   t.type==='transfer'&&t.cashDirection==='in',
   dir=incoming?'+':'−';
  return '<div class="calendar-monthly-row calendar-posted-month-row" data-calendar-posted-month-row>'+
   '<span class="calendar-monthly-date">'+esc(shortDate(date))+'</span>'+
   '<span class="calendar-monthly-name">'+calendarTitle(t.merchant||'Bank transaction','bank:'+JSON.stringify([String(root.HouseholdPlannerHistory?.accountOf?.(t,state.accounts)||t.accountId),String(t.id)]))+
    '<small>'+(t.pending?'Pending':'Posted')+
    (state.scope==='all'?' · '+esc(accountName(t)):'')+'</small></span>'+
   '<strong class="ledger-transaction-amount">'+dir+money(Number(t.amount))+'</strong></div>';
 }).join('');
 return '<details class="calendar-monthly-list" data-calendar-monthly'+
  (calendarMonthExpanded?' open':'')+'>'+
  '<summary>See all '+esc(monthName(calendarMonth))+' bank activity ('+rows.length+')</summary>'+
  (body?'<div class="calendar-monthly-rows">'+body+'</div>':
    '<p class="calendar-empty">No bank activity available for this month.</p>')+
  '<small class="calendar-actual-note">Posted transactions are actual. Reconstructed balances are not bank-verified daily balances.</small></details>';
}
function monthlyPredictions(state){
 if(isHistoricalMonth())return monthlyActuals(state);
 const posted=[...state.actual.entries()].filter(([day])=>
  day.startsWith(calendarMonth)).flatMap(([date,items])=>
   items.map(t=>({date,transaction:t}))),
  primary=state.points.filter(p=>p.date.startsWith(calendarMonth)).flatMap(p=>
  (p.events||[]).map((e,i)=>({date:p.date,event:e,index:i,other:false,card:state.card}))),
  secondary=state.points.filter(p=>p.date.startsWith(calendarMonth)).flatMap(p=>
   outsideDay(p.date).map((e,i)=>({date:p.date,event:e,index:i,other:true,card:Boolean(e._calendarCard)}))),
  rows=[...posted,...primary,...secondary].sort((a,b)=>
   a.date.localeCompare(b.date)||
   Number(Boolean(a.event))-Number(Boolean(b.event))||
   String(a.transaction?.merchant||a.event?.merchant||'').localeCompare(
    String(b.transaction?.merchant||b.event?.merchant||'')));
 const futureDays=state.points.filter(p=>p.date>=state.asOf&&p.date.startsWith(calendarMonth)),
  from=futureDays[0]?.date,to=futureDays.at(-1)?.date,
  period=from?(shortDate(from)+(from===to?'':' – '+shortDate(to))):
   'No remaining forecast days';
 const credit=state.card;
 const deposits=primary.filter(r=>signed(r.event,credit)>0)
  .reduce((sum,r)=>sum+Number(r.event.amount||0),0),
  withdrawals=primary.filter(r=>signed(r.event,credit)<=0)
  .reduce((sum,r)=>sum+Number(r.event.amount||0),0),
  otherCardCharges=secondary.filter(r=>r.event.kind==='card_purchase')
   .reduce((sum,r)=>sum+Number(r.event.amount||0),0);
 const uncertain=!credit?(state.cardEstimates||[]).filter(c=>!c.eligible):[];
 const unplanned=uncertain.length?'<div class="calendar-monthly-unplanned"><strong>Card payments not yet included</strong>'+
  uncertain.map(c=>'<div><span>'+esc(c.cardName)+' · '+money(Number(c.observedCharges||0))+
   ' in recent posted purchases (not an issued statement)</span>'+
   '<button type="button" class="btn" data-view="settings">Set payment date →</button></div>').join('')+'</div>':'';
 return '<details class="calendar-monthly-list" data-calendar-monthly'+(calendarMonthExpanded?' open':'')+'>'+
  '<summary>See all '+esc(monthName(calendarMonth))+' activity and predictions ('+rows.length+')'+
   '</summary>'+
  '<p class="calendar-monthly-context">'+period+'</p>'+
  '<div class="calendar-monthly-totals"><span>'+esc(credit?'Predicted debt increases':'Predicted deposits')+
   ': <strong>'+money(deposits)+'</strong></span><span>'+
   esc(credit?'Predicted debt reductions':'Predicted withdrawals')+': <strong>'+money(withdrawals)+'</strong></span>'+
   (otherCardCharges?'<span data-calendar-other-card-total>Other card purchases: <strong>'+
    money(otherCardCharges)+'</strong> · excluded from selected balance</span>':'')+'</div>'+
  (rows.length?'<div class="calendar-monthly-rows">'+rows.map(({date,event:e,index,card,other,transaction:t})=>
    t?'<div class="calendar-monthly-row calendar-posted-month-row" data-calendar-posted-month-row>'+
      '<span class="calendar-monthly-date">'+esc(shortDate(date))+'</span>'+
      '<span class="calendar-monthly-name">'+calendarTitle(t.merchant||'Bank transaction','bank:'+JSON.stringify([String(root.HouseholdPlannerHistory?.accountOf?.(t,state.accounts)||t.accountId),String(t.id)]))+
      '<small>'+(t.pending?'Pending':'Posted')+' · Bank activity'+
      (state.scope==='all'?' · '+esc(state.accounts.find(a=>
       String(a.id)===String(root.HouseholdPlannerHistory?.accountOf?.(t,state.accounts)||
        t.accountId))?.name||'Account'):'')+'</small></span>'+
      '<strong class="ledger-transaction-amount">'+
       ((['income','refund'].includes(t.type)||t.type==='transfer'&&t.cashDirection==='in')?'+':'−')+
       money(Number(t.amount))+'</strong></div>':
    predictionEntry(date,e,index,card,date===calendarDate,other)).join('')+
   '</div>':'<p class="calendar-empty">No recorded bank activity or predictions in this month.</p>')+
   '</details>'+unplanned;
}
// The balance card follows the displayed Calendar month, not a rolling window.
// A historical month or an incomplete final forecast month is not projected.
function isHistoricalMonth(){
 return Boolean(calendarContext?.asOf&&calendarMonth&&
  calendarMonth<calendarContext.asOf.slice(0,7));
}
function displayedMonthLow(){
 const state=calendarContext,points=state?.points||[];
 if(!state?.asOf||!calendarMonth)return null;
 const [year,month]=calendarMonth.split('-').map(Number);
 const firstDay=calendarMonth+'-01',
  lastDay=calendarMonth+'-'+String(new Date(year,month,0).getDate()).padStart(2,'0');
 if(isHistoricalMonth()){
  // Only publish a whole-month reconstructed low if the bank's observed
  // activity covers the first AND last day. No partial month masquerades as
  // a historical actual. The dated bank balance itself is not verified.
  if(!state.history?.has(firstDay)||!state.history?.has(lastDay))return null;
  const days=[...state.history.values()].filter(p=>p.date.startsWith(calendarMonth));
  return days.length?days.reduce((a,b)=>b.balance<a.balance?b:a):null;
 }
 if(!points.length||lastDay<state.asOf||points.at(-1).date<lastDay)return null;
 const matching=points.filter(p=>p.date.startsWith(calendarMonth)&&Number.isFinite(p.balance));
 return matching.length?matching.reduce((a,b)=>b.balance<a.balance?b:a):null;
}
// Explain the existing canonical projection, not a separate balance calculation.
function forecastClarityMarkup(){
 const c=calendarContext;
 if(!c)return '';
 if(isHistoricalMonth())return '<details class="summary-forecast-clarity" data-summary-trust>'+
  '<summary class="summary-forecast-head"><strong>About past balances</strong><span>Details</span></summary>'+
  '<div class="summary-forecast-content"><p>These balances are reconstructed from posted transactions, not independent bank statements for each day.</p></div></details>';
 if(c.card)return '<details class="summary-forecast-clarity" data-summary-trust>'+
  '<summary class="summary-forecast-head"><strong>About card estimates</strong><span>Details</span></summary>'+
  '<div class="summary-forecast-content"><p>Card purchases change card debt; only linked card payments change checking. Future charges and issuer statements may differ.</p></div></details>';
 const low=displayedMonthLow(),cutoff=low?.date||'',
  start=cutoff?addDay(cutoff,-14):'',
  withdrawals=(c.projectedEvents||[]).filter(e=>
   ['expense','transfer_out'].includes(e.kind)&&cutoff&&e.date>=start&&e.date<=cutoff&&
   Number.isFinite(Number(e.amount))).sort((a,b)=>
    Math.abs(Number(b.amount))-Math.abs(Number(a.amount))).slice(0,3),
  why=withdrawals.length?withdrawals.map(e=>
   esc(e.merchant||'Scheduled payment')+' ('+money(Math.abs(Number(e.amount)))+')').join(' · '):
   'No single withdrawal explains the low',
  old=c.legacyCount||0,unpaid=c.overdueCount||0,missing=c.missingMortgageCount||0,
  noPay=c.recentEarnedIncome&&!c.plannedIncome,
  risks=[...(missing?['Possible missing mortgage']:[]),
   ...(unpaid?[unpaid+' expected payment'+(unpaid===1?'':'s')+' not confirmed by the bank']:[]),
   ...(old?[old+' older automatic estimate'+(old===1?'':'s')+' not yet confirmed']:[]),
   ...(noPay?['Recent income found, but no future deposit predicted']:[])],
  warning=low&&low.balance<0?'Projected balance falls below zero':
   low&&low.balance<alertThreshold(c.prefs)?'Projected balance falls below your warning amount':'',
  balanceDate=/^\d{4}-\d{2}-\d{2}/.test(String(c.balanceObserved||''))?
   String(c.balanceObserved).slice(0,10):'',
  status=warning||risks.length?'Needs attention':'Assumptions to know';
 return '<details class="summary-forecast-clarity" data-summary-trust aria-label="Forecast explanation">'+
  '<summary class="summary-forecast-head"><strong>'+
   esc(warning|| (risks.length?'Forecast needs review':'About this forecast'))+'</strong>'+
   '<span class="summary-forecast-status">'+esc(status)+'</span></summary>'+
  '<div class="summary-forecast-content">'+
  (low?'<p><strong>Lowest in '+esc(monthName(calendarMonth))+': '+money(low.balance)+
   ' on '+esc(dateLabel(low.date))+'.</strong> Largest scheduled withdrawals in the preceding 15 days: '+why+'.</p>':
   '<p>No full-month low is available for this selection.</p>')+
  (balanceDate?'<p>Opening bank balance observed '+esc(balanceDate)+'.</p>':'')+
  (warning?'<p class="summary-forecast-warning">'+esc(warning)+'.</p>':'')+
  (risks.length?'<p class="summary-forecast-warning">'+risks.map(esc).join(' · ')+'.</p>':'')+
  '<p class="summary-forecast-caveat">Includes dated planned cash movements. Excludes everyday unplanned spending; missing predictions may change the low.</p>'+
  (risks.length?'<button type="button" class="btn" data-view="reviews">Check forecast questions</button>':'')+
  '</div></details>';
}
function monthlyLowMarkup(card=false){
 const point=displayedMonthLow(),past=isHistoricalMonth(),
  title=past?'Reconstructed lowest in month':
   card?'Lowest card debt in shown month':'Lowest in shown month';
 return '<div class="summary-monthly" data-summary-month-low>'+
  '<div class="summary-overline">'+esc(title)+'</div>'+
  '<strong class="summary-low'+(!past&&!card?balanceRiskClass(point?.balance,calendarContext?.prefs):'')+
   '" data-summary-month-low-value>'+(point?money(point.balance):
    past?'Not enough history':'Not projected')+'</strong>'+
  '<button type="button" class="summary-low-date" data-calendar-month-low="'+
   esc(point?.date||'')+'"'+(point?'':' disabled')+'>'+
   (point?esc(dateLabel(point.date))+' →':
    past?'No complete posted history':'No projected date')+'</button></div>';
}
function updateDisplayedMonthLow(){
 // A card's next statement estimate is relevant to future months, whereas
 // posted-history months show a reconstructed card-debt low. Switch the one
 // metric in place when navigating, not the canonical projection.
 const numbers=document.querySelector('.summary-page:not(.trend-page) .summary-numbers');
 if(calendarContext?.card&&numbers?.children?.[1]){
  const second=numbers.children[1],past=isHistoricalMonth();
  if(past&&second.hasAttribute('data-summary-card-next-statement')||
    !past&&second.hasAttribute('data-summary-month-low')){
   const html=past?monthlyLowMarkup(true):calendarContext.cardFutureMetric;
   if(html){const wrap=document.createElement('div');wrap.innerHTML=html;
    if(wrap.firstElementChild)second.replaceWith(wrap.firstElementChild);}
  }
 }
 const trust=document.querySelector('[data-summary-trust]');
 if(trust)trust.outerHTML=forecastClarityMarkup();
 const el=document.querySelector('[data-summary-month-low]');
 if(!el)return;
 const point=displayedMonthLow(),value=el.querySelector('[data-summary-month-low-value]'),
  button=el.querySelector('[data-calendar-month-low]');
 const historical=isHistoricalMonth();
 const label=el.querySelector('.summary-overline');
 if(label)label.textContent=historical?'Reconstructed lowest in month':
  calendarContext?.card?'Lowest card debt in shown month':'Lowest in shown month';
 if(value){value.textContent=point?money(point.balance):
  historical?'Not enough history':'Not projected';
  value.classList.toggle('summary-low-alert',Boolean(!historical&&point&&point.balance>=0&&
   point.balance<alertThreshold(calendarContext?.prefs)));
  value.classList.toggle('summary-low-negative',Boolean(point&&point.balance<0));}
 if(button){button.textContent=point?dateLabel(point.date)+' →':
  historical?'No complete posted history':'No projected date';
  button.disabled=!point;button.dataset.calendarMonthLow=point?.date||'';}
}

// One compact Calendar toolbar: account | centered month | month actions.
// Build from the same date projection as the calendar itself, with no
// independent time calculations or separate navigation state.
function calendarNavigation(){
 const state=calendarContext;
 if(!state?.points?.length)return '';
 const keys=[...new Set([...state.points.map(p=>p.date.slice(0,7)),
  ...[...state.actual.keys()].map(d=>d.slice(0,7))])].sort();
 if(!keys.includes(calendarMonth))calendarMonth=keys[0];
 const index=keys.indexOf(calendarMonth);
 return '<div class="calendar-navigation" data-calendar-header>'+
  '<div class="calendar-month-title"><h2>'+esc(monthName(calendarMonth))+'</h2></div>'+
  '<div class="calendar-nav-actions"><button type="button" data-calendar-nav="-1"'+
   (index===0?' disabled':'')+' aria-label="Previous forecast month">‹</button>'+
   '<button type="button" class="calendar-today" data-calendar-today'+
   (calendarMonth===state.asOf.slice(0,7)&&calendarDate===state.asOf?' disabled':'')+
   '>Today</button>'+
   '<button type="button" data-calendar-nav="1"'+
   (index===keys.length-1?' disabled':'')+' aria-label="Next forecast month">›</button></div>'+
  '</div>';
}
function updateCalendarNavigation(){
 const header=document.querySelector('[data-calendar-header]');
 if(header)header.outerHTML=calendarNavigation();
}
function calendarGrid(){
 const state=calendarContext;
 if(!state||!state.points.length)return '';
 const keys=[...new Set([...state.points.map(p=>p.date.slice(0,7)),
  ...[...state.actual.keys()].map(d=>d.slice(0,7))])].sort();
 if(!keys.includes(calendarMonth))calendarMonth=keys[0];
 const currentPoints=state.points.filter(p=>p.date.startsWith(calendarMonth));
 const monthMinimum=displayedMonthLow();
 if(!currentPoints.length&&![...state.actual.keys()].some(d=>d.startsWith(calendarMonth)))return '';
 // Every calendar date has its own cell. Weekend actuals stay on their recorded
 // date; the canonical forecast already shifts predicted weekend payments to Friday.
 if(calendarDate.slice(0,7)!==calendarMonth||
   !currentPoints.some(p=>p.date===calendarDate)&&!state.actual.has(calendarDate))
  calendarDate=currentPoints[0]?.date||
   [...state.actual.keys()].find(d=>d.startsWith(calendarMonth));
 const start=calendarMonth+'-01',
  firstWeek=new Date(start+'T12:00:00Z').getUTCDay(),
  monthDays=new Date(Number(calendarMonth.slice(0,4)),
   Number(calendarMonth.slice(5,7)),0).getDate(),
  weekCount=Math.ceil((firstWeek+monthDays)/7),
  count=weekCount*7,
  points=new Map(currentPoints.map(p=>[p.date,p]));
 const header=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(d=>
  '<div class="calendar-weekday" aria-hidden="true">'+d+'</div>').join('');
 const cells=Array.from({length:count},(_,i)=>{
  const dom=i-firstWeek+1;
  if(dom<1||dom>monthDays)return '<div class="calendar-blank" aria-hidden="true"></div>';
  const iso=calendarMonth+'-'+String(dom).padStart(2,'0'),p=points.get(iso),
   weekend=i%7===0||i%7===6;
  if(!p&&state.actual.has(iso)){
   const rows=state.actual.get(iso)||[],history=state.history?.get(iso);
   return '<button type="button" class="calendar-day actual'+(weekend?' weekend':'')+
    (monthMinimum?.date===iso?' month-minimum':'')+
    (calendarDate===iso?' selected':'')+
    '" data-calendar-actual-day="'+iso+'" aria-label="'+esc(dateLabel(iso)+', '+
    rows.length+' bank transactions'+(history?
     ', reconstructed end-of-day '+money(history.balance):
     ', no verified historical balance'))+'">'+
    '<span class="calendar-day-number">'+dom+'</span>'+
    '<span class="calendar-day-balance">'+(history?
     '<span class="calendar-money-wide">'+money(history.balance)+'</span>'+
     '<span class="calendar-money-narrow">'+shortMoney(history.balance)+'</span>':
     '<span class="calendar-money-wide">'+
      (rows.length?rows.every(t=>t.pending)?'Pending':'Bank activity':'No balance data')+
     '</span><span class="calendar-money-narrow">'+
      (rows.length?rows.length+' txn'+(rows.length===1?'':'s'):'—')+'</span>')+'</span>'+
    '<span class="calendar-day-events">'+rows.slice(0,2).map(t=>
     '<span class="calendar-event"><span class="calendar-event-name">'+
     esc(t.merchant||'Transaction')+'</span></span>').join('')+
    (rows.length>2?'<span class="calendar-more">+'+(rows.length-2)+' more</span>':'')+
    (history&&rows.length?'<span class="calendar-posted-count">'+rows.length+
     ' txn'+(rows.length===1?'':'s')+'</span>':'')+
    '</span></button>';
  }
  if(!p)return '<div class="calendar-outside" aria-hidden="true"><span>'+
   dom+'</span></div>';
  const events=p.events||[],other=outsideDay(iso),
   actualToday=iso===state.asOf?state.actual.get(iso)||[]:[],
   all=[...events.map(e=>({event:e,external:false,card:state.card})),
    ...other.map(e=>({event:e,external:true,card:Boolean(e._calendarCard)}))],
   gaps=state.gaps.get(iso)||[],low=!state.card&&p.balance<state.cushion,
   negative=!state.card&&p.balance<0,
   tiles=[
    ...actualToday.map(t=>({kind:'actual',transaction:t})),
    ...all.map(v=>({kind:'predicted',...v}))
   ],
   delta=tiles.slice(0,2).map(item=>{
    if(item.kind==='actual'){
     const t=item.transaction;
     return '<span class="calendar-event calendar-actual-event" title="'+
      esc((t.pending?'Pending':'Posted')+' bank activity · '+
       (t.merchant||'Transaction'))+'"><span class="calendar-event-name">'+
       esc(t.merchant||'Bank transaction')+'</span><span class="calendar-event-amount">'+
       (t.pending?'Pending':'Posted')+'</span></span>';
    }
    const {event:e,external,card}=item;
    const label=calendarPaymentLabel(e);
    const amount=external&&e.kind==='card_purchase'?
     shortMoney(Number(e.amount)):
     (signed(e,card)>0?'+':'−')+shortMoney(Number(e.amount));
    return '<span class="calendar-event '+(external?'external':signed(e,card)>0?'in':'out')+
     '" title="'+esc(label.name+' · '+(label.detail?label.detail+' · ':'')+
      (external?outsideLabel(e):fullSigned(e,card)))+'">'+
     '<span class="calendar-event-name">'+esc(label.name)+'</span>'+
     '<span class="calendar-event-amount">'+amount+'</span></span>';
   }).join('');
  const aria=dateLabel(iso)+', '+money(p.balance)+
   (actualToday.length?', '+actualToday.length+' bank transactions':'')+
   (all.length?', '+events.length+' selected-account and '+other.length+
     ' other-account predicted transactions':
    ', no predicted transactions')+
   (negative?', below zero':low?', below cash cushion':'');
  return '<button type="button" class="calendar-day'+(weekend?' weekend':'')+
   (calendarDate===iso?' selected':'')+(monthMinimum?.date===iso?' month-minimum':'')+(iso===state.asOf?' today':'')+
   (calendarFocus?.dates?.includes(iso)?' coverage-highlight':'')+
   (negative?' negative':low?' low':'')+
   '" data-calendar-day="'+iso+'" aria-pressed="'+(calendarDate===iso)+
   '" aria-label="'+esc(aria)+'">'+
   '<span class="calendar-day-number">'+dom+'</span>'+
   '<span class="calendar-day-balance"><span class="calendar-money-wide">'+
    money(p.balance)+'</span><span class="calendar-money-narrow">'+
    shortMoney(p.balance)+'</span></span>'+
   '<span class="calendar-day-events">'+delta+
    (tiles.length>2?'<span class="calendar-more">+'+(tiles.length-2)+' more</span>':'')+
    (gaps.length?'<span class="calendar-unplanned">? '+esc(gaps[0].merchant)+'</span>':'')+
   '</span></button>';
 }).join('');
 const active=state.points.find(p=>p.date===calendarDate)||currentPoints[0];
 return '<div class="calendar-wrapper" data-calendar-stage>'+
  
  '<div class="calendar-grid" style="--calendar-weeks:'+weekCount+'" role="group" aria-label="'+
   esc(monthName(calendarMonth)+(isHistoricalMonth()?' posted-history calendar':' forecast calendar'))+'">'+
   header+cells+'</div>'+ 
   (active?.date===calendarDate?dayDetail(active,state.card):postedDay(calendarDate))+
   monthlyPredictions(state)+'</div>';
}
function showCalendar(date){
 // Navigation uses the actual date selected; presentation never changes posting dates.
 if(!calendarContext||!calendarContext.points.some(p=>p.date===date)&&
  !calendarContext.actual.has(date))return;
 // Switching the day should refocus the compact day view, not jump to or
 // silently discard an unfinished editor inside the optional month list.
 if(date!==calendarDate){
  const forms=document.querySelectorAll('[data-calendar-stage] [data-inline-transaction-editor] form');
  const dirty=[...forms].some(form=>form.dataset.initialValues!==undefined&&
   form.dataset.initialValues!==JSON.stringify([...new FormData(form)]));
  if(dirty&&typeof root.confirm==='function'&&
   !root.confirm('Discard unsaved changes to this payment?'))return false;
  calendarMonthExpanded=false;
 }
 calendarDate=date;calendarMonth=date.slice(0,7);calendarEditor=null;calendarNotice='';
 const stage=document.querySelector('[data-calendar-stage]');
 if(stage)stage.outerHTML=calendarGrid();
 updateCalendarNavigation();
 updateDisplayedMonthLow();
 return true;
}

function rawBalanceMarkup(account,real,allAccounts=false){
 const credit=String(account?.accountType||account?.type||'').toLowerCase()==='credit';
 // Checking displays only the bank's AVAILABLE cash. It is also the
 // projection's opening cash balance when supplied, so pending holds are
 // reflected once without changing bank records or recurring predictions.
 // Do not silently substitute CURRENT when AVAILABLE is unavailable.
 // Credit-card balances remain liability (CURRENT), not available credit.
 const raw=credit?account?.current:account?.available;
 const n=raw===null||raw===undefined||raw===''||!Number.isFinite(Number(raw))?
  null:Number(raw);
 const title=credit?(real?'Actual Current Balance':'Sample Current Balance'):
  allAccounts?(real?'Main checking · Available today':'Main checking · Sample available today'):
  (real?'Available today':'Sample available today');
 return '<div class="summary-bank"><small>'+title+'</small>'+
  '<strong class="'+(!credit&&n!==null&&n<0?'summary-bank-negative':'')+'" data-bank-balance-value'+(credit?
   ' data-bank-current-value':' data-bank-available-value')+'>'+
   (n===null?'Not reported':money(n))+'</strong>'+
  '<small>'+(real?'Bank reported, not projected':'Sample data')+
   (allAccounts?' · '+esc(account?.name||'Main account'):'')+'</small></div>';
}
// Issued card statements and reconstructed statement estimates are already
// differentiated by the canonical card obligations engine. Never substitute
// an outstanding card debt balance for a statement amount.
function cardCalendarMetrics(bundle,cardId,asOf,points){
 const payments=root.HouseholdPaymentObligations||
  (typeof require==='function'?require('./payment-obligations.js'):null);
 const statements=payments?.upcomingStatementsForCard(
  bundle?.payments?.statements,cardId,asOf,2)||[];
 const next=statements[0]||null,
  hasStatement=next&&next.statementBalance!==null&&next.statementBalance!==undefined&&
   Number.isFinite(Number(next.statementBalance))&&Number(next.statementBalance)>=0,
  issued=Boolean(hasStatement&&next.confirmed);
 // The next cycle is computed by the SAME bank-posted + future-scheduled
 // statement engine as the Calendar's itemized card bill. Do not use card
 // debt, inferred spending averages or independently re-sum transactions.
 const following=statements[1]||null,
  hasFollowing=following&&following.statementBalance!==null&&
   following.statementBalance!==undefined&&
   Number.isFinite(Number(following.statementBalance))&&
   Number(following.statementBalance)>=0;
 const closingDate=following?.periodEnd||following?.closingDate||'',
  closeNavigable=Boolean(closingDate&&(points||[]).some(p=>p.date===closingDate)),
  postedCount=Array.isArray(following?.postedTransactions)?
   following.postedTransactions.length:following?.observedCount,
  predictedCount=Array.isArray(following?.predictedTransactions)?
   following.predictedTransactions.length:following?.scheduledCount,
  hasCounts=Number.isInteger(postedCount)&&Number.isInteger(predictedCount);
 const statementDate=next?.dueDate||'',
  navigable=Boolean(statementDate&&(points||[]).some(p=>p.date===statementDate));
 // Keep statement details in Bills. The Calendar needs only current card
 // debt and the next statement estimate, not a confusing middle number.
 return '<div class="summary-minimum" data-summary-card-next-statement>'+
  '<div class="summary-overline">Next statement estimate</div>'+
  '<strong class="summary-low" data-summary-next-statement-value>'+
   (hasFollowing?money(Number(following.statementBalance)):'Not available')+'</strong>'+
  (hasFollowing?(
   (closingDate?(closeNavigable?
    '<button type="button" class="summary-low-date" data-calendar-card-statement-date="'+
     esc(closingDate)+'">':'<small class="summary-low-date">')+
     'Closes '+esc(dateLabel(closingDate))+
     (hasCounts?' · '+postedCount+' posted, '+predictedCount+' predicted':'')+
     (closeNavigable?' →</button>':'</small>'):
    hasCounts?'<small class="summary-low-date">'+postedCount+' posted, '+
     predictedCount+' predicted</small>':'')
  ):'<button type="button" class="summary-low-date" data-view="settings">Set up statement →</button>')+
  '</div>';
}
function render(input){
 let {snapshot,chosen,derived,bundle,days,prefs,accounts,fresh,ready,isReal=false,view='calendar'}=input;
 // All accounts is the default; its balance is the MAIN CHECKING forecast,
 // never a misleading sum of cash and credit-card liabilities.
 if(view==='calendar'){
  calendarRenderInput=input;
  if(calendarScope!=='all'&&!accounts.some(a=>String(a.id)===calendarScope))
   calendarScope='all';
  const checkingAccount=a=>String(a.accountType||'').toLowerCase()==='checking'||
   String(a.subtype||'').toLowerCase()==='checking'||
   String(a.type||'').toLowerCase()==='checking';
  const main=accounts.find(a=>String(a.id)===String(prefs?.primaryAccountId)&&
    checkingAccount(a))||
   accounts.find(checkingAccount)||
   accounts.find(a=>String(a.accountType||a.type||'').toLowerCase()!=='credit')||chosen;
  const display=calendarScope==='all'?main:
   accounts.find(a=>String(a.id)===calendarScope)||main,
   projected=bundle?.projection?.accounts?.find(a=>String(a.id)===String(display.id));
  // Direct summary consumers may provide a verified projection without
  // bundle.projection.accounts; do not discard its bank-status evidence.
  // In the live app, authoritative account projections always take priority.
  const sameInput=String(chosen?.id)===String(display.id);
  chosen=sameInput?chosen:display;
  derived=projected||(sameInput?derived:null);
  fresh=projected?['fresh','simulated'].includes(projected.balanceStatus):
   sameInput?Boolean(fresh):false;
 }
 const allAccounts=view==='calendar'&&calendarScope==='all';
 const credit=String(chosen.accountType||chosen.type)==='credit';
 trendDays=1095; // Chart reset after switching account or bank refresh.
 const options=(view==='calendar'?
  '<option value="all"'+(allAccounts?' selected':'')+'>All accounts</option>':'')+
  accounts.map(a=>'<option value="'+esc(a.id)+'"'+
  ((view==='calendar'?calendarScope===String(a.id):String(a.id)===String(chosen.id))?' selected':'')+'>'+
  esc(a.name+(a.mask&&!prefs?.accountNicknames?.[a.id]?' · '+a.mask:'')+(String(a.id)===String(prefs?.primaryAccountId)?' · Main':''))+
  '</option>').join('');
 const lead=()=>'<div class="summary-heading calendar-toolbar">'+
  '<label class="summary-account-picker"><span class="visually-hidden">Account</span><select id="summary-account" aria-label="Summary account">'+
  options+'</select></label>'+calendarNavigation()+'</div>';
 const points=getPoints(derived,snapshot.asOf,days);
 series=fresh&&points.length>=2&&points.every(p=>Number.isFinite(p.balance))?points:[];
 trendContext=series.length?{points:series,credit,prefs,derived}:null;
 trendSeries=series;
 // Preparing the separate Balance Trend page must not replace the active
 // Calendar's account scope, joint-account overlay, selected month or day.
 // Prepared navigation invokes both renders offscreen from the same bundle.
 if(view==='calendar'){
 if(calendarAsOf!==snapshot.asOf){
  calendarAsOf=snapshot.asOf;calendarMonth=snapshot.asOf.slice(0,7);
  calendarDate=snapshot.asOf;calendarFocus=null;
 }

 const accountScope=(allAccounts?'all':String(chosen.id))+'|'+String(chosen.id);
 if(calendarAccount!==accountScope){
  calendarAccount=accountScope;calendarEditor=null;calendarNotice='';
  calendarMonthExpanded=false;
 }
 // Preserve every account's predicted activity without merging those flows
 // into the chosen account's balance. A transfer gets one visible entry, not
 // one per bank leg, and an own-account transfer isn't repeated externally.
 const outside=new Map(),alreadyShownTransfers=new Set(
  (derived?.events||[]).filter(e=>e.transferGroupId)
   .map(e=>String(e.transferGroupId))),
  through=series.at(-1)?.date||snapshot.asOf;
 for(const account of (allAccounts?bundle?.projection?.accounts||[]:[])){
  if(String(account.id)===String(chosen.id))continue;
  for(const e of account.events||[]){
   if(e.date<snapshot.asOf||e.date>through)continue;
   const movement=e.transferGroupId?String(e.transferGroupId):null;
   if(movement&&alreadyShownTransfers.has(movement))continue;
   if(movement)alreadyShownTransfers.add(movement);
   const item={...e,_calendarAccount:accounts.find(a=>String(a.id)===String(account.id))?.name||account.name||account.id,
    _calendarCard:account.type==='credit'};
   if(!outside.has(e.date))outside.set(e.date,[]);
   outside.get(e.date).push(item);
  }
 }
 for(const rows of outside.values())
  rows.sort((a,b)=>a.merchant.localeCompare(b.merchant)||a.accountId.localeCompare(b.accountId));
 const actual=new Map(),accountOf=root.HouseholdPlannerHistory?.accountOf,
  historyStart=historicalCalendarStart(snapshot.asOf,bundle?.rows||[]);
 for(let date=historyStart;date<=snapshot.asOf;date=addDay(date,1))
  actual.set(date,[]);
 for(const r of bundle?.rows||[]){
  if(!actual.has(r.date)||!allAccounts&&
    String(accountOf?.(r,accounts)||r.accountId)!==String(chosen.id))continue;
  actual.get(r.date).push(r);
 }
 const history=reconstructedHistory(chosen,derived,bundle?.rows||[],
  snapshot.asOf,historyStart,accountOf,accounts);
 // Prepare a small lookup once for the displayed calendar, not once per cell.
 const cardPaymentById=new Map((bundle?.payments?.paymentDetails||[])
  .filter(p=>p?.id&&p.cardId).map(p=>[String(p.id),p]));
 for(const p of bundle?.payments?.statements||[])
  if(p?.id&&!p.alreadyPaid)cardPaymentById.set(String(p.id),p);
 calendarContext={points:series,actual,outside,history,
  // The first date's balance may include today's still-unposted payments.
  // Show the bank-observed starting amount in its reconciliation trail.
  startingBalance:credit?derived?.openingCurrent:
   (derived?.openingAvailable??derived?.openingCurrent),
  scope:allAccounts?'all':String(chosen.id),
  coverage:null,asOf:snapshot.asOf,card:credit,prefs,
  cardEstimates:bundle?.payments?.cardEstimates||[],
  paymentDetails:bundle?.payments?.paymentDetails||[],cardPaymentById,
  cushion:alertThreshold(prefs),accounts,
  chosen:String(chosen.id),through:series.at(-1)?.date,
  gaps:!credit&&series.length>1?knownGaps(prefs,snapshot.asOf,
   series.at(-1).date,chosen.id,series):new Map(),
  projectedEvents:derived?.events||[],
  overdueCount:(bundle?.overduePayments||[]).filter(row=>
   String(row.accountId||'')===String(chosen.id)||
   String(row.fromAccountId||'')===String(chosen.id)).length,
  missingMortgageCount:(bundle?.missingMortgages||[]).length,
  legacyCount:(bundle?.recurrenceMigration?.legacySeries||[]).length,
  recentEarnedIncome:(bundle?.rows||[]).some(t=>t.type==='income'&&!t.pending&&
   String(t.accountId||'')===String(chosen.id)&&t.date>=addDay(snapshot.asOf,-100)),
  plannedIncome:(derived?.events||[]).some(t=>t.kind==='income'&&t.date>snapshot.asOf&&
   t.date<=addDay(snapshot.asOf,60)),
  balanceObserved:chosen.balanceAsOf||chosen.observedAt||chosen.asOf||''};
 }
 if(series.length<2){
  const status=derived?.balanceStatus||(!bundle?.projection?'calculation':'unavailable');
  const reason=status==='unavailable'?'The bank did not report a usable current balance for this account.':
   status==='stale'?'The bank balance is more than two days old.':
   status==='unknown-age'?'The bank has not supplied a usable balance observation date.':
   status==='future-dated'?'The bank supplied a balance observation date in the future.':
   status==='calculation'?'The forecast calculation could not be completed.':
   status==='unverified'?'The account connection is not verified.':
   'The account has no complete, trustworthy daily forecast.';
  const detail=(bundle?.forecastError||'');
  const repair='<div class="calendar-repair-overlay" role="presentation"><section class="calendar-repair-dialog" role="alertdialog" aria-modal="true" aria-labelledby="calendar-repair-title" aria-describedby="calendar-repair-detail">'+
   '<h2 id="calendar-repair-title">Calendar needs attention</h2>'+
   '<p id="calendar-repair-detail"><strong>'+esc(chosen.name||'Selected account')+':</strong> '+esc(reason)+'</p>'+
   (detail?'<p class="calendar-repair-error">'+esc(detail)+'</p>':'')+
   '<p><strong>What to do</strong></p><ol>'+
   '<li>Refresh bank data and return to Calendar.</li>'+
   '<li>If the balance is still missing or out of date, open Bank connections and reconnect the affected account.</li>'+
   '<li>If the bank is connected but the problem persists, check the selected account and try again. Credit-card payment settings alone cannot verify a bank balance.</li>'+
   '</ol><div class="calendar-repair-actions">'+
   '<button type="button" class="btn primary" data-repair-refresh>Refresh bank data</button>'+
   '<a class="btn" href="/bank-connect">Bank connections</a>'+
   '<button type="button" class="btn" data-repair-close>Close</button></div>'+
   '</section></div>';
  if(view==='trend')return '<div class="planner-page summary-page trend-page">'+
   '<div class="trend-page-heading"><h2>Balance Trend</h2>'+
   '<label class="summary-account-picker"><span class="visually-hidden">Account</span><select id="summary-account" aria-label="Trend account">'+
   options+'</select></label></div>'+
   '<div class="summary-empty">A verified starting balance is needed for the trend. '+esc(reason)+
   ' <button type="button" class="btn" data-view="summary">Back to Home</button></div></div>';
  return '<div class="planner-page summary-page"><section class="summary-stage">'+lead()+
   '<div class="summary-numbers">'+rawBalanceMarkup(chosen,isReal||snapshot?.connected||snapshot?.mode==='plaid',allAccounts)+
   (credit?cardCalendarMetrics(bundle,chosen.id,snapshot.asOf,[]):
    '<div class="summary-minimum"><div class="summary-overline">3-year low</div>'+
    '<strong class="summary-low">Unverified</strong></div>')+'</div>'+
   '<div class="summary-empty">A verified starting balance is needed for this account. '+esc(reason)+
   ' <button class="btn" type="button" data-repair-open>How to fix</button></div>'+
   '</section>'+repair+'</div>';
 }
 /* VERIFIED calendar only: never fabricate an opening bank balance. */
 const vals=series.map(p=>p.balance),low=Math.min(...vals),high=Math.max(...vals),
  pad=Math.max(50,(high-low)*.14),floor=low-pad,ceil=high+pad,
  x=i=>plotLeft+i*(plotRight-plotLeft)/(series.length-1),
  y=v=>bottom-(v-floor)/(ceil-floor)*(bottom-top),
  locate=i=>[x(i).toFixed(2),y(vals[i]).toFixed(2)];
 const path=series.map((p,i)=>{const [a,b]=locate(i);return (i?'L':'M')+a+' '+b}).join(' ');
 const lowIndex=vals.indexOf(low),first=series[0],last=series.at(-1),lowDay=series[lowIndex],
  cushion=alertThreshold(prefs),below=!credit&&low<cushion;
 selected=lowIndex;
 const pin=locate(lowIndex),
  moves=(derived.events||[]).filter(e=>e.date>snapshot.asOf&&e.date<=last.date).length,
  emptySchedule=moves===0;
 const zero=!credit&&floor<0&&ceil>0?
  '<line data-trend-zero x1="'+plotLeft+'" x2="'+plotRight+'" y1="'+y(0).toFixed(2)+'" y2="'+y(0).toFixed(2)+
  '" stroke="#c68687" stroke-width="1" stroke-dasharray="4 7"/>':'';
 const listed=lowDay.events||[];
 const causes=listed.length?listed.slice(0,2).map(e=>esc(e.merchant||'Expected payment')).join(' · ')+
  (listed.length>2?' · +'+(listed.length-2)+' more':''):'No dated transactions that day';
 const monthMinimum=credit?null:displayedMonthLow();
 const cardFutureMetric=credit?cardCalendarMetrics(bundle,chosen.id,snapshot.asOf,series):'';
 if(credit&&calendarContext)calendarContext.cardFutureMetric=cardFutureMetric;
 const calendarHtml='<div class="planner-page summary-page"><section class="summary-stage">'+lead()+
  '<div class="summary-numbers">'+rawBalanceMarkup(chosen,isReal||snapshot?.connected||snapshot?.mode==='plaid',allAccounts)+
   (credit?(isHistoricalMonth()?monthlyLowMarkup(true):cardFutureMetric):
    monthlyLowMarkup(false))+'</div>'+
    calendarGrid()+forecastClarityMarkup()+'</section>';
 const trendChart='<section class="summary-stage summary-legacy">'+

  '<div class="summary-trend-ranges" role="group" aria-label="Balance trend time range">'+
  [10,30,90,180,360,1095].map(n=>'<button type="button" data-trend-days="'+n+
   '" aria-pressed="'+(n===trendDays)+'" class="summary-trend-range'+(n===trendDays?' active':'')+
   '">'+(n===1095?'3 years':n+'d')+'</button>').join('')+'</div>'+
  '<div class="summary-plot"><svg data-summary-plot role="img" tabindex="0" viewBox="0 0 '+plotWidth+
  ' 294" aria-label="Interactive '+days+'-day forecast. Use arrow keys or tap the curve to inspect a day.">'+
  '<defs><linearGradient id="summary-blue-fill" x1="0" y1="0" x2="0" y2="1">'+
  '<stop offset="0" stop-color="#315ebd" stop-opacity=".14"/><stop offset="1" stop-color="#315ebd" stop-opacity="0"/></linearGradient></defs>'+
  '<line x1="'+plotLeft+'" x2="'+plotRight+'" y1="'+bottom+'" y2="'+bottom+'" stroke="#e8edf2"/>'+
  zero+'<path data-trend-area d="'+path+' L '+plotRight+' '+bottom+' L '+plotLeft+' '+bottom+
  ' Z" fill="url(#summary-blue-fill)"/>'+
  '<path data-trend-line d="'+path+'" stroke="#315ebd" stroke-width="3" fill="none" stroke-linejoin="round" stroke-linecap="round"/>'+
  '<circle data-trend-pin cx="'+pin[0]+'" cy="'+pin[1]+'" r="6" fill="'+(low<0?'#b43b36':below?'#a55d0c':'#315ebd')+
  '" stroke="#fff" stroke-width="3"/>'+
  '<line data-summary-cursor x1="'+pin[0]+'" x2="'+pin[0]+'" y1="'+top+'" y2="'+bottom+
  '" stroke="#8395ae" stroke-width="1" stroke-dasharray="3 7"/>'+
  '<circle data-summary-dot cx="'+pin[0]+'" cy="'+pin[1]+'" r="7" stroke="#315ebd" stroke-width="2.5" fill="#fff"/>'+
  '</svg><div class="summary-axis"><span data-trend-first>'+esc(shortDate(first.date))+'</span><span data-trend-last>'+
  esc(shortDate(last.date))+'</span></div></div>'+
  '<div class="summary-peek" aria-live="off"><div><span data-summary-peek-date>'+esc(dateLabel(lowDay.date))+
  '</span><strong data-summary-peek-amount>'+money(low)+'</strong></div>'+
  '<small data-summary-peek-events>'+causes+'</small></div>'+
  '<div class="summary-caption">'+(credit?'Card debt':'Checking forecast')+' · '+
  '<span data-trend-count>'+moves+' dated movement'+(moves===1?'':'s')+'</span>'+
  '</div></section>';
 const trendTrust=  '<section class="summary-trust" aria-label="Forecast assumptions">'+
  '<strong>Illustration, not a guaranteed minimum.</strong>'+
  '<p>Based on current balances and dated predicted payments repeated for up to 3 years. '+
  'Future pay, bills and card payments may change; everyday unplanned spending is excluded. '+
  'A low estimate far in the future is especially uncertain.</p>'+
  (emptySchedule?'<button type="button" data-view="schedules" class="summary-review-link">Add a prediction →</button>':'')+
  '</section>';
 if(view==='trend')return '<div class="planner-page summary-page trend-page">'+
  '<div class="trend-page-heading"><h2>Balance Trend</h2>'+
  '<label class="summary-account-picker"><span class="visually-hidden">Account</span><select id="summary-account" aria-label="Trend account">'+
   options+'</select></label></div>'+
  trendChart+trendTrust+'</div>';
 return calendarHtml+(emptySchedule?'<button type="button" data-view="schedules" class="summary-review-link">Add a prediction →</button>':'')+'</div>';
}
function setDay(index){
 const svg=document.querySelector('[data-summary-plot]');
 if(!svg||!trendSeries.length)return;
 selected=range(index,0,trendSeries.length-1);
 const point=trendSeries[selected],vals=trendSeries.map(p=>p.balance),
  lo=Math.min(...vals),hi=Math.max(...vals),pad=Math.max(50,(hi-lo)*.14),
  x=plotLeft+selected*(plotRight-plotLeft)/(trendSeries.length-1),
  y=bottom-(point.balance-(lo-pad))/(hi+pad-(lo-pad))*(bottom-top);
 const guide=svg.querySelector('[data-summary-cursor]'),dot=svg.querySelector('[data-summary-dot]');
 guide.setAttribute('x1',x);guide.setAttribute('x2',x);
 dot.setAttribute('cx',x);dot.setAttribute('cy',y);
 document.querySelector('[data-summary-peek-date]').textContent=dateLabel(point.date);
 document.querySelector('[data-summary-peek-amount]').textContent=money(point.balance);
 const events=point.events||[];
 document.querySelector('[data-summary-peek-events]').textContent=events.length?
  events.slice(0,2).map(e=>e.merchant||'Expected payment').join(' · ')+
  (events.length>2?' · +'+(events.length-2)+' more':''):'No dated transactions that day';
 svg.setAttribute('aria-valuetext',dateLabel(point.date)+': '+money(point.balance));
}
function paintTrend(days){
 const svg=document.querySelector('[data-summary-plot]');
 if(!svg||!series.length)return;
 trendDays=days;
 trendSeries=series.slice(0,Math.min(days,series.length-1)+1);
 const vals=trendSeries.map(p=>p.balance),lo=Math.min(...vals),hi=Math.max(...vals),
  pad=Math.max(50,(hi-lo)*.14),floor=lo-pad,ceil=hi+pad,
  x=i=>plotLeft+i*(plotRight-plotLeft)/(trendSeries.length-1),
  y=v=>bottom-(v-floor)/(ceil-floor)*(bottom-top),
  path=vals.map((v,i)=>(i?'L':'M')+x(i).toFixed(2)+' '+y(v).toFixed(2)).join(' ');
 const line=svg.querySelector('[data-trend-line]'),area=svg.querySelector('[data-trend-area]'),
  pin=svg.querySelector('[data-trend-pin]');
 line?.setAttribute('d',path);
 area?.setAttribute('d',path+' L '+plotRight+' '+bottom+' L '+plotLeft+' '+bottom+' Z');
 const index=vals.indexOf(lo);
 pin?.setAttribute('cx',x(index).toFixed(2));pin?.setAttribute('cy',y(lo).toFixed(2));
 const zero=svg.querySelector('[data-trend-zero]');
 if(zero){zero.style.display=floor<0&&ceil>0?'':'none';
  zero.setAttribute('y1',y(0).toFixed(2));zero.setAttribute('y2',y(0).toFixed(2));}
 const label=days===1095?'3-year':days+'-day';
 svg.setAttribute('aria-label','Interactive '+label+
  ' balance trend. Use arrow keys or tap the curve to inspect a day.');
 const first=document.querySelector('[data-trend-first]'),last=document.querySelector('[data-trend-last]'),
  count=document.querySelector('[data-trend-count]');
 if(first)first.textContent=shortDate(trendSeries[0].date);
 if(last)last.textContent=shortDate(trendSeries.at(-1).date);
 const movements=trendSeries.reduce((sum,p)=>sum+(p.events||[]).length,0);
 if(count)count.textContent=movements+' dated movement'+(movements===1?'':'s');
 document.querySelectorAll('[data-trend-days]').forEach(btn=>{
  const active=Number(btn.dataset.trendDays)===days;
  btn.setAttribute('aria-pressed',String(active));btn.classList.toggle('active',active);
 });
 setDay(index);
}
function byPointer(e){
 const svg=e.target.closest?.('[data-summary-plot]');
 if(!svg||trendSeries.length<2)return;
 const rect=svg.getBoundingClientRect();
 const position=(e.clientX-rect.left)/rect.width;
 setDay(Math.round((position*plotWidth-plotLeft)/(plotRight-plotLeft)*(trendSeries.length-1)));
}
document.addEventListener('pointermove',e=>{
 if(e.pointerType!=='touch')byPointer(e);
});
document.addEventListener('click',e=>{
 const low=e.target.closest?.('[data-summary-low-date]');
 if(low){showCalendar(low.dataset.summaryLowDate);
  document.querySelector('[data-calendar-stage]')?.scrollIntoView?.({block:'start',behavior:'auto'});
 }
});
document.addEventListener('click',e=>{
 const btn=e.target.closest?.('[data-trend-days]');
 if(!btn)return;
 const days=Number(btn.dataset.trendDays);
 if([10,30,90,180,360,1095].includes(days))paintTrend(days);
});
document.addEventListener('click',byPointer);
// Keep the optional month drawer open across ordinary forecast re-renders,
// but return to date-only focus when a different calendar day is selected.
document.addEventListener('toggle',e=>{
 if(e.target?.matches?.('[data-calendar-monthly]'))
  calendarMonthExpanded=e.target.open;
},true);
document.addEventListener('keydown',e=>{
 if(!e.target.matches?.('[data-summary-plot]')||
  !['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
 e.preventDefault();
 setDay(e.key==='Home'?0:e.key==='End'?trendSeries.length-1:
  selected+(e.key==='ArrowRight'?1:-1));
});
document.addEventListener('click',e=>{
 const dismiss=e.target.closest?.('[data-calendar-tip-dismiss]');
 if(dismiss){
  calendarTipHidden=true;
  try{localStorage.setItem('household-ledger-calendar-tip-hidden-v1','1')}catch{}
  document.querySelector('[data-calendar-first-tip]')?.remove();
  return;
 }
 const review=e.target.closest?.('[data-summary-review-toggle]');
 if(review){
  reviewOpen=!reviewOpen;
  const panel=document.querySelector('.summary-review-details');
  if(panel)panel.hidden=!reviewOpen;
  document.querySelectorAll('[data-summary-review-toggle]').forEach(b=>
   b.setAttribute('aria-expanded',String(reviewOpen)));
  if(reviewOpen)panel?.scrollIntoView({behavior:'smooth',block:'nearest'});
  return;
 }
 const monthly=e.target.closest?.('[data-calendar-list-date]');
 if(monthly){
  if(monthly.hasAttribute('data-open-transaction'))return; // Open the SAME transaction panel everywhere.
  showCalendar(monthly.dataset.calendarListDate);
  document.querySelector('[data-calendar-detail]')?.scrollIntoView({block:'nearest',behavior:'smooth'});
  return;
 }
 const coverageButton=e.target.closest?.('[data-coverage-focus]');
 if(coverageButton){
  const [ri,mi]=coverageButton.dataset.coverageFocus.split('|').map(Number),
   cell=calendarContext?.coverage?.rows?.[ri]?.cells?.[mi],
   dates=(cell?.items||[]).map(x=>x.date).filter(Boolean);
  calendarFocus={dates};
  const selectedDate=dates.find(d=>calendarContext.points.some(p=>p.date===d)||calendarContext.actual.has(d));
  if(selectedDate)showCalendar(selectedDate);
  else{const stage=document.querySelector('[data-calendar-stage]');if(stage)stage.outerHTML=calendarGrid();}
  if(!selectedDate||['missing','review','setup','unknown'].includes(cell?.status)){
   const target=document.querySelector('[data-coverage-cell="'+(ri*calendarContext.coverage.months.length+mi)+'"]');
   target?.click();target?.scrollIntoView({block:'nearest',behavior:'smooth'});
  }
  return;
 }
 const actual=e.target.closest?.('[data-calendar-actual-day]');
 if(actual){showCalendar(actual.dataset.calendarActualDay);return;}
 const day=e.target.closest?.('[data-calendar-day]');
 if(day){showCalendar(day.dataset.calendarDay);return;}
 const monthLowButton=e.target.closest?.('[data-calendar-month-low]');
 if(monthLowButton?.dataset.calendarMonthLow){
  showCalendar(monthLowButton.dataset.calendarMonthLow);return;
 }
 const cardStatement=e.target.closest?.('[data-calendar-card-statement-date]');
 if(cardStatement?.dataset.calendarCardStatementDate){
  showCalendar(cardStatement.dataset.calendarCardStatementDate);return;
 }
 const nav=e.target.closest?.('[data-calendar-nav]');
 if(nav&&calendarContext?.points?.length){
  const keys=[...new Set([...calendarContext.points.map(p=>p.date.slice(0,7)),
  ...[...calendarContext.actual.keys()].map(d=>d.slice(0,7))])].sort(),
   index=keys.indexOf(calendarMonth),next=keys[index+Number(nav.dataset.calendarNav)];
  if(next)showCalendar(calendarContext.points.find(p=>p.date.startsWith(next))?.date||
   [...calendarContext.actual.keys()].find(d=>d.startsWith(next)));

  return;
 }
 if(e.target.closest?.('[data-calendar-today]')&&calendarContext?.points?.length)
  showCalendar(calendarContext.asOf);
});
document.addEventListener('keydown',e=>{
 const target=e.target.closest?.('[data-calendar-day],[data-calendar-actual-day]');
 if(!target||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)||
  !calendarContext)return;
 const delta={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7}[e.key],
  date=target.dataset.calendarDay||target.dataset.calendarActualDay,
  next=addDay(date,delta);
 if(!calendarContext.points.some(p=>p.date===next)&&!calendarContext.actual.has(next))return;
 e.preventDefault();
 if(showCalendar(next)!==false)
  document.querySelector('[data-calendar-day="'+next+'"],[data-calendar-actual-day="'+next+'"]')?.focus();
});


/* Release 2: ephemeral one-off scenario using the authoritative account's
 * already materialized daily balances. No state mutation or competing forecast.
 * The actual Save action revalidates via planner-transactions.add(). */
function whatIfContext(){
 const c=calendarContext;
 if(!c)return null;
 const a=c.accounts.find(x=>String(x.id)===String(c.chosen));
 return {accountId:c.chosen,accountName:presentation.accountName(a,
  c.prefs?.accountNicknames,{unavailable:'Selected account'}),
  date:calendarDate,asOf:c.asOf,through:c.through,card:c.card};
}
function previewWhatIf(data){
 const c=calendarContext,context=whatIfContext(),invalid=message=>({valid:false,message});
 if(!c||!context||!Array.isArray(c.points)||c.points.length<2)
  return invalid('A balance projection is needed to compare this scenario.');
 if(context.card)return invalid('Select a checking or savings account for a cash-balance scenario.');
 if(String(data.accountId)!==String(context.accountId))
  return invalid('The selected account changed. Close and reopen this scenario.');
 const type=String(data.type||''),date=String(data.date||''),
  amount=Number(data.amount),merchant=String(data.merchant||'').trim();
 if(!['expense','income'].includes(type))return invalid('Choose money out or money in.');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||date<=c.asOf||date>c.through)
  return invalid('Choose a future date within this balance projection.');
 if(!Number.isFinite(amount)||amount<=0||amount>999999999||
  Math.abs(amount*100-Math.round(amount*100))>0.00001)
  return invalid('Enter a positive amount with no more than two decimal places.');
 const tools=root.HouseholdPlannerTransactions;
 const effective=tools?.forecastBusinessDate?.(date,c.asOf,type==='income'?'in':'out')||date;
 if(effective<=c.asOf||effective>c.through)
  return invalid('The bank-business-day date falls outside the forecast.');
 const point=c.points.find(p=>p.date===effective);
 const monthPoints=c.points.filter(p=>p.date.startsWith(effective.slice(0,7))&&
  Number.isFinite(p.balance));
 if(!point||!monthPoints.length||!Number.isFinite(point.balance))
  return invalid('No usable daily balance is available for that date.');
 const cents=Math.round(amount*100),delta=type==='income'?cents:-cents;
 const normalized=x=>String(x||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
 const sameBill=Boolean(merchant)&&c.projectedEvents.some(e=>
  String(e.date)===effective&&String(e.accountId)===String(c.chosen)&&
  String(e.kind)===type&&Math.round(Number(e.amount||0)*100)===cents&&
  normalized(e.merchant)===normalized(merchant));
 if(sameBill)return invalid('This exact payment is already in the forecast. Open it to edit instead of counting it twice.');
 const beforeDay=Math.round(point.balance*100),
  beforeLow=Math.min(...monthPoints.map(p=>Math.round(p.balance*100))),
  afterLow=Math.min(...monthPoints.map(p=>
   Math.round(p.balance*100)+(p.date>=effective?delta:0)));
 return {valid:true,saveReady:Boolean(merchant),accountName:context.accountName,
  effectiveDate:effective,requestedDate:date,month:effective.slice(0,7),
  beforeDay:beforeDay/100,afterDay:(beforeDay+delta)/100,
  beforeLow:beforeLow/100,afterLow:afterLow/100,
  change:delta/100,
  message:merchant?'Preview only — no transaction has been saved.':
   'Preview only — add a description before saving.'};
}
root.HouseholdPlannerSummary={render,getPoints,knownGaps,reconstructedHistory,
 whatIfContext,previewWhatIf,
 setCalendarScope:(value,redraw=true)=>{
  // A scope change is display-only: reuse prepared projection and replace
  // just the visible calendar without invalidating the other prepared tabs.
  calendarScope=String(value||'all');
  if(!redraw)return true;
  if(!calendarRenderInput)return false;
  const page=document.querySelector('.planner-page.summary-page:not(.trend-page)');
  if(!page)return false;
  const host=document.createElement('div');
  host.innerHTML=render(calendarRenderInput);
  if(!host.firstElementChild)return false;
  page.replaceWith(host.firstElementChild);
  return true;
 },
 navigate:date=>showCalendar(date,true),
 currentDay:()=>calendarDate,
 currentEvent:index=>{
  const point=calendarContext?.points.find(p=>p.date===calendarDate);
  return point?.events?.[Number(index)]||null;
 },
 currentGap:index=>calendarContext?.gaps.get(calendarDate)?.[Number(index)]||null,
 openEditor:draft=>{
  if(!calendarContext?.points.some(p=>p.date===calendarDate))return;
  calendarEditor={...draft,accountId:calendarContext.chosen,
   accounts:calendarContext.accounts,asOf:calendarContext.asOf,
   through:calendarContext.through};
  calendarNotice='';
  const stage=document.querySelector('[data-calendar-stage]');
  if(stage)stage.outerHTML=calendarGrid();
 },
 closeEditor:()=>{
  calendarEditor=null;
  const stage=document.querySelector('[data-calendar-stage]');
  if(stage)stage.outerHTML=calendarGrid();
 },
 refreshNotice:message=>{
  calendarEditor=null;calendarNotice=message||'';
  const stage=document.querySelector('[data-calendar-stage]');
  if(stage)stage.outerHTML=calendarGrid();
 }
};
})(typeof window!=='undefined'?window:globalThis);

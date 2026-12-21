/* Household Ledger · Planning-first UI.
 * Only read-only bank facts + derived forecasts. Saved planning settings stay in
 * the existing encrypted Real adjustments; no Real account data in localStorage.
 * Legacy spending/reporting UI remains on the separate backup branch.
 */
(function(){
'use strict';
const $=id=>document.getElementById(id);
const presentation=window.HouseholdLedgerPresentation;
const escapeHTML=presentation.escapeHTML;
const cash=n=>n===null||n===undefined||!Number.isFinite(Number(n))?'Unavailable':
 new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(Number(n));
const dateToday=()=>window.HouseholdBankFeed.localDate();
const dayLabel=date=>new Date(date+'T12:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:'UTC'});
const dateLong=date=>new Date(date+'T12:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
 const warningThreshold=prefs=>{
  for(const v of [prefs?.warnBelow,prefs?.lowAlertThreshold,prefs?.cashCushion])
   if(v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v))&&Number(v)>=0)return Number(v);
  return 500;
 };
const model=window.HouseholdLedgerData;
// Keep the catch-all visible first in normal category dropdowns.
const categoryOptionsWithOther=list=>(list||[]).includes('Other')?
 ['Other',...(list||[]).filter(c=>c!=='Other')]:list||[];
const categoryLabel=name=>name==='Uncategorized'?'Unassigned':name;
const available=()=>Boolean(window.HouseholdLiveSource);
// Device-specific navigation only: never sync this preference to the private
// household forecast store, so each person's phone may open to a different page.
const OPENING_PAGE_KEY='household-ledger-opening-page-v1';
const OPENING_PAGES=[
 ['summary','Home'],['history','Spending'],['schedules','Bills'],
 ['activity','Transactions · Posted'],['reviews','Things to check'],
 ['settings','Settings']
];
const preferredOpeningPage=()=>{
 const saved=localStorage.getItem(OPENING_PAGE_KEY);
 // Legacy Planned startup preference migrates to the unified Upcoming page.
 if(saved==='transactions')return 'schedules';
 if(saved==='trend')return 'summary';
 return OPENING_PAGES.some(([id])=>id===saved)?saved:'summary';
};
const rawDemo=window.createHouseholdLedgerDemo?window.createHouseholdLedgerDemo():{transactions:[],items:[]};
const demoState=model.migrate(rawDemo);
const DEMO_SETTINGS='household-planner-sample-settings-v1';
try{
 const saved=JSON.parse(localStorage.getItem(DEMO_SETTINGS)||'{}');
 if(saved&&typeof saved==='object'&&!Array.isArray(saved)){
  const keys=['primaryAccountId','plannerRoutineDecisions','paymentRules','cardPaymentReviewAcks','cashCushion','lowAlertThreshold','warnBelow','overdueSkipDays',
    'futureTransactionEdits','futureTransactionAdds','futureSeriesEdits','futureRecurringRules','scheduleCategories','deletedCategories','categoryMonthlyBudgets','categoryDisplayOrder','accountNicknames','themeColors','futureRecurrenceExclusions','overdueReviewDismissals','mortgageReviewDismissals','historyPatternDecisions','mortgageCoverageRules','coverageAssignments','repeatingRecommendations','repeatingRecommendationDecisions','recurringForecastMode','transactionNotes','categoryReviewDismissals'];
  for(const key of keys)if(saved[key]!==undefined)demoState.predictions[key]=saved[key];
  if(saved.categoryOverrides&&typeof saved.categoryOverrides==='object'&&!Array.isArray(saved.categoryOverrides))
   demoState.categoryOverrides=saved.categoryOverrides;
  if(saved.reviews&&typeof saved.reviews==='object'&&!Array.isArray(saved.reviews))
   demoState.reviews=saved.reviews;
  if(saved.learning&&typeof saved.learning==='object'&&!Array.isArray(saved.learning))
   demoState.learning={categoryRules:{...(saved.learning.categoryRules||{})},
    ruleHistory:Array.isArray(saved.learning.ruleHistory)?saved.learning.ruleHistory:[]};
 }
}catch{}
const horizon=1095; // Three-year modeled floor. No user-selectable time windows.
// Human-facing list number. Canonical rule IDs remain unchanged. Numbers follow
// the saved list order and are recalculated if schedules are removed/reordered.
// Prepared subviews share one primary destination and one financial source.
function navigationSelected(button,view){
 const target=button.dataset.view;
 if(button.closest?.('.planner-nav-primary'))
  return target===(view==='transactions'?'schedules':view);
 return target===view;
}
function scheduleListNumber(id){
 const rules=state().predictions?.futureRecurringRules||[];
 const index=rules.findIndex(r=>String(r.id)===String(id));
 return index<0?null:index+1;
}

let liveState=null,liveSnapshot=null,selectedAccount=null,latestError='',lastSuggestions=[];
// Derived data only. Source bank records and persisted predictions remain the
// authorities; this cache cannot be written to the bank or planning store.
let forecastCache=null,serverPreparedForecast=null;
let historyDataCache=null;
const workStats={forecastBuilds:0,historyNormalizations:0,historyPageBuilds:0,filterRefreshes:0};
window.HouseholdPlannerWorkStats=()=>({...workStats});
/* Session-only interaction timing; no financial data, labels or identifiers
 * are persisted, transmitted or logged. Metrics reflect this browser's
 * next painted frame, not a synthetic speed promise. */
const deviceTimings={navigation:[],activityFilter:[],spendingFilter:[]};
function recordDeviceTiming(kind,start){
 if(!Object.hasOwn(deviceTimings,kind)||!Number.isFinite(start)||
   typeof window.performance?.now!=='function')return;
 const finish=()=>{
  const sample=Math.max(0,Math.round((window.performance.now()-start)*10)/10),
   values=deviceTimings[kind];
  values.push(sample);
  if(values.length>80)values.shift();
 };
 if(typeof requestAnimationFrame==='function')
  requestAnimationFrame(()=>requestAnimationFrame(finish));
 else finish();
}
window.HouseholdLedgerDeviceTiming=()=>Object.fromEntries(
 Object.entries(deviceTimings).map(([kind,values])=>{
  const sorted=values.slice().sort((a,b)=>a-b),point=p=>sorted.length?
   sorted[Math.max(0,Math.ceil(sorted.length*p)-1)]:null;
  return [kind,{samples:sorted.length,medianMs:point(.5),p95Ms:point(.95)}];
 }));
function deviceTimingText(){
 const entries=window.HouseholdLedgerDeviceTiming(),
  label={navigation:'Prepared page switches',activityFilter:'Transaction filters',
   spendingFilter:'Spending filters and subtabs'};
 return Object.entries(entries).map(([kind,t])=>label[kind]+': '+
  (t.samples?'median '+t.medianMs+' ms · p95 '+t.p95Ms+' ms across '+t.samples+' interactions':
   'no samples yet')).join(' | ');
}
let activeTab=window.HouseholdPlannerSummary?.render?preferredOpeningPage():'overview',transactionFilter='all',editingKey='',showNewTransaction=false,transactionNotice='',mortgageDraft=null;
let lastMissingMortgages=[],lastHistoryRows=[],lastReviewCandidates=[],lastRecommendedRepeating=[];
// A tab switch does not alter bank history or review decisions. Keep the
// previous Review badge until a genuine state/render update, never persist it.
let lastReviewQueue=null,lastReviewBundle=null;
let reviewCatalogSave=Promise.resolve();
// The latest successful prediction edit may be undone only while the same
// in-memory source and exact saved snapshot are still current. No bank facts
// or private recovery snapshots are stored in the browser's localStorage.
let forecastSaveSequence=0,lastForecastUndo=null;
function forecastSaveFeedback(message,allowUndo=false){
 const el=$('planner-save-feedback');if(!el)return;
 el.hidden=!message;
 el.classList.toggle('is-saved',message==='Saved'||message.startsWith('Saved ·'));
 el.innerHTML=message?'<span>'+escapeHTML(message)+'</span>'+
  (allowUndo?'<button type="button" class="btn" data-undo-forecast aria-label="Undo last change">Undo</button>':''):'';
}
let historyAccount='all',historySearch='',historySort='newest',historyCategoryFilter='',historyLimit=90,recurringDraft=null,reviewNotice='',overdueEditKey='';
let historyView=activeTab==='activity'?'list':'categories',historySelectedMonths=null,historyMonthPickerOpen=false,historyMonthFutureExtent=0,historySizeFilter=-1,historyPurchaseDrill=false;
let historyMerchantFilter='',historyMerchantSearch='';
let categoryReviewLimit=40,reviewSort='newest',reviewPane='all';
const reviewSkipped=new Set(); // UI-only, unresolved items still count
let reviewLastSave=null;
const reviewCategorySelected=new Set();
let reviewBulkSaving=false;
const reviewCategoryKey=(kind,id)=>JSON.stringify([String(kind),String(id)]);
// Bank transaction identity includes the originating account; forecast plan IDs
// remain scoped by their type. Private dismissal metadata never alters a bank
// category, accounting kind, or cash projection.
function reviewCategoryDecisionKey(item){
 return JSON.stringify([String(item.kind),String(item.id),
  item.kind==='transaction'?String(item.accountId||''):'']);
}
let historyBudgetMessage='',historyBudgetBusy=false,historyCategoryOrderBusy=false,
 historyCategoryDrag=null,historyCategoryNotice='',latestCategorySave=null;
// Session-only selection of visible bank records; never stored with bank data or forecasts.
const historySelected=new Set();
let historyExpandedId='',historyExpandedAccount='',historyExpandedRuleId='';
let scheduleMode='',scheduleTarget='',schedulePreset=null,scheduleNotice='',scheduleRemoveTarget='';
let scheduleKindFilter='all';
let scheduleSort='value-desc',scheduleCategoryFilter='',scheduleSearch='',scheduleAccount='all',billsExpanded=false,billsPane='upcoming',billsSelectedMonth='',billsStatementAccount='',billsStatementPeriod='';
 let transactionDetail=null,detailReturnFocus=null,detailOriginTab=null,detailParentSchedule=null,planStopPending='';
let audit=null,auditAccount=null,auditError='',auditMeta=null;
let accountNicknameBusy=false,accountNicknameNotice='';
let themeColorBusy=false,themeColorNotice='';
function clearAudit(){audit=null;auditAccount=null;auditError='';auditMeta=null}
function savePlanning(){
 if(live())return window.HouseholdLiveSource.persistForecast(liveState.predictions||{})
 else {
  const p=demoState.predictions||{};
  localStorage.setItem(DEMO_SETTINGS,JSON.stringify({primaryAccountId:p.primaryAccountId,
   plannerRoutineDecisions:p.plannerRoutineDecisions,paymentRules:p.paymentRules,cardPaymentReviewAcks:p.cardPaymentReviewAcks,cashCushion:p.cashCushion,lowAlertThreshold:p.lowAlertThreshold,warnBelow:p.warnBelow,overdueSkipDays:p.overdueSkipDays,
   futureTransactionEdits:p.futureTransactionEdits,futureTransactionAdds:p.futureTransactionAdds,
   futureSeriesEdits:p.futureSeriesEdits,futureRecurringRules:p.futureRecurringRules,
   scheduleCategories:p.scheduleCategories,deletedCategories:p.deletedCategories,categoryMonthlyBudgets:p.categoryMonthlyBudgets,categoryDisplayOrder:p.categoryDisplayOrder,accountNicknames:p.accountNicknames,themeColors:p.themeColors,
   futureRecurrenceExclusions:p.futureRecurrenceExclusions,overdueReviewDismissals:p.overdueReviewDismissals,mortgageReviewDismissals:p.mortgageReviewDismissals,historyPatternDecisions:p.historyPatternDecisions,
    mortgageCoverageRules:p.mortgageCoverageRules,coverageAssignments:p.coverageAssignments,
    repeatingRecommendations:p.repeatingRecommendations,repeatingRecommendationDecisions:p.repeatingRecommendationDecisions,
    recurringForecastMode:p.recurringForecastMode,transactionNotes:p.transactionNotes,
    categoryReviewDismissals:p.categoryReviewDismissals,
    categoryOverrides:demoState.categoryOverrides||{},learning:demoState.learning||{},
    reviews:demoState.reviews||{}}));
  return true;
 }
}
function requestedReal(){return available()&&localStorage.getItem('household-ledger-view-mode')==='real'}
function live(){return Boolean(liveState&&liveSnapshot)}
function snapshot(){return live()?liveSnapshot:window.HouseholdBankFeed.getSnapshot(dateToday())}
function state(){return live()?liveState:demoState}
function splitTrigger(row){
 const A=window.HouseholdPurchaseAllocations;
 if(!live()||!A?.eligible(row)||!window.HouseholdPurchaseEditor)return '';
 const existing=Boolean(row.purchaseAllocation||row.amazonAllocation||row.splitNeedsReview||state().manualPurchaseSplits?.[row.id]);
 return '<button type="button" class="btn purchase-split-trigger" aria-expanded="false" data-open-purchase-split="'+escapeHTML(String(row.id))+'">'+
  (existing?'Edit split':'Split purchase')+'</button>';
}
document.addEventListener('click',e=>{
 const trigger=e.target.closest?.('[data-open-purchase-split]');
 if(!trigger)return;
 e.preventDefault();e.stopPropagation();
 const id=trigger.dataset.openPurchaseSplit,row=model.records(state()).find(t=>String(t.id)===id);
 const stored=state().manualPurchaseSplits?.[id],allocation=row?.purchaseAllocation||row?.amazonAllocation||stored;
 if(!window.HouseholdPurchaseAllocations?.eligible(row)||!live())return;
 const submit=async choice=>{
  await window.HouseholdLiveSource.persistPurchaseSplit(id,choice);
  forecastCache=null;serverPreparedForecast=null;historyDataCache=null;invalidatePreparedViews();render();
 };
 const historyRow=trigger.closest('.history-actual-row'),reviewRow=trigger.closest('[data-category-review-form]');
 const anchor=historyRow||reviewRow?.lastElementChild||trigger;
 const disableWhileOpen=historyRow?[historyRow.querySelector('[data-history-category]')]:reviewRow?[reviewRow.querySelector('select[name="category"]'),...reviewRow.querySelectorAll('[data-review-quick-category]')]:[trigger.parentElement?.querySelector('[data-actual-transaction-category]')];
 window.HouseholdPurchaseEditor.open({trigger,anchor,disableWhileOpen,merchant:row.merchant,amountCents:Math.round(row.amount*100),
  categories:model.categories(state()),category:row.category,allocation,
  needsReview:row.splitNeedsReview,existing:Boolean(allocation),onSave:submit,onRemove:submit});
});
// Theme colors are display-only metadata; never rebuild forecasts on selection.
function themeSelection(){
 const config=window.HouseholdLedgerTheme;
 return config?.normalize?config.normalize(state().predictions?.themeColors):
  {pink:'#e7afc0',green:'#406e56',accent:'#b3a0cb'};
}
function applyThemeColors(refreshIcon=true){
 // Old isolated VM fixtures deliberately omit the optional browser theme module.
 const config=window.HouseholdLedgerTheme;
 if(!config||!document?.documentElement?.style?.setProperty)return;
 const selected=themeSelection();
 for(const [key,hex] of Object.entries(selected))
  document.documentElement.style.setProperty('--ledger-'+key,hex);
 // Do not request the icon before the server has confirmed a changed palette:
 // the new URL must always resolve to artwork rendered with saved colors.
 if(refreshIcon){
  const version=config.assetVersion(selected);
  const icon='/ledger-icon.png?v='+version;
  const manifest='/manifest.webmanifest?v='+version;
  document.documentElement.style.setProperty('--ledger-icon-url','url("'+icon+'")');
  document.querySelectorAll('link[rel="icon"],link[rel="apple-touch-icon"]').forEach(link=>{
   if(link.getAttribute('href')!==icon)link.setAttribute('href',icon);
  });
  document.querySelectorAll('link[rel="manifest"]').forEach(link=>{
   if(link.getAttribute('href')!==manifest)link.setAttribute('href',manifest);
  });
 }
}
function setNotice(message){latestError=message||'';render()}
function accountType(a){return String(a.accountType||a.type||'').toLowerCase()==='credit'?'credit':'cash'}
function isChecking(a){return accountType(a)==='cash'&&
 (String(a.accountType||a.subtype||'').toLowerCase()==='checking'||
  String(a.type||'').toLowerCase()==='depository'&&String(a.subtype||'').toLowerCase()!=='savings')}
function freshness(a){const status=a.balanceStatus;return status==='fresh'||status==='simulated'}
function sourceTag(){if(requestedReal()&&!live())return window.HouseholdLiveSource?.error?'REAL · UNAVAILABLE':'CONNECTING';return live()?'REAL BANK':'DEMO DATA'}
// Nicknames are display-only private preferences keyed by stable account IDs.
function accountDisplayName(account){
 return presentation.accountName(account,state().predictions?.accountNicknames);
}
function activeAccounts(s){
 return (Array.isArray(s?.accounts)?s.accounts:[]).map(a=>{
  const name=accountDisplayName(a);
  return name===a.name?a:{...a,name};
 });
}
function accountLabelById(id,s=snapshot()){
 const a=activeAccounts(s).find(item=>String(item.id)===String(id));
 return a?.name||'Account';
}
function forecastFor(s){
 if(!s||!activeAccounts(s).length)return null;
 const source=state(),prefs=source.predictions||{};
 // Budgets are reporting preferences and never change forecast projections.
 const {categoryMonthlyBudgets:_reportOnly,categoryDisplayOrder:_displayOrder,
  transactionNotes:_annotations,cardPaymentReviewAcks:_cardReviewsOnly,
   accountNicknames:_displayOnlyNames,themeColors:_visualTheme,
   categoryReviewDismissals:_dismissalOnly,...forecastPrefs}=prefs;
 // The live bank adapter replaces the source state on every refresh. Saved
 // user choices edit the predictions object in place, so compare its CONTENT,
 // not just its identity. A new as-of day, balance, account, override or
 // category-learning decision must also recompute all projected balances.
 const signature=JSON.stringify({
  snapshot:s,predictions:forecastPrefs,categoryOverrides:source.categoryOverrides,
  learning:source.learning,accounts:source.accounts
 });
 if(forecastCache&&forecastCache.source===source&&
    forecastCache.transactions===source.transactions&&
    forecastCache.signature===signature)return forecastCache.bundle;
 // Consume only an atomic server-prepared bundle delivered alongside this
 // exact private snapshot. After any local edit, the optional prepared bundle
 // is cleared, so a client never displays a stale server forecast.
 if(live()&&serverPreparedForecast){
  const prepared=serverPreparedForecast;
  serverPreparedForecast=null;
  if(prepared.version==='canonical-1095-friday-v4'&&
     prepared.asOf===s.asOf&&prepared.horizon===horizon&&
     Array.isArray(prepared.bundle?.rows)&&Array.isArray(prepared.bundle?.ledger)&&
     Array.isArray(prepared.bundle?.projection?.accounts)){
    forecastCache={source,transactions:source.transactions,signature,bundle:prepared.bundle};
    return prepared.bundle;
  }
 }
 // The only planning entry point: normalize Plaid history, materialize one
 // editable future ledger, then calculate all balances from those entries.
 // Older inference and category forecast engines do not feed balances.
 workStats.forecastBuilds++;
 const bundle=window.HouseholdFutureLedger.materialize(
  s,model.records(source),prefs,
  window.HouseholdPlannerTransactions,window.HouseholdPaymentObligations,horizon,
  {weekendPolicy:'friday'});
 forecastCache={source,transactions:source.transactions,signature,bundle};
 return bundle;
}
const shiftDay=window.HouseholdPlannerTransactions.shift;
function selected(s){
 const all=activeAccounts(s),cashAccounts=all.filter(a=>accountType(a)==='cash');
 const chosen=all.find(a=>String(a.id)===String(selectedAccount));
 const preferred=all.find(a=>String(a.id)===String(state().predictions?.primaryAccountId));
 return chosen||preferred||cashAccounts.find(a=>a.subtype==='checking'||a.accountType==='checking')||cashAccounts[0]||all[0]||null;
}
function textForStatus(a){
 if(a.balanceStatus==='simulated')return {label:'SAMPLE DATA',css:'warn',detail:'Fictional accounts · try the layout without connecting a bank.'};
 if(a.balanceStatus==='fresh')return {label:'BANK REPORTED',css:'good',detail:'Starting balance from the connected bank. Future balances are forecasts.'};
 if(a.balanceStatus==='stale')return {label:'OUTDATED',css:'bad',detail:'Bank balance is over two days old. Refresh before relying on the forecast.'};
 if(a.balanceStatus==='unknown-age')return {label:'UNVERIFIED',css:'bad',detail:'Bank balance observation time is unavailable; coverage cannot be trusted.'};
 if(a.balanceStatus==='unavailable')return {label:'NO BALANCE',css:'bad',detail:'This account has no usable reported starting balance.'};
 if(a.balanceStatus==='future-dated')return {label:'UNVERIFIED',css:'bad',detail:'The bank balance observation date needs verification.'};
 return {label:'REVIEW',css:'warn',detail:'Account balance or connection status needs verification.'};
}
function badge(status){return '<span class="status-tag '+escapeHTML(status.css||'')+'">'+escapeHTML(status.label)+'</span>'}
function accountCards(s,projection,chosen){
 return '<div class="section-title"><h2>Your accounts</h2><p>Select an account to see its plan</p></div>'+
  '<div class="account-strip" id="account-picker">'+activeAccounts(s).map(a=>{
   const derived=projection?.accounts.find(x=>String(x.id)===String(a.id));
   const type=accountType(a);
   const val=derived?(type==='credit'?derived.openingCurrent:derived.openingAvailable??derived.opening):type==='credit'?a.current:a.available??a.current;
   return '<button type="button" class="account-tile" data-account-id="'+escapeHTML(a.id)+'" aria-pressed="'+String(String(chosen?.id)===String(a.id))+'">'+
    '<span class="account-name">'+(String(a.id)===String(state().predictions?.primaryAccountId)?'★ ':'')+escapeHTML(a.name||'Unnamed account')+'</span>'+
    '<strong class="account-amount">'+cash(val)+'</strong>'+
    '<span class="account-type">'+(type==='credit'?'CREDIT CARD DEBT':'STARTING CASH BALANCE')+'</span></button>';
  }).join('')+'</div>';
}
function miniChart(series,asOf){
 if(!Array.isArray(series)||series.length<2)return '<div class="empty-visual">The balance graph will appear when a starting balance is available.</div>';
 const vals=series.map(x=>Number(x.balance)).filter(Number.isFinite);
 if(vals.length!==series.length)return '<div class="empty-visual">Forecast cannot be graphed without verified account values.</div>';
 const low=Math.min(...vals),high=Math.max(...vals),spread=Math.max(1,high-low);
 const w=850,h=205,px=11,top=18,base=173,inner=base-top;
 const pos=(v,i)=>[(px+i*(w-2*px)/(series.length-1)).toFixed(2),(base-(v-low)/spread*inner).toFixed(2)];
 const coords=vals.map(pos);
 const path=coords.map(([x,y],i)=>(i?'L':'M')+x+' '+y).join(' ');
 const area=path+' L '+coords.at(-1)[0]+' '+base+' L '+px+' '+base+' Z';
 const zero=low<0&&high>0?base-(0-low)/spread*inner:null;
 const zeroLine=zero===null?'':'<line x1="'+px+'" x2="'+(w-px)+'" y1="'+zero+'" y2="'+zero+'" stroke="#cf9ca3" stroke-dasharray="4 6" stroke-width="1"/>';
 return '<div class="chart-wrap"><svg viewBox="0 0 '+w+' '+h+'" role="img" aria-label="Projected daily balance from '+
  escapeHTML(dateLong(asOf))+' to '+escapeHTML(dateLong(series.at(-1).date))+'. Minimum '+escapeHTML(cash(low))+'.">'+
  '<defs><linearGradient id="balance-fill" x1="0" x2="0" y1="0" y2="1"><stop stop-color="#315ebd" stop-opacity=".15"/><stop offset="1" stop-color="#315ebd" stop-opacity="0"/></linearGradient></defs>'+
  '<line x1="'+px+'" y1="'+base+'" x2="'+(w-px)+'" y2="'+base+'" stroke="#e1e6eb"/>'+
  zeroLine+'<path d="'+area+'" fill="url(#balance-fill)"/>'+
  '<path d="'+path+'" stroke="#315ebd" stroke-width="2.8" fill="none" stroke-linejoin="round" stroke-linecap="round"/>'+
  '<circle cx="'+coords.at(-1)[0]+'" cy="'+coords.at(-1)[1]+'" r="4" fill="#315ebd"/>'+
  '</svg><div class="chart-labels"><span>'+escapeHTML(dayLabel(asOf))+'</span><span>'+escapeHTML(dayLabel(series[Math.floor(series.length/2)].date))+
  '</span><span>'+escapeHTML(dayLabel(series.at(-1).date))+'</span></div></div>';
}
function hero(a,derived,asOf){
 if(!derived)return '<section class="panel"><div class="empty-visual">Select a connected account to see its projected balance.</div></section>';
 const credit=derived.type==='credit';
 const status=textForStatus(derived),fresh=freshness(derived),isCash=!credit;
 const opening=credit?derived.openingCurrent:derived.openingAvailable??derived.openingCurrent;
 const safety=warningThreshold(state().predictions);
 const horizonSeries=(derived.series||[]).filter(d=>d.date<=shiftDay(asOf,horizon));
 const validPoints=horizonSeries.filter(d=>Number.isFinite(d.balance));
 const lowPoint=validPoints.length?validPoints.reduce((a,b)=>a.balance<=b.balance?a:b):null;
 const lowest=lowPoint?.balance,lowDate=lowPoint?.date;
 const firstNegative=isCash?horizonSeries.find(d=>Number.isFinite(d.balance)&&d.balance<0):null;
 const year=+asOf.slice(0,4),month=+asOf.slice(5,7);
 const endOfMonth=asOf.slice(0,7)+'-'+String(new Date(Date.UTC(year,month,0)).getUTCDate()).padStart(2,'0');
 const monthPoint=(derived.series||[]).filter(d=>d.date<=endOfMonth).at(-1);
 const monthBalance=monthPoint?.balance;
 const below=fresh&&isCash&&Number.isFinite(lowest)&&lowest<safety;
 const label=credit?'Credit card debt':'Cash available';
 const summary=credit?
  'Credit purchases increase card debt without withdrawing cash from checking. Card autopay is a separate dated checking payment.':
  'Only identified repeating payments and deposits are included. Groceries, gas and other variable purchases are not guessed.';
 const main=String(a.id)===String(state().predictions?.primaryAccountId);
 return '<section class="panel hero" aria-label="Selected account projection">'+
  '<div><div class="hero-title"><div class="hero-label">'+escapeHTML(a.name||derived.name)+'</div>'+
   (main?'<span class="status-tag good">MAIN ACCOUNT</span>':'')+badge(status)+'</div>'+
  '<div class="balance-main">'+cash(opening)+'</div>'+
  '<p class="hero-footnote">'+escapeHTML(label)+' · '+escapeHTML(summary)+'</p>'+
  (!main&&isChecking(a)?'<button type="button" class="btn" data-set-main="'+escapeHTML(a.id)+'" style="margin-top:14px">Make this my main account</button>':'')+
  (!fresh?'<p class="hero-footnote" style="margin-top:9px;color:var(--red)">'+escapeHTML(status.detail)+'</p>':'')+
  '</div><div class="hero-stats">'+
  '<div class="metric"><span>'+(credit?'Projected debt at month end':"Available after this month's dated payments")+'</span>'+
   '<strong class="'+(fresh&&isCash&&Number.isFinite(monthBalance)?monthBalance<0?'low':monthBalance<safety?'warning':'':'')+'">'+
    (fresh?cash(monthBalance):'Unverified')+'</strong>'+
   '<small>'+escapeHTML(dayLabel(endOfMonth))+' · includes expected deposits</small></div>'+
  '<div class="metric"><span>'+(credit?'Lowest debt · next 3 years':'Lowest balance · next 3 years')+'</span>'+
   '<strong class="'+(below?(lowest<0?'low':'warning'):'')+'">'+(fresh?cash(lowest):'Unverified')+'</strong>'+
   '<small>'+(fresh&&lowDate?escapeHTML(dayLabel(lowDate)):'Confirm bank balance first')+'</small></div>'+
  '<div class="metric metric-wide"><span>'+(isCash?'First projected shortfall':'Projected debt · 3-year horizon')+'</span>'+
   '<strong class="'+(fresh&&firstNegative?'low':'')+'">'+
    (fresh?(isCash?(firstNegative?escapeHTML(dateLong(firstNegative.date)):'None from dated payments'):cash(horizonSeries.at(-1)?.balance)):'Unverified')+'</strong>'+
   '<small>'+(isCash&&firstNegative?'Projected cash below $0 · not a guaranteed outcome':
    isCash?'Excludes unplanned purchases and unconfirmed costs':'Future card charges remain estimates')+'</small></div>'+
  '</div></section>';
}
function eventDirection(e){
 if(['income','refund','transfer_in','card_refund'].includes(e.kind))return 'incoming';
 if(e.kind==='card_purchase')return 'outgoing';
 return 'outgoing';
}
function connectionPanel(s){
 const list=activeAccounts(s),real=live(),source=available(),
  count=list.length,
  status=real?
   count+' connected account'+(count===1?'':'s')+
    (s.lastSuccessfulSync?' · last synced '+escapeHTML(new Date(s.lastSuccessfulSync).toLocaleString()):' · sync time unavailable'):
   'Showing sample data. Select Real to work with your connected bank accounts.';
 return '<section class="panel mini-panel" aria-label="Bank connection status">'+
  '<div class="section-title"><h2>Bank connections</h2></div>'+
  '<p>'+status+'</p>'+
  (source?'<a class="btn" href="/bank-connect">Manage connections →</a>':
   '<span class="status-tag warn">Real bank data is not connected</span>')+
  '</section>';
}

function cardStatementPreview(s,bundle,cardId){
 const next=window.HouseholdPaymentObligations.upcomingStatementsForCard(
  bundle?.payments?.statements,cardId,s.asOf,2);
 if(!next.length)return '<p class="card-preview-placeholder">Save the billing period and payment dates to see posted spending and projected card payments.</p>';
 return '<div class="card-statement-previews">'+next.map((p,i)=>
  '<div class="card-statement-preview" aria-label="'+escapeHTML(p.cardName)+' statement estimate">'+
   '<div class="card-preview-top"><span>'+(i===0?'NEXT CARD BILL':'FOLLOWING CARD BILL')+
    '</span><span class="status-tag '+(p.confirmed?'good':'warn')+'">'+
    (p.confirmed?'ISSUED AMOUNT ENTERED':'PAYMENT ESTIMATE')+'</span></div>'+
   '<strong class="card-preview-amount">'+cash(p.statementBalance)+'</strong>'+
   '<div class="card-preview-line"><span>Estimated checking withdrawal</span><strong>'+
    (p.autopayEnabled?cash(p.amount):'None · autopay off')+'</strong></div>'+
   '<div class="card-preview-line"><span>Payment method</span><strong>'+
    escapeHTML(({statement:'Full statement',full:'Full outstanding',minimum:'Minimum',fixed:'Fixed amount'})[p.method]||p.method)+'</strong></div>'+
   '<div class="card-preview-line"><span>Billing period</span><strong>'+
    escapeHTML(dayLabel(p.periodStart))+' – '+escapeHTML(dayLabel(p.periodEnd))+'</strong></div>'+
   '<div class="card-preview-line"><span>Period status</span><strong>'+
    (p.periodComplete?'Closed · all retrieved posted charges':'Open · posted charges to date')+'</strong></div>'+
   '<div class="card-preview-line"><span>Actual posted purchases</span><strong>'+cash(p.purchases)+'</strong></div>'+
   '<div class="card-preview-line"><span>Actual posted refunds</span><strong>−'+cash(p.refunds)+'</strong></div>'+
   '<div class="card-preview-line"><span>Actual net period spending</span><strong>'+cash(p.actualPeriodNet)+'</strong></div>'+
   '<div class="card-preview-line"><span>Unposted predicted card spending</span><strong>'+
    cash(p.estimatedCharges)+'</strong></div>'+
   '<div class="card-preview-line"><span>Payment due date</span><strong>'+
    escapeHTML(dateLong(p.dueDate))+'</strong></div>'+
   '<div class="card-preview-line"><span>Payment status</span><strong>'+
    (p.alreadyPaid?(p.paymentStatus==='pending'?'Received · pending ':'Actual posted ')+escapeHTML(dayLabel(p.actualPaymentDate))+' · '+cash(p.actualPaymentAmount):
     p.autopayEnabled?'Planned '+escapeHTML(dayLabel(p.withdrawalDate))+' · '+escapeHTML(p.fromName):
     'No autopay · no withdrawal planned')+'</strong></div>'+
   (p.alreadyPaid&&Math.abs(p.actualPaymentAmount-p.amount)>.011?
    '<p class="card-preview-caveat">'+
     (p.confirmed&&p.method==='statement'&&p.actualPaymentAmount<p.amount-.011?
      'The recorded payment is below the entered issued statement amount. Check with the issuer whether a balance remains.':
      'The recorded bank payment differs from Ledger’s planned amount. The difference alone does not establish an unpaid balance.')+
    '</p>':'')+
   (!p.alreadyPaid&&p.lastPostedPayment?
    '<p class="card-preview-caveat">Last actual card payment: '+
     escapeHTML(dayLabel(p.lastPostedPayment.date))+' · '+cash(p.lastPostedPayment.amount)+
     ' from '+escapeHTML(p.fromName)+'.</p>':'')+
   '<details class="card-actual-transactions"><summary>Review '+p.postedTransactions.length+
    ' actual card transactions in this period</summary>'+
    (p.postedTransactions.length?p.postedTransactions.map(t=>
     '<div class="card-actual-line"><span>'+escapeHTML(dayLabel(t.date))+
      ' · '+escapeHTML(t.merchant)+'</span><strong>'+
      (t.type==='refund'?'−':'')+cash(t.amount)+'</strong></div>').join(''):
     '<p>No settled card purchases or refunds found for this cycle.</p>')+
    '</details>'+
   '<details class="card-scheduled-transactions"><summary>Review '+(p.predictedTransactions||[]).length+
    ' specifically predicted card transactions in this period</summary>'+
    ((p.predictedTransactions||[]).length?p.predictedTransactions.map(t=>
     '<div class="card-actual-line"><span>'+escapeHTML(dayLabel(t.date))+
      ' · '+escapeHTML(t.merchant)+'</span><strong>'+
      (t.type==='refund'?'−':'')+cash(t.amount)+'</strong></div>').join(''):
     '<p>No future dated card transactions are predicted for this statement.</p>')+
    '</details>'+
      (p.pendingExcluded?'<p class="card-preview-caveat">'+p.pendingExcluded+
    ' pending card transaction(s) excluded until posted.</p>':'')+
   '<p class="card-preview-caveat">No average historic spending allowance or generic card-spending guess is added to this calculation.</p>'+
      '<p class="card-preview-caveat">'+(p.confirmed?
    'Issued statement amount supplied by you. Actual card purchases are listed separately.':
    'The actual net charges are based on retrieved posted bank transactions. The payment estimate can differ due to prior balances, fees, interest or unplanned future card purchases.')+
   ' Future autopay dates are user-entered plans; actual dates become known when the bank posts the payment.</p>'+
  '</div>').join('')+'</div>';
}
function configureCardFields(form){
 if(!form)return;
 const method=form.querySelector('[name=method]')?.value||'';
 const auto=form.querySelector('[name=autopayEnabled]')?.value||'';
 for(const [selector,show] of [['[data-card-minimum]',method==='minimum'],['[data-card-fixed]',method==='fixed'],
  ['[data-card-funding]',auto==='yes']]){
  const el=form.querySelector(selector);if(!el)continue;
  el.hidden=!show;const input=el.querySelector('input,select');if(input)input.required=show;
 }
 const guidance=form.querySelector('[data-card-guidance]');
 if(guidance)guidance.textContent=!auto||!method?
  'Choose autopay and payment amount to preview what Ledger will predict.':
  auto==='no'?'Statement preview only. No checking withdrawal is predicted.':
  method==='statement'?'A linked checking payment will be predicted for the statement balance; unknown future purchases remain estimates.':
  method==='full'?'A linked checking payment is estimated from outstanding card debt and known future activity.':
  method==='minimum'?'The entered minimum is a forecast assumption; confirm it with the issuer each cycle.':
  'The entered fixed amount will be predicted as a checking withdrawal.';
}
function priorCardCycles(bundle,cardId){
 const cycles=(bundle?.payments?.historyStatements||[]).filter(x=>String(x.cardId)===String(cardId)).slice(0,6);
 if(!cycles.length)return '<p class="card-preview-caveat">Earlier billing periods will appear as posted card transactions become available.</p>';
 return '<details class="card-history" data-card-history><summary>Previous billing periods ('+cycles.length+')</summary>'+
  '<p class="card-preview-caveat">Reconstructed net card purchases are not issued statement balances. Carried balances, fees, interest and incomplete history may differ.</p>'+
  cycles.map(p=>'<div class="card-preview-line"><span>'+
   escapeHTML(dayLabel(p.periodStart))+' – '+escapeHTML(dayLabel(p.periodEnd))+
   ' · '+p.count+' posted transaction'+(p.count===1?'':'s')+'</span><strong>'+
   (p.count?cash(p.netActivity):'No records · coverage unknown')+(p.issuedBalance!==null?' · Issued '+cash(p.issuedBalance):'')+
   '</strong></div>').join('')+'</details>';
}
function autopayPanel(s,bundle){
 const cards=activeAccounts(s).filter(a=>accountType(a)==='credit'),
  cashAccounts=activeAccounts(s).filter(a=>accountType(a)==='cash'),
  rules=state().predictions?.paymentRules||{};
 const options=value=>cashAccounts.map(a=>'<option value="'+escapeHTML(a.id)+'" '+
  (String(value)===String(a.id)?'selected':'')+'>'+escapeHTML(a.name)+'</option>').join('');
 const forms=cards.map(a=>{
  const v=rules[a.id]||{},configured=Boolean(window.HouseholdPaymentObligations.ready(rules[a.id],a,activeAccounts(s)));
  const auto=rules[a.id]?(v.autopayEnabled===false?'no':'yes'):'',method=String(v.method||'');
  const sel=(a,b)=>a===b?' selected':'';
  const oldClose=v.billingEndDate||v.lastStatementClose||'';
  const oldStart=v.billingStartDate||(oldClose?
   shiftDay(window.HouseholdPaymentObligations.closeFor(
    window.HouseholdPaymentObligations.plus(oldClose,-1).slice(0,7),
    Number(v.closingDay||oldClose.slice(8,10))),1):'');
  const paying=v.fromAccountId||state().predictions?.primaryAccountId||cashAccounts[0]?.id;
  return '<form class="card-rule-form" data-card-rule="'+escapeHTML(a.id)+'">'+
   '<div class="section-title"><h2>'+escapeHTML(a.name)+'</h2>'+
    badge({label:configured?(v.autopayEnabled===false?'STATEMENT ONLY':'PAYMENT PLANNED'):'SETUP REQUIRED',
     css:configured?'good':'warn'})+'</div>'+
   '<p class="lead">Set up the next card statement and payment. Only confirmed details are treated as known; estimated amounts remain estimates. No payment is sent to your bank.</p>'+
   '<section class="card-setup-step"><h3>1. Statement dates</h3><div class="card-fields">'+
   '<label>Billing period starts<input name="billingStartDate" type="date" value="'+escapeHTML(oldStart)+'" required></label>'+
   '<label>Billing period ends / statement closes<input name="billingEndDate" type="date" value="'+escapeHTML(oldClose)+'" required></label>'+
   '</div></section><section class="card-setup-step"><h3>2. Payment plan</h3><div class="card-fields">'+
   '<label>Statement payment due date<input name="nextDueDate" type="date" value="'+escapeHTML(v.nextDueDate||v.nextPaymentDate||'')+'" required></label>'+
   '<label>Planned autopay withdrawal date (until bank posts it)<input name="nextPaymentDate" type="date" value="'+escapeHTML(v.nextPaymentDate||'')+'" required></label>'+
   '<label>Does this card autopay?<select name="autopayEnabled" required>'+
    '<option value="">Choose yes or no</option>'+
    '<option value="yes"'+sel('yes',auto)+'>Yes · predict the withdrawal</option>'+
    '<option value="no"'+sel('no',auto)+'>No · statement preview only</option></select></label>'+
   '<label>Payment amount method<select name="method" required>'+
    '<option value="">Choose method</option>'+
    '<option value="statement"'+sel('statement',method)+'>Full statement balance</option>'+
    '<option value="full"'+sel('full',method)+'>Full outstanding card balance</option>'+
    '<option value="minimum"'+sel('minimum',method)+'>Minimum payment</option>'+
    '<option value="fixed"'+sel('fixed',method)+'>Fixed dollar amount</option></select></label>'+
   '</div></section><section class="card-setup-step"><h3>3. Paying account and amount</h3><div class="card-fields">'+
   '<label data-card-funding hidden>Paying account<select name="fromAccountId"><option value="">Choose paying account</option>'+options(v.fromAccountId||'')+'</select></label>'+
   '<label data-card-minimum hidden>Minimum payment ($)<input name="minimumAmount" type="number" min=".01" step=".01" value="'+escapeHTML(v.minimumAmount||'')+'"></label>'+
   '<label data-card-fixed hidden>Fixed payment ($)<input name="fixedAmount" type="number" min=".01" step=".01" value="'+escapeHTML(v.fixedAmount||'')+'"></label>'+
   '<label>Issued statement balance (optional, $)<input name="lastStatementBalance" type="number" min="0" step=".01" value="'+escapeHTML(v.lastStatementBalance??'')+'" placeholder="Calculated automatically"></label>'+
   '</div></section><p class="card-setup-guidance" data-card-guidance role="status"></p>'+
   cardStatementPreview(s,bundle,a.id)+priorCardCycles(bundle,a.id)+
   '<div class="card-form-actions"><button type="submit" class="btn primary">'+
    (configured?'Update billing cycle':'Save billing cycle')+'</button>'+
    (configured?'<button type="button" class="btn" data-remove-card-rule="'+escapeHTML(a.id)+'">Remove prediction</button>':'')+
    '<span class="status-tag">FORECAST ONLY · NO BANK PAYMENT INITIATED</span></div></form>';
 }).join('');
 const missing=cards.filter(a=>!window.HouseholdPaymentObligations.ready(rules[a.id],a,activeAccounts(s)));
 return '<details class="panel planner-settings" id="card-autopay"'+(missing.length?' open':'')+'><summary>Credit-card statements & autopay '+
  '<span class="status-tag '+(missing.length?'warn':'good')+'">'+
   (cards.length?missing.length+' NEED SETUP':'CONNECT A CARD')+'</span></summary>'+
  '<p class="lead">A connected card shows actual bank balances and history immediately, but future card activity is excluded until setup is complete. Card payments are a single linked transfer, not an additional purchase.</p>'+
  (cards.length?forms:'<p class="lead">No credit cards connected yet. Add one from Bank connections.</p>')+'</details>';
}
function auditPanel(account){
 const report=auditAccount===String(account.id)?audit:null;
 const meta=auditAccount===String(account.id)?auditMeta:null;
 const issues=report?.issues||[];
 const issueLine=item=>'<div class="audit-issue"><strong>'+escapeHTML(item.merchant||'Expected payment')+
  '</strong><span>'+escapeHTML(dateLong(item.date))+' · '+escapeHTML(item.kind)+
  (item.actual!==undefined?' · posted '+cash(item.actual):'')+
  (item.expected!==undefined?' · forecast '+cash(item.expected):'')+'</span></div>';
 const result=!report?'':report.status==='insufficient-history'?
  '<p class="audit-footnote">Not enough complete historical months to measure recurring-payment accuracy for this account. This is not a passing score.</p>':
  '<div class="audit-grid">'+
   '<div><span>Correct dated forecasts</span><strong>'+report.totals.matched+' / '+report.totals.predicted+'</strong><small>'+
    (report.matchRate===null?'Not measurable':report.matchRate+'% matched')+'</small></div>'+
   '<div><span>Eligible recurring payments found</span><strong>'+report.totals.matched+' / '+report.totals.eligible+'</strong><small>'+
    (report.coverageRate===null?'Not measurable':report.coverageRate+'% captured')+'</small></div>'+
   '<div><span>Needs investigation</span><strong>'+
    (report.totals.missed+report.totals.changed+report.totals.extra+report.totals.duplicates)+
    '</strong><small>'+report.totals.missed+' missed · '+report.totals.changed+' amount changes · '+
    report.totals.extra+' unmatched · '+report.totals.duplicates+' duplicates</small></div></div>'+
   '<p class="audit-footnote">Checked '+report.periods.map(escapeHTML).join(', ')+
   '. '+report.excludedWindows+' month(s) skipped for insufficient bank-history coverage. '+
   report.cardSettlements+' historical credit-card settlement(s) observed, but not scored without archived statement amounts.</p>'+
   (issues.length?'<div class="audit-issues"><h3>Items to review</h3>'+
    issues.map(issueLine).join('')+
    (report.issueCount>issues.length?'<p class="audit-footnote">Showing '+issues.length+' of '+report.issueCount+' issues.</p>':'')+
    '</div>':'<p class="audit-footnote">No missed or duplicate routine payments were found in the eligible history.</p>');
 return '<details class="panel planner-settings" id="accuracy-audit" aria-label="Historical prediction accuracy"'+(report||meta?' open':'')+'>'+
  '<summary>Prediction accuracy <span class="status-tag">OPTIONAL CHECK</span></summary>'+
  '<p class="lead">Test earlier forecasts against payments that later posted. Each month is tested using only transactions already known before that month.</p>'+
  (meta?'<p class="audit-run-status" role="status" aria-live="polite">'+
   escapeHTML('Check '+meta.number+(auditError?' failed':' completed')+' · '+meta.checkedAt+
    (meta.number>1&&!auditError?(meta.unchanged?' · Results unchanged':' · Results updated'):'')+'.')+'</p>':'')+
  (auditError&&auditAccount===String(account.id)?'<p class="audit-footnote">'+escapeHTML(auditError)+'</p>':'')+
  result+
  '<div class="card-form-actions"><button type="button" class="btn" data-run-backtest>'+
   (report?'Run check again':'Run historical check')+'</button></div>'+
  '<p class="audit-footnote">Checks dates and amounts, not historical bank balances. It excludes variable shopping and cannot verify old card statements without historical statement records. A recheck uses the bank history already loaded; to include new bank transactions in Real mode, use Refresh bank first. Nothing is saved or sent to another service.</p></details>';
}
function accountSelect(accounts,value,name,allowAll=false){
 return '<select name="'+escapeHTML(name)+'" '+(name==='transactionFilter'?'id="transaction-filter" data-transaction-filter':'')+'>'+
  (allowAll?'<option value="all"'+(value==='all'?' selected':'')+'>All accounts</option>':'')+
  accounts.map(a=>'<option value="'+escapeHTML(a.id)+'"'+(String(value)===String(a.id)?' selected':'')+'>'+
   escapeHTML(a.name)+'</option>').join('')+'</select>';
}
function futureRows(bundle,s){
 const accounts=activeAccounts(s),labels=new Map(accounts.map(a=>[String(a.id),a.name]));
 const rows=[],projection=bundle?.projection;
 if(!projection)return rows;
 const monthEnd=shiftDay(s.asOf,horizon);
 for(const p of projection.plans||[]){
  if(p.bankObservedPending||p.date<s.asOf||p.date>monthEnd)continue;
  const key=window.HouseholdPlannerTransactions.keyMovement(p.id);
  rows.push({key,kind:'movement',id:p.id,date:p.date,amount:p.amount,
   merchant:p.merchant||(p.kind==='card_payment'?'Credit-card payment':'Account transfer'),
   fromAccountId:String(p.fromAccountId),toAccountId:String(p.toAccountId),
   from:labels.get(String(p.fromAccountId))||p.fromAccountId,
   to:labels.get(String(p.toAccountId))||p.toAccountId,
   seriesKey:p.seriesKey||null,baseDate:p.baseDate||p.date,cadence:p.cadence||null,
   source:p.origin||p.source||null,amountEstimate:p.amountEstimate||null,
   recurringRuleId:p.recurringRuleId||null,
   sourceAccountId:String(p.sourceAccountId||p.fromAccountId||''),
   sourceMerchant:p.sourceMerchant||p.merchant,
   sourceType:p.sourceType||'transfer',
   addedId:p.id.startsWith('future|future-add|')?p.id.slice(7):null});
 }
 for(const e of projection.events||[]){
  if(e.transferGroupId||e.bankObservedPending||e.date<s.asOf||e.date>monthEnd)continue;
  const accountId=String(e.accountId||'');
  const key=e.predictionKey||window.HouseholdPlannerTransactions.keyEvent(e.id,accountId);
  rows.push({key,kind:'event',id:String(e.id||''),date:e.date,amount:e.amount,
   merchant:e.merchant||'Expected transaction',accountId,account:labels.get(accountId)||accountId,
   category:e.category||'Uncategorized',
   type:e.type==='transfer'?'transfer':e.kind==='card_refund'?'refund':
    e.kind==='card_purchase'?'expense':e.type==='refund'?'refund':
    e.type==='income'?'income':'expense',
   cashDirection:e.kind==='transfer_in'?'in':'out',
   seriesKey:e.seriesKey||null,baseDate:e.baseDate||e.date,cadence:e.cadence||null,
   amountEstimate:e.amountEstimate||null,
   recurringRuleId:e.recurringRuleId||null,
   sourceAccountId:String(e.sourceAccountId||e.accountId||''),
   sourceMerchant:e.sourceMerchant||e.merchant,
   sourceType:e.sourceType||e.type,source:e.source||null,
   addedId:String(e.id||'').startsWith('future-add|')?String(e.id):null});
 }
 return rows.sort((a,b)=>a.date.localeCompare(b.date)||a.merchant.localeCompare(b.merchant)||a.key.localeCompare(b.key));
}
// One canonical set of projected cash bills for Home and Bills. Card purchases
// are NOT checking bills; a linked cash-to-card settlement counts exactly once.
function forecastCashBills(bundle,s,accountId=''){
 const accounts=new Map(activeAccounts(s).map(a=>[String(a.id),a]));
 const cardPlans=new Set((bundle?.projection?.plans||[]).filter(p=>
  accounts.has(String(p.fromAccountId))&&accounts.has(String(p.toAccountId))&&
  accountType(accounts.get(String(p.fromAccountId)))==='cash'&&
  accountType(accounts.get(String(p.toAccountId)))==='credit')
  .map(p=>String(p.id)));
 return futureRows(bundle,s).filter(row=>{
  if(row.kind==='movement')return cardPlans.has(String(row.id))&&
   (!accountId||String(row.fromAccountId)===String(accountId));
  return row.type==='expense'&&accountType(accounts.get(String(row.accountId))||{})==='cash'&&
   (!accountId||String(row.accountId)===String(accountId));
 }).map(row=>({...row,cardBill:row.kind==='movement'}));
}
// Summary reports recurring or explicitly scheduled expenses on ALL accounts.
// It excludes cash-to-card settlements, internal transfers, and unplanned shopping.
// Never infer a bill from its category or merchant text alone.
function postedScheduledBills(posted,s,settlements,{includePending=false,matches=[]}={}){
 const accounts=activeAccounts(s),byId=new Map(accounts.map(a=>[String(a.id),a])),
  rules=state().predictions?.futureRecurringRules||[],
  T=window.HouseholdPlannerTransactions,
  canonical=new Map();
 for(const match of matches||[]){
  const id=String(match.bankId||''),rule=rules.find(r=>String(r.id)===String(match.ruleId));
  if(!id||!rule||rule.kind==='movement'||!(rule.type==='expense'||
     rule.type==='transfer'&&rule.cashDirection==='out'))continue;
  if(!canonical.has(id))canonical.set(id,new Set());
  canonical.get(id).add(String(rule.id));
 }
 return posted.flatMap(row=>{
  const account=byId.get(T.accountRef(row.accountId||row.account,accounts)),
   amount=Number(row.amount);
  if(!account||(!includePending&&row.pending)||row.pairedTransactionId||
     T.bankDirection(row)!=='expense'||settlements.has(String(row.id))||
     row.accountingKind==='card_payment'||
     // An outgoing, unpaired Zelle-like transfer may be a confirmed expense.
     // Never mistake a linked transfer to another household account for one.
     (row.accountingKind==='internal_transfer'&&
      (row.type!=='transfer'||row.cashDirection!=='out'||
       byId.has(String(row.toAccountId||''))))||
     !Number.isFinite(amount)||amount<=0)return [];
  // Only a uniquely matched saved expense schedule confirms historic bills;
  // other posted expenses, including card purchases, remain in Spending.
  const matching=T.historicalScheduleMatches(row,accounts,rules)
   .filter(rule=>rule.kind!=='movement'&&
    (rule.type==='expense'||rule.type==='transfer'&&rule.cashDirection==='out')),
   verified=canonical.get(String(row.id)),
   verifiedRules=verified?.size===1?rules.filter(r=>verified.has(String(r.id))&&
    String(r.originalAccountId||r.accountId||r.fromAccountId)===String(account.id)):[];
  if(verified?.size>1||verifiedRules.length>1||
     verifiedRules.length&&matching.length&&
     matching.some(r=>String(r.id)!==String(verifiedRules[0].id)))return [];
  const rule=verifiedRules[0]|| (matching.length===1?matching[0]:null);
  if(!rule)return [];
  return [{row,amount,rule,verified:Boolean(verifiedRules.length),category:
   model.canonicalCategory(state(),rule.category||row.category)||'Other'}];
 });
}
// Read-only Budget estimates use canonical future expense events, not
// a separate budget forecast. Transfers and card settlements are excluded.
function forecastBudgetExpenses(bundle,s,posted,settlements,months,accountId='all'){
 if(!bundle?.projection)return [];
 const T=window.HouseholdPlannerTransactions,
  rules=new Map((state().predictions?.futureRecurringRules||[])
   .filter(r=>r.kind!=='movement').map(r=>[String(r.id),r])),
  additions=new Map((state().predictions?.futureTransactionAdds||[])
   .map(a=>[String(a.id),a])),
  eventCategories=new Map((bundle.projection.events||[])
   .filter(e=>!e.transferGroupId).map(e=>[String(e.id),e.category])),
  postedBills=postedScheduledBills(posted,s,settlements,{
    includePending:true,matches:bundle?.budgetBillMatches}),seen=new Set(),
  linkedForecastIds=new Set((bundle?.budgetBillMatches||[])
   .map(m=>String(m.eventId||'')));
 const forecast=futureRows(bundle,s).flatMap(row=>{
  if(row.kind!=='event'||!['expense','refund'].includes(row.type)||
   linkedForecastIds.has(String(row.id))||
   !months.has(row.date.slice(0,7))||
   (accountId!=='all'&&String(row.accountId)!==String(accountId))||
   seen.has(row.key))return [];
  seen.add(row.key);
  const rule=rules.get(String(row.recurringRuleId));
  if(row.type==='expense'&&rule&&postedBills.some(p=>
   String(p.rule?.id)===String(rule.id)&&
   T.postedWithinMatchWindow(rule,p.row,row.date,row.amount,
    (rule.exampleIds||[]).map(String).includes(String(p.row.id)))))return [];
  const amount=Number(row.amount);
  if(!Number.isFinite(amount)||amount<=0)return [];
  const sourceCategory=rule?.category||eventCategories.get(String(row.id))||
   additions.get(String(row.id))?.category;
  let name=model.canonicalCategory(state(),sourceCategory)||'Other';
  if(['Income','Transfer'].includes(name))name='Other';
  return [{id:row.id,type:row.type,kind:row.kind,name,
   accountId:row.accountId,recurringRuleId:row.recurringRuleId,amount:row.amount,
   cents:window.HouseholdAccounting.forecastSpendingCents(row),
   date:row.date,merchant:row.merchant,key:row.key}];
 });
 const byBank=new Map(postedBills.map(b=>[String(b.row.id),b]));
 const countedBankIds=new Set(posted.filter(r=>{
  const bill=byBank.get(String(r.id));
  return categorySpendingCents(r,settlements,bill)>0||
   pendingBudgetCents(r,settlements,bill)>0;
 }).map(r=>String(r.id)));
 const gaps=T.budgetObligationGaps({
  asOf:s.asOf,months,accountId,accounts:activeAccounts(s),
  bankRows:posted,countedBankIds,projected:forecast,
  predictions:state().predictions||{},billMatches:bundle?.budgetBillMatches||[],
  overduePayments:bundle?.overduePayments||[]
 });
 return forecast.concat(gaps.map(g=>({
  ...g,name:['Income','Transfer'].includes(g.name)?'Other':
   model.canonicalCategory(state(),g.name)||'Other'
 })));
}
function cadenceOption(cadence){
 return {'weekly':'weekly','every 2 weeks':'biweekly',biweekly:'biweekly',
  'every 4 weeks':'every-4-weeks','every-4-weeks':'every-4-weeks',monthly:'monthly',
  'twice monthly':'twice-monthly','twice-monthly':'twice-monthly',quarterly:'quarterly',
  semiannual:'semiannual',annual:'annual'}[String(cadence||'').toLowerCase()]||'monthly';
}
function frequencyChoices(value,includeOnce=false){
 const labels={once:'One time',weekly:'Every week',biweekly:'Every 2 weeks',
  'every-4-weeks':'Every 4 weeks (28 days)',
  'twice-monthly':'Twice monthly (two dates)',monthly:'Every month',
  quarterly:'Every 3 months',semiannual:'Every 6 months',annual:'Every year'};
 return '<select name="frequency" data-frequency>'+Object.entries(labels)
  .filter(([key])=>includeOnce||key!=='once')
  .map(([key,label])=>'<option value="'+key+'"'+(key===value?' selected':'')+'>'+
    escapeHTML(label)+'</option>').join('')+'</select>';
}
// Select posted bank examples to teach one forecast which Plaid payee names
// belong to it. Amounts may vary. All selection stays in forecast settings.
function historyLinkField(selected=[]){
 return '<details class="future-examples future-history-link" data-history-link open>'+
  '<summary>Link related actual transactions (optional)</summary>'+
  '<p class="audit-footnote">Choose previous deposits or bills that belong to THIS prediction, even if the amount or bank description differs. This prevents duplicate predictions. The app never changes the posted transactions.</p>'+
  '<label>Search bank description<input type="search" data-history-link-search placeholder="Search payroll, utility company, or payee"></label>'+
  '<div data-history-link-results></div>'+
  '</details>';
}
function checkedHistoryIds(form){
 try{return new Set(JSON.parse(form?.dataset?.linkedExampleIds||'[]'))}catch{return new Set()}
}
function linkedHistoryIds(form){return [...checkedHistoryIds(form)]}
function updateHistoryLinks(form){
 const wrapper=form?.querySelector('[data-history-link]');if(!wrapper||wrapper.hidden)return;
 const accounts=activeAccounts(snapshot()),tools=window.HouseholdPlannerTransactions,
  search=String(wrapper.querySelector('[data-history-link-search]')?.value||'').trim(),
  transfer=form.querySelector('[name=type]')?.value==='transfer',
  accountId=String(form.querySelector('[name='+ (transfer?'fromAccountId':'accountId')+']')?.value||''),
  merchant=form.querySelector('[name=merchant]')?.value||'',
  kind=transfer?'movement':'event',type=transfer?'transfer':form.querySelector('[name=type]')?.value||'expense',
  chosen=checkedHistoryIds(form),matches=tools.findExamples(model.records(state()),
   {kind,accountId,fromAccountId:accountId,type,merchant},accounts,search),
  shown=new Map([...matches].map(t=>[String(t.id),t])),
  original=model.records(state());
 // Don't discard user-selected aliases when searching for more bank names.
 for(const id of chosen){
  if(!shown.has(id)){
   const row=original.find(t=>String(t.id)===id);
   if(row)shown.set(id,{id:String(row.id),date:row.date,merchant:row.merchant,
    amount:row.amount,accountId,type:row.type});
  }
 }
 const holder=wrapper.querySelector('[data-history-link-results]');
 holder.innerHTML='<p class="audit-footnote">'+chosen.size+
  ' bank transaction'+(chosen.size===1?'':'s')+' linked · '+
  matches.length+' possible match'+(matches.length===1?'':'es')+
  ' · select only entries for this payment</p>'+
  ([...shown.values()].map(t=>'<label class="future-history-choice"><input type="checkbox" name="examples" data-history-example value="'+escapeHTML(t.id)+'"'+
   (chosen.has(String(t.id))?' checked':'')+'> '+
   escapeHTML(dayLabel(t.date))+' · '+escapeHTML(t.merchant)+
   ' · '+cash(t.amount)+'</label>').join('')||
   '<p class="audit-footnote">No matching posted bank transactions. Try a different payee search, or save without linking.</p>');
}
function updateFuturePostingDate(form){
 const holder=form?.querySelector('[data-future-posting-date]');
 if(!holder)return;
 const fields=Object.fromEntries(new FormData(form)),date=fields.date,
  direction=fields.type==='income'||fields.type==='refund'||
   fields.type==='transfer'&&fields.cashDirection==='in'?'in':'out',
  posting=window.HouseholdPlannerTransactions.forecastBusinessDate(date,snapshot().asOf,direction);
 holder.hidden=!date||posting===date;
 holder.textContent=holder.hidden?'':'Expected bank posting: '+dateLong(posting)+
  ' (weekend or bank holiday adjustment)';
}
document.addEventListener('input',e=>{
 if(e.target.matches?.('[data-future-edit-form] [name=date]'))
  updateFuturePostingDate(e.target.closest('form'));
});
document.addEventListener('change',e=>{
 if(e.target.matches?.('[data-future-edit-form] [name=date],[data-future-edit-form] [name=type],[data-future-edit-form] [name=cashDirection]'))
  updateFuturePostingDate(e.target.closest('form'));
});
function editorFor(row,s,records,opts={}){
 const accounts=activeAccounts(s),isMovement=row.kind==='movement';
 const kind=row.type||'expense',merchant=row.merchant,
  savedDate=state().predictions?.futureTransactionEdits?.[row.key]?.date,
  // Retain the owner's requested date when a weekend/holiday moved its
  // expected bank posting. A carried past-due occurrence still starts today.
  date=savedDate>=s.asOf?savedDate:row.date;
 const options=['expense','income','refund','transfer'].map(type=>
  '<option value="'+type+'"'+(kind===type?' selected':'')+'>'+
  ({expense:'Withdrawal / purchase',income:'Deposit',refund:'Refund',transfer:'Single-account transfer'}[type])+'</option>').join('');
 const keys='<input type="hidden" name="key" value="'+escapeHTML(row.key)+'">';
 const common='<label>Date<input type="date" name="date" value="'+escapeHTML(date)+'" max="'+escapeHTML(shiftDay(s.asOf,horizon))+'" min="'+
  escapeHTML(s.asOf)+'" required></label>'+
  '<label>Amount ($)<input type="number" name="amount" min="0.01" max="999999999" step="0.01" value="'+
   escapeHTML(row.amount)+'" required></label>';
 const fields=isMovement?
  '<label>From account'+accountSelect(accounts,row.fromAccountId,'fromAccountId')+'</label>'+
  '<label>To account'+accountSelect(accounts,row.toAccountId,'toAccountId')+'</label>'+
  '<label>Description<input name="merchant" maxlength="160" value="'+escapeHTML(merchant)+'" required></label>'+
  common:
  '<label>Description<input name="merchant" maxlength="160" value="'+escapeHTML(merchant)+'" required></label>'+
  '<label>Transaction type<select name="type">'+options+'</select></label>'+
  '<label>Account'+accountSelect(accounts,row.accountId,'accountId')+'</label>'+
  common+
  '<label>Transfer direction<select name="cashDirection"><option value="out"'+(row.cashDirection==='out'?' selected':'')+
   '>Money out</option><option value="in"'+(row.cashDirection==='in'?' selected':'')+'>Money in</option></select></label>';
 const currentSeries=row.seriesKey?state().predictions?.futureSeriesEdits?.[row.seriesKey]:null;
 const selectedRule=(state().predictions?.futureRecurringRules||[]).find(r=>r.id===row.recurringRuleId);
 const cadence=selectedRule?.frequency||cadenceOption(row.cadence);
 const scope=opts.oneOnly?
  '<fieldset class="future-scope plan-single-scope"><legend>Change affects</legend>'+
   '<label><input type="radio" name="scope" value="one" checked> Only this payment</label>'+
   '</fieldset>':
  '<fieldset class="future-scope"><legend>Apply changes to</legend>'+
  '<label><input type="radio" name="scope" value="one" checked> This occurrence</label>'+
  '<label><input type="radio" name="scope" value="all"> All future occurrences</label>'+
  '</fieldset>'+
  '<div class="future-repeat-fields" hidden>'+
   '<div class="future-fields"><label>Repeat frequency'+frequencyChoices(cadence)+'</label>'+
   '<label class="future-second-day"'+(cadence==='twice-monthly'?'':' hidden')+'>Second day of month (1–31)'+
    '<input type="number" name="secondDay" min="1" max="31" value="'+escapeHTML(selectedRule?.secondDay||15)+'"></label></div>'+
   historyLinkField()+
  '</div>';
 return '<form class="future-edit-form" data-future-edit-form="'+escapeHTML(row.key)+'">'+keys+
  '<div class="future-fields">'+fields+'</div>'+
  '<p class="audit-footnote" data-future-posting-date'+(date===row.date?' hidden':'')+
   ' role="status">'+(date===row.date?'':'Expected bank posting: '+escapeHTML(dateLong(row.date)))+'</p>'+
  '<p class="audit-footnote">Forecast only · Bank records unchanged.'+
   (isMovement?' Both linked accounts update.':'')+'</p>'+
  '<div class="future-form-actions"><button class="btn primary" type="submit">Save changes</button>'+
   '<button class="btn" type="button" data-cancel-future>Cancel</button>'+
   (row.addedId?'<button class="btn" type="button" data-remove-added="'+escapeHTML(row.addedId)+'">Remove</button>':
    '<button class="btn" type="button" data-skip-future="'+escapeHTML(row.key)+'">Skip this occurrence</button>')+
   '<button class="btn" type="button" data-restore-future="'+escapeHTML(row.key)+'">Reset this occurrence</button>'+
   '</div>'+recurringDisclosure(scope+'<div class="future-form-actions">'+(currentSeries?'<button class="btn" type="button" data-reset-series="'+escapeHTML(row.seriesKey)+'">Reset all future changes</button>':'')+
   ((row.seriesKey||selectedRule)&&!(row.seriesKey||'').startsWith('autopay|')?
    '<button class="btn" type="button" data-remove-recurring="'+escapeHTML(row.key)+'">'+
     (row.type==='income'&&!row.recurringRuleId?'Remove inferred series':'Not recurring')+'</button>':'')+
   '</div>')+'</form>';
}

/*
 * ONE transaction detail surface for calendar, Predictions, bank history,
 * and saved predictions. Never copy a projected transaction into a second
 * editable state: every route resolves the canonical ledger identity.
 */
function recurringDisclosure(body){
 return '<details class="ledger-context-disclosure" data-transaction-recurring><summary>Recurring settings</summary>'+body+'</details>';
}
function detailShell(title,subtitle,body,status){
 return '<div class="transaction-overlay" data-transaction-overlay>'+
  '<button type="button" class="transaction-overlay-backdrop" data-close-transaction-detail aria-label="Close details"></button>'+
  '<section class="transaction-detail" role="dialog" aria-modal="true" aria-label="'+escapeHTML(title)+'">'+
  '<header class="transaction-detail-head"><div><small>'+escapeHTML(status)+'</small>'+
  '<h2>'+escapeHTML(title)+'</h2><p>'+escapeHTML(subtitle)+'</p></div>'+
  '<button type="button" class="transaction-detail-close" data-close-transaction-detail aria-label="Close transaction details">×</button></header>'+
  '<div class="transaction-detail-body">'+body+'</div></section></div>';
}
function relatedCardCalculation(bundle,row){
 if(row.kind!=='movement')return '';
 const detail=(bundle?.payments?.paymentDetails||[]).find(p=>String(p.id)===String(row.id));
 if(!detail)return '';
 const actual=detail.postedTransactions||[],scheduled=detail.predictedTransactions||[],
  net=arr=>Math.round(arr.reduce((n,t)=>n+(t.type==='refund'?-1:1)*Number(t.amount),0)*100)/100,
  entry=t=>'<div class="transaction-evidence-item"><span>'+
   escapeHTML(dayLabel(t.date))+' · '+escapeHTML(t.merchant||'Card transaction')+
   (t.type==='refund'?' · refund':'')+'</span><strong>'+
   (t.type==='refund'?'−':'')+cash(t.amount)+'</strong></div>';
 return '<details class="transaction-evidence" open><summary>What makes up this card payment?</summary>'+
  '<p>'+escapeHTML(detail.periodSource==='configured-statement'?'Statement period':'Activity window; issuer closing date is unconfirmed')+
   ': '+escapeHTML(dayLabel(detail.periodStart))+' – '+escapeHTML(dayLabel(detail.periodEnd))+'</p>'+
  '<div class="transaction-evidence-group"><strong>Actual posted card transactions</strong><strong>'+cash(net(actual))+'</strong></div>'+
  (actual.length?actual.map(entry).join(''):'<p>No posted purchases or refunds found.</p>')+
  '<div class="transaction-evidence-group"><strong>Predicted/recurring card transactions</strong><strong>'+cash(net(scheduled))+'</strong></div>'+
  (scheduled.length?scheduled.map(entry).join(''):'<p>No additional dated card charges forecast in this period.</p>')+
  '<div class="transaction-evidence-total"><span>Identifiable activity</span><strong>'+cash(net(actual)+net(scheduled))+'</strong></div>'+
  (Math.abs(Number(row.amount)-(net(actual)+net(scheduled)))>.011?
   '<p>Actual payment estimate differs from transaction total because of '+(detail.confirmed?
   'the separately confirmed issuer statement amount.':'the selected payment method, current card balance or a payment override.')+
   ' The forecast uses '+cash(row.amount)+'.</p>':'')+
  '<p>No historical-average spending allowance or synthetic purchases are added.</p></details>';
}
// The live forecast, not unedited schedule defaults, owns each occurrence:
 // edited dates/amounts and skipped payments are reflected here exactly.
// The same forecast row component is rendered in Calendar, Predictions, Reviews
// and advanced Predictions. All buttons resolve the same canonical ledger key.
// Put a personal note on the SAME title line as its merchant. Notes are
// cosmetic metadata and never change source bank transactions or forecasts.
function transactionTitleWithNote(name,key){
 return window.HouseholdPlannerTransactions.transactionTitle(name,key,transactionNote(key));
}
function editableForecastRow(row,opts={}){
 const isTransfer=row.kind==='movement',inbound=row.type==='income'||row.type==='refund';
 const kindLabel=isTransfer?'Linked transfer':row.type==='income'?'Deposit':
  row.type==='refund'?'Refund':'Withdrawal / purchase';
 const subtitle=kindLabel+' · '+(isTransfer?row.from+' → '+row.to:row.account||'Account')+
  (row.recurringRuleId?' · Repeats':row.seriesKey?' · Auto-detected':' · One time');
 return '<div class="unified-payment-row'+(opts.kind==='schedule'?' schedule-occurrence-entry':'')+
  '" data-inline-row-wrapper data-payment-key="'+escapeHTML(row.key)+'">'+
  '<button type="button" class="unified-payment-trigger ledger-transaction-row" '+
   (opts.advanced?'data-edit-future="'+escapeHTML(row.key)+'" ':'')+
   'data-open-transaction="'+escapeHTML(row.key)+
  '" aria-expanded="false"'+(opts.kind==='schedule'?' data-schedule-occurrence-key="'+escapeHTML(row.key)+'"':'')+'>'+
  '<span class="unified-payment-date future-date ledger-transaction-date">'+escapeHTML(dayLabel(row.date))+'</span>'+
  '<span class="unified-payment-name ledger-transaction-identity">'+
   transactionTitleWithNote(row.merchant,forecastNoteKey(row.key))+
   '<small>'+escapeHTML(subtitle)+'</small></span>'+
  '<span class="unified-payment-value ledger-transaction-amount future-amount'+(inbound?' incoming':'')+'">'+
   (inbound?'+':'−')+cash(row.amount)+'</span>'+
  '<span class="unified-payment-chevron ledger-transaction-action" aria-hidden="true"><span class="payment-edit-cue">Edit</span><span class="payment-edit-arrow">⌄</span></span></button></div>';
}
function scheduleOccurrencesHtml(bundle,s,rule){
 if(!rule)return '';
 const occurrences=futureRows(bundle,s).filter(r=>String(r.recurringRuleId||'')===String(rule.id));
 return '<section class="schedule-occurrence-section" aria-label="Upcoming payments">'+
  '<div class="schedule-occurrence-heading"><h3>Upcoming payments</h3><span>'+
   occurrences.length+' in next '+horizon+' days</span></div>'+
  '<p>Click a payment to edit its actual date, amount or account. Save applies only to that occurrence; other dates stay unchanged.</p>'+
  (occurrences.length?'<div class="unified-payment-list">'+occurrences.map(r=>editableForecastRow(r,{kind:'schedule'})).join('')+'</div>':
   '<p class="schedule-occurrence-empty">No future payments in this forecast window. Payments may have posted, been skipped, or be beyond the selected period.</p>')+
  '</section>';
}


function universalCreateForm(s,preset={}){
 const accounts=activeAccounts(s),chosen=preset.accountId||selected(s)?.id||accounts[0]?.id,
  other=accounts.find(a=>String(a.id)!==String(chosen))?.id||chosen;
 const choices=[['once','One time'],['weekly','Weekly'],['biweekly','Every 2 weeks'],
  ['every-4-weeks','Every 4 weeks'],['monthly','Monthly'],['quarterly','Every 3 months'],
  ['annual','Yearly']];
 return '<form class="calendar-quick-form universal-form" data-calendar-quick-form="add" data-quick-kind="'+
  escapeHTML(preset.type||'expense')+'"><p class="transaction-detail-help">Only your forecast will change. No money will move.</p>'+
  '<div class="calendar-quick-fields">'+
  '<label>Type<select data-calendar-type name="type">'+[['expense','Money out'],['income','Money in'],['refund','Refund'],['transfer','Between accounts']]
   .map(([id,label])=>'<option value="'+id+'"'+((preset.type||'expense')===id?' selected':'')+'>'+label+'</option>').join('')+'</select></label>'+
  '<label>Description<input name="merchant" required maxlength="160" value="'+escapeHTML(preset.merchant||'')+'" placeholder="Mortgage, paycheck, insurance…"></label>'+
  '<label>Amount ($)<input name="amount" required type="number" min=".01" max="999999999" step=".01" value="'+escapeHTML(preset.amount||'')+'"></label>'+
  '<label>Date<input name="date" required type="date" min="'+escapeHTML(shiftDay(s.asOf,1))+
   '" max="'+escapeHTML(shiftDay(s.asOf,horizon))+'" value="'+escapeHTML(preset.date||shiftDay(s.asOf,1))+'"></label>'+
  '<label class="calendar-single-account">Account'+accountSelect(accounts,chosen,'accountId')+'</label>'+
  '<label class="calendar-transfer-field">From'+accountSelect(accounts,chosen,'fromAccountId')+'</label>'+
  '<label class="calendar-transfer-field">To'+accountSelect(accounts,other,'toAccountId')+'</label>'+
  '<label>Repeat<select name="frequency">'+choices.map(([id,label])=>'<option value="'+id+'">'+label+'</option>').join('')+'</select></label>'+
  '</div><details class="calendar-advanced"><summary>More options</summary>'+
  '<label><input type="checkbox" name="separateSchedule"> Separate from another bill with the same name</label></details>'+
  '<div class="calendar-quick-actions"><button type="submit" class="btn primary">Add to plan</button>'+
  '<button type="button" class="btn" data-close-transaction-detail>Cancel</button></div>'+
  '<p role="alert" class="calendar-quick-error" data-calendar-error></p></form>';
}

/* Home what-if uses the same contextual transaction-detail panel as actual
 * and future rows. This preview is ephemeral; only the existing canonical
 * add/save path can modify the forecast, never Plaid source transactions. */
function whatIfForm(s,preset={}){
 const account=activeAccounts(s).find(a=>String(a.id)===String(preset.accountId));
 return '<form data-whatif-form class="calendar-quick-form universal-form">'+
  '<p class="transaction-detail-help">Try one additional payment. Nothing changes until you save.</p>'+
  '<div class="calendar-quick-fields">'+
  '<label>Money<select name="type"><option value="expense">Out (expense)</option><option value="income">In (deposit)</option></select></label>'+
  '<label>Amount ($)<input name="amount" type="number" inputmode="decimal" min=".01" max="999999999" step=".01" required placeholder="0.00"></label>'+
  '<label>Date<input name="date" type="date" required min="'+escapeHTML(shiftDay(s.asOf,1))+
   '" max="'+escapeHTML(shiftDay(s.asOf,horizon))+'" value="'+escapeHTML(preset.date||shiftDay(s.asOf,1))+'"></label>'+
  '<label>Description<input name="merchant" maxlength="160" required placeholder="What is this for?"></label>'+
  '</div><p class="transaction-detail-help">Account: <strong>'+
   escapeHTML(account?.name||preset.accountName||'Selected checking')+'</strong> · One time only</p>'+
  '<input type="hidden" name="accountId" value="'+escapeHTML(preset.accountId||'')+'">'+
  '<section class="ledger-whatif-result" data-whatif-preview aria-live="polite" aria-atomic="true">Enter an amount to compare balances.</section>'+
  '<div class="calendar-quick-actions"><button type="submit" class="btn primary" disabled>Save to forecast</button>'+
  '<button type="button" class="btn" data-close-transaction-detail>Cancel</button></div>'+
  '<p role="alert" class="calendar-quick-error" data-whatif-error></p>'+
  '<p class="transaction-detail-help">This simulates a checking/savings cash movement, not a credit-card charge. Existing payments and bank facts stay unchanged.</p></form>';
}
function updateWhatIfPreview(form){
 const host=form?.querySelector('[data-whatif-preview]'),save=form?.querySelector('[type=submit]');
 if(!host||!save)return null;
 const result=window.HouseholdPlannerSummary?.previewWhatIf?.(Object.fromEntries(new FormData(form)));
 save.disabled=!result?.valid||!result.saveReady;
 if(!result?.valid){
  host.textContent=result?.message||'A daily balance projection is unavailable.';
  return result;
 }
 host.innerHTML='<div class="ledger-whatif-heading"><strong>Preview · '+
  escapeHTML(result.accountName)+'</strong><span>'+
  escapeHTML(dayLabel(result.effectiveDate))+
  (result.effectiveDate!==result.requestedDate?' · bank business day':'')+'</span></div>'+
  '<div class="ledger-whatif-comparison"><div><small>End-of-day balance</small>'+
  '<span>'+cash(result.beforeDay)+' → <strong>'+cash(result.afterDay)+'</strong></span></div>'+
  '<div><small>Lowest balance in '+escapeHTML(result.month)+'</small>'+
  '<span>'+cash(result.beforeLow)+' → <strong>'+cash(result.afterLow)+'</strong></span></div></div>'+
  '<p>'+escapeHTML(result.message)+'</p>';
 return result;
}
function detailHtml(bundle,s){
 if(!transactionDetail)return '';
 if(transactionDetail.kind==='what-if')return detailShell('Try a payment',
   'See the balance change before adding it',whatIfForm(s,transactionDetail.preset||{}),
   'UNSAVED · WHAT-IF');
  if(transactionDetail.kind==='new-payment')return detailShell('Add a payment',
   'Add a one-time or repeating payment',universalCreateForm(s,transactionDetail.preset||{}),'PLAN ONLY');
 if(transactionDetail.kind==='overdue'){
  const host=[...document.querySelectorAll('[data-overdue-item]')]
   .find(el=>el.dataset.overdueItem===transactionDetail.key);
  const form=host?.querySelector('[data-overdue-date]');
  const markup=form?.outerHTML||'<p>Reopen this payment from Things to check.</p>';
  form?.remove();
  return detailShell('Change expected payment','One unpaid forecast payment',
   markup,'UNCONFIRMED · NOT A BANK RECORD');
 }
 if(transactionDetail.kind==='note')return detailShell(
   transactionDetail.name||'Transaction note',
   transactionDetail.date?dayLabel(transactionDetail.date):'Personal note',
   transactionNoteForm(transactionDetail.key),'PERSONAL NOTE');
 if(transactionDetail.kind==='suggestion')return detailShell('Confirm repeating payment',
   'Review this suggestion before it affects your future balance',
   repeatingReviewForm(s,{inline:true}),'SUGGESTED PAYMENT');
 if(transactionDetail.kind==='prediction'){
  const row=futureRows(bundle,s).find(r=>r.key===transactionDetail.key);
  if(!row)return detailShell('Prediction unavailable','It may have posted, been skipped, or changed. Close and refresh.',
   '<p class="transaction-detail-help">Nothing has been changed in your bank or forecast.</p>','NOT FOUND');
  const linked=row.kind==='movement';
  const account=linked?row.from+' → '+row.to:row.account;
  const rule=(state().predictions?.futureRecurringRules||[]).find(r=>r.id===row.recurringRuleId);
  const source=rule?'Confirmed prediction':
   row.seriesKey?'Recurring forecast':row.addedId?'Manually added':
   row.source||'Predicted from available information';
  const impact='<div class="transaction-detail-info">'+
   '<div><span>Date</span><strong>'+escapeHTML(dayLabel(row.date))+'</strong></div>'+
   '<div><span>Account'+(linked?'s':'')+'</span><strong>'+escapeHTML(account)+'</strong></div>'+
   '<div><span>Forecast source</span><strong>'+escapeHTML(source)+'</strong></div>'+
   '<div><span>Expected amount</span><strong>'+cash(row.amount)+'</strong></div></div>'+
   '<p class="transaction-edit-impact" data-edit-impact>'+
   'This payment only: only this occurrence will change. Future predicted payments stay as they are.</p>';
  // Standalone or automatically inferred predictions have no confirmed rule
  // yet; the SAME plan panel permits a one-time edit or creation of a rule.
  return detailShell(row.merchant,
   (row.seriesKey?'Detected repeating plan':'One-time payment plan')+
   ' · '+cash(row.amount)+' · '+escapeHTML(dayLabel(row.date)),
   impact+transactionNoteForm(forecastNoteKey(row.key))+
   relatedCardCalculation(bundle,row)+editorFor(row,s,bundle?.rows||[]),
   row.seriesKey?'REPEATING · NOT YET CONFIRMED':'ONE-TIME PLAN · FORECAST');
 }
 if(transactionDetail.kind==='actual'){
  const row=(bundle?.rows||lastHistoryRows).find(t=>String(t.id)===String(transactionDetail.id)&&
   window.HouseholdPlannerHistory.accountOf(t,activeAccounts(s))===transactionDetail.account);
  if(!row)return detailShell('Bank transaction unavailable','This bank record could not be found.',
   '<p>No changes were made.</p>','BANK HISTORY');
  const account=activeAccounts(s).find(a=>String(a.id)===transactionDetail.account);
  const resolved=model.records(state()).find(t=>String(t.id)===String(row.id)&&
   window.HouseholdPlannerHistory.accountOf(t,activeAccounts(s))===transactionDetail.account),
   assigned=model.canonicalCategory(state(),resolved?.category||row.category)||'Other',
   selectCategories=categoryOptionsWithOther(model.categories(state())),
   incomingCredit=resolved?.cashDirection==='in'&&resolved?.source?.provider==='plaid'&&
    accountType(account||{})!=='loan'&&
    (['unclassified_credit','unclassified_card_credit'].includes(resolved.accountingKind)||
     Boolean(state().reviews?.transactionKinds?.[row.id])),
   cardCredit=accountType(account||{})==='credit',
   ownerCreditKind=state().reviews?.transactionKinds?.[row.id]||'',
   creditTypeEditor=incomingCredit?
    '<label class="transaction-actual-category minimal-control-label">Credit type'+
     '<select data-actual-credit-kind="'+escapeHTML(String(row.id))+'" aria-label="Credit type for '+
      escapeHTML(row.merchant||'Bank transaction')+'">'+
      '<option value="" disabled'+(ownerCreditKind?'':' selected')+'>Choose credit type</option>'+
      (cardCredit?[['refund','Refund'],['card_payment','Card payment'],['transfer','Other credit']]:
       [['income','Income'],['refund','Refund'],['transfer','Transfer']]).map(([v,label])=>
       '<option value="'+v+'"'+(ownerCreditKind===v?' selected':'')+'>'+label+'</option>').join('')+
      (ownerCreditKind?'<option value="reset">Review again</option>':'')+
     '</select><small data-actual-credit-status role="status"></small></label>':'',
   categoryEditor=(resolved?.purchaseAllocation||resolved?.splitNeedsReview)&&live()?'<p>Split purchase · '+escapeHTML(assigned)+'</p>':'<label class="transaction-actual-category minimal-control-label"><span class="visually-hidden">Category</span>'+
    '<select data-actual-transaction-category="'+escapeHTML(String(row.id))+'" '+
     'aria-label="Category for '+escapeHTML(row.merchant||'Bank transaction')+'">'+
     selectCategories.map(c=>'<option value="'+escapeHTML(c)+'"'+
      (c===assigned?' selected':'')+'>'+escapeHTML(categoryLabel(c))+'</option>').join('')+
    '</select><small data-actual-category-status role="status"></small></label>';
  const amazonInfo=Array.isArray(resolved?.purchaseAllocation?.lines)?
    '<div class="panel mini-panel"><strong>Purchase categories</strong>'+
     resolved.purchaseAllocation.lines.map(line=>'<div class="future-skip-line"><span>'+
      escapeHTML(categoryLabel(line.category))+'</span><strong>'+cash(line.cents/100)+'</strong></div>').join('')+'</div>':
    Array.isArray(resolved?.amazonAllocation?.lines)?
    '<div class="panel mini-panel" data-amazon-item-allocation><strong>Amazon item categories</strong>'+
     resolved.amazonAllocation.lines.map(line=>
      '<div class="future-skip-line"><span>'+escapeHTML(line.title)+
      ' · '+escapeHTML(categoryLabel(line.category))+'</span><strong>'+
      cash(line.cents/100)+'</strong></div>').join('')+
     '<small>These items share one bank charge. Use Edit split to adjust allocations.</small></div>':'';
   const linkedPlans=window.HouseholdPlannerTransactions.historicalScheduleMatches(
   row,activeAccounts(s),state().predictions?.futureRecurringRules||[]);
  const linkedActions=linkedPlans.length?
   '<div class="transaction-related-plans"><strong>Related recurring plan'+(linkedPlans.length===1?'':'s')+'</strong>'+
    linkedPlans.map(plan=>'<button type="button" class="btn" data-open-bill-rule="'+
     escapeHTML(plan.id)+'">Open '+escapeHTML(plan.scheduleLabel||plan.merchant||'plan')+'</button>').join('')+
   '</div>':'';
  const summary='<div class="transaction-detail-info">'+
   '<div><span>Bank date</span><strong>'+escapeHTML(dayLabel(row.date))+'</strong></div>'+
   '<div><span>Account</span><strong>'+escapeHTML(account?.name||transactionDetail.account)+'</strong></div>'+
   '<div><span>Bank amount</span><strong>'+cash(row.amount)+'</strong></div>'+
   '<div><span>Bank record</span><strong>'+escapeHTML(row.pending?'Pending':'Posted')+'</strong></div></div>'+
   '<p class="transaction-detail-help">Bank amount and date are read-only. You can correct how an incoming credit is interpreted without changing the bank record. Future predictions are saved separately.</p>';
  return detailShell(row.merchant||'Bank transaction',
   'Bank history · '+cash(row.amount)+' · '+escapeHTML(dayLabel(row.date)),
   summary+creditTypeEditor+categoryEditor+splitTrigger(resolved)+amazonInfo+transactionNoteForm(bankNoteKey(transactionDetail.account,row.id))+
    recurringDisclosure(linkedActions+(linkedPlans.length?'':recurringDraft?repeatingReviewForm(s):
     '<p class="transaction-detail-help">This bank transaction is read-only and cannot create a repeating plan.</p>')),
   'ACTUAL · BANK-RECORDED');
 }
 if(transactionDetail.kind==='history-choice'){
  const ids=transactionDetail.ids||[],
   rules=(state().predictions?.futureRecurringRules||[]).filter(r=>ids.includes(r.id)),
   options=rules.map(r=>'<button type="button" class="btn" data-choose-history-schedule="'+
    escapeHTML(r.id)+'">#'+scheduleListNumber(r.id)+' · '+
    escapeHTML(r.scheduleLabel||r.merchant||'Predicted payment')+
    ' · '+escapeHTML(r.frequency||'Recurring')+' · '+cash(r.amount)+'</button>').join(' ');
  return detailShell('Choose the existing prediction',
   'This posted payment may belong to more than one confirmed prediction.',
   '<p class="transaction-detail-help">No new prediction will be created. Choose which existing plan to inspect; similar payees and alternating income are kept separate.</p>'+
   (options||'<p>Those predictions changed. Refresh the bank history.</p>'),
   'BANK HISTORY · PREDICTION MATCH');
 }
 if(transactionDetail.kind==='schedule'){
  const rule=(state().predictions?.futureRecurringRules||[]).find(r=>r.id===transactionDetail.id);
  const isNew=transactionDetail.mode==='new',picked=transactionDetail.selectedKey||'';
  const editFields=scheduleFields({...((isNew?schedulePreset:rule)||{}),
   date:!isNew?window.HouseholdPlannerTransactions.recurrenceDates(rule,s.asOf,shiftDay(s.asOf,horizon))[0]||shiftDay(s.asOf,1):
    (schedulePreset?.date||shiftDay(s.asOf,1))},isNew,s);
  const editHtml='<form class="schedule-form" '+(isNew?'data-schedule-new-form':'data-schedule-edit-form="'+escapeHTML(rule.id)+'"')+'>'+
   (isNew?'<input type="hidden" name="separateSchedule" value="on">':'')+
   editFields+'<div class="future-form-actions"><button class="btn primary" type="submit">'+
   (isNew?'Add repeating payment':'Save repeating payment')+'</button>'+
   '<button type="button" class="btn" data-close-transaction-detail>Cancel</button></div></form>';
  const account=rule?activeAccounts(s).find(a=>String(a.id)===String(rule.accountId||rule.fromAccountId)):null;
  const info=!isNew&&rule?'<div class="plan-summary">'+
   '<div><small>Repeats</small><strong>'+escapeHTML(rule.frequency||'Recurring')+'</strong></div>'+
   '<div><small>Default amount</small><strong>'+cash(rule.amount)+'</strong></div>'+
   '<div><small>Account</small><strong>'+escapeHTML(account?.name||rule.accountId||rule.fromAccountId||'Account')+'</strong></div>'+
   '<div><small>Payee</small><strong>'+escapeHTML(rule.merchant||'')+'</strong></div></div>':'';
  const notice=scheduleNotice?'<p class="plan-save-confirmation" role="status">'+
   escapeHTML(scheduleNotice)+'</p>':'';
  const settings='<details class="plan-settings" data-plan-settings'+(isNew||!picked&&transactionDetail.mode!=='estimate'?' open':'')+'>'+
   '<summary><span>Prediction settings</span><small>Default dates, amount, account and repeat frequency</small></summary>'+
   '<div class="plan-settings-body"><p>Saving these settings updates the repeating plan. '+
    'Changes to one dated payment belong in the payment list below.</p>'+editHtml+'</div></details>';
  const stopable=!isNew&&rule?futureRows(bundle,s).find(r=>r.recurringRuleId===rule.id):null;
  const stopPlan=stopable?'<div class="plan-stop"><span>Need this payment to stop repeating? '+
   'Bank history and other unrelated plans remain unchanged.</span>'+
   '<button type="button" class="btn" data-stop-plan="'+escapeHTML(rule.id)+'">'+
   (planStopPending===rule.id?'Confirm stop repeating':'Stop repeating')+'</button></div>':'';
  // Legacy date-range estimates remain honored by the forecast engine, but
  // the editor only offers one payment or the entire repeating prediction.
  return detailShell(isNew?'New payment plan':(scheduleListNumber(rule?.id)?
   'Prediction '+scheduleListNumber(rule.id)+' · ':'')+
   (rule?.scheduleLabel||rule?.merchant||'Payment plan'),
   isNew?'Create a separate, repeating payment plan':
    picked?'One plan · editing a single predicted payment':
    'One plan · edit the repeating rule or a specific payment below',
   notice+'<p class="transaction-detail-help">'+(isNew?
    'Creating a plan generates future payments. You can modify each payment afterward.':
    'The prediction is the starting point. Specific payments can have their own exceptions. '+
    'All changes affect forecasts only; actual bank transactions remain read-only.')+'</p>'+
    info+(picked?'<div class="plan-selected-guide"><strong>One payment selected.</strong>'+
     ' This change will not update the other occurrences.</div>':'')+
    // Keep selected payment visible near the top, not in a second modal.
    (isNew?'':scheduleOccurrencesHtml(bundle,s,rule,picked))+
    settings+stopPlan,
   isNew?'NEW PLAN · FORECAST ONLY':'PAYMENT PLAN · EDITABLE');
 }
 return '';
}
// On iPhone Safari the keyboard shrinks the *visual* viewport, but CSS vh
// can still describe the taller layout viewport. Keep modal controls inside
// what the user can actually see; no bank/planning state is involved.
function syncTransactionViewport(){
 const overlay=document.querySelector('[data-transaction-overlay]');
 if(!overlay)return;
 const viewport=window.visualViewport;
 if(!viewport||window.innerWidth>740){
  overlay.style.removeProperty('--ledger-visible-height');
  overlay.style.removeProperty('--ledger-visible-top');
  return;
 }
 overlay.style.setProperty('--ledger-visible-height',Math.max(1,viewport.height)+'px');
 overlay.style.setProperty('--ledger-visible-top',viewport.offsetTop+'px');
}
window.visualViewport?.addEventListener('resize',syncTransactionViewport);
window.visualViewport?.addEventListener('scroll',syncTransactionViewport);
window.addEventListener?.('resize',syncTransactionViewport);
function drawTransactionDetail(bundle,s){
 const root=$('planner-main');
 if(!transactionDetail||!root||typeof root.insertAdjacentHTML!=='function')return;
 const prior=root.querySelector('[data-transaction-overlay]');
 if(prior&&typeof prior.remove==='function')prior.remove();
 root.insertAdjacentHTML('beforeend',detailHtml(bundle,s));
 resizeTransactionNote(root.querySelector('.transaction-note-form textarea[name=note]'));
 syncTransactionViewport();
 updateWhatIfPreview(root.querySelector('[data-whatif-form]'));
 const form=root.querySelector('.transaction-overlay form[data-history-recurring-form]');
 if(form&&recurringDraft?.examples){
  form.dataset.linkedExampleIds=JSON.stringify(recurringDraft.examples);
  updateHistoryLinks(form);
 }
}
function inlineDraftChanged(){
 const editor=document.querySelector('[data-inline-transaction-editor]');
 if(!editor)return false;
 return [...editor.querySelectorAll('form')].some(form=>{
  const initial=form.dataset.initialValues;
  return initial!==undefined&&initial!==JSON.stringify([...new FormData(form)]);
 });
}
function closeInlineTransaction(force=false){
 if(!force&&inlineDraftChanged()&&typeof window.confirm==='function'&&
   !window.confirm('Discard unsaved changes to this payment?'))return false;
 document.querySelectorAll('[data-inline-transaction-editor]').forEach(el=>el.remove());
 document.querySelectorAll('[data-inline-row-wrapper] [data-open-transaction]').forEach(el=>{
  el.setAttribute('aria-expanded','false');
 });
 return true;
}
function confirmInlineSave(key,message){
 const rows=[...document.querySelectorAll('[data-inline-row-wrapper]')];
 const row=rows.find(el=>el.dataset.paymentKey===key||
  el.querySelector('[data-open-transaction]')?.dataset.openTransaction===key);
 const target=row||document.querySelector('#planner-main .planner-page');
 if(!target)return;
 target.insertAdjacentHTML(row?'beforeend':'afterbegin',
  '<p class="inline-save-result" role="status">'+escapeHTML(message)+'</p>');
}
// One shared editor for future payments.
function openInlineTransaction(_button){return false;}
function openSchedulePlan(id,selectedKey='',origin=null,mode='edit'){
 const rule=(state().predictions?.futureRecurringRules||[]).find(r=>r.id===id);
 if(!rule)return false;
 detailReturnFocus=origin||null;
 if(activeTab==='schedules')billsPane='repeating';
 scheduleMode=mode;scheduleTarget=id;detailParentSchedule=null;
 transactionDetail={kind:'schedule',id,mode,selectedKey:String(selectedKey||'')};
 render();
 document.querySelector('.transaction-detail-close')?.focus();
 return true;
}
// Every future payment uses the same inline editor regardless of its entry
// point. Keep a same-page anchor for standalone buttons (e.g. card statements)
// instead of routing the user to a different tab or modal.
function openPrediction(key,origin){
 const snap=snapshot(),bundle=forecastFor(snap),
  row=futureRows(bundle,snap).find(r=>r.key===String(key));
 if(!row){setNotice('This prediction changed. Reopen the payment.');return}
 transactionDetail={kind:'prediction',key:String(key)};
 detailReturnFocus=origin||null;
 drawTransactionDetail(bundle,snap);
 document.querySelector('.transaction-detail [name=amount]')?.focus();
}
function restoreScheduleAfterOccurrence(){
 if(transactionDetail?.kind==='schedule'&&transactionDetail.selectedKey){
  transactionDetail.selectedKey='';
  return;
 }
 if(detailParentSchedule){
  const parent=detailParentSchedule;detailParentSchedule=null;
  if((state().predictions?.futureRecurringRules||[]).some(r=>r.id===parent.id)){
   transactionDetail=parent;return;
  }
 }
 transactionDetail=null;
}
function dismissTransaction(){
 planStopPending='';
 const mode=transactionDetail?.kind;
 if(mode==='schedule'&&transactionDetail.selectedKey){
  transactionDetail.selectedKey='';render();
  return;
 }
 if(mode==='prediction'&&detailParentSchedule){
  restoreScheduleAfterOccurrence();
  detailReturnFocus=null;render();return;
 }
 transactionDetail=null;detailParentSchedule=null;
 if(mode==='overdue'){overdueEditKey='';render();return;}
 if(mode==='schedule'){
  scheduleMode='';scheduleTarget='';schedulePreset=null;
  if(detailOriginTab){activeTab=detailOriginTab;detailOriginTab=null;}
  render();
 }else document.querySelector('[data-transaction-overlay]')?.remove();
 if(detailReturnFocus?.isConnected)detailReturnFocus.focus();
 detailReturnFocus=null;
}

function newTransactionForm(s){
 const accounts=activeAccounts(s),primary=selected(s)?.id||accounts[0]?.id,
  defaultAccount=mortgageDraft?.accountId||(transactionFilter!=='all'?transactionFilter:primary),
  preset=mortgageDraft;
 return '<form class="future-new-form panel" id="future-new-form" data-future-new-form>'+
  '<div class="section-title"><h2>Add predicted transaction</h2><span class="status-tag">FORECAST ONLY</span></div>'+
  
  '<div class="future-fields">'+
  '<label>Transaction type<select name="type" id="new-future-type">'+
   '<option value="expense">Withdrawal / purchase</option><option value="income">Deposit</option>'+
   '<option value="refund">Refund</option><option value="transfer">Transfer between accounts</option></select></label>'+
  '<label>Description<input name="merchant" maxlength="160" placeholder="e.g. Property tax" value="'+escapeHTML(preset?.merchant||'')+'" required></label>'+
  '<label class="new-standard-account">Account'+accountSelect(accounts,defaultAccount,'accountId')+'</label>'+
  '<label class="future-transfer-only" hidden>From account'+accountSelect(accounts,defaultAccount,'fromAccountId')+'</label>'+
  '<label class="future-transfer-only" hidden>To account'+accountSelect(accounts,accounts.find(a=>String(a.id)!==String(defaultAccount))?.id||defaultAccount,'toAccountId')+'</label>'+
  '<label>Date<input name="date" type="date" min="'+escapeHTML(shiftDay(s.asOf,1))+'" max="'+escapeHTML(shiftDay(s.asOf,horizon))+'" value="'+
   escapeHTML(preset?.nextDate||shiftDay(s.asOf,1))+'" required></label>'+
  '<label>Amount ($)<input name="amount" type="number" min="0.01" max="999999999" step="0.01" required placeholder="0.00" value="'+escapeHTML(preset?.amount??'')+'"></label>'+
  '<label>Repeat'+frequencyChoices(preset?'monthly':'once',true)+'</label>'+
  '<label class="future-second-day" hidden>Second day of month (1–31)<input type="number" name="secondDay" min="1" max="31" value="15"></label>'+
  '</div><label class="schedule-separate-choice"><input type="checkbox" name="separateSchedule"> Additional independent bill or paycheck from this merchant</label>'+
  (preset?'<p class="audit-footnote">Check the proposed due date against your mortgage documents.</p>':'')+
  '<div class="future-history-container" data-new-history-link hidden>'+historyLinkField()+'</div>'+
  '<div class="future-form-actions"><button class="btn primary" type="submit">Add to forecast</button>'+
  '<button class="btn" type="button" data-cancel-new>Cancel</button></div></form>';
}

function scheduleMatchWindowFields(r={}){
 const value=name=>r[name]===undefined||r[name]===null?'':String(r[name]);
 const days=window.HouseholdPlannerTransactions.matchWindow(r);
 return '<fieldset class="schedule-match-window">'+
  '<legend>Bank matching window</legend>'+
  '<p class="audit-footnote">Use these limits to match the bank payment to this repeating prediction. '+
  'They do not change the planned amount or payment date. Leave blank for automatic dates or any amount.</p>'+
  '<div class="future-fields">'+
  '<label>Days early<input name="matchDaysBefore" type="number" min="0" max="14" step="1" '+
   'placeholder="Auto: '+days.before+'" value="'+escapeHTML(value('matchDaysBefore'))+'"></label>'+
  '<label>Days late<input name="matchDaysAfter" type="number" min="0" max="14" step="1" '+
   'placeholder="Auto: '+days.after+'" value="'+escapeHTML(value('matchDaysAfter'))+'"></label>'+
  '<label>Minimum amount ($)<input name="matchAmountMin" type="number" min="0" max="999999999" step=".01" '+
   'placeholder="Any" value="'+escapeHTML(value('matchAmountMin'))+'"></label>'+
  '<label>Maximum amount ($)<input name="matchAmountMax" type="number" min="0" max="999999999" step=".01" '+
   'placeholder="Any" value="'+escapeHTML(value('matchAmountMax'))+'"></label>'+
  '</div></fieldset>';
}
function scheduleFields(r,isNew,s){
 const accounts=activeAccounts(s),tomorrow=shiftDay(s.asOf,1),
  type=r.kind==='movement'?'transfer':r.type||'expense',
  transfer=(isNew&&type==='transfer')||r.kind==='movement',
  accountId=r.accountId||r.fromAccountId||selected(s)?.id||accounts[0]?.id,
  categories=window.HouseholdPlannerTransactions.scheduleCategories(state()),
  category=model.canonicalCategory(state(),r.category)||'Uncategorized',
  scheduledDate=r.date||tomorrow,
  postedDate=window.HouseholdPlannerTransactions.forecastBusinessDate(scheduledDate,s.asOf),
  unresolvedDirection=!transfer&&type==='transfer'&&!['in','out'].includes(r.cashDirection);
 // Friendly name is not the source bank merchant's matching identity.
 return '<div class="future-fields schedule-primary-fields">'+
  '<label>Name<input name="scheduleLabel" maxlength="110" required placeholder="e.g. Water — House" value="'+escapeHTML(r.scheduleLabel||r.merchant||'')+'"></label>'+
  '<label>Amount ($)<input name="amount" type="number" min=".01" max="999999999" step=".01" required value="'+escapeHTML(r.amount??'')+'"></label>'+
  '<label>Next date<input name="date" type="date" min="'+tomorrow+'" max="'+escapeHTML(shiftDay(s.asOf,horizon))+'" required value="'+escapeHTML(scheduledDate)+'">'+
  '<small class="schedule-posting-date" data-schedule-posting-date'+(postedDate===scheduledDate?' hidden':'')+'>'+
   (postedDate===scheduledDate?'':'On Calendar: '+escapeHTML(dateLong(postedDate)))+'</small></label>'+
  '<label>Repeat'+frequencyChoices(r.frequency||'monthly')+'</label>'+
  '<label class="schedule-single-account"'+(transfer?' hidden':'')+'>Account'+accountSelect(accounts,accountId,'accountId')+'</label>'+
  '<label class="schedule-transfer-account"'+(transfer?'':' hidden')+'>From account'+accountSelect(accounts,accountId,'fromAccountId')+'</label>'+
  '</div><details class="schedule-advanced" data-schedule-advanced'+(transfer||r.frequency==='twice-monthly'||unresolvedDirection?' open':'')+'>'+
  '<summary>More options</summary><div class="future-fields">'+
  (isNew?'<label>Type<select name="type" data-schedule-type>'+
   [['expense','Withdrawal'],['income','Deposit'],['refund','Refund'],['transfer','Linked transfer']].map(([v,name])=>
    '<option value="'+v+'"'+(type===v?' selected':'')+'>'+name+'</option>').join('')+'</select></label>':
   '<input type="hidden" name="type" value="'+escapeHTML(type)+'">')+
  (!transfer&&type==='transfer'?'<label>External payment direction<select name="cashDirection" required>'+
   '<option value=""'+(!r.cashDirection?' selected':'')+'>Choose direction</option>'+
   '<option value="out"'+(r.cashDirection==='out'?' selected':'')+'>Money out</option>'+
   '<option value="in"'+(r.cashDirection==='in'?' selected':'')+'>Money in</option>'+
   '</select></label>':'')+
  '<label>Bank merchant<input name="merchant" maxlength="160"'+(isNew?'':' required')+' value="'+escapeHTML(r.merchant||'')+'"></label>'+
  '<label>Category<select name="category">'+categories.map(c=>
   '<option value="'+escapeHTML(c)+'"'+(c===category?' selected':'')+'>'+escapeHTML(categoryLabel(c))+'</option>').join('')+'</select></label>'+
  '<label>Amount type<select name="amountBasis"><option value="estimate"'+(r.amountBasis==='estimate'?' selected':'')+'>Variable / estimated</option>'+
   '<option value="fixed"'+(r.amountBasis!=='estimate'?' selected':'')+'>Fixed</option></select></label>'+
  '<label class="schedule-transfer-account"'+(transfer?'':' hidden')+'>To account'+
   accountSelect(accounts,r.toAccountId||accounts.find(a=>String(a.id)!==accountId)?.id||accountId,'toAccountId')+'</label>'+
  '<label class="future-second-day"'+(r.frequency==='twice-monthly'?'':' hidden')+
   '>Second day<input type="number" name="secondDay" min="1" max="31" value="'+escapeHTML(r.secondDay||15)+'"></label>'+
  '</div>'+scheduleMatchWindowFields(r)+'</details>';
}
function applyScheduleSearch(root=document){
 // Some non-browser integrations expose a partial DOM. Search is optional:
 // never let its absence interrupt scheduled payment editing or forecasts.
 if(!root||typeof root.querySelector!=='function'||
  typeof root.querySelectorAll!=='function')return;
 const input=root.querySelector('[data-schedule-search]');
 if(!input)return;
 const q=String(scheduleSearch||'').trim().toLowerCase();
 let shown=0;
 const totals={out:0,in:0,transfers:0,unforecasted:0,unforecastedCents:0};
 for(const row of root.querySelectorAll('[data-schedule-card]')){
  const matches=!q||String(row.dataset.scheduleSearchText||'').includes(q);
  row.hidden=!matches;
  if(matches){
   shown++;
   const cents=Number(row.dataset.scheduleListedCents);
   const kind=row.dataset.scheduleListedKind;
   if(kind==='unforecasted'){totals.unforecasted++;totals.unforecastedCents+=Number.isSafeInteger(cents)?cents:0;}
   else if(Object.hasOwn(totals,kind)&&Number.isSafeInteger(cents))totals[kind]+=cents;
  }
 }
 const billTotal=root.querySelector('[data-bills-repeating-total]');
 if(billTotal)billTotal.textContent='Total shown: '+formatScheduleTotals(totals);
 for(const group of root.querySelectorAll('[data-schedule-category-group]')){
  const rows=[...group.querySelectorAll('[data-schedule-card]')].filter(row=>!row.hidden);
  group.hidden=rows.length===0;
  const count=group.querySelector('[data-schedule-group-count]'),
   total=group.querySelector('[data-schedule-group-total]'),
   shown={out:0,in:0,transfers:0,unforecasted:0,unforecastedCents:0};
  if(count)count.textContent='('+rows.length+')';
  for(const row of rows){
   const kind=row.dataset.scheduleListedKind,
    cents=Number(row.dataset.scheduleListedCents);
   if(kind==='unforecasted'){
    shown.unforecasted++;
    if(Number.isSafeInteger(cents)&&cents>0)shown.unforecastedCents+=cents;
   }else if(['out','in','transfers'].includes(kind)&&Number.isSafeInteger(cents)&&cents>0)
    shown[kind]+=cents;
  }
  if(total)total.textContent='Total shown: '+formatScheduleTotals(shown);
 }
 const count=root.querySelector('[data-schedule-visible-count]');
 if(count){
  const total=Number(count.dataset.scheduleTotalCount)||0;
  count.textContent='Showing '+shown+' of '+total+' recurring rule'+
   (total===1?'':'s');
 }
 for(const row of root.querySelectorAll('[data-statement-occurrence]')){
  row.hidden=!!q&&!String(row.dataset.scheduleSearchText||'').includes(q);
 }
 for(const group of root.querySelectorAll('[data-repeating-statement-group]')){
  const rows=[...group.querySelectorAll('[data-statement-occurrence]')].filter(r=>!r.hidden);
  group.hidden=rows.length===0;
  const divider=group.querySelector('[data-statement-divider]');
  if(divider){
   const total=rows.reduce((n,row)=>n+Number(row.dataset.statementCents||0),0);
   divider.querySelector('.ledger-statement-total').textContent='Net charges '+cash(total/100);
   const summary=divider.querySelector('small');
   if(summary)summary.textContent=summary.textContent.replace(/ · \d+ repeating charges?$/,
     ' · '+rows.length+' repeating charge'+(rows.length===1?'':'s'));
  }
 }
 const empty=root.querySelector('[data-schedule-search-empty]');
 if(empty)empty.hidden=shown!==0||!q;
}
// The category total adds one displayed amount per scheduled row, not the
// payments in a single calendar month. Weekend-adjusted November 1 bills can
// land in October; this heading should never imply they have a $0 value.
function scheduleListedKind(rule,forecast){
 // If the app cannot forecast a listed schedule, still total its displayed
 // face amount, but DO NOT claim it will withdraw/deposit on the calendar.
 if(!forecast)return 'unforecasted';
 if(rule.kind==='movement')return 'transfers';
 if(rule.type==='transfer')return ['in','out'].includes(rule.cashDirection)?
  rule.cashDirection:'unforecasted';
 return ['income','refund'].includes(rule.type)?'in':'out';
}
function scheduleListedTotals(items,amountForRule,forecastForRule){
 const total={out:0,in:0,transfers:0,unforecasted:0,unforecastedCents:0};
 for(const {rule} of items){
  const kind=scheduleListedKind(rule,forecastForRule(rule)),
   cents=Math.round(Number(amountForRule(rule))*100);
  if(kind==='unforecasted'){
   total.unforecasted++;
   if(Number.isSafeInteger(cents)&&cents>0)total.unforecastedCents+=cents;
  }else if(Number.isSafeInteger(cents)&&cents>0)total[kind]+=cents;
 }
 return total;
}
function formatScheduleTotals(total){
 const parts=[];
 for(const [kind,label] of [['out','Out'],['in','In'],['transfers','Transfers']])
  if(total[kind])parts.push(label+' '+cash(total[kind]/100));
 if(total.unforecasted)parts.push('Not forecast '+
  (total.unforecastedCents?cash(total.unforecastedCents/100)+' ':'')+
  '('+total.unforecasted+')');
 return parts.join(' · ')||'$0';
}
function scheduleCategorySummary(items,amountForRule,forecastForRule){
 return 'Total shown: '+
  formatScheduleTotals(scheduleListedTotals(items,amountForRule,forecastForRule));
}
// Shared three-part amount grid: sign, fixed-position dollar glyph, digits.
function ledgerMoney(amount,sign=''){
 return '<span class="ledger-money">'+
  '<span class="ledger-money-sign" aria-hidden="true">'+escapeHTML(sign)+'</span>'+
  '<span class="ledger-money-dollar">$</span>'+
  '<span class="ledger-money-digits">'+escapeHTML(cash(amount).replace('$',''))+'</span>'+
  '</span>';
}
// Statement cycles are display-only. Never count linked card payments as
// purchases or equate a net-activity subtotal with an issued statement.
function cardStatementPeriod(accountId,when){
 return window.HouseholdPaymentObligations.statementPeriodFor(
  state().predictions?.paymentRules?.[accountId],when);
}
// One accounting contract for Budget, Activity, Merchants, Purchase Sizes
// and Summary. Classification remains read-only; no new forecast computation.
const reportMeasures=(row,settlements,bill)=>window.HouseholdAccounting.reportingMeasures(row,settlements,bill);
const categorySpendingCents=(row,settlements,bill)=>reportMeasures(row,settlements,bill).postedSpendingCents;
const pendingBudgetCents=(row,settlements,bill)=>reportMeasures(row,settlements,bill).provisionalPendingSpendingCents;
const purchaseReportCents=(row,settlements)=>reportMeasures(row,settlements).purchaseCents;
const cardActivityCents=row=>window.HouseholdAccounting.cardActivityCents(row);
function budgetAggregation(rows,predictions,budgets,months,settlements,confirmedBills){
 let postedCents=0,pendingCents=0;
 for(const row of rows){
  const measure=reportMeasures(row,settlements,confirmedBills?.get(String(row.id)));
  postedCents+=measure.postedSpendingCents;
  pendingCents+=measure.provisionalPendingSpendingCents;
 }
 const expectedCents=predictions.reduce((n,r)=>n+r.cents,0);
 return presentation.budgetLedgerTotals({postedCents,pendingCents,expectedCents},budgets,months);
}
function statementHeading(period,total,count,kind){
 return '<div class="ledger-statement-divider" data-statement-divider="'+escapeHTML(period.end)+
  '" data-statement-kind="'+escapeHTML(kind)+'">'+
  '<strong>Statement closes '+escapeHTML(dateLong(period.end))+'</strong>'+
  '<small>'+escapeHTML(dayLabel(period.start))+' – '+escapeHTML(dayLabel(period.end))+
  ' · '+count+' '+(kind==='repeating'?'repeating charge':'posted charge/refund')+
  (count===1?'':'s')+'</small>'+
  '<span class="ledger-statement-total">Net charges '+cash(total/100)+'</span></div>';
}
function repeatingStatementPeriods(bundle,s,accountId,shownRules,month=''){
 const rule=state().predictions?.paymentRules?.[accountId];
 if(!rule?.billingEndDate&&!rule?.lastStatementClose)
  return '<p class="ledger-statement-help">Set this card’s billing period in Settings to see statement totals.</p>';
 const ids=new Set(shownRules.map(({rule})=>String(rule.id)));
 const searchOf=row=>{
  const saved=shownRules.find(x=>String(x.rule.id)===String(row.recurringRuleId))?.rule;
  return [row.merchant,saved?.scheduleLabel,saved?.category].filter(Boolean).join(' ').toLowerCase();
 };
 const end=shiftDay(s.asOf,month?horizon:90),groups=new Map();
 const rows=futureRows(bundle,s).filter(row=>row.kind==='event'&&
  String(row.accountId)===String(accountId)&&ids.has(String(row.recurringRuleId||''))&&
  row.date>s.asOf&&row.date<=end&&(!month||row.date.slice(0,7)===month)&&
  ['expense','refund'].includes(row.type));
 for(const row of rows){
  const period=cardStatementPeriod(accountId,row.date);if(!period)continue;
  if(!groups.has(period.end))groups.set(period.end,{period,rows:[]});
  groups.get(period.end).rows.push(row);
 }
 const content=[...groups.values()].sort((a,b)=>a.period.end.localeCompare(b.period.end))
  .map(({period,rows})=>{
   const total=rows.reduce((sum,row)=>sum+cardActivityCents(row),0);
   return '<section class="ledger-statement-group" data-repeating-statement-group="'+escapeHTML(period.end)+'">'+
    statementHeading(period,total,rows.length,'repeating')+
    rows.map(row=>'<div class="ledger-statement-occurrence" data-statement-occurrence '+
     'data-statement-cents="'+cardActivityCents(row)+'" data-schedule-search-text="'+
     escapeHTML(searchOf(row))+'">'+
     '<button type="button" data-open-transaction="'+escapeHTML(row.key)+'">'+
     '<span>'+escapeHTML(dayLabel(row.date))+'</span><strong>'+escapeHTML(row.merchant)+'</strong>'+
     '<span>'+cash(row.amount)+'</span><span aria-hidden="true">›</span></button></div>').join('')+'</section>';
  }).join('');
 return '<section class="ledger-statement-periods schedule-statement-periods" data-repeating-statement-periods>'+
  '<p class="ledger-statement-intro">'+(month?'Selected month':'Next 90 days')+
   ' · repeating card charges only · estimates, not issued statements</p>'+
  (content||'<p class="ledger-statement-help">No repeating charges are forecast for this card in the selected period.</p>')+
  '</section>';
}
// Diagnose a saved schedule locally against the same private snapshot used by
// Calendar. Read-only: never re-anchor, create a payment, or upload bank facts.
function schedulePaymentCheck(rule,bundle,s){
 const T=window.HouseholdPlannerTransactions,asOf=s.asOf,
  accounts=activeAccounts(s),id=String(rule.id),
  account=String(rule.accountId||rule.fromAccountId||''),
  future=futureRows(bundle,s).filter(row=>String(row.recurringRuleId||'')===id),
  outcomes=(bundle?.overduePayments||[]).filter(item=>String(item.ruleId||'')===id),
  unpaid=outcomes.filter(item=>!item.autoSkipped),skipped=outcomes.filter(item=>item.autoSkipped),
  auditAnchor=T.reconciliationAnchor(rule,model.records(state()),accounts,asOf),
  auditRule=auditAnchor&&auditAnchor<rule.anchorDate?
   {...rule,anchorDate:auditAnchor}:rule,
  last90=T.recurrenceDates(auditRule,shiftDay(asOf,-91),asOf),
  last=last90.at(-1)||null;
 const result=(code,message)=>({code,message});
 if(!accounts.some(a=>String(a.id)===account))
  return result('account','This prediction uses an account that is no longer connected. It cannot be reliably checked.');
 if(rule.kind==='movement')
  return result('transfer','This is a linked-account transfer. Check the funding account and its payment in Calendar; it is not checked as an external debit.');
 if(rule.type!=='expense'&&!(rule.type==='transfer'&&rule.cashDirection==='out'))
  return result('not-debit','This is not an outgoing checking withdrawal, so the unpaid-withdrawal check does not apply.');
 const bankRows=model.records(state()).filter(t=>!t.pending&&
  t.date<=asOf&&Number(t.amount)>0&&
  String(T.accountRef(t.accountId||t.account,accounts))===account&&
  T.bankDirection(t)==='expense');
 const matches=date=>bankRows.some(t=>
  T.historicalScheduleMatches(t,accounts,[rule]).length>0&&
  T.postedWithinMatchWindow(rule,t,date,rule.amount,false,true));
 // Historic editor saves could move an old recurrence anchor forward; source
 // evidence can reveal an omission but must NEVER silently recreate a bill.
 const historical=rule.sourceAnchorDate,
  sourceFrequency=rule.sourceFrequency||rule.frequency,
  comparable=historical&&historical<rule.anchorDate&&
   sourceFrequency===rule.frequency&&
   /^\d{4}-\d{2}-\d{2}$/.test(String(historical));
 if(comparable){
  const sourceDates=T.recurrenceDates({...rule,anchorDate:historical},
   shiftDay(asOf,-46),asOf);
  const excluded=sourceDates.filter(date=>date<rule.anchorDate&&
   !last90.includes(date)&&date>=shiftDay(asOf,-35)&&!matches(date));
  if(excluded.length){
   const missed=excluded.at(-1);
   return result('missing-anchor','Possible missing payment: linked history points to '+
    dateLong(missed)+', but the saved schedule begins '+dateLong(rule.anchorDate)+
    '. That earlier date is not in the forecast or unpaid-payment check. Review the start date; nothing has been changed.');
  }
 }
 if(unpaid.length){
  const lastDue=unpaid.slice().sort((a,b)=>a.expectedDate.localeCompare(b.expectedDate)).at(-1);
  return result('unposted',unpaid.length+' unpaid scheduled withdrawal'+
   (unpaid.length===1?' is':'s are')+' still reserved in the checking forecast. Last due '+
   dateLong(lastDue.expectedDate)+'; projected on '+dateLong(lastDue.proposedDate)+
   '. '+(skipped.length?skipped.length+' older unpaid occurrence(s) were automatically skipped and are not reserved. ':'')+
   'The actual bank balance has not been changed.');
 }
 if(skipped.length){
  const lastSkipped=skipped.slice().sort((a,b)=>a.expectedDate.localeCompare(b.expectedDate)).at(-1);
  return result('skipped',skipped.length+' unpaid scheduled withdrawal(s) automatically skipped. Last due '+
   dateLong(lastSkipped.expectedDate)+'. These are not reserved in the checking forecast. Review Things to check to reschedule.');
 }
 if(last){
  if(matches(last))return result('posted-match','A posted bank payment may match the last scheduled withdrawal ('+
    dateLong(last)+'). Check Transactions if the amount or merchant was changed.');
  const eventId='user|'+id+'|'+last,
   edit=state().predictions?.futureTransactionEdits?.[T.keyEvent(eventId,account)];
  if(edit?.skipped)return result('skipped','The last scheduled withdrawal ('+
   dateLong(last)+') was explicitly skipped. It will not appear in the forecast.');
  if(edit?.date&&edit.date>asOf)return result('postponed','The last scheduled withdrawal ('+
   dateLong(last)+') was moved to '+dateLong(edit.date)+'. It is not overdue yet.');
  return result('unmatched','The saved rule shows a prior due date ('+dateLong(last)+
   '), but the unpaid check has no matching entry. Verify its payment account, matching settings, and earlier edits.');
 }
 if(future.length)return result('future-only','The saved schedule has no payment due in the past 90 days. Its next forecast is '+
  dateLong(future[0].date)+'. If a payment was due earlier, check the saved start date.');
 return result('not-forecast','No upcoming or recent withdrawal is included for this saved schedule. Check the account, start date, direction, and individual skips.');
}

// Read-only monthly presentation over confirmed bank postings and canonical
// future predictions. Never infer ordinary shopping from a bill category.
function monthlyExpenseRows(bundle,s,month){
 const T=window.HouseholdPlannerTransactions,accounts=activeAccounts(s),
  records=model.records(state()),rules=(state().predictions?.futureRecurringRules||[])
   .filter(r=>r.kind!=='movement'&&r.type==='expense'),
  ruleIds=new Set(rules.map(r=>String(r.id))),
  settlements=window.HouseholdPlannerHistory.budgetCardSettlementIds(records),
  links=T.billAssignments(bundle?.budgetBillMatches),
  future=futureRows(bundle,s),projectedIds=new Set(future.map(row=>row.id)),
  actual=postedScheduledBills(records,s,settlements,{includePending:true,matches:bundle?.budgetBillMatches})
   .filter(p=>ruleIds.has(String(p.rule.id))),
  first=month+'-01',last=new Date(Date.UTC(Number(month.slice(0,4)),
   Number(month.slice(5,7)),0,12)).toISOString().slice(0,10),
  lower=T.shift(first,-45),upper=T.shift(last,45),
  matchedDates=new Set(),postedByRule=new Map(),
  autoSkipped=T.autoSkippedOccurrenceIds(bundle?.overduePayments||[]);
 for(const p of actual){
  const id=String(p.rule.id);
  if(!postedByRule.has(id))postedByRule.set(id,[]);
  postedByRule.get(id).push(p);
 }
 // Assign each actual at most once to a historical occurrence of its own rule.
 for(const rule of rules){
  const id=String(rule.id),candidates=T.recurrenceDates(rule,T.shift(lower,-1),upper),
   claimed=new Set();
  const unassigned=[];
  for(const p of postedByRule.get(id)||[]){
   const claims=links.get(String(p.row.id)),link=claims?.length===1?claims[0]:null;
   const prefix='user|'+id+'|';
   if(link?.ruleId===id&&link.eventId.startsWith(prefix)){
    const due=link.eventId.slice(prefix.length);
    claimed.add(due);matchedDates.add(id+'|'+due);
   }else if(!claims||link&&!link.eventId.startsWith('user|'))unassigned.push(p);
  }
  for(const p of unassigned){
   const explicit=(rule.exampleIds||[]).some(v=>String(v)===String(p.row.id));
   const matching=candidates.filter(d=>!claimed.has(d)&&
    T.postedWithinMatchWindow(rule,p.row,d,T.scheduleAmount(rule,d).amount,explicit));
   if(!matching.length)continue;
   matching.sort((a,b)=>Math.abs(T.daysBetween(a,p.row.date))-
    Math.abs(T.daysBetween(b,p.row.date))||a.localeCompare(b));
   const date=matching[0];
   claimed.add(date);matchedDates.add(id+'|'+date);
  }
 }
 const rows=actual.filter(p=>p.row.date.slice(0,7)===month).map(p=>({
  source:'actual',date:p.row.date,amount:p.amount,
  merchant:p.row.merchant||p.rule.scheduleLabel||p.rule.merchant,
  accountId:T.accountRef(p.row.accountId||p.row.account,accounts),
  ruleId:String(p.rule.id),bankId:String(p.row.id),status:p.row.pending?'Pending':'Posted'
 }));
 // Only the currently saved recurrence is reconstructable for old months.
 // Unmatched historical due dates are estimates, not asserted bank facts.
 if(first<=s.asOf){
  const through=last<s.asOf?last:s.asOf;
  for(const rule of rules){
   for(const due of T.recurrenceDates(rule,T.shift(first,-9),T.shift(through,9))){
    const posting=T.forecastBusinessDate(due,T.shift(due,-15)),
     key=T.keyEvent('user|'+rule.id+'|'+due,String(rule.accountId)),
     edit=state().predictions?.futureTransactionEdits?.[key],
     date=edit?.date||posting;
    if(date>through||date.slice(0,7)!==month||edit?.skipped||
       projectedIds.has('user|'+rule.id+'|'+due)||matchedDates.has(String(rule.id)+'|'+due))continue;
    const skipped=autoSkipped.has('user|'+rule.id+'|'+due);
    const amount=Number(edit?.amount??T.scheduleAmount(rule,due).amount);
    if(!Number.isFinite(amount)||amount<=0)continue;
    rows.push({source:skipped?'auto-skipped':'unconfirmed',date,amount,merchant:edit?.merchant||
     rule.scheduleLabel||rule.merchant,accountId:String(rule.accountId),
     ruleId:String(rule.id),status:skipped?'Automatically skipped':'Not confirmed'});
   }
  }
 }
 // Preserve posted replacement and existing future adjustments without
 // modifying bank data, saved plans or the canonical projection.
 for(const row of future){
  if(row.kind!=='event'||row.type!=='expense'||row.date.slice(0,7)!==month||
    row.sourceType==='transfer'||row.sourceType==='income'||row.sourceType==='refund')continue;
  // A modeled external transfer can normalize to an outgoing expense event.
  // Preserve its saved source type instead of accidentally billing it.
  if(row.recurringRuleId&&!ruleIds.has(String(row.recurringRuleId)))continue;
  const rule=rules.find(r=>String(r.id)===String(row.recurringRuleId));
  if(rule&&row.id?.startsWith('user|'+rule.id+'|')&&matchedDates.has(row.id.slice(5)))continue;
  if(rule&&actual.some(p=>!links.has(String(p.row.id))&&String(p.rule.id)===String(rule.id)&&
    T.postedWithinMatchWindow(rule,p.row,row.date,row.amount,
     (rule.exampleIds||[]).some(v=>String(v)===String(p.row.id)))))continue;
  rows.push({source:'prediction',date:row.date,amount:Number(row.amount),
   merchant:row.merchant,accountId:String(row.accountId),
   ruleId:rule?String(rule.id):null,key:row.key,status:'Predicted'});
 }
 return rows.filter(r=>Number.isFinite(r.amount)&&r.amount>0)
  .sort((a,b)=>a.date.localeCompare(b.date)||a.merchant.localeCompare(b.merchant)||
   String(a.bankId||a.key||a.ruleId||'').localeCompare(String(b.bankId||b.key||b.ruleId||'')));
}
// One shared selection across both Bills tabs; filtered rows always come from
// the canonical modeled ledger rather than approximated schedule dates.
function billsMonthSelect(asOf,scope){
 const first=String(asOf||dateToday()).slice(0,7),
  start=new Date(first+'-01T12:00:00Z'),months=[],
  records=model.records(state()),
  oldest=records.reduce((m,r)=>r.date&&r.date.slice(0,7)<m?r.date.slice(0,7):m,first),
  monthsPast=Math.min(120,Math.max(24,
   (Number(first.slice(0,4))-Number(oldest.slice(0,4)))*12+
    Number(first.slice(5,7))-Number(oldest.slice(5,7))));
 for(const i of [...Array.from({length:13},(_,n)=>n),
   ...Array.from({length:monthsPast},(_,n)=>-n-1)]){
  const d=new Date(start);d.setUTCMonth(start.getUTCMonth()+i);
  const value=d.toISOString().slice(0,7);
  const name=d.toLocaleDateString('en-US',{month:'long',year:'numeric',timeZone:'UTC'});
  months.push('<option value="'+value+'"'+(billsSelectedMonth===value?' selected':'')+'>'+
   escapeHTML(name)+'</option>');
 }
 return '<label class="bills-month-field minimal-control-label">'+
  '<span class="visually-hidden">Month</span>'+
  '<select data-bills-month aria-label="Select Bills month">'+
  '<option value=""'+(!billsSelectedMonth?' selected':'')+'>'+
   (scope==='upcoming'?(billsExpanded?'Next 90 days':'Next 30 days'):'All repeating payments')+
  '</option>'+months.join('')+'</select></label>';
}
// Statement estimates are the same card-cycle calculations used in Settings.
// Card purchases belong here; payment transfers belong in Upcoming Bills.
// Never derive an issued statement from card balance or spending averages.
function billsStatementsPage(bundle,s){
 // One card and one selected statement, without scrolling past other accounts.
 // The source engine calculates both posted and predicted charges; this is
 // display-only and never treats a repayment as a second purchase.
 const cards=activeAccounts(s).filter(a=>accountType(a)==='credit'),
  estimates=bundle?.payments?.statements||[],
  history=bundle?.payments?.historyStatements||[],
  T=window.HouseholdPlannerTransactions,
  fmtDate=d=>new Date(d+'T12:00:00Z').toLocaleDateString('en-US',{
   month:'short',day:'numeric',year:'numeric',timeZone:'UTC'}),
  fmt=p=>escapeHTML(fmtDate(p.periodStart)+' – '+fmtDate(p.periodEnd));
 if(!cards.length)return '<div class="bills-statements-page">'+
  '<section class="panel bills-card-statements"><p class="bills-card-empty">'+
  'No credit-card accounts connected.</p></section></div>';
 const card=cards.find(a=>String(a.id)===billsStatementAccount)||
  cards.find(a=>estimates.some(p=>String(p.cardId)===String(a.id)))||cards[0],
  accountId=String(card.id),
  projected=estimates.filter(p=>String(p.cardId)===accountId)
   .sort((a,b)=>a.periodEnd.localeCompare(b.periodEnd)).slice(0,12),
  past=history.filter(p=>String(p.cardId)===accountId)
   .sort((a,b)=>b.periodEnd.localeCompare(a.periodEnd)).slice(0,6),
  periods=[...projected.map(p=>({period:p,historical:false})),
   ...past.filter(p=>!projected.some(q=>q.periodEnd===p.periodEnd))
    .map(p=>({period:p,historical:true}))],
  current=periods.find(x=>!x.historical&&x.period.periodStart<=s.asOf&&
   x.period.periodEnd>s.asOf),
  selected=periods.find(x=>x.period.periodEnd===billsStatementPeriod)||
   current||periods[0]||null,
  controls='<div class="bills-statement-filters" aria-label="Statement selection">'+
   '<label><span class="visually-hidden">Credit-card account</span>'+
   '<select data-bills-statement-account aria-label="Credit-card account">'+
    cards.map(a=>'<option value="'+escapeHTML(a.id)+'"'+
     (String(a.id)===accountId?' selected':'')+'>'+escapeHTML(a.name)+'</option>').join('')+
   '</select></label>'+
   '<label><span class="visually-hidden">Billing statement</span>'+
   '<select data-bills-statement-period aria-label="Billing statement"'+
    (periods.length?'':' disabled')+'>'+
    (periods.length?periods.map(({period:p,historical})=>
     '<option value="'+escapeHTML(p.periodEnd)+'"'+
      (selected?.period.periodEnd===p.periodEnd?' selected':'')+'>'+
      escapeHTML(fmtDate(p.periodStart)+' – '+fmtDate(p.periodEnd))+
      (historical?' · Past':p.periodStart<=s.asOf&&p.periodEnd>s.asOf?
       ' · Current':p.periodComplete?' · Closed':' · Estimate')+'</option>').join(''):
     '<option value="">No statements available</option>')+
   '</select></label><button type="button" class="btn bills-statement-settings" data-forecast-review="settings-card" data-forecast-card-id="'+escapeHTML(accountId)+'">Autopay settings</button></div>';
 if(!selected)return '<div class="bills-statements-page">'+controls+
  '<section class="panel bills-card-statements" data-bills-card="'+
   escapeHTML(accountId)+'"><p class="bills-card-empty">'+
   'Set billing dates in Settings to see statement estimates.</p></section></div>';
 const p=selected.period,historical=selected.historical,
  open=!historical&&p.periodStart<=s.asOf&&p.periodEnd>s.asOf,
  status=historical?'Past · posted activity':p.confirmed?'Issued amount':
   open?'Current · open':p.periodComplete?'Closed · estimated':'Future · estimated',
  posted=historical?Number(p.netActivity)||0:Number(p.actualPeriodNet)||0,
  forecast=historical?0:Number(p.estimatedCharges)||0,
  statementAmount=historical?posted:Number(p.statementBalance)||0,
  records=historical?model.records(state()).filter(row=>
   !row.pending&&row.date>=p.periodStart&&row.date<=p.periodEnd&&
   String(T.accountRef(row.accountId||row.account,activeAccounts(s)))===accountId&&
   cardActivityCents(row)!==0).map(row=>({
    id:String(row.id),date:row.date,merchant:String(row.merchant||row.name||'Card purchase'),
    type:row.type,amount:Math.abs(Number(row.amount)),source:'Posted'
   })):[
    ...(p.postedTransactions||[]).map(t=>({...t,source:'Posted'})),
    ...(p.predictedTransactions||[]).map(t=>({...t,source:'Predicted'}))
   ],
  // Within the selected billing cycle, display the newest charges first.
  transactionRows=records.sort((a,b)=>b.date.localeCompare(a.date)||
   a.merchant.localeCompare(b.merchant)),
  reviewAction=!historical?(bundle?.payments?.warningActions||[]).find(w=>
   w.kind==='card-payment-difference'&&String(w.cardId)===accountId&&
   w.periodEnd===p.periodEnd):null,
  paymentReviewed=Boolean(reviewAction&&state().predictions?.cardPaymentReviewAcks?.[
   accountId+'|'+p.periodEnd]===reviewAction.signature),
  reviewPanel=reviewAction?
   '<section class="bills-payment-reconciliation" data-card-payment-reconciliation>'+
    '<strong>'+(paymentReviewed?'Issued balance reminder dismissed':'Check issued statement payment')+'</strong>'+
    '<p>'+(!paymentReviewed?
     'A recorded payment is below the entered issued statement amount. Check with the card issuer whether anything remains due. This is not a request to approve the bank transaction.':
     'Reminder dismissed. The bank payment and future estimates remain unchanged.')+'</p>'+
    (!paymentReviewed?
     (reviewAction.suggestions?.length?
      '<div class="bills-payment-suggestions">'+reviewAction.suggestions.map(item=>
       '<div class="bills-payment-suggestion"><span><strong>'+
        escapeHTML(item.kind==='split'?'Possible split payment':'Possible matching payment')+
        '</strong><small>'+escapeHTML(item.name)+' · '+escapeHTML(item.date)+
        ' · '+escapeHTML(item.side)+(item.pending?' · Pending':' · Posted')+
        '</small><small>'+escapeHTML(item.reason)+'</small></span>'+
        '<strong>'+cash(item.amount)+'</strong></div>').join('')+'</div>':
      '<p>No other nearby payment record was identified. This does not establish that a balance is owed.</p>')+
     '<p>Only the issuer can confirm any remaining balance. Ledger does not create or modify bank payments from these suggestions.</p>':'')+
    '<button type="button" class="btn" data-card-payment-review-toggle="1"'+
      ' data-review-card-id="'+escapeHTML(accountId)+'"'+
      ' data-review-period="'+escapeHTML(p.periodEnd)+'">'+
      (paymentReviewed?'Show reminder again':'Dismiss balance reminder')+'</button>'+
   '</section>':'',
  details='<div class="bills-statement-detail">'+
   '<div><span>Posted net charges</span><strong>'+cash(posted)+'</strong></div>'+
   (historical?'<div><span>Past period</span><strong>Posted activity only</strong></div>':
    '<div><span>Predicted net charges</span><strong>'+cash(forecast)+'</strong></div>'+
    '<div><span>Estimated statement</span><strong>'+cash(statementAmount)+'</strong></div>'+
    '<div><span>Payment due</span><strong>'+escapeHTML(dayLabel(p.dueDate))+'</strong></div>'+
    '<div><span>Ledger planned payment</span><strong>'+
     (p.autopayEnabled?cash(p.amount):'No autopay')+'</strong></div>'+
    '<div><span>Payment status</span><strong>'+
     (p.alreadyPaid?(p.paymentStatus==='pending'?'Received · pending':'Posted'):'Not yet recorded')+'</strong></div>'+
    (p.alreadyPaid&&Number(p.actualPaymentAmount)>0?
     '<div><span>Bank-recorded payment</span><strong>'+cash(p.actualPaymentAmount)+'</strong></div>'+
     '<div><span>Bank payment date</span><strong>'+escapeHTML(dayLabel(p.actualPaymentDate))+'</strong></div>':'')+
    (p.alreadyPaid&&Math.abs(Number(p.actualPaymentAmount)-Number(p.amount))>.011?
     '<div data-bills-payment-difference><span>Difference from plan</span><strong>'+
      cash(Math.abs(Number(p.amount)-Number(p.actualPaymentAmount)))+
      (Number(p.actualPaymentAmount)<Number(p.amount)?' less':' more')+'</strong></div>':'')
   )+
  '</div>'+
  (!historical&&p.alreadyPaid&&Math.abs(Number(p.actualPaymentAmount)-Number(p.amount))>.011?
   '<p class="bills-payment-review-help">'+
    (p.confirmed&&p.method==='statement'&&Number(p.actualPaymentAmount)<Number(p.amount)-.011?
     'The recorded payment is lower than the entered issued statement amount. Check with the issuer whether any balance remains; Ledger never changes the bank payment.':
     'The bank-recorded payment is the actual payment. This difference from Ledger’s plan does not establish an unpaid balance and needs no approval.')+'</p>':'')+
  reviewPanel,

  cycle='<details class="bills-statement-cycle" data-bills-statement="'+
   escapeHTML(accountId)+'|'+escapeHTML(p.periodEnd)+'" open>'+
   '<summary><span class="bills-statement-label">'+
    '<strong>'+fmt(p)+'</strong><small>'+status+'</small></span>'+
    '<strong class="bills-statement-amount">'+cash(statementAmount)+'</strong>'+
    '<span class="bills-statement-caret" aria-hidden="true">⌄</span></summary>'+
   details+
   '<div class="bills-statement-lines">'+
    (transactionRows.length?transactionRows.map(t=>
     '<div class="bills-statement-line"><span>'+escapeHTML(dayLabel(t.date))+
      '</span><span><strong>'+escapeHTML(t.merchant)+'</strong>'+
      '<small>'+escapeHTML(t.source)+'</small></span><strong>'+
      (t.type==='refund'?'−':'')+cash(t.amount)+'</strong></div>').join(''):
     '<p class="bills-card-empty">No posted or predicted card charges for this cycle.</p>')+
   '</div>'+
   (p.pendingExcluded?'<p class="bills-card-empty">'+p.pendingExcluded+
    ' pending charge(s) excluded until posted.</p>':'')+
   (historical?'<p class="bills-card-empty">Reconstructed from available posted transactions; not a verified issued statement.</p>':'')+
   '</details>';
 return '<div class="bills-statements-page">'+controls+
  '<section class="panel bills-card-statements" data-bills-card="'+escapeHTML(accountId)+'">'+
   cycle+'</section></div>';
}
function schedulesPage(bundle,s){
 const accounts=activeAccounts(s),rules=state().predictions?.futureRecurringRules||[],
  T=window.HouseholdPlannerTransactions,end=shiftDay(s.asOf,horizon),
  tomorrow=shiftDay(s.asOf,1),
  categories=categoryOptionsWithOther(T.scheduleCategories(state())),
  categoryOf=r=>model.canonicalCategory(state(),r.category)||'Uncategorized',
  monthlyRows=billsSelectedMonth?[...monthlyExpenseRows(bundle,s,billsSelectedMonth),
   ...futureRows(bundle,s).filter(r=>r.type!=='expense'&&r.date.slice(0,7)===billsSelectedMonth).map(r=>({...r,ruleId:r.recurringRuleId}))]:[];
 // Canonical prediction rows already include weekend-to-Friday posting,
 // individual date overrides and skipped occurrences. Show their actual dates
 // here; keep raw recurrence dates solely in the prediction-default editor.
 const upcomingByRule=new Map(),monthByRule=new Map(),monthlyByRule=new Map();
 for(const row of futureRows(bundle,s)){
  if(row.recurringRuleId&&!upcomingByRule.has(String(row.recurringRuleId)))
   upcomingByRule.set(String(row.recurringRuleId),row);
 }
 for(const row of monthlyRows){
  if(!row.ruleId)continue;
  if(!monthByRule.has(row.ruleId))monthByRule.set(row.ruleId,row);
  if(!monthlyByRule.has(row.ruleId))monthlyByRule.set(row.ruleId,[]);
  monthlyByRule.get(row.ruleId).push(row);
 }
 const displayedByRule=billsSelectedMonth?monthByRule:upcomingByRule;
 const recurringKind=r=>r.kind==='movement'||r.type==='transfer'?'transfer':r.type==='income'?'income':r.type==='refund'?'refund':'expense';
 const indexed=rules.map((rule,index)=>({rule,index}));
 const visible=indexed.filter(({rule})=>
  (scheduleKindFilter==='all'||recurringKind(rule)===scheduleKindFilter)&&
  (!billsSelectedMonth||displayedByRule.has(String(rule.id)))&&
  (scheduleAccount==='all'||[rule.accountId,rule.fromAccountId,rule.toAccountId]
   .some(id=>String(id||'')===scheduleAccount))&&
  (!scheduleCategoryFilter||categoryOf(rule)===scheduleCategoryFilter));
 const nextAmount=rule=>{
  const forecast=displayedByRule.get(String(rule.id));
  if(billsSelectedMonth)return (monthlyByRule.get(String(rule.id))||[])
   .reduce((sum,row)=>sum+(row.source==='auto-skipped'?0:Number(row.amount||0)),0);
  if(forecast)return Number(forecast.amount);
  const next=T.recurrenceDates(rule,s.asOf,end)[0];
  return next?Number(T.scheduleAmount(rule,next).amount):Number(rule.amount)||0;
 };
 visible.sort((a,b)=>scheduleSort==='value-desc'?
  nextAmount(b.rule)-nextAmount(a.rule)||a.index-b.index:
  scheduleSort==='value-asc'?
   nextAmount(a.rule)-nextAmount(b.rule)||a.index-b.index:
  scheduleSort==='category'?
   categoryOf(a.rule).localeCompare(categoryOf(b.rule))||a.index-b.index:
  a.index-b.index);
 const fields=(r,isNew)=>scheduleFields(r,isNew,s);
 const create=scheduleMode==='new'&&!transactionDetail?'<section class="schedule-creation recurrence-inline-detail" data-schedule-create-inline>'+
  recurringEditor('<form class="schedule-form" data-schedule-new-form>'+
   
  '<input name="separateSchedule" type="hidden" value="on">'+
  (schedulePreset?.historyExampleId?'<input type="hidden" name="historyExampleId" value="'+escapeHTML(schedulePreset.historyExampleId)+'">':'')+
  fields({...schedulePreset,amountBasis:schedulePreset?.amountBasis||'estimate'},true)+
  '<div class="future-form-actions"><button class="btn primary" type="submit">Save recurring forecast</button>'+
  '<button class="btn" type="button" data-schedule-close>Cancel</button></div></form>','schedule')+
  '</section>':'';
 const cardHtml=({rule:r,index})=>{
  const id=escapeHTML(r.id),planOpen=transactionDetail?.kind==='schedule'&&
   transactionDetail.id===r.id,
   isEditing=scheduleMode==='edit'&&!transactionDetail&&scheduleTarget===r.id,
   dates=T.recurrenceDates(r,s.asOf,end),next=dates[0],
   occurrence=displayedByRule.get(String(r.id)),
   estimate=next?T.scheduleAmount(r,next):{amount:r.amount,estimated:r.amountBasis==='estimate'},
   shownAmount=nextAmount(r),
   account=accounts.find(a=>String(a.id)===String(r.accountId||r.fromAccountId)),
   wins=Array.isArray(r.amountWindows)?r.amountWindows:[];
  const edit=isEditing?'<form class="schedule-form" data-schedule-edit-form="'+id+'">'+
   fields({...r,date:next||tomorrow},false)+
   '<div class="future-form-actions"><button class="btn primary" type="submit">Save</button>'+
    '<button class="btn" type="button" data-schedule-close>Cancel</button></div></form>':'';
  const windows=wins.map((w,i)=>'<div class="schedule-window"><span>'+
   escapeHTML(w.from)+' to '+escapeHTML(w.through)+' · '+cash(w.amount)+'</span>'+
   '<button class="btn" type="button" data-schedule-remove-estimate="'+id+'" data-estimate-index="'+i+
   '" aria-label="Clear old date-range estimate">Clear old rule</button></div>').join('');
  const number=index+1,title=escapeHTML(r.scheduleLabel||r.merchant),
   pendingRemove=scheduleRemoveTarget===r.id,
   listedKind=scheduleListedKind(r,occurrence),
   listedCents=Math.round(Number(shownAmount)*100),
   searchText=[r.scheduleLabel,r.merchant,categoryOf(r)].filter(Boolean).join(' ').toLowerCase();
  return '<article class="panel schedule-card" data-schedule-card="'+id+
   '" data-schedule-number="'+number+'" data-schedule-search-text="'+escapeHTML(searchText)+
   '" data-schedule-listed-kind="'+listedKind+
   '" data-schedule-listed-cents="'+(Number.isSafeInteger(listedCents)?listedCents:0)+'">'+
   '<div class="schedule-compact-row ledger-list-row recurrence-row">'+
   '<button class="schedule-row-main ledger-row-open ledger-transaction-row recurrence-row-trigger" type="button" data-schedule-edit="'+id+
    '" aria-expanded="'+isEditing+'" aria-label="'+(isEditing?'Close':'Open')+
    ' prediction '+number+': '+title+'">'+
    // This is a catalog of recurring rules, not the dated Upcoming ledger.

    '<span class="schedule-row-identity ledger-row-description ledger-transaction-identity recurrence-row-name"><span class="schedule-number" aria-hidden="true">'+number+
     '</span><span class="schedule-row-title"><strong>'+title+'</strong>'+
     '<small>'+(String(r.scheduleLabel||r.merchant)===String(r.merchant)?'':
      escapeHTML(r.merchant)+' · ')+escapeHTML(account?.name||'Account')+
      ' · '+escapeHTML(recurringKind(r))+' · '+escapeHTML(r.frequency)+(estimate.estimated?' · Estimated':'')+
      (billsSelectedMonth&&(monthlyByRule.get(String(r.id))||[]).some(row=>row.source==='auto-skipped')?' · Skipped occurrence':'')+
      '</small></span></span>'+
    '<span class="schedule-row-amount ledger-row-amount ledger-transaction-amount"><strong>'+
     ledgerMoney(shownAmount)+'</strong></span>'+
    '<span class="schedule-row-chevron ledger-row-hint ledger-transaction-action" aria-hidden="true">'+
     (isEditing?'⌃':'›')+'</span>'+
   '</button>'+
   '<div class="ledger-row-category-wrap"><select class="schedule-row-category ledger-row-category" data-schedule-quick-category="'+id+'" '+
    'aria-label="Category for prediction '+number+': '+title+'">'+
    categories.map(category=>'<option value="'+escapeHTML(category)+'"'+
     (category===categoryOf(r)?' selected':'')+'>'+escapeHTML(categoryLabel(category))+'</option>').join('')+
   '</select></div>'+
   '<details class="schedule-more"'+(pendingRemove?' open':'')+'>'+
    '<summary aria-label="More actions for prediction '+number+'" title="More actions">⋯</summary>'+
    '<div class="schedule-more-menu">'+
     (occurrence?.key&&!isEditing?'<button type="button" data-schedule-view-calendar="'+id+'">Open next in Calendar</button>':'')+
     '<button type="button" data-schedule-remove="'+id+'"'+
      (pendingRemove?' class="danger"':'')+'>'+
      (pendingRemove?'Confirm remove':'Remove prediction')+'</button>'+
     (pendingRemove?'<button type="button" data-schedule-cancel-remove>Cancel</button>':'')+
    '</div></details></div>'+
   '<div class="schedule-card-detail">'+
   (wins.length?'<details class="schedule-legacy-windows"><summary>'+wins.length+
    ' previously saved amount exception'+(wins.length===1?'':'s')+'</summary>'+
    '<p>Older date-range estimates are still included so your balances do not change unexpectedly. '+
    'You can clear an old rule or change a specific payment below. '+
    'Changing the repeating amount for all future payments will replace these older rules.</p>'+
    windows+'</details>':'')+
   (isEditing?'<div class="schedule-inline-plan recurrence-inline-detail" data-schedule-inline-plan="'+id+'">'+
     recurringEditor(edit,'schedule')+
     (()=>{const check=schedulePaymentCheck(r,bundle,s);
      return '<div class="schedule-payment-check" data-payment-check="'+
       escapeHTML(check.code)+'" role="status"><strong>Payment check</strong>'+
       '<p>'+escapeHTML(check.message)+'</p></div>'})()+
     (occurrence?.key?'<button class="btn schedule-calendar-jump" type="button" data-schedule-view-calendar="'+id+
       '">View '+escapeHTML(dayLabel(occurrence.date))+' in Calendar</button>':
      '<p class="schedule-no-forecast" role="status">This payment is not in the forecast. Check the account, transfer direction, or skipped payments.</p>')+
     '<details class="schedule-occurrence-disclosure"><summary>Upcoming payments</summary>'+
      scheduleOccurrencesHtml(bundle,s,r)+'</details></div>':'')+'</div></article>';
 };
 const cards=scheduleSort==='category'?
  [...new Set(visible.map(({rule})=>categoryOf(rule)))].map(category=>{
   const items=visible.filter(({rule})=>categoryOf(rule)===category);
   return '<section class="schedule-category-group" data-schedule-category-group="'+escapeHTML(category)+'">'+
    '<div class="schedule-category-heading"><strong>'+escapeHTML(categoryLabel(category))+
    ' <small data-schedule-group-count>('+items.length+')</small></strong><span data-schedule-group-total>'+
    scheduleCategorySummary(items,nextAmount,rule=>displayedByRule.get(String(rule.id)))+'</span></div>'+
    items.map(cardHtml).join('')+'</section>';
  }).join(''):
  visible.map(cardHtml).join(''); 
 // Upcoming is an activity list, not solely a checking withdrawal list.
 // One dated list from the canonical future ledger. A card purchase is
 // distinct from its eventual checking-to-card repayment, and one linked
 // transfer is rendered once (never as two account debits).
 const accountById=new Map(accounts.map(a=>[String(a.id),a]));
 const allRows=futureRows(bundle,s).map(row=>{
  const movement=row.kind==='movement';
  const account=accountById.get(String(movement?row.fromAccountId:row.accountId));
  const to=movement?accountById.get(String(row.toAccountId)):null;
  const cardPayment=movement&&accountType(account||{})==='cash'&&
   accountType(to||{})==='credit';
  const cardCharge=!movement&&row.type==='expense'&&accountType(account||{})==='credit';
  const cashOut=cardPayment||!movement&&row.type==='expense'&&accountType(account||{})==='cash';
  const kind=cardCharge?'card-charge':cashOut?'cash':movement?'transfer':
   row.type==='income'?'deposit':row.type==='refund'?'refund':
   row.type==='expense'?'other-expense':'other';
  const status=cardPayment?'Card payment':movement?'Transfer':
   cardCharge?'Card purchase':row.type==='income'?'Deposit':
   row.type==='refund'?'Refund':cashOut?'Checking withdrawal':'Expected purchase';
  return {...row,billDisplayKind:kind,cardCharge,status,
   source:'prediction',accountId:movement?row.fromAccountId:row.accountId,
   ruleId:row.recurringRuleId||null,
   accountLabel:movement?(row.from||account?.name||'Account')+' → '+
    (row.to||to?.name||'Account'):(account?.name||'Account')};
 });
 const upcomingBills=allRows.filter(row=>
  (transactionFilter==='all'||(row.kind==='movement'?
   String(row.fromAccountId)===transactionFilter||String(row.toAccountId)===transactionFilter:
   String(row.accountId)===transactionFilter))&&
  (!billsSelectedMonth||row.date.slice(0,7)===billsSelectedMonth)&&
  (billsSelectedMonth||row.date<=shiftDay(s.asOf,billsExpanded?90:30)));
 const upcomingCents=upcomingBills.filter(row=>row.billDisplayKind==='cash')
  .reduce((total,row)=>total+Math.round(Number(row.amount||0)*100),0);
 const cardChargeCents=upcomingBills.filter(row=>row.cardCharge)
  .reduce((total,row)=>total+Math.round(Number(row.amount||0)*100),0);
 const groupedBills=upcomingBills.map(row=>
  '<button type="button" class="bills-upcoming-row" data-bills-source="prediction"'+
   ' data-open-transaction="'+escapeHTML(row.key)+'"'+
   ' data-bills-kind="'+escapeHTML(row.billDisplayKind)+'">'+
   '<span class="bills-upcoming-date">'+escapeHTML(dayLabel(row.date))+'</span>'+
   '<span class="bills-upcoming-description"><strong>'+escapeHTML(row.merchant)+'</strong>'+
   '<small>'+escapeHTML(row.status)+' · '+escapeHTML(row.accountLabel)+'</small></span>'+
   '<strong>'+cash(Math.abs(Number(row.amount)||0))+'</strong><span aria-hidden="true">›</span></button>'
 ).join('');
 const skipped=Object.entries(state().predictions?.futureTransactionEdits||{}).filter(([key,v])=>
  v?.skipped&&(!v.accountId||transactionFilter==='all'||String(v.accountId)===transactionFilter||
   String(v.toAccountId)===transactionFilter));
 const restore=skipped.length?'<details class="details future-skipped"><summary>'+
   skipped.length+' skipped forecast occurrence(s) — restore</summary>'+
   skipped.map(([key,v])=>'<div class="future-skip-line">'+
    escapeHTML(v.label||'Predicted transaction')+' · '+escapeHTML(v.date||'')+
    ' <button type="button" class="btn" data-restore-future="'+escapeHTML(key)+
    '">Restore</button></div>').join('')+'</details>':'';
 return '<div class="planner-page schedule-page">'+
  '<nav class="history-subtabs spending-tabs ledger-section-tabs" aria-label="Bills views">'+
   [['upcoming','Upcoming'],['repeating','Recurring'],['statements','Statements']].map(([id,name])=>
    '<button type="button" class="history-subtab'+(billsPane===id?' active':'')+
    '" data-bills-tab="'+id+'" aria-pressed="'+(billsPane===id)+'">'+name+'</button>').join('')+
  '</nav>'+
  '<div data-bills-pane="upcoming"'+(billsPane==='upcoming'?'':' hidden')+'>'+
  '<div class="ledger-toolbar ledger-primary-filter-bar bills-upcoming-filters" aria-label="Upcoming Bills filters">'+
   billsMonthSelect(s.asOf,'upcoming')+
   '<label class="bills-account-field minimal-control-label"><span class="visually-hidden">Account</span>'+
    accountSelect(accounts,transactionFilter,'transactionFilter',true)+'</label></div>'+
  '<section class="bills-upcoming panel" aria-label="Upcoming transactions">'+
   '<div class="bills-heading"><div><h2 class="visually-hidden">All expected activity</h2></div>'+
    '<div class="bills-heading-actions">'+
     '<button type="button" class="btn primary bills-add-transaction" data-show-new>+ Add transaction</button>'+
     '<strong class="bills-upcoming-sum" data-bills-upcoming-sum>Checking outflows '+
      cash(upcomingCents/100)+'</strong>'+
     '<span class="bills-upcoming-card-sum" data-bills-upcoming-card-sum>Card purchases '+
      cash(cardChargeCents/100)+'</span>'+
     '<span class="bills-upcoming-total">'+upcomingBills.length+'</span></div></div>'+
    '<details class="ledger-context-disclosure"><summary>What is included?</summary>'+
     '<p class="audit-footnote">All expected activity: expenses, deposits, refunds and transfers. Checking outflows include card repayments; card purchases count as spending when charged, not again when repaid.</p></details>'+
    (transactionNotice?'<p class="future-notice" role="status">'+escapeHTML(transactionNotice)+'</p>':'')+
    (showNewTransaction?newTransactionForm(s):'')+
    (groupedBills||'<p class="bills-upcoming-empty">No expected transactions in this period.</p>')+
    restore+
    (billsSelectedMonth?'':'<button type="button" class="bills-range-toggle" data-bills-more>'+
     (billsExpanded?'Show next 30 days':'Show next 90 days')+'</button>')+
   '</section></div>'+
  '<div data-bills-pane="repeating"'+(billsPane==='repeating'?'':' hidden')+'>'+
  '<div class="bills-manage-heading"><div><h2 class="visually-hidden">Recurring bills</h2></div></div>'+
  '<div class="schedule-toolbar ledger-toolbar" aria-label="Prediction organization">'+
   billsMonthSelect(s.asOf,'repeating')+
   '<label class="schedule-search-wrap minimal-control-label"><span class="visually-hidden">Find a repeating payment</span><input data-schedule-search type="search" '+
    'autocomplete="off" placeholder="Search payments" value="'+escapeHTML(scheduleSearch)+'"></label>'+
   '<label class="minimal-control-label"><span class="visually-hidden">Account</span>'+accountSelect(accounts,scheduleAccount,'scheduleAccount',true)+'</label>'+
   '<label class="minimal-control-label"><span class="visually-hidden">Kind</span><select data-schedule-kind-filter>'+[['all','All kinds'],['expense','Expenses'],['income','Deposits'],['refund','Refunds'],['transfer','Transfers']].map(([v,l])=>'<option value="'+v+'"'+(scheduleKindFilter===v?' selected':'')+'>'+l+'</option>').join('')+'</select></label>'+ 
    '<label class="minimal-control-label"><span class="visually-hidden">Sort repeating payments</span><select data-schedule-sort aria-label="Sort repeating payments">'+
    [['order','Original order'],['value-desc','Amount: high to low'],
     ['value-asc','Amount: low to high'],['category','Category']].map(([v,l])=>
     '<option value="'+v+'"'+(scheduleSort===v?' selected':'')+'>'+l+'</option>').join('')+
   '</select></label>'+
   '<div class="schedule-category-controls"><label class="minimal-control-label"><span class="visually-hidden">Filter repeating payments by category</span><select data-schedule-category-filter aria-label="Filter repeating payments by category"><option value="">All categories</option>'+
    categories.map(c=>'<option value="'+escapeHTML(c)+'"'+
     (scheduleCategoryFilter===c?' selected':'')+'>'+escapeHTML(categoryLabel(c))+'</option>').join('')+
   '</select></label>'+
   '</div>'+
   '<button class="btn ledger-add-repeating" type="button" data-schedule-new aria-label="Add repeating payment" title="Add repeating payment">+ Add payment</button></div>'+
  (scheduleNotice?'<p class="future-notice" role="status">'+escapeHTML(scheduleNotice)+'</p>':'')+
  '<details class="ledger-context-disclosure"><summary>About recurring payments</summary>'+
   '<p class="audit-footnote">Saved expenses, deposits, refunds and transfers. Card autopay is managed in <button type="button" class="btn" data-view="settings">card payment settings</button>; it is not a duplicate recurring rule.</p></details>'+
  create+'<div class="schedule-grid">'+
   '<div class="schedule-list-summary">'+
    '<p class="ledger-list-count schedule-list-count" data-schedule-visible-count '+
     'data-schedule-total-count="'+rules.length+'">Showing '+visible.length+
     ' of '+rules.length+' recurring rules</p>'+
    '<strong class="bills-repeating-sum" data-bills-repeating-total></strong></div>'+
   (cards||'<section class="panel">No predictions match. Change the filter or create a prediction.</section>')+
   '</div><p data-schedule-search-empty hidden class="schedule-search-empty">'+
   'No matching predictions. Try a different search.</p>'+
   '</div>'+
  '<div data-bills-pane="statements"'+(billsPane==='statements'?'':' hidden')+'>'+
   billsStatementsPage(bundle,s)+'</div></div>';
}
function recurrenceFormDirty(selector){
 const form=document.querySelector(selector);
 if(!form)return false;
 return [...form.querySelectorAll('input,select,textarea')].some(input=>{
  if(input.type==='hidden')return false;
  if(input.type==='checkbox'||input.type==='radio')return input.checked!==input.defaultChecked;
  if(input.tagName==='SELECT')return [...input.options].some(o=>o.selected!==o.defaultSelected);
  return input.value!==input.defaultValue;
 });
}
function reviewFormDirty(){
 return recurrenceFormDirty('.reviews-page [data-review-inline-detail] [data-history-recurring-form]');
}
// Shared inline form shell; page-specific fields and actions remain independent.
function recurringEditor(html,variant='review'){
 return '<div class="recurrence-editor recurrence-editor--'+variant+'">'+html+'</div>';
}
function repeatingReviewForm(s,{inline=false}={}){
 if(!recurringDraft)return '';
 const d=recurringDraft,accounts=activeAccounts(s),
  categories=window.HouseholdPlannerTransactions.scheduleCategories(state()),
  category=model.canonicalCategory(state(),d.category)||'Uncategorized',
  date=d.nextDate&&d.nextDate>s.asOf?d.nextDate:shiftDay(s.asOf,1),
  transfer=d.type==='transfer',
  otherAccount=accounts.find(a=>String(a.id)!==String(d.accountId))?.id||d.accountId;
 const from=d.fromAccountId||d.accountId,to=d.toAccountId&&d.toAccountId!==from?
  d.toAccountId:otherAccount;
 return '<form class="panel history-schedule-form" data-history-recurring-form>'+
  (inline?'':
   '<div class="section-title"><h2>Confirm recurring transaction</h2><span class="status-tag">FORECAST ONLY</span></div>'+
   '<p class="lead">Review the suggested prediction. Bank records stay unchanged.</p>')+
  (d.sourceRow?.type==='transfer'&&!transfer?
   '<p class="history-type-explanation">The bank labeled this as a transfer without a confirmed matching household account. An outgoing ACH debit, such as a mortgage, is proposed as an expense. Change the future type if needed.</p>':'')+
  (d.sourcePending?'<p class="history-type-explanation">This bank transaction is pending; its date or amount may change. Review both before saving a prediction.</p>':'')+
  '<div class="future-fields">'+
  '<label>Merchant<input name="merchant" maxlength="160" required value="'+escapeHTML(d.merchant)+'"></label>'+
  '<label>Category<select name="category">'+
   categories.map(c=>'<option value="'+escapeHTML(c)+'"'+(c===category?' selected':'')+'>'+
    escapeHTML(c)+'</option>').join('')+'</select></label>'+
  '<label>Future transaction type<select name="type" id="history-recurrence-type">'+
   '<option value="expense"'+(d.type==='expense'?' selected':'')+'>Expense / checking withdrawal</option>'+
   '<option value="income"'+(d.type==='income'?' selected':'')+'>Deposit / income</option>'+
   '<option value="refund"'+(d.type==='refund'?' selected':'')+'>Refund / account credit</option>'+
   '<option value="transfer"'+(transfer?' selected':'')+'>Transfer between my connected accounts</option>'+
   '</select></label>'+
  '<label class="history-single-account"'+(transfer?' hidden':'')+'>Account'+accountSelect(accounts,d.accountId,'accountId')+'</label>'+
  '<label class="history-transfer-only"'+(!transfer?' hidden':'')+'>From account'+
   accountSelect(accounts,from,'fromAccountId')+'</label>'+
  '<label class="history-transfer-only"'+(!transfer?' hidden':'')+'>To account'+
   accountSelect(accounts,to,'toAccountId')+'</label>'+
  '<label>Next expected date<input name="date" type="date" min="'+escapeHTML(shiftDay(s.asOf,1))+
   '" max="'+escapeHTML(shiftDay(s.asOf,horizon))+'" required value="'+escapeHTML(date)+'"></label>'+
  '<label>Amount ($)<input name="amount" type="number" min=".01" max="999999999" step=".01" required value="'+
   escapeHTML(d.amount||'')+'"></label>'+
  '<label>Repeat'+frequencyChoices(d.frequency||'monthly')+'</label>'+
  '<label class="future-second-day" hidden>Second day of month (1–31)<input name="secondDay" type="number" min="1" max="31" value="15"></label>'+
  '</div>'+
  '<details class="schedule-advanced"><summary>Bank matching window</summary>'+
  scheduleMatchWindowFields(d)+'</details>'+
  historyLinkField(d.examples||[])+
  '<label class="schedule-separate-choice"><input type="checkbox" name="separateSchedule"> Create a separate bill even if another prediction shares this payee/date</label>'+
  '<p class="audit-footnote">For actual account-to-account transfers, select Transfer and two connected accounts. Otherwise use Expense or Deposit. Only the future forecast changes; the original bank record is never edited or duplicated.</p>'+
  '<div class="future-form-actions"><button type="submit" class="btn primary">Save recurring forecast</button>'+
  '<button type="button" class="btn" data-cancel-review-form>Cancel</button></div></form>';
}

const historyBands=[
 {name:'Under $25',min:0,max:25},{name:'$25–$49',min:25,max:50},
 {name:'$50–$99',min:50,max:100},{name:'$100–$249',min:100,max:250},
 {name:'$250–$499',min:250,max:500},{name:'$500+',min:500,max:Infinity}
];
const historyBandIndex=n=>historyBands.findIndex(b=>n>=b.min&&n<b.max);
// Reporting-only merchant names: consolidate common bank descriptor variants.
// Keep unrelated merchants and distinct stores (e.g., Costco Gas vs warehouse)
// separate. Never rewrite the actual bank-provided merchant field.
function historyMerchantName(row){
 const source=String(row.merchant||row.name||row.description||'Unknown merchant')
  .normalize('NFKC').replace(/\s+/g,' ').trim();
 if(/^(?:AMZN|AMAZON)(?=[^a-z]|$)/i.test(source))return 'Amazon';
 return source||'Unknown merchant';
}
function historyMerchantKey(row){return historyMerchantName(row).toLocaleLowerCase('en-US')}

// Read-only reporting. Actual bank records, future predictions, and recurring
// matching are untouched. Exclude pending, paired transfers and card payments.
function historyInsights(rows,view,options={}){
 const spendCents=view==='categories'?
  r=>categorySpendingCents(r,options.cardSettlementIds,options.confirmedBills?.get(String(r.id)))+
   pendingBudgetCents(r,options.cardSettlementIds,options.confirmedBills?.get(String(r.id))):
   r=>purchaseReportCents(r,options.cardSettlementIds),
  // Budget uses read-only purchase-month refund attribution. Other insights
  // continue to use the bank's original posting dates and cash signs.
  purchases=rows.filter(r=>view==='categories'?spendCents(r)!==0:spendCents(r)>0),
  cents=purchases.reduce((sum,r)=>sum+spendCents(r),0),
  total=cents/100,n=purchases.length;
 const header='<div class="history-insights-head"><strong>'+n+' purchases</strong>'+
  '<strong>'+cash(total)+' spent</strong></div>';
 if(view==='merchants'){
  // Merchant spending is net posted purchases less merchant refunds. The
  // same cardActivityCents exclusion prevents transfers and card payments
  // from being counted as additional shopping.
  const groups=new Map();
  for(const r of rows){
   const amount=purchaseReportCents(r,options.cardSettlementIds);
   if(!amount)continue;
   const key=historyMerchantKey(r),name=historyMerchantName(r),
    g=groups.get(key)||{key,name,cents:0,count:0,refunds:0};
   g.cents+=amount;
   if(amount>0)g.count++;
   else g.refunds++;
   groups.set(key,g);
  }
  const values=[...groups.values()].sort((a,b)=>b.cents-a.cents||
   a.name.localeCompare(b.name));
  const search=String(options.merchantSearch||'').trim().toLocaleLowerCase('en-US'),
   matched=values.filter(g=>g.name.toLocaleLowerCase('en-US').includes(search)),
   visibleCents=matched.reduce((sum,g)=>sum+g.cents,0),
   largest=Math.max(1,...values.map(g=>Math.max(0,g.cents))),
   showTotal=sum=>(sum<0?'−':'')+cash(Math.abs(sum)/100);
  return '<section class="history-insight-panel" data-history-merchant-insights aria-label="Merchant spending">'+
   '<details class="ledger-context-disclosure"><summary>How merchant totals are calculated</summary>'+
    '<p class="audit-footnote">Bank-recorded purchases less refunds. Excludes transfers and card repayments.</p></details>'+
   '<div class="history-merchant-overview">'+
    '<div><small>Net merchant spending</small><strong data-history-merchant-total>'+
     showTotal(visibleCents)+'</strong></div>'+
    '<div><small>Merchants</small><strong data-history-merchant-count>'+
     matched.length+'</strong></div></div>'+
   '<label class="history-merchant-search-label minimal-control-label"><span class="visually-hidden">Find a merchant</span>'+
    '<input type="search" data-history-merchant-search placeholder="Search merchants" value="'+
     escapeHTML(options.merchantSearch||'')+'"></label>'+
   '<div class="history-merchant-list">'+values.map(g=>
    '<button type="button" class="history-merchant-row" data-history-drill-merchant="'+
     escapeHTML(g.key)+'" data-history-merchant-cents="'+g.cents+
     '" data-history-merchant-name="'+escapeHTML(g.name)+'"'+
     (search&&!g.name.toLocaleLowerCase('en-US').includes(search)?' hidden':'')+'>'+
    '<span class="history-merchant-name">'+escapeHTML(g.name)+'</span>'+
    '<span class="history-merchant-track" aria-hidden="true"><span style="width:'+
     Math.max(0,g.cents)/largest*100+'%"></span></span>'+
    '<span class="history-merchant-count">'+g.count+' purchase'+(g.count===1?'':'s')+
     (g.refunds?' · '+g.refunds+' refund'+(g.refunds===1?'':'s'):'')+'</span>'+
    '<strong class="history-merchant-amount">'+showTotal(g.cents)+'</strong>'+
    '<span class="history-size-arrow" aria-hidden="true">›</span></button>').join('')+
   '</div><p class="history-merchant-empty" data-history-merchant-empty'+
    (matched.length?' hidden':'')+'>'+ (values.length?'No merchants match your search.':'No posted merchant purchases in this period.')+
   '</p></section>';
 }
 if(view==='categories'){
  const budgets=options.budgets&&typeof options.budgets==='object'&&!Array.isArray(options.budgets)?
   options.budgets:{},periodMonths=Math.max(1,Number(options.months)||1),
   allAccounts=options.allAccounts!==false,
   predictions=options.predictedExpenses||[],
   confirmedBills=options.confirmedBills||new Map(),
   totals=budgetAggregation(rows,predictions,budgets,periodMonths,options.cardSettlementIds,confirmedBills),
   {postedCents,pendingCents,expectedCents,usedCents,totalBudgetCents,totalBudgetPercent}=totals,
   pendingCount=purchases.filter(r=>pendingBudgetCents(r,options.cardSettlementIds)!==0).length;
  const groups=new Map();
  for(const r of purchases){
   const bill=confirmedBills.get(String(r.id)),
    posted=categorySpendingCents(r,options.cardSettlementIds,bill),
    provisional=pendingBudgetCents(r,options.cardSettlementIds,bill),
    portions=new Map();
   for(const line of presentation.budgetParts(r,posted||provisional,String(bill?.category||r.category||'Other'))){
    const part=portions.get(line.category)||{cents:0,pending:0,titles:[]};
    if(posted)part.cents+=line.cents;else part.pending+=line.cents;
    if(line.title)part.titles.push(line.title);
    portions.set(line.category,part);
   }
   for(const [category,part] of portions){
    const g=groups.get(category)||{name:category,cents:0,count:0,pendingCents:0,pendingCount:0,
     expectedCents:0,expectedCount:0,items:[]};
    g.cents+=part.cents;g.pendingCents+=part.pending;
    if(part.cents)g.count++;
    if(part.pending)g.pendingCount++;
    if(part.cents||part.pending)g.items.push({date:r.refundBankDate||r.date,
     merchant:presentation.budgetMerchantLabel(historyMerchantName(r),
      part.titles.join('; ').slice(0,135)),
     cents:part.cents+part.pending,source:r.pending?'pending':'spent',id:r.id,
      refundStatus:r.refundStatus,refundedAmountCents:r.refundedAmountCents,
     accountId:window.HouseholdPlannerHistory.accountOf(r,activeAccounts(snapshot())),
     accountName:accountLabelById(window.HouseholdPlannerHistory.accountOf(r,activeAccounts(snapshot()))),
     note:presentation.notePreview(transactionNote(bankNoteKey(
      window.HouseholdPlannerHistory.accountOf(r,activeAccounts(snapshot())),r.id))),
     originalMerchant:String(r.merchant||'')});
    groups.set(category,g);
   }
  }
    for(const r of predictions){
   const g=groups.get(r.name)||{name:r.name,cents:0,count:0,expectedCents:0,expectedCount:0,items:[]};
   g.expectedCents+=r.cents;g.expectedCount++;
   g.items.push({date:r.date,merchant:r.merchant||'Expected expense',
    cents:r.cents,source:'expected',
    forecastKey:r.obligationId?'':r.key});
   groups.set(r.name,g);
  }
  // Spending is filtered by the selected calendar months, but the category
  // catalog is not: show every active named category, even when it has no
  // spending and no monthly budget. Deleted categories stay excluded by the
  // same canonical registry used by selectors and the Manage control.
  for(const name of model.categories(state())){
   if(name!=='Uncategorized'&&!groups.has(name))
    groups.set(name,{name,cents:0,count:0});
  }
  // Retain saved targets that have zero activity (including legacy targets).
  for(const [name,value] of Object.entries(budgets)){
   if(name&&Number.isFinite(Number(value))&&!groups.has(name))
    groups.set(name,{name,cents:0,count:0});
  }
  // Category display order is independent of amounts and monthly budgets.
  // Categories not manually placed (including new ones) append alphabetically.
  const savedOrder=Array.isArray(options.categoryOrder)?options.categoryOrder:[];
  const values=presentation.sortBudgetCategories([...groups.values()],savedOrder);
  // The overall ratio counts all bank-recorded purchases, including unbudgeted categories.
  // Only explicitly saved monthly targets form the budget denominator.
  const budgetUsedCents=presentation.budgetUsedCents;
  const budgetField=g=>{
   const targetCents=presentation.budgetTargetCents(budgets,g.name),
    set=targetCents!==null,value=set?targetCents/100:null;
   // Budget rows are for comparing spent + expected against the selected
   // calendar months, not editing. The cap remains monthly; the overage is
   // measured against that cap multiplied by the selected month count.
   const overCents=set?Math.max(0,budgetUsedCents(g)-
    Math.round(value*100)*periodMonths):0;
   return '<span class="history-budget-target" data-history-budget-display="'+
    escapeHTML(g.name)+'" data-budget-monthly="'+(set?value.toFixed(2):'')+
    '" aria-label="Monthly budget for '+escapeHTML(g.name)+': '+
    (set?escapeHTML(cash(value)):'not set')+'">'+
    (set?cash(value):'—')+'</span>'+
    (overCents>0?'<small class="history-budget-difference over" data-budget-overage-cents="'+
     overCents+'" title="'+escapeHTML('Over by '+cash(overCents/100)+
      (periodMonths>1?' across '+periodMonths+' selected months':' this month')+
      (!allAccounts?' against the household budget target':''))+'">'+
     'Over '+cash(overCents/100)+(periodMonths>1?' · '+periodMonths+' mo':'')+'</small>':
     !allAccounts&&set?'<small class="history-budget-difference">Household target</small>':'');
  };
  const managerBudgetField=category=>{
   // Income and transfers remain manageable categories but are never budgets.
   if(['Income','Transfer'].includes(category))return '';
   const targetCents=presentation.budgetTargetCents(budgets,category),
    set=targetCents!==null,value=set?(targetCents/100).toFixed(2):'';
   return '<label class="history-manager-budget"><span class="visually-hidden">Monthly budget for '+
    escapeHTML(category)+'</span><span aria-hidden="true">$</span>'+
    '<input type="number" inputmode="decimal" min="0" max="999999999" step="0.01" '+
    'data-history-budget="'+escapeHTML(category)+'" aria-label="Monthly budget for '+
    escapeHTML(category)+'" placeholder="Set" value="'+escapeHTML(value)+'"></label>';
  };

  const budgetOver=g=>presentation.budgetOver(g,budgets,periodMonths);
  // Visual comparison only; use the same monthly target and selected period as
  // the saved budget target. Bank transactions and forecasts are untouched.
  const budgetBar=g=>{
   const targetCents=presentation.budgetTargetCents(budgets,g.name,periodMonths),
    set=targetCents!==null,
    spent=budgetUsedCents(g)/100,totalBudget=set?targetCents/100:0,
    over=budgetOver(g),
    percent=presentation.budgetFillPercent(budgetUsedCents(g),
     presentation.budgetTargetCents(budgets,g.name,periodMonths)),
    description=set?cash(spent)+(g.expectedCount?' spent + expected of ':' spent of ')+cash(totalBudget)+' budget for '+g.name+
     (periodMonths>1?' over '+periodMonths+' months':' this month')+
     (over?' (over budget)':''):
     'No monthly budget set for '+g.name;
   // The amount follows the fill end, with a clamped visible position at 0
   // and 100%; the overage is styled neon pink and the fill caps at 100%.
   return '<span class="history-budget-track'+(!set?' unset':over?' over':'')+
    '" role="img" data-history-budget-bar data-budget-status="'+
    (!set?'unset':over?'over':'within')+'" aria-label="'+escapeHTML(description)+
    '" title="'+escapeHTML(description)+'" style="--budget-used:'+percent.toFixed(2)+'%">'+
    '<span class="history-budget-fill" style="width:'+percent.toFixed(2)+'%"></span></span>';
  };
  // Display exactly the bank and projected items behind a Budget amount.
  // No separate Activity-only filter, financial recompute, or saved data copy.
  const budgetDetails=g=>{
   const items=(g.items||[]).slice().sort((a,b)=>
    b.date.localeCompare(a.date)||a.merchant.localeCompare(b.merchant));
   if(!items.length)return '';
   return '<div class="history-budget-details" data-history-budget-details="'+
    escapeHTML(g.name)+'" hidden>'+items.map(item=>{
    const actual=item.source!=='expected'&&Boolean(item.id)&&Boolean(item.accountId),
     expected=Boolean(item.forecastKey),editable=actual||expected,
     status=presentation.sourceLabel(item.source),
     note=String(item.note||'').slice(0,1000),
     noteKey=actual?bankNoteKey(item.accountId,item.id):'',
     account=item.accountName&&historyAccount==='all'?' · '+escapeHTML(item.accountName):'',
     title=item.originalMerchant&&item.originalMerchant!==item.merchant?
      ' title="'+escapeHTML(item.originalMerchant)+'"':'',
     label='<span class="history-budget-detail-name">'+
       '<span class="history-budget-detail-heading"><strong'+title+'>'+
        escapeHTML(item.merchant)+'</strong>'+
        (actual?'<span class="history-budget-detail-note" data-budget-note-preview data-budget-note-key="'+
         escapeHTML(noteKey)+'" title="'+escapeHTML(note)+'">'+
         (note?'· '+escapeHTML(note):'')+'</span>':'')+'</span>'+
       '<small class="history-budget-detail-date">'+escapeHTML(item.date)+' · '+
        status+account+'</small>'+refundBadge(item)+'</span>',
     money='<strong class="history-budget-detail-amount">'+
       (item.cents<0?'−':'')+cash(Math.abs(item.cents)/100)+'</strong>',
     chevron=editable?'<span class="history-budget-detail-chevron" aria-hidden="true">›</span>':'';
    return '<div class="history-budget-detail-row" data-budget-source="'+item.source+
     '" data-budget-cents="'+item.cents+'">'+
     (actual?'<button type="button" class="history-budget-detail-main history-budget-edit" '+
      'data-history-plan="'+escapeHTML(String(item.id))+'" data-history-account="'+
      escapeHTML(String(item.accountId))+'" aria-label="Open '+escapeHTML(item.merchant)+
      ' transaction details and edit category or note">':
      expected?'<button type="button" class="history-budget-detail-main history-budget-edit" '+
       'data-open-transaction="'+escapeHTML(item.forecastKey)+'" aria-label="Open '+
       escapeHTML(item.merchant)+' expected transaction details">':
      '<div class="history-budget-detail-main history-budget-detail-expected">')+
      label+money+chevron+(editable?'</button>':'</div>')+'</div>';
   }).join('')+'</div>';
  };
  // The balance is the saved monthly targets for selected months minus
  // bank-recorded and expected spending (including unbudgeted categories).
  // Preserve the raw signed difference so an overage is never shown as $0 left.
  const budgetRemainingCents=totalBudgetCents-usedCents,
   overallOverBudget=budgetRemainingCents<0;
  const paycheckIncome=presentation.monthlyPaycheckIncome(state().predictions?.futureRecurringRules),
   incomeWarning=allAccounts?presentation.budgetIncomeWarning(totals,paycheckIncome,periodMonths):null,
   incomeNotice=incomeWarning?'<p class="budget-income-warning '+incomeWarning+'" role="status" data-budget-income-warning="'+incomeWarning+'">'+
    escapeHTML(presentation.budgetIncomeWarningText(incomeWarning))+
    (incomeWarning==='red'?' Income benchmark: '+cash(paycheckIncome.monthlyCents*periodMonths/100)+'.':
     ' Budget total: '+cash(totalBudgetCents/100)+'.')+'</p>':'';
  const budgetSummary=
   '<div class="history-budget-summary" data-history-total-budget>'+
    (!totals.budgetSet?
     '<span class="history-budget-summary-empty">Set a budget to see how much is left.</span>':
     '<div class="history-budget-summary-head"><span>'+
      (allAccounts?'Budget left':'Household budget less selected account spending')+'</span>'+
      '<strong class="'+(overallOverBudget?'over':'')+
       '" data-history-total-budget-remaining data-budget-remaining-cents="'+budgetRemainingCents+'">'+
       (overallOverBudget?'Over by '+cash(-budgetRemainingCents/100):cash(budgetRemainingCents/100))+'</strong>'+
      '<small>'+cash(totalBudgetCents/100)+' budget'+
       (totalBudgetPercent===null?'':' · <span data-history-total-budget-percent>'+
        Math.round(totalBudgetPercent)+'%</span> used')+'</small></div>'+
      (totalBudgetPercent===null?'':'<div class="history-budget-summary-track'+
       (totalBudgetPercent>100?' over':'')+
       '" role="img" aria-label="'+escapeHTML(
        cash(usedCents/100)+' of '+cash(totalBudgetCents/100)+
        ' budget used, including unbudgeted category spending and predictions, '+Math.round(totalBudgetPercent)+
        ' percent')+'">'+
       '<span style="width:'+Math.max(0,Math.min(100,totalBudgetPercent)).toFixed(2)+'%"></span></div>'))+'</div>';
  const custom=model.categories(state()).filter(c=>c!=='Uncategorized');
  const spendingOverview='<div class="history-spending-overview" aria-label="'+
   escapeHTML(cash(usedCents/100)+' budget usage: '+cash((postedCents+pendingCents)/100)+
    ' spent, '+cash(expectedCents/100)+' expected')+'">'+
    '<strong>'+cash(usedCents/100)+
     (expectedCents?' spent + expected':' spent')+'</strong>'+
    '<span>'+n+' transaction'+(n===1?'':'s')+
     ((expectedCents||pendingCents)?' · '+cash((postedCents+pendingCents)/100)+' spent'+
      (expectedCents?' · '+cash(expectedCents/100)+' expected':''):'')+'</span></div>';
  return '<section class="history-insight-panel" data-history-category-insights>'+
   '<div class="history-category-panel-heading">'+spendingOverview+
    '<details class="history-category-manager" data-history-category-manager>'+
     '<summary aria-label="Manage categories and monthly budgets">Manage</summary>'+
     '<div class="history-category-manager-body">'+
      '<form data-history-category-add><label class="minimal-control-label"><span class="visually-hidden">New category</span>'+
       '<input name="categoryName" maxlength="40" placeholder="Category name" required></label>'+
       '<button type="submit" class="btn primary">Add category</button></form>'+
      '<div class="history-category-manager-list">'+
       (custom.length?custom.map(c=>'<div class="history-custom-category" data-history-category-item="'+escapeHTML(c)+'">'+
        '<span>'+escapeHTML(c)+'</span>'+managerBudgetField(c)+'<div class="history-custom-category-actions">'+
        '<button type="button" data-history-category-rename-open="'+escapeHTML(c)+
         '" aria-label="Rename category '+escapeHTML(c)+'">Rename</button>'+
        '<button type="button" data-history-category-delete="'+escapeHTML(c)+
         '" aria-label="Delete category '+escapeHTML(c)+'">Delete</button></div>'+
        '<form data-history-category-rename="'+escapeHTML(c)+'" hidden>'+
        '<input name="newCategoryName" maxlength="40" required aria-label="New name for '+escapeHTML(c)+
         '" value="'+escapeHTML(c)+'">'+
        '<button type="submit">Save</button><button type="button" data-history-category-rename-cancel>Cancel</button></form>'+
        '</div>').join(''):
        '<p>No named categories. Add one above.</p>')+
       '<small>Deleting any category moves its transactions and bills to Unassigned in Things to check. Amounts and dates stay unchanged.</small></div>'+
      '<p data-history-category-manage-message role="status"></p>'+
     '</div></details></div>'+
   (historyCategoryNotice?'<p class="history-category-manage-status" role="status">'+
    escapeHTML(historyCategoryNotice)+'</p>':'')+

   (historyBudgetMessage?'<p class="history-budget-feedback" role="status">'+escapeHTML(historyBudgetMessage)+'</p>':'')+
   budgetSummary+incomeNotice+
   '<details class="ledger-context-disclosure" data-budget-explanation><summary>How this total is calculated</summary>'+
   '<p class="audit-footnote" data-budget-composition>Bank recorded '+cash(postedCents/100)+' · Expected '+cash(expectedCents/100)+'</p>'+
   '<p class="audit-footnote">Pending and posted bank transactions both count as spent from their first recorded date.</p>'+
   (pendingCount?'<p class="audit-footnote">Pending amounts and categories may change. Things to check includes pending and posted category reviews.</p>':'')+
   '</details>'+
   (values.length?'<div class="history-category-table"><div class="history-category-columns">'+
     '<span>Category</span><span>Spent + expected</span><span>Budget / month</span></div>'+
    '<div class="history-category-legend">'+values.map(g=>
     '<div class="history-category-item" data-history-category-row="'+escapeHTML(g.name)+'">'+
     '<div class="history-budget-card-head">'+
      '<div class="history-category-label-cell">'+
       '<button type="button" class="history-category-drag-handle" data-history-category-handle="'+
        escapeHTML(g.name)+'" aria-label="Reorder '+escapeHTML(g.name)+
        '. Drag, or use up and down arrow keys" title="Drag to reorder" aria-keyshortcuts="ArrowUp ArrowDown">'+
        '<span aria-hidden="true">⠿</span></button>'+
       '<strong class="history-category-name">'+escapeHTML(categoryLabel(g.name))+'</strong></div>'+
      '<strong class="history-category-actual history-budget-card-used'+(budgetOver(g)?' over':'')+
       '" data-budget-marker title="'+escapeHTML(
        cash((g.cents+(g.pendingCents||0))/100)+' bank recorded · '+
        cash((g.expectedCents||0)/100)+' expected')+'">'+
       (budgetOver(g)?'<span class="history-budget-boom" role="img" aria-label="Over budget">💥</span>':'')+
       cash(budgetUsedCents(g)/100)+'</strong></div>'+
     '<div class="history-budget-card-meta">'+
      '<div class="history-category-budget">'+
       (Number.isFinite(Number(budgets[g.name]))&&Object.hasOwn(budgets,g.name)?'of ':'')+
       budgetField(g)+
       (Number.isFinite(Number(budgets[g.name]))&&Object.hasOwn(budgets,g.name)?
        ' budget'+(periodMonths>1?' · '+periodMonths+' months selected':''):'')+
      '</div>'+
      ((g.expectedCents||0)?'<span class="history-budget-card-components">'+
       cash((g.cents+(g.pendingCents||0))/100)+' bank recorded · '+
       cash(g.expectedCents/100)+' expected</span>':'')+
     '</div>'+budgetBar(g)+
     ((g.items||[]).length?
      '<button type="button" class="history-category-drill history-budget-expand" data-history-drill-category="'+
       escapeHTML(g.name)+'" aria-expanded="false" aria-label="View '+
       g.items.length+' transactions for '+escapeHTML(categoryLabel(g.name))+'">'+
       '<span class="history-budget-chevron" aria-hidden="true"></span>'+
       'View '+g.items.length+' transaction'+(g.items.length===1?'':'s')+
       (g.expectedCount?' · '+g.expectedCount+' expected':'')+'</button>':
      '<span class="history-budget-expand-empty">No transactions</span>')+
     budgetDetails(g)+'</div>').join('')+
    '</div></div>':'<p class="history-insight-empty">No purchases or saved budgets in this period.</p>')+
   '</section>';
 }
 const groups=historyBands.map(b=>({...b,count:0,cents:0}));
 for(const r of purchases){
  const i=historyBandIndex(Math.abs(Number(r.amount)||0));
  if(i>=0){groups[i].count++;groups[i].cents+=purchaseReportCents(r,options.cardSettlementIds);}
 }
 const largest=Math.max(1,...groups.map(g=>g.count));
 return '<section class="history-insight-panel" data-history-size-insights aria-label="Purchase sizes">'+
  '<details class="ledger-context-disclosure"><summary>What counts as a purchase?</summary>'+
   '<small class="audit-footnote">Posted purchases only · excludes refunds, transfers and card repayments</small></details>'+header+'<div class="history-size-list">'+groups.map((g,i)=>
   '<button type="button" class="history-size-row" data-history-size-band="'+i+'">'+
   '<span class="history-size-name">'+escapeHTML(g.name)+'</span>'+
   '<span class="history-size-track"><span style="width:'+Math.round(g.count/largest*100)+'%"></span></span>'+
   '<span class="history-size-count">'+g.count+' purchases</span>'+
   '<strong>'+cash(g.cents/100)+'</strong><span class="history-size-arrow">›</span></button>').join('')+
  '</div></section>';
}

// One shared checkbox picker keeps calendar-month selections consistent across reports.
function spendingMonthPicker(records,asOf,includeUpcoming=false,budgetMonthList=false){
 // Each checked item is one whole calendar month; selection need not be consecutive.
 const currentMonth=asOf.slice(0,7),
  earliestMonth=records.reduce((first,row)=>row.date.slice(0,7)<first?row.date.slice(0,7):first,
   budgetMonthList?new Date(Date.UTC(Number(currentMonth.slice(0,4)),Number(currentMonth.slice(5,7))-4,1)).toISOString().slice(0,7):currentMonth),
  availableMonths=[],
  monthIndex=m=>Number(m.slice(0,4))*12+Number(m.slice(5,7)),
  // Summary offers twelve upcoming months; other Spending views show history
  // by default but retain future months already selected on Summary.
  // Keep the current list of future months stable for the whole checkbox
  // interaction. Otherwise unchecking the farthest future month removes its
  // own input during the click and can strand keyboard/mobile selection.
  futureCount=Math.max(includeUpcoming?12:0,historyMonthPickerOpen?historyMonthFutureExtent:0,
   ...[...(historySelectedMonths||[])].map(m=>monthIndex(m)-monthIndex(currentMonth)));
 historyMonthFutureExtent=futureCount;
 for(let i=0,d=new Date(currentMonth+'-01T12:00:00Z');i<=futureCount;i++,d.setUTCMonth(d.getUTCMonth()+1))
  availableMonths.push(d.toISOString().slice(0,7));
 const past=new Date(currentMonth+'-01T12:00:00Z');
 past.setUTCMonth(past.getUTCMonth()-1);
 for(let d=past;d.toISOString().slice(0,7)>=earliestMonth;d.setUTCMonth(d.getUTCMonth()-1))
  availableMonths.push(d.toISOString().slice(0,7));
 // Budget uses a single chronological checkbox list, oldest to newest.
 if(budgetMonthList)availableMonths.sort();
 if(!historySelectedMonths)historySelectedMonths=new Set([currentMonth]);
 const availableSet=new Set(availableMonths);
 for(const month of historySelectedMonths)if(!availableSet.has(month))historySelectedMonths.delete(month);
 if(!historySelectedMonths.size)historySelectedMonths.add(currentMonth);
 const monthLabel=m=>new Date(m+'-01T12:00:00Z')
  .toLocaleDateString('en-US',{month:'long',year:'numeric',timeZone:'UTC'}),
  monthSummary=historySelectedMonths.size===1?monthLabel([...historySelectedMonths][0]):
   historySelectedMonths.size===availableMonths.length?'All months ('+availableMonths.length+')':
   historySelectedMonths.size+' months selected';
 return {label:monthSummary,markup:
  '<div class="history-period-controls">'+
     '<div class="history-month-picker" data-history-month-picker>'+
      '<button type="button" class="history-month-trigger" data-history-month-toggle aria-haspopup="true" aria-expanded="'+
       historyMonthPickerOpen+'" aria-controls="history-month-menu" aria-label="Calendar months: '+
       escapeHTML(monthSummary)+'"><strong>'+escapeHTML(monthSummary)+
       '</strong><span aria-hidden="true" class="history-month-caret">⌄</span></button>'+
      '<div id="history-month-menu" class="history-month-menu" data-history-month-menu'+
       (historyMonthPickerOpen?'':' hidden')+'>'+
       (budgetMonthList?'':'<div class="history-month-actions">'+
        '<button type="button" data-history-month-current>This month</button>'+
        '<button type="button" data-history-month-all>All months</button></div>')+
       '<div class="history-month-list" data-history-month-list role="group" aria-label="Choose calendar months">'+
        availableMonths.map(month=>'<label class="history-month-option"><input type="checkbox" data-history-month-option value="'+
         escapeHTML(month)+'"'+(historySelectedMonths.has(month)?' checked':'')+'><span>'+
         escapeHTML(monthLabel(month))+'</span></label>').join('')+
       '</div></div></div></div>'};
}

/* Read-only fourth main tab: bank history and the canonical forecast supply
   the numbers. Never persist a second financial model or change bank facts. */
function financialRecapPage(bundle,s){
 const asOf=String(s.asOf||dateToday()),month=asOf.slice(0,7),
  posted=historyRecords(s),
  picker=spendingMonthPicker(posted,asOf,true),
  selectedMonths=historySelectedMonths,
  periodLabel=picker.label,
  settlements=window.HouseholdPlannerHistory.budgetCardSettlementIds(posted),
  current=posted.filter(r=>selectedMonths.has(r.date.slice(0,7))&&
   (historyAccount==='all'||window.HouseholdPlannerHistory.accountOf(r,activeAccounts(s))===historyAccount)),
  confirmedBills=new Map(postedScheduledBills(posted,s,settlements,{
    includePending:true,matches:bundle?.budgetBillMatches})
   .map(b=>[String(b.row.id),b])),
  budgetCurrent=window.HouseholdAccounting.budgetAttributedRows(posted,current),
  spendingCents=budgetCurrent.reduce((total,r)=>total+
   categorySpendingCents(r,settlements,confirmedBills.get(String(r.id))),0),
  incomeCents=current.reduce((total,r)=>total+reportMeasures(r,settlements).postedIncomeCents,0),
  budgets=state().predictions?.categoryMonthlyBudgets||{},
  totals=budgetAggregation(budgetCurrent,
   forecastBudgetExpenses(bundle,s,posted,settlements,selectedMonths,historyAccount),
   budgets,selectedMonths.size,settlements,confirmedBills),
  {budgetSet,totalBudgetCents:periodBudgetCents,expectedCents:budgetExpectedCents}=totals,
  hasProjection=Boolean(bundle?.projection),
  rules=new Map((state().predictions?.futureRecurringRules||[])
   .filter(rule=>rule.kind!=='movement'&&
    (rule.type==='expense'||rule.type==='transfer'&&rule.cashDirection==='out'))
   .map(rule=>[String(rule.id),rule])),
  eventCategories=new Map((bundle?.projection?.events||[])
   .filter(e=>!e.transferGroupId).map(e=>[String(e.id),e.category])),
  // All cash and credit accounts use the same expense definition: a saved
  // recurring rule or explicit scheduled one-time event. Full card repayments
  // remain visible in Bills and checking forecasts, but are not expenses here.
  forecastBills=hasProjection?forecastCashBills(bundle,s):[],
  // Projection preserves each explicit addition's ID but does not retain its
  // original source label. Use the saved one-off IDs rather than guessing.
  scheduledOneOffIds=new Set((state().predictions?.futureTransactionAdds||[])
   .filter(add=>add.type==='expense'||add.type==='transfer'&&add.cashDirection==='out')
   .map(add=>String(add.id))),
  summaryForecastBills=hasProjection?futureRows(bundle,s).filter(row=>
   row.kind==='event'&&row.type==='expense'&&
   (historyAccount==='all'||String(row.accountId)===historyAccount)&&
   (rules.has(String(row.recurringRuleId))||scheduledOneOffIds.has(String(row.id)))):[],
  postedBills=postedScheduledBills(current,s,settlements,{matches:bundle?.budgetBillMatches}),
  // A posted bill may arrive early. Suppress only a future occurrence of the
  // SAME confirmed rule inside its configured matching window; never drop an
  // independent twice-monthly payment or merge different payees by amount.
  selectedBills=summaryForecastBills.filter(r=>selectedMonths.has(r.date.slice(0,7))&&
   !postedBills.some(p=>p.rule&&String(r.recurringRuleId)===String(p.rule.id)&&
    window.HouseholdPlannerTransactions.postedWithinMatchWindow(
     p.rule,p.row,r.date,r.amount,(p.rule.exampleIds||[]).map(String).includes(String(p.row.id))))),
  paidCents=postedBills.reduce((sum,r)=>sum+Math.round(r.amount*100),0),
  upcomingCents=selectedBills.reduce((sum,r)=>sum+Math.round(Number(r.amount)*100||0),0),
  billCents=paidCents+upcomingCents,
  selectedForecastPeriod=[...selectedMonths].some(m=>m>=month),
  canSummarizeBills=Boolean(current.length||hasProjection&&selectedForecastPeriod),
  groupBills=new Map();
 for(const row of postedBills)
  groupBills.set(row.category,(groupBills.get(row.category)||0)+Math.round(row.amount*100));
 for(const row of selectedBills){
  const rule=rules.get(String(row.recurringRuleId)),
   category=row.cardBill?'Credit card payments':
    model.canonicalCategory(state(),rule?.category||eventCategories.get(String(row.id)))||'Other';
  groupBills.set(category,(groupBills.get(category)||0)+Math.round(Number(row.amount)*100||0));
 }
 const billCategories=[...groupBills].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])),
  spendCategories=new Map();
 for(const row of budgetCurrent){
  const bill=confirmedBills.get(String(row.id)),
   cents=categorySpendingCents(row,settlements,bill);
  if(!cents)continue;
  for(const line of presentation.budgetParts(row,cents,bill?.category||row.category||'Other')){
   const category=model.canonicalCategory(state(),line.category)||'Uncategorized';
   spendCategories.set(category,(spendCategories.get(category)||0)+line.cents);
  }
 }
  const topSpending=[...spendCategories].filter(([,cents])=>cents>0)
  .sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,5),
  lastDay=shiftDay(asOf,30),
  scopedBills=forecastBills.filter(r=>historyAccount==='all'||String(r.accountId||r.fromAccountId)===historyAccount),
  upcoming=scopedBills.filter(r=>r.date<=lastDay).slice(0,5),
  // Preserve the five chronological bills, but also surface the next card
  // payment if five other withdrawals occur before it.
  nextCard=scopedBills.find(r=>r.date<=lastDay&&r.cardBill),
  cardAfterFive=nextCard&&!upcoming.some(r=>r.key===nextCard.key)?nextCard:null,
  metric=(label,value,note,attr)=>'<div class="financial-recap-metric"'+
   (attr?' data-recap-'+attr:'')+'><span>'+escapeHTML(label)+'</span>'+
   '<strong>'+escapeHTML(value)+'</strong><small>'+escapeHTML(note)+'</small></div>',
  breakdown=(items,empty)=>items.length?
   '<div class="financial-recap-rows">'+items.map(([name,cents])=>
    '<div class="financial-recap-row"><span>'+escapeHTML(categoryLabel(name))+'</span>'+
    '<strong>'+cash(cents/100)+'</strong></div>').join('')+'</div>':
   '<p class="financial-recap-empty">'+escapeHTML(empty)+'</p>';
 return '<div class="planner-page financial-recap-page" data-financial-recap>'+
  '<header class="financial-recap-header ledger-toolbar ledger-primary-filter-bar" aria-label="Month insights filters">'+
   '<div class="history-budget-month-field">'+picker.markup+'</div>'+
   '<label class="minimal-control-label"><span class="visually-hidden">Account</span>'+accountSelect(activeAccounts(s),historyAccount,'historyAccount',true)+'</label></header>'+
  '<div class="financial-recap-metrics">'+
   metric('Scheduled expenses',
    canSummarizeBills?cash(billCents/100):'Unavailable',
    'Paid '+cash(paidCents/100)+' · Upcoming '+(hasProjection?cash(upcomingCents/100):'Unavailable')+
    ' · '+periodLabel,'bills')+
   metric('Bank spending',cash(spendingCents/100),
    periodLabel+' · posted only, net of refunds','spent')+
   metric('Income',cash(incomeCents/100),
    periodLabel+' · deposits','income')+
   metric('Budget',budgetSet?cash(periodBudgetCents/100):'Not set',
    budgetSet?(totals.totalBudgetPercent===null?'No positive target':Math.round(totals.totalBudgetPercent)+'% used')+' · Bank recorded '+cash(totals.postedCents/100)+' · Expected '+cash(budgetExpectedCents/100)+' · '+periodLabel:
    'Targets are set on Budget','budget')+
  '</div>'+
  '<div class="financial-recap-sections">'+
   '<section class="financial-recap-card"><h3>Scheduled expenses by category</h3>'+
    '<p>'+escapeHTML(periodLabel)+' · paid and upcoming</p>'+
    (canSummarizeBills?breakdown(billCategories,'No bills recorded or predicted for the selected months.'):
     '<p class="financial-recap-empty">Bill totals unavailable for the selected months.</p>')+
    '<small class="financial-recap-note">Scheduled cash expenses and card purchases · repayments and linked transfers excluded</small></section>'+
   '<section class="financial-recap-card"><h3>Largest spending categories</h3>'+
    '<p>'+escapeHTML(periodLabel)+' · net of refunds</p>'+
    breakdown(topSpending,'No posted purchases in selected months.')+
    '</section>'+
   '<details class="financial-recap-card financial-recap-upcoming"><summary>Next checking outflows</summary>'+
    '<p>Next 30 days · checking withdrawals including card repayments; repayments are not additional spending.</p>'+
    (hasProjection?(upcoming.length?'<div class="financial-recap-rows">'+
      upcoming.map(r=>'<div class="financial-recap-row"><span><strong>'+
       escapeHTML(r.merchant)+'</strong><small>'+escapeHTML(dayLabel(r.date))+
       '</small></span><strong>'+cash(r.amount)+'</strong></div>').join('')+
      '</div>':'<p class="financial-recap-empty">No outgoing payments predicted in the next 30 days.</p>'):
     '<p class="financial-recap-empty">Future bills are unavailable until the forecast is ready.</p>')+
    (cardAfterFive?'<div class="financial-recap-card-followup" data-recap-next-card-payment>'+
     '<small>Also coming up · Next credit-card payment</small>'+
     '<div class="financial-recap-row"><span><strong>'+escapeHTML(cardAfterFive.merchant)+
     '</strong><small>'+escapeHTML(dayLabel(cardAfterFive.date))+'</small></span>'+
     '<strong>'+cash(cardAfterFive.amount)+'</strong></div></div>':'')+
    '</details>'+
  '</div></div>';
}

function historySelectionKey(account,id){return JSON.stringify([String(account),String(id)])}
// User notes are private preference overlays, not edits to source bank facts or
// changes to dated predictions. Account+ID distinguishes same IDs on two banks.
function bankNoteKey(account,id){return 'bank:'+historySelectionKey(account,id)}
function forecastNoteKey(key){return 'forecast:'+String(key)}
function transactionNote(key){
 const notes=state().predictions?.transactionNotes;
 return notes&&Object.prototype.hasOwnProperty.call(notes,key)&&
  typeof notes[key]==='string'?notes[key]:'';
}
// The shared editor grows with its saved or newly typed note, not the viewport.
function resizeTransactionNote(field){
 if(!field)return;
 field.style.height='auto';
 field.style.height=(field.scrollHeight+field.offsetHeight-field.clientHeight)+'px';
}
document.addEventListener('input',e=>{
 if(e.target.matches?.('.transaction-note-form textarea[name=note]'))resizeTransactionNote(e.target);
});
window.addEventListener?.('resize',()=>resizeTransactionNote(document.querySelector('.transaction-note-form textarea[name=note]')));
function transactionNoteForm(key){
 return '<form class="transaction-note-form" data-transaction-note-form="'+escapeHTML(key)+'">'+
  '<label>Note<textarea name="note" rows="1" maxlength="160" autocomplete="off" '+
   'placeholder="Add a note">'+escapeHTML(transactionNote(key))+'</textarea></label>'+
  '<div class="transaction-note-actions"><button type="submit" class="btn primary">Save note</button>'+
   '<small role="status" data-note-status></small></div></form>';
}
async function saveTransactionNote(key,note){
 const clean=String(note||'').trim();
 if(clean.length>160)throw Error('Notes must be 160 characters or fewer');
 // Shared save queue prevents a note snapshot from overwriting another quick
 // change to private planning preferences or a concurrent forecast edit.
 const save=reviewCatalogSave.catch(()=>{}).then(async()=>{
  const original=state(),notes=original.predictions?.transactionNotes||{},
   had=Object.prototype.hasOwnProperty.call(notes,key),before=notes[key];
  original.predictions.transactionNotes={...notes};
  if(clean)original.predictions.transactionNotes[key]=clean;
  else delete original.predictions.transactionNotes[key];
  try{
   const result=await savePlanning();
   if(live()&&(!result||result.saved!==true))throw Error('The note was not saved');
  }catch(error){
   if(original===state()){
    if(had)original.predictions.transactionNotes[key]=before;
    else delete original.predictions.transactionNotes[key];
   }
   throw error;
  }
  return clean;
 });
 reviewCatalogSave=save.catch(()=>{});
 return save;
}
function refundBadge(row){
  const status=row?.refundStatus;
  if(!['refunded','partially-refunded','refund-credit','amazon-credited'].includes(status))return '';
  const cents=Number(row.refundedAmountCents)||0;
  const label=status==='refunded'?'Refunded':
   status==='partially-refunded'?'Partially refunded':
   status==='amazon-credited'?'Amazon says refunded':row.pending?'Refund pending':'Refund credit';
  const description=cents>0&&status!=='refund-credit'?label+' · '+cash(cents/100):label;
  return '<span class="transaction-refund-badge" data-refund-status="'+status+
   '" title="'+escapeHTML(description)+'">'+escapeHTML(description)+'</span>';
 }
 function historySignedCents(t){
 const incoming=['income','refund'].includes(t.type)||
  (t.type==='transfer'&&t.cashDirection==='in');
 return Math.round(Math.abs(Number(t.amount)||0)*100)*(incoming?1:-1);
}
// Update selection in place so checking boxes does not reopen editors,
// lose scroll position, or recalculate the financial forecast.
function updateHistorySelectionSummary(){
 const root=document.querySelector('.history-page [data-history-selection-summary]');
 if(!root)return;
 const checkboxes=[...document.querySelectorAll('.history-page [data-history-select]')],
  checked=checkboxes.filter(input=>input.checked),
  cents=checked.reduce((sum,input)=>sum+Number(input.dataset.historySignedCents||0),0),
  all=root.querySelector('[data-history-select-all]'),
  tally=root.querySelector('[data-history-selected-count]'),
  total=root.querySelector('[data-history-selected-total]'),
  clear=root.querySelector('[data-history-clear-selection]');
 if(all){
  all.checked=checkboxes.length>0&&checked.length===checkboxes.length;
  all.indeterminate=checked.length>0&&checked.length<checkboxes.length;
 }
 if(tally)tally.textContent=checked.length+' selected';
 if(total)total.textContent='Net total: '+(cents<0?'−':cents>0?'+':'')+cash(Math.abs(cents)/100);
 if(clear)clear.hidden=checked.length===0;
}
function historyRecords(s){
 if(historyDataCache&&historyDataCache.source===state()&&historyDataCache.asOf===s.asOf)
  return historyDataCache.records;
 const records=model.records(state()).filter(t=>t.date&&t.date<=s.asOf);
 historyDataCache={source:state(),asOf:s.asOf,records};
 workStats.historyNormalizations++;
 return records;
}
// Spending navigation reflects the user's questions, not implementation modules.
// The existing Summary stays read-only and uses the unchanged canonical totals.
function spendingTabNav(active){
 return '<nav class="history-subtabs spending-tabs" aria-label="Spending views">'+
  [['categories','Budget'],['merchants','Merchants'],['sizes','Purchase sizes'],['summary','Month insights']]
   .map(([id,name])=>'<button type="button" class="history-subtab'+
    (active===id?' active':'')+'" data-history-view="'+id+
    '" aria-pressed="'+(active===id)+'">'+name+'</button>')
   .join('')+'</nav>';
}
function historyPage(bundle,s){
 workStats.historyPageBuilds++;
 if(activeTab==='history'&&historyView==='summary')return '<div class="planner-page history-page spending-summary-page">'+
  '<div class="history-view-toolbar">'+spendingTabNav('summary')+'</div>'+
  financialRecapPage(bundle,s)+'</div>';
 const displayView=activeTab==='activity'?'list':historyView;
 const accounts=activeAccounts(s),
  rawRecords=historyRecords(s),
  // Read the current category overrides directly. The derived forecast is
  // independently cached and must never be the authority for Budget totals.
  records=historyDataCache.displayRecords||(historyDataCache.displayRecords=rawRecords
  .map(t=>({...t,category:
    t.method!=='unassigned'&&['Other','Uncategorized',''].includes(t.category||'Other')&&t.type==='income'?'Income':
    t.method!=='unassigned'&&['Other','Uncategorized',''].includes(t.category||'Other')&&t.type==='transfer'?'Transfer':
    model.canonicalCategory(state(),t.category)||t.category||'Other'}))
  .sort((a,b)=>b.date.localeCompare(a.date)||String(b.id).localeCompare(String(a.id)))),
  // Both filters and row editors consult the same canonical category registry.
  // Effective provider labels are included as read-only observed names; they
  // are not saved as duplicate registry entries.
  categories=historyDataCache.displayCategories||(historyDataCache.displayCategories=categoryOptionsWithOther(model.categories(state(),records.map(t=>t.category)))),
  filterCategories=categories;
 const picker=spendingMonthPicker(records,s.asOf,displayView==='categories',displayView==='categories');
 // Use complete posted, cross-account history to recognize a bank-coded card
 // payment even when the Budget is filtered to one account or calendar month.
 const budgetCardSettlements=historyDataCache.settlements||(historyDataCache.settlements=window.HouseholdPlannerHistory.budgetCardSettlementIds(records));
 // A uniquely confirmed bill can be bank-coded as an external transfer.
 // Reuse these identities for pending and posted Budget outflows only.
 const budgetConfirmedBills=displayView==='categories'?
  (historyDataCache.confirmedBills||(historyDataCache.confirmedBills=new Map(
   postedScheduledBills(records,s,budgetCardSettlements,{
    includePending:true,matches:bundle?.budgetBillMatches})
    .map(b=>[String(b.row.id),b])))):null;
 const filtered=records.filter(t=>{
  if(!historySelectedMonths.has(t.date.slice(0,7)))return false;
  if(displayView==='list'&&historyPurchaseDrill&&
   (historyCategoryFilter?categorySpendingCents(t,budgetCardSettlements):purchaseReportCents(t,budgetCardSettlements))===0)return false;
  if(displayView==='list'&&historyMerchantFilter&&
    (historyMerchantKey(t)!==historyMerchantFilter||!purchaseReportCents(t,budgetCardSettlements)))return false;
  if(displayView==='list'&&historySizeFilter>=0&&(purchaseReportCents(t,budgetCardSettlements)<=0||historyBandIndex(Math.abs(Number(t.amount)||0))!==historySizeFilter))return false;
  const aid=window.HouseholdPlannerHistory.accountOf(t,accounts);
  if(historyAccount!=='all'&&historyAccount!==aid)return false;
  if(displayView!=='categories'&&historyCategoryFilter&&String(t.category||'Other')!==historyCategoryFilter&&
   !(t.purchaseAllocation?.lines||t.amazonAllocation?.lines||[]).some(l=>l.category===historyCategoryFilter))return false;
  if(displayView!=='list'||!historySearch)return true;
  return [t.merchant,t.description,t.date,t.category,t.account,t.amount]
   .some(v=>String(v||'').toLowerCase().includes(historySearch.toLowerCase()));
 });
 // Sort only the visible bank-history presentation after account/search filtering.
 // No bank record, forecast, category override or scheduled cash flow changes.
 const textOf=t=>String(t.merchant||t.description||'').toLocaleLowerCase(),
  amountOf=t=>Math.abs(Number(t.amount)||0),
  dateDesc=(a,b)=>String(b.date||'').localeCompare(String(a.date||''))||
   String(b.id||'').localeCompare(String(a.id||''));
 filtered.sort((a,b)=>historySort==='oldest'?-dateDesc(a,b):
  historySort==='amount-desc'?amountOf(b)-amountOf(a)||dateDesc(a,b):
  historySort==='amount-asc'?amountOf(a)-amountOf(b)||dateDesc(a,b):
  historySort==='merchant'?textOf(a).localeCompare(textOf(b))||dateDesc(a,b):
  historySort==='category'?String(a.category||'').localeCompare(String(b.category||''))||
   textOf(a).localeCompare(textOf(b))||dateDesc(a,b):
  dateDesc(a,b));
 const visible=filtered.slice(0,historyLimit),label=id=>accounts.find(a=>String(a.id)===id)?.name||id;
 // A selection is scoped to what is actually displayed. Do not silently
 // include hidden transactions when month, search or account filters change.
 const visibleKeys=new Set(visible.map(t=>historySelectionKey(
  window.HouseholdPlannerHistory.accountOf(t,accounts),t.id)));
 for(const key of historySelected)if(!visibleKeys.has(key))historySelected.delete(key);
 const selectedRows=visible.filter(t=>historySelected.has(historySelectionKey(
  window.HouseholdPlannerHistory.accountOf(t,accounts),t.id))),
  selectedCents=selectedRows.reduce((sum,t)=>sum+historySignedCents(t),0);
 // After a successful category save, tell the user whether its posted
 // spending is in the currently selected Budget. Do not silently change the
 // user's calendar-month/account filters or count transfers as purchases.
 const savedRow=latestCategorySave&&records.find(t=>
  String(t.id)===latestCategorySave.id);
 const budgetSaveFeedback=(displayView==='categories'||displayView==='list')&&savedRow?(()=>{
  const amount=categorySpendingCents(savedRow,budgetCardSettlements),
   provisional=pendingBudgetCents(savedRow,budgetCardSettlements),
   month=savedRow.date.slice(0,7),
   monthText=new Date(month+'-01T12:00:00Z').toLocaleDateString('en-US',{
    month:'long',year:'numeric',timeZone:'UTC'}),
   inMonth=historySelectedMonths.has(month),
   inAccount=historyAccount==='all'||String(window.HouseholdPlannerHistory.accountOf(savedRow,accounts))===historyAccount,
   category=escapeHTML(categoryLabel(savedRow.category));
  const eligible=amount!==0||provisional!==0,
   nonSpending=savedRow.type==='income'?'deposit':
    ['card_payment','internal_transfer'].includes(savedRow.accountingKind)||
     budgetCardSettlements.has(String(savedRow.id))?'card payment or internal transfer':'transaction';
  let message='';
  if(displayView==='list'){
   // Show the result at the moment the category is saved, not only after
   // navigating to Budget. A prior-month or account-filtered transaction
   // cannot silently appear in the currently selected month's totals.
   message='Saved to '+category+' · '+monthText+'. '+
    (provisional?'This bank charge is pending and included provisionally in Budget.':
     eligible?'View the updated spending in Budget.':
     'This '+nonSpending+' does not count as Budget spending.');
  }else if(!eligible)message='Saved to '+category+', but this '+
   nonSpending+' does not count as Budget spending.';
  else if(provisional)message='Saved to '+category+' · '+monthText+
   '. This charge is pending and included provisionally in Budget.';
  else if(!inMonth||!inAccount)message='Saved to '+category+' · '+monthText+
   '. This transaction is outside the selected Budget '+(!inMonth?'months':'account')+'.';
  else message='Updated '+category+' Budget for '+monthText+'.';
  return '<p class="history-budget-feedback" role="status">'+message+
   (displayView==='list'||!inMonth||!inAccount?
    ' <button type="button" class="btn" data-show-saved-budget>'+
    (displayView==='list'?'View in Budget':'Show that month')+'</button>':'')+'</p>';
 })():'';
 const monthsInRange=historySelectedMonths.size,
  expectedExpenses=displayView==='categories'?
   forecastBudgetExpenses(bundle,s,records,budgetCardSettlements,historySelectedMonths,historyAccount):[],
  insight=displayView!=='list'?historyInsights(
   displayView==='categories'?
    window.HouseholdAccounting.budgetAttributedRows(records,filtered):filtered,
   displayView,{
   predictedExpenses:expectedExpenses,
   confirmedBills:budgetConfirmedBills,
   budgets:state().predictions?.categoryMonthlyBudgets||{},
   categoryOrder:state().predictions?.categoryDisplayOrder||[],
   cardSettlementIds:budgetCardSettlements,
   months:monthsInRange,allAccounts:historyAccount==='all',
   merchantSearch:historyMerchantSearch
  }):'';
 const selectedHistoryCard=historyAccount==='all'?null:
  accounts.find(a=>String(a.id)===historyAccount&&accountType(a)==='credit');
 const groupHistoryCard=Boolean(selectedHistoryCard&&
  (state().predictions?.paymentRules?.[historyAccount]?.billingEndDate||
   state().predictions?.paymentRules?.[historyAccount]?.lastStatementClose));
 // A Budget, Merchants or Purchase Sizes view never displays Activity rows.
 // Building those hidden rows used to run schedule matching and forecast
 // identity scans for every transaction before Spending could appear.
 let rows='';
 if(displayView==='list'){
 const savedRules=state().predictions?.futureRecurringRules||[];
 const projections=futureRows(bundle,s);
 // Build the automatic forecast lookup once instead of scanning every
 // three-year prediction for each visible bank transaction.
 const autoKeys=new Set(projections.filter(r=>
  r.kind==='event'&&String(r.id||'').startsWith('auto|')).map(r=>
   JSON.stringify([String(r.sourceAccountId||r.accountId),r.sourceType,
    window.HouseholdPlannerTransactions.recurrenceKey(
     r.sourceAccountId||r.accountId,r.sourceType,r.sourceMerchant)])));
 const rowMarkup=visible.map(t=>{
  const aid=window.HouseholdPlannerHistory.accountOf(t,accounts);
  const incoming=['income','refund'].includes(t.type)||
   t.type==='transfer'&&t.cashDirection==='in';
  const tools=window.HouseholdPlannerTransactions,
   matches=tools.historicalScheduleMatches(t,accounts,savedRules),
   ambiguous=matches.length>1,kind=tools.bankDirection(t),
   predicted=autoKeys.has(JSON.stringify([aid,kind,
    tools.recurrenceKey(aid,kind,t.merchant||t.name)])),
   canPlan=window.HouseholdPlannerHistory.canPlan(t),
   status=matches.length?'confirmed':predicted?'automatic':'unplanned',
   caption=status==='confirmed'?(ambiguous?'Several repeating plans':'Repeating plan saved'):
    status==='automatic'?'Unconfirmed estimate — open Things to check':'Not predicted',
   primary=status==='confirmed'?(ambiguous?'Choose plan':'Edit plan'):
    canPlan?(status==='automatic'?'Confirm repeating':'Add repeating'):'View bank record',
   isExpanded=historyExpandedId===String(t.id)&&historyExpandedAccount===aid,
   editRule=isExpanded?matches.find(rule=>rule.id===historyExpandedRuleId)||
    (matches.length===1?matches[0]:null):null,
   editor=isExpanded?(editRule?
    recurringEditor('<p class="review-inline-guide">Update the saved repeating payment. The bank record remains unchanged.</p>'+
     '<form class="schedule-form" data-schedule-edit-form="'+escapeHTML(editRule.id)+'">'+
       scheduleFields({...editRule,date:tools.recurrenceDates(editRule,s.asOf,shiftDay(s.asOf,horizon))[0]||
        shiftDay(s.asOf,1)},false,s)+
       '<div class="future-form-actions"><button class="btn primary" type="submit">Save recurring forecast</button>'+
        '<button class="btn" type="button" data-history-inline-close>Cancel</button></div></form>','history'):
    matches.length>1?recurringEditor('<p class="review-inline-guide">Choose which saved prediction belongs to this bank payment.</p>'+
     '<div class="history-inline-choices">'+matches.map(rule=>
      '<button type="button" class="btn" data-history-inline-rule="'+escapeHTML(rule.id)+'">'+
       escapeHTML(rule.scheduleLabel||rule.merchant)+' · '+escapeHTML(rule.frequency)+
       ' · '+cash(rule.amount)+'</button>').join('')+'</div>','history'):
    recurringDraft?.historyRowId===String(t.id)?
     recurringEditor(repeatingReviewForm(s,{inline:true}),'history'):
    recurringEditor('<p class="review-inline-guide">This bank transaction is read-only. Repeating forecasts can only be created from eligible payments.</p>','history')
   ):'',
   detail=isExpanded?'<div class="history-inline-detail recurrence-inline-detail" data-history-inline-detail>'+
    editor+'</div>':'';
  const selected=historySelected.has(historySelectionKey(aid,t.id));
  return '<div class="history-entry" data-history-entry="'+escapeHTML(String(t.id))+'">'+
   '<div class="history-actual-row ledger-list-row recurrence-row'+(selected?' selected':'')+'" data-history-kind="'+escapeHTML(kind||'unknown')+
   '" data-history-sort-date="'+escapeHTML(t.date)+
   '" data-history-sort-amount="'+escapeHTML(String(Math.abs(Number(t.amount)||0)))+
   '" data-history-recurring-state="'+(status==='unplanned'?'unscheduled':status)+
   '" data-history-forecast-state="'+status+'">'+
   '<label class="history-select-wrap"><input type="checkbox" data-history-select="'+
    escapeHTML(historySelectionKey(aid,t.id))+'" data-history-signed-cents="'+historySignedCents(t)+
    '" aria-label="Select '+escapeHTML(t.merchant||'bank transaction')+' on '+
    escapeHTML(t.date)+'"'+(selected?' checked':'')+'></label>'+
   '<button type="button" class="history-row-open ledger-row-open ledger-transaction-row recurrence-row-trigger" data-historical-transaction="'+
   escapeHTML(String(t.id))+'" data-historical-account="'+escapeHTML(aid)+
   '" aria-expanded="'+isExpanded+'" aria-label="'+escapeHTML((isExpanded?'Close':'Open')+
    ' repeating payment details: '+(t.merchant||'Bank transaction'))+'">'+
   '<span class="history-actual-date ledger-row-date ledger-transaction-date">'+escapeHTML(dayLabel(t.date))+'</span>'+
   '<span class="history-actual-description ledger-row-description ledger-transaction-identity recurrence-row-name">'+
    transactionTitleWithNote(t.merchant||'Bank transaction',bankNoteKey(aid,t.id))+
   '<small>'+escapeHTML(label(aid))+' · '+escapeHTML(t.type||'Unclassified')+
    (t.pending?' · Pending':' · Posted')+refundBadge(t)+' · <span class="history-recurring-status">'+
    escapeHTML(caption)+'</span></small></span>'+
   '<strong class="history-actual-amount ledger-row-amount ledger-transaction-amount '+(incoming?'incoming':'outgoing')+'">'+
    ledgerMoney(t.amount,incoming?'+':'−')+'</strong>'+
   '<span class="history-row-hint ledger-row-hint ledger-transaction-action" aria-hidden="true">'+(isExpanded?'⌃':'›')+'</span></button>'+
   '<div class="ledger-row-category-wrap"><select class="schedule-row-category ledger-row-category" data-history-category="'+
    escapeHTML(String(t.id))+'" aria-label="Category for '+escapeHTML(t.merchant||'bank transaction')+
    ' on '+escapeHTML(t.date)+'"'+(live()&&(t.purchaseAllocation||t.splitNeedsReview)?' disabled':'')+'>'+
    // Keep the full catalog available without injecting every option's
    // text into every bank row (which can make a merchant text search match
    // an unrelated row merely because e.g. "Mortgage" is an option).
    categories.map(c=>'<option value="'+escapeHTML(c)+'" label="'+escapeHTML(categoryLabel(c))+'"'+
     (c===t.category?' selected':'')+'></option>').join('')+
   '</select>'+splitTrigger(t)+'</div><button type="button" class="transaction-note-trigger" data-edit-transaction-note="'+
    escapeHTML(bankNoteKey(aid,t.id))+'" data-note-name="'+escapeHTML(t.merchant||'Bank transaction')+
    '" data-note-date="'+escapeHTML(t.date)+'" aria-label="'+
    escapeHTML(transactionNote(bankNoteKey(aid,t.id))?'Edit note for ':'Add note for ')+
    escapeHTML(t.merchant||'Bank transaction')+'" title="Note">✎</button></div>'+
   detail+'</div>';
 });
 // Preserve each user's chosen sort order inside each statement, and present
 // statement boundaries in chronological order. Never count pending activity,
 // transfers, or card settlements as card purchases.
 rows=!groupHistoryCard?rowMarkup.join(''):(()=>{
  const groups=new Map(),ungrouped=[];
  visible.forEach((t,i)=>{
   const period=cardStatementPeriod(historyAccount,t.date);
   if(!period){ungrouped.push(rowMarkup[i]);return}
   if(!groups.has(period.end))groups.set(period.end,{period,entries:[]});
   groups.get(period.end).entries.push({row:t,html:rowMarkup[i]});
  });
  return [...groups.values()].sort((a,b)=>historySort==='oldest'?
   a.period.end.localeCompare(b.period.end):
   b.period.end.localeCompare(a.period.end)).map(({period,entries})=>
   '<section class="ledger-statement-group" data-history-statement-group="'+escapeHTML(period.end)+'">'+
   statementHeading(period,entries.reduce((sum,e)=>sum+cardActivityCents(e.row),0),
    entries.filter(e=>!e.row.pairedTransactionId&&
     !['card_payment','internal_transfer'].includes(e.row.accountingKind)&&
     ['expense','refund'].includes(e.row.type)).length,'history')+
   entries.map(e=>e.html).join('')+'</section>').join('')+
   ungrouped.join('');
 })();
 }
 return '<div class="planner-page history-page'+(displayView==='list'?' posted-transactions-page':'')+'">'+
  (activeTab==='activity'?'':'<div class="history-view-toolbar">'+spendingTabNav(displayView)+'</div>')+
  '<form class="history-filters ledger-toolbar'+(displayView==='list'?' history-activity-filters':' history-analysis-filters history-budget-filters'+(displayView==='merchants'||displayView==='sizes'?' history-report-filters':''))+'" data-history-filter>'+
   (displayView==='list'?'<div class="history-budget-month-field history-activity-month-field">'+picker.markup+'</div>':'')+
   '<label class="history-search-wrap minimal-control-label"><span class="visually-hidden">Find a transaction</span><input name="search" type="search" value="'+escapeHTML(historySearch)+
    '" placeholder="Search transactions"></label>'+
   (displayView==='categories'||displayView==='merchants'||displayView==='sizes'?
    '<div class="history-budget-month-field'+(displayView==='categories'?'':' history-report-month-field')+'">'+picker.markup+'</div>':'')+
   '<label class="minimal-control-label"><span class="visually-hidden">Account</span>'+accountSelect(accounts,historyAccount,'historyAccount',true)+'</label>'+
   (displayView==='categories'?'':'<label class="minimal-control-label"><span class="visually-hidden">Sort transactions</span><select name="historySort" data-history-sort aria-label="Sort transactions">'+
    [['newest','Newest first'],['oldest','Oldest first'],
     ['amount-desc','Amount: high to low'],['amount-asc','Amount: low to high'],
     ['merchant','Merchant: A to Z'],['category','Category']].map(([value,label])=>
     '<option value="'+value+'"'+(historySort===value?' selected':'')+'>'+
      label+'</option>').join('')+'</select></label>')+
   (displayView==='categories'?'':
    '<div class="history-category-controls"><label class="minimal-control-label"><span class="visually-hidden">Filter transactions by category</span><select name="historyCategory" data-history-category-filter aria-label="Filter transactions by category">'+
    '<option value="">All categories</option>'+
    filterCategories.map(c=>'<option value="'+escapeHTML(c)+'"'+
     (historyCategoryFilter===c?' selected':'')+'>'+escapeHTML(categoryLabel(c))+'</option>').join('')+
    '</select></label></div>')+
   (historySearch?'<button type="button" class="btn ledger-history-clear-button" data-clear-history-search>Clear search</button>':'')+
   ((historyAccount!=='all'||historySearch||historySort!=='newest'||historyCategoryFilter||historyMerchantFilter||historySizeFilter>=0||historySelectedMonths.size!==1||!historySelectedMonths.has(s.asOf.slice(0,7)))?'<button type="button" class="btn ledger-clear-filters" data-history-clear-all>Reset filters</button>':'')+
   '</form>'+
  (groupHistoryCard?'<p class="ledger-statement-intro">Statement total: purchases − refunds · excludes payments and transfers</p>':
   selectedHistoryCard?'<p class="ledger-statement-help">Set this card’s billing period in Settings to group transactions by statement.</p>':'')+
  (reviewNotice?'<p class="future-notice" role="status">'+escapeHTML(reviewNotice)+'</p>':'')+
  // Minimal non-browser safety harnesses cannot emulate row expansion.
  // Preserve their bank-linked confirmation form without affecting browsers.
  (recurringDraft&&!transactionDetail&&typeof $('planner-main')?.insertAdjacentHTML!=='function'?
   repeatingReviewForm(s):'')+
  ((bundle?.postedMatchReview||[]).length?
   '<section class="panel" data-posted-match-review><strong>Confirm which prediction was paid</strong>'+
   '<p class="lead">These actual bank payments could match more than one planned bill. Choose the matching plan once to prevent double counting.</p>'+
   bundle.postedMatchReview.map(row=>'<div class="review-candidate">'+
    '<div class="review-candidate-main"><strong>'+escapeHTML(row.merchant)+'</strong>'+
    '<small>'+escapeHTML(dayLabel(row.date))+' · '+cash(row.amount)+'</small></div>'+
    '<div class="review-candidate-actions">'+row.candidates.map(c=>
     '<button type="button" class="btn" data-posted-match-bank="'+escapeHTML(row.bankId)+
      '" data-posted-match-rule="'+escapeHTML(c.ruleId)+'">'+
      '#'+(scheduleListNumber(c.ruleId)||'?')+' '+escapeHTML(c.label)+'</button>').join('')+
    '</div></div>').join('')+'</section>':'')+
  budgetSaveFeedback+(displayView!=='list'?insight:'')+
  (displayView==='list'&&historyMerchantFilter?'<div class="history-active-filter">Merchant: '+
    escapeHTML(historyMerchantFilter==='amazon'?'Amazon':historyMerchantFilter)+
    ' <button type="button" data-history-clear-merchant>Back to Merchants</button></div>':'')+
  (displayView==='list'&&historySizeFilter>=0?'<div class="history-active-filter">Purchase size: '+
    escapeHTML(historyBands[historySizeFilter]?.name||'')+' <button type="button" data-history-clear-size>Clear</button></div>':'')+
  (displayView==='list'?'<div class="history-list-surface"><p class="history-count ledger-list-count">'+visible.length+' of '+filtered.length+
    ' transactions'+
    (filtered.length>historyLimit?' · More below':'')+'</p>'+
   '<div class="history-selection-summary" data-history-selection-summary>'+
    '<label class="history-select-all"><input type="checkbox" data-history-select-all aria-label="Select all shown transactions"'+
     (visible.length&&selectedRows.length===visible.length?' checked':'')+
     (!visible.length?' disabled':'')+'><span>Select all shown</span></label>'+
    '<span data-history-selected-count>'+selectedRows.length+' selected</span>'+
    '<strong data-history-selected-total role="status">Net total: '+
     (selectedCents<0?'−':selectedCents>0?'+':'')+cash(Math.abs(selectedCents)/100)+'</strong>'+
    '<button type="button" class="history-clear-selection" data-history-clear-selection'+
     (!selectedRows.length?' hidden':'')+'>Clear</button></div>'+
   (rows||'<div class="empty-visual">No bank transactions match this filter. Try another account or search.</div>')+
   (filtered.length>historyLimit?'<div class="history-more"><button type="button" class="btn" data-history-more>Show older transactions</button></div>':'')+
   '</div>'+(state().predictions?.recurringForecastMode==='approved-only'?'': 
    '<p class="page-task-hint history-explanation ledger-footer-hint">Older automatic estimates may still affect balances. '+
    '<button type="button" data-view="reviews">Review</button></p>'):'')+'</div>';
}
// A cumulative, forecast-only recommendation ledger. Discovered suggestions
// are snapshotted so later dismissals, bank refreshes and approved schedules
// never erase the review trail. It is stored with encrypted Real preferences.
// Per-source forecast identity survives changes to amount, candidate grouping,
// and the rolling sample of bank IDs. It is review metadata, not a forecast edit.
function legacyReviewKey(seriesKey){
 return 'legacy-estimate|'+encodeURIComponent(String(seriesKey));
}
// Earlier review decisions predate the current suggestion catalog. Respect
// those explicit exclusions without modifying forecasts or bank records.
// A single excluded paycheck phase must not hide the employer's other phase.
function previouslyExcludedReview(r,prefs){
 const account=String(r?.accountId||''),type=String(r?.type||''),
  merchant=String(r?.merchant||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim(),
  amount=Math.round(Number(r?.amount||0)*100);
 if(!account||!type||!merchant)return '';
 const same=(a,t,m)=>String(a)===account&&String(t)===type&&
  String(m||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim()===merchant,
  fields=key=>String(key).split('|').map(x=>{
   try{return decodeURIComponent(x)}catch{return x}
  });
 const excluded=Object.entries(prefs?.futureRecurrenceExclusions||{}).some(([key,entry])=>{
  if(entry?.seriesKey||entry?.phaseDate||entry?.manualRuleId)return false;
  if(entry&&same(entry.accountId,entry.type,entry.merchant))return true;
  const parts=fields(key);
  return parts.length===3&&same(parts[0],parts[1],parts[2]);
 });
 if(excluded)return 'Auto-predict is off for this merchant';
 const dismissed=Object.entries(prefs?.historyPatternDecisions||{}).some(([key,decision])=>{
  if(decision!=='dismissed')return false;
  const parts=fields(key);
  return parts.length===4&&same(parts[0],parts[1],parts[2])&&
   Math.abs(Number(parts[3])-amount)<=1;
 });
 if(dismissed)return 'Dismissed in an earlier recurring review';
 const rejected=Object.entries(prefs?.plannerRoutineDecisions||{}).some(([key,decision])=>{
  if(decision?.status!=='excluded')return false;
  const parts=fields(key);
  return parts.length===3&&same(parts[1],parts[0],parts[2])&&
   Math.abs(Number(decision.amount||0)*100-amount)<=1;
 });
 return rejected?'Excluded in an earlier recurring review':'';
}
function repeatedRecommendations(bundle,s){
 const prefs=state().predictions||{},history=window.HouseholdPlannerHistory,
  accounts=activeAccounts(s),actual=bundle?.rows||[],rules=prefs.futureRecurringRules||[],
  normalize=t=>String(t||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
 const saved=prefs.repeatingRecommendations||{},discovered=history.recommendedRepeating(
  actual,accounts,s.asOf,prefs);
 const next={...saved},decisions=prefs.repeatingRecommendationDecisions??={};
 const samePattern=(a,b)=>String(a.accountId)===String(b.accountId)&&
  a.type===b.type&&normalize(a.merchant)===normalize(b.merchant)&&
  a.frequency===b.frequency;
 const discoveredKeys=new Set();let modified=false;
 for(const candidate of discovered){
  // Reuse a previously ignored review identity when variable amounts shifted.
  // Bank transaction ID overlap differentiates independent same-payee salaries.
  const existing=Object.values(saved).filter(old=>old&&samePattern(old,candidate)&&
   decisions[old.key]==='ignored').map(old=>({
    old,overlap:(old.examples||[]).filter(e=>(candidate.examples||[])
     .some(newer=>String(e.id)===String(newer.id))).length
   })).sort((a,b)=>b.overlap-a.overlap);
  // If ALL historical examples rolled out, keep a unique prior Ignore for
  // the same recurring pattern. Never conflate A/B payroll phases or two
  // independent streams with the same payee.
  const uniquePattern=existing.length===1&&
   discovered.filter(row=>samePattern(row,candidate)).length===1&&
   (bundle?.recurrenceMigration?.legacySeries||[]).filter(auto=>
    samePattern({...auto,frequency:auto.cadence},candidate)).length<=1;
  const r={...candidate,key:existing[0]&&(existing[0].overlap>0||uniquePattern)?
   existing[0].old.key:candidate.key};
  discoveredKeys.add(r.key);
  const before=next[r.key];
  if(!before||JSON.stringify(before)!==JSON.stringify(r)){
   next[r.key]=r;modified=true;
  }
 }
 // A past automatically forecasted stream is NEVER dropped from the migration
 // inventory merely because the regular recommendation scanner groups variable
 // amounts differently. Match bank example IDs before amounts; each distinct
 // four-week payroll phase gets its own review decision.
 const attached=new Map();
 for(const auto of bundle?.recurrenceMigration?.legacySeries||[]){
  const eligible=Object.values(next).filter(r=>r&&
   (discoveredKeys.has(r.key)||decisions[r.key]==='ignored')&&
   String(r.accountId)===String(auto.accountId)&&r.type===auto.type&&
   normalize(r.merchant)===normalize(auto.merchant));
  const scored=eligible.map(r=>({
   r,overlap:(r.examples||[]).filter(e=>(auto.historicalIds||[])
    .some(id=>String(id)===String(e.id))).length,
   amountGap:Math.abs(Number(r.amount)-Number(auto.amount))
  })).sort((a,b)=>b.overlap-a.overlap||a.amountGap-b.amountGap);
  const best=scored[0],streamKey=legacyReviewKey(auto.seriesKey);
  // The specific historical stream's decision takes precedence over the
  // changing suggestion key. This is essential after new bank history arrives.
  let target=decisions[streamKey]==='ignored'&&next[streamKey]?next[streamKey]:
   best&&(best.overlap>0||scored.length===1||best.amountGap<=.01&&
   (scored.length===1||scored[1].amountGap>best.amountGap))?best.r:null;
  if(!target){
   const key=streamKey;
   const bank=actual.find(t=>(auto.historicalIds||[]).some(id=>String(id)===String(t.id)));
   if(!next[key]){
    next[key]={key,accountId:auto.accountId,
     accountName:accounts.find(a=>String(a.id)===String(auto.accountId))?.name||auto.accountId,
     merchant:auto.merchant,amount:auto.amount,type:auto.type,
     frequency:auto.cadence||'monthly',nextDate:auto.date,lastDate:bank?.date||s.asOf,
     occurrences:Math.max(1,(auto.historicalIds||[]).length),
     examples:bank?[{id:String(bank.id),date:bank.date,
      amount:Number(bank.amount),merchant:String(bank.merchant||'')}]:[],
     reason:'Existing automatic forecast requires an explicit approval decision'};
    modified=true;
   }
   target=next[key];
   discoveredKeys.add(key);
  }
  // Migrate an existing Ignore to the stable stream ID once evidence
  // associates it with the legacy estimate; do not change the estimate.
  if(decisions[target.key]==='ignored'&&decisions[streamKey]!=='ignored'){
   decisions[streamKey]='ignored';modified=true;
  }
  const keys=attached.get(target.key)||[];
  if(!keys.includes(auto.seriesKey))keys.push(auto.seriesKey);
  attached.set(target.key,keys);
 }
 if(modified){
  prefs.repeatingRecommendations=next;
  reviewCatalogSave=reviewCatalogSave.catch(()=>{}).then(()=>savePlanning()).catch(error=>{
   latestError='Could not save the repeating recommendations: '+String(error.message||error);
  });
 }
 // Never delete older review evidence from private storage. Only display
 // meaningful current recommendations or formerly ignored genuine patterns;
 // generic isolated old purchases cannot fill Review forever.
 const isCredibleOld=r=>r&&(
  Number(r.occurrences)>=2&&Boolean(history.guessFrequency(r.examples||[]))||
  /\b(?:mortgage|rent|insurance|premium|subscription|membership|payroll|salary|internet|electric|utilities|water|sewer|tuition|autopay)\b/i.test(r.merchant||''));
 return Object.values(next).filter(r=>r&&r.key&&r.accountId&&r.merchant&&(
  discoveredKeys.has(r.key)||attached.has(r.key)||
  decisions[r.key]==='ignored'&&isCredibleOld(r))).map(r=>{
  const actualRow=(r.examples||[]).map(e=>actual.find(t=>String(t.id)===String(e.id)))
   .find(Boolean);
  const matches=actualRow?window.HouseholdPlannerTransactions.historicalScheduleMatches(actualRow,accounts,rules):
   rules.filter(rule=>String(rule.originalAccountId||rule.accountId||rule.fromAccountId)===
    String(r.accountId)&&(rule.matchNames||[]).includes(normalize(r.merchant)));
  const activeLegacyStreams=attached.get(r.key)||[];
  // An estimate that is STILL active cannot be deemed covered simply because
  // a same-merchant schedule exists. Require an explicit review decision.
  const ignoredLegacy=activeLegacyStreams.length&&activeLegacyStreams.every(seriesKey=>
   decisions[legacyReviewKey(seriesKey)]==='ignored');
  const priorExclusion=previouslyExcludedReview(r,prefs),
   declined=decisions[r.key]==='ignored'||ignoredLegacy;
  const status=priorExclusion?'excluded':activeLegacyStreams.length?
   (declined?'ignored':'pending'):matches.length?'scheduled':
   declined?'ignored':'pending';
  return {...r,status,priorExclusion,activeLegacyStreams,
   ruleId:matches.length===1?matches[0].id:null};
 }).sort((a,b)=>({pending:0,ignored:1,scheduled:2}[a.status]??3)-
  ({pending:0,ignored:1,scheduled:2}[b.status]??3)||
  b.occurrences-a.occurrences||String(b.lastDate).localeCompare(String(a.lastDate)));
}
// One source for the red tab count and the actual Review queue.
 // A legacy estimate may remain visible after Ignore but is no longer an
 // undecided action; count its decision only while still pending.
function reviewQueue(bundle,s){
 const recommendations=repeatedRecommendations(bundle,s),
  allOverdue=(bundle?.overduePayments||[]).filter(item=>
   !state().predictions?.futureTransactionEdits?.[item.key]?.skipped),
  dismissals=state().predictions?.overdueReviewDismissals||{},
  // Ignore dismisses only this due-date alert, never the underlying payment.
  // Matching by both stable occurrence key and original due date avoids
  // suppressing a different billing cycle if a key is ever reused.
  dismissalKey=item=>item.autoSkipped?item.key+'|auto-skipped':item.key,
  overdue=allOverdue.filter(item=>dismissals[dismissalKey(item)]!==item.expectedDate),
  ignoredOverdue=allOverdue.filter(item=>dismissals[dismissalKey(item)]===item.expectedDate);
 const allCategoryIssues=model.categoryReviewQueue(state()),
  dismissCategory=state().predictions?.categoryReviewDismissals||{},
  activeCategory=item=>dismissCategory[reviewCategoryDecisionKey(item)]!=='dismissed',
  categoryIssues={
   transactions:allCategoryIssues.transactions.filter(activeCategory),
   plans:allCategoryIssues.plans.filter(activeCategory)
  },
  ignoredCategoryIssues={
   transactions:allCategoryIssues.transactions.filter(item=>!activeCategory(item)),
   plans:allCategoryIssues.plans.filter(item=>!activeCategory(item))
  },
  categoryCount=categoryIssues.transactions.length+categoryIssues.plans.length,
  migration=bundle?.recurrenceMigration||{approvedOnly:false,legacySeries:[]},
  legacySeries=migration.approvedOnly?[]:migration.legacySeries||[],
  findOwner=auto=>recommendations.find(r=>(r.activeLegacyStreams||[]).includes(auto.seriesKey)),
  decisions=state().predictions?.repeatingRecommendationDecisions||{},
  legacyItems=legacySeries.map(auto=>{
   const owner=findOwner(auto);
   const excluded=owner?.status==='excluded',
    ignored=decisions[legacyReviewKey(auto.seriesKey)]==='ignored'||owner?.status==='ignored';
   return {auto,owner,status:excluded?'excluded':ignored?'ignored':'pending'};
  }),
  legacyPending=legacyItems.filter(item=>item.status==='pending'),
  legacyIgnored=legacyItems.filter(item=>item.status==='ignored'||item.status==='excluded'),
  decisionsNeeded=legacyPending.length,
  pending=recommendations.filter(r=>r.status==='pending'&&!r.activeLegacyStreams?.length),
  ignored=recommendations.filter(r=>['ignored','excluded'].includes(r.status)&&!r.activeLegacyStreams?.length);
 return {recommendations,legacyItems,legacyPending,legacyIgnored,decisionsNeeded,pending,ignored,overdue,ignoredOverdue,
  categoryIssues,ignoredCategoryIssues,categoryCount,
  outstanding:decisionsNeeded+pending.length+overdue.length+categoryCount};
}
function updateReviewTabCount(queue){
 const badge=document.querySelector('.topbar [data-review-tab-count]');
 if(!badge)return;
 const count=Number(queue?.outstanding||0);
 badge.hidden=!(count>0);
 badge.textContent=count>0?String(count):'';
 const tab=badge.closest('[data-view="reviews"]');
 if(tab)tab.classList.toggle('has-review-items',count>0);
}
function openReviewCategoryTransaction(button){
 const s=snapshot(),accounts=activeAccounts(s),bundle=forecastFor(s),
  id=String(button.dataset.reviewBankId||''),requested=String(button.dataset.reviewBankAccount||''),
  records=lastHistoryRows.length?lastHistoryRows:model.records(state()),
  matches=records.filter(row=>String(row.id)===id),
  bank=matches.find(row=>window.HouseholdPlannerHistory.accountOf(row,accounts)===requested)||
   (matches.length===1?matches[0]:null);
 if(!bank){setNotice('That transaction changed. Refresh Things to check.');return;}
 const account=window.HouseholdPlannerHistory.accountOf(bank,accounts);
 if(!account){setNotice('That transaction account is unavailable.');return;}
 // The same actual-bank detail panel as Transactions. Read-only bank facts;
 // category confirmation, personal note and recurring plan remain separate.
 recurringDraft=null;
 const linked=window.HouseholdPlannerTransactions.historicalScheduleMatches(
  bank,accounts,state().predictions?.futureRecurringRules||[]);
 if(!linked.length&&window.HouseholdPlannerHistory.canPlan(bank)){
  try{
   const draft=window.HouseholdPlannerHistory.draftFor(
    bank,records,accounts,s.asOf);
   recurringDraft={...draft,historyRowId:id,category:bank.category};
  }catch(_error){recurringDraft=null}
 }
 detailReturnFocus=button;
 transactionDetail={kind:'actual',id,account};
 drawTransactionDetail(bundle,s);
 document.querySelector('.transaction-detail-close')?.focus();
}
function openReviewCategoryPlan(button){
 const id=String(button.dataset.reviewPlanId||''),kind=button.dataset.reviewPlanKind;
 if(kind==='schedule'){
  if(!openSchedulePlan(id,'',button))setNotice('That saved bill changed. Refresh Things to check.');
  return;
 }
 const snap=snapshot(),bundle=forecastFor(snap),
  matches=futureRows(bundle,snap).filter(row=>
   String(row.addedId||'')===id||String(row.id||'')===id);
 if(matches.length===1){
  openPrediction(matches[0].key,button);return;
 }
 // Non-occurrence plan definitions can still be categorized using the
 // existing one-click selector; do not fabricate a future transaction.
 setNotice('This payment does not have a single editable occurrence. Use its Category selector.');
}
// Sort review presentation only; never touch bank records or predictions.
function sortedReviewRows(items,dateOf,nameOf,amountOf){
 const date=row=>String(dateOf(row)||''),
  name=row=>String(nameOf(row)||'').toLocaleLowerCase('en-US'),
  value=row=>Math.abs(Number(amountOf(row))||0),
  newest=(a,b)=>{
   const da=date(a),db=date(b);
   if(!da)return db?1:0;
   if(!db)return -1;
   return db.localeCompare(da);
  };
 return [...items].sort((a,b)=>{
  let primary=0;
  if(reviewSort==='oldest'){
   const da=date(a),db=date(b);
   primary=!da?(db?1:0):!db?-1:da.localeCompare(db);
  }else if(reviewSort==='amount-desc')primary=value(b)-value(a);
  else if(reviewSort==='amount-asc')primary=value(a)-value(b);
  else if(reviewSort==='merchant')primary=name(a).localeCompare(name(b));
  else primary=newest(a,b);
  return primary||newest(a,b)||name(a).localeCompare(name(b))||
   String(a.id||a.key||'').localeCompare(String(b.id||b.key||''));
 });
}
function reviewsPage(bundle,s,queue=reviewQueue(bundle,s)){
 // Count only decisions still required; retain ignored legacy evidence for undo.
 const {recommendations,legacyItems,legacyPending,legacyIgnored,decisionsNeeded,pending,ignored,overdue,ignoredOverdue,categoryIssues,ignoredCategoryIssues,categoryCount}=queue;
 const paneCounts={categories:categoryCount,payments:overdue.length,
  earlier:decisionsNeeded,suggestions:pending.length},
  dismissedCategories=[...ignoredCategoryIssues.plans,...ignoredCategoryIssues.transactions],
  excludedCount=legacyIgnored.length+ignored.length+ignoredOverdue.length+
   dismissedCategories.length;
 if(!['all','categories','payments','earlier','suggestions'].includes(reviewPane))reviewPane='all';
 const pane=id=>'<div class="review-tab-pane" data-review-pane="'+id+
  '"'+(reviewPane==='all'||reviewPane===id?'':' hidden')+'>';
 lastRecommendedRepeating=recommendations;
 const
  expanded=(r,legacyKey='')=>!!r&&recurringDraft?.reviewRowKey===r.key&&
   String(recurringDraft?.reviewLegacyKey||'')===String(legacyKey);
 const controls=(r,legacyKey='',ignored=r?.status==='ignored')=>!r?
  '<span class="review-legacy-missing">Identify this payment in Transactions</span>':
  r.status==='excluded'?'<span class="review-legacy-missing">'+
   escapeHTML(r.priorExclusion||'Previously excluded')+'</span>':
  ignored?
   '<button type="button" class="btn" data-unignore-recommendation="'+escapeHTML(r.key)+'"'+
    (legacyKey?' data-review-legacy="'+escapeHTML(legacyKey)+'"':'')+'>Undo ignore</button>':
   '<button type="button" class="btn" data-ignore-recommendation="'+escapeHTML(r.key)+'"'+
    (legacyKey?' data-review-legacy="'+escapeHTML(legacyKey)+'"':'')+'>Ignore</button>';
 const row=(r,{legacy=null,accountName,merchant,frequency,nextDate,amount,kind,statusText,statusOverride}={})=>{
  const key=legacy?.seriesKey||'',
   isOpen=expanded(r,key),
   title=merchant||r?.merchant||'Unidentified payment',
   account=(r?.accountId||r?.sourceAccountId)?
    accountLabelById(r.accountId||r.sourceAccountId,s):accountName||r?.accountName||'Account',
   cadence=frequency||r?.frequency||'Repeating',
   date=nextDate||r?.nextDate||s.asOf,
   value=amount??r?.amount,
   isLegacy=Boolean(legacy),
   isIgnored=statusOverride==='ignored'||statusOverride==='excluded'||
    r?.status==='ignored'||r?.status==='excluded';
  return '<article class="review-candidate review-inline-row'+(isLegacy?' legacy-estimate-row':'')+
   (isOpen?' review-row-expanded':'')+'"'+
   (isLegacy?' data-legacy-estimate="'+escapeHTML(key)+'"':'')+
   (r?' data-recommended-repeat="'+escapeHTML(r.key)+'"':'')+
   ' data-review-order-date="'+escapeHTML(isLegacy?(legacy?.date||r?.lastDate||''):(r?.lastDate||r?.examples?.[0]?.date||r?.nextDate||''))+'"'+
   ' data-review-order-amount="'+escapeHTML(value||0)+'"'+
   ' data-legacy-active="'+isLegacy+'" data-recommendation-status="'+
     (isIgnored?'ignored':'pending')+'">'+
   '<div class="review-row-top recurrence-row">'+
    (r?'<button class="review-row-open ledger-transaction-row recurrence-row-trigger" type="button" data-review-recommendation="'+escapeHTML(r.key)+'"'+
     (isLegacy?' data-legacy-series="'+escapeHTML(key)+'"':'')+
     ' aria-expanded="'+isOpen+'" aria-label="'+(isOpen?'Close':'Open')+
     ' repeating payment details: '+escapeHTML(title)+'">':
     '<div class="review-row-unavailable ledger-transaction-row">')+
    '<span class="ledger-transaction-date review-candidate-date">'+escapeHTML(dayLabel(date))+'</span>'+
    '<span class="review-candidate-main ledger-transaction-identity recurrence-row-name"><strong>'+escapeHTML(title)+'</strong>'+
     '<small>'+escapeHTML(account)+' · '+escapeHTML(cadence)+
      ' · Next '+escapeHTML(dayLabel(date))+
      (kind?' · '+escapeHTML(kind):
       !isLegacy?' · '+(r.occurrences||0)+' previous payment'+
        (r.occurrences===1?'':'s'):'')+'</small>'+
     (statusText?'<small class="legacy-estimate-state">'+statusText+'</small>':'')+
    '</span><strong class="review-candidate-amount ledger-transaction-amount">'+cash(value||0)+'</strong>'+
    (r?'<span class="review-row-chevron ledger-transaction-action" aria-hidden="true">'+(isOpen?'⌃':'›')+'</span></button>':
     '</div>')+
    '<div class="review-candidate-actions">'+controls(r,key,isIgnored)+'</div>'+
   '</div>'+
   (isOpen?'<div class="review-inline-detail recurrence-inline-detail" data-review-inline-detail>'+
    recurringEditor(repeatingReviewForm(s,{inline:true}),'review')+'</div>':'')+
   '</article>';
 };
 const categoryChoices=categoryOptionsWithOther(model.categories(state())).filter(c=>c!=='Uncategorized'),
  // Always display a placeholder: choosing even the existing bank guess
  // must fire a change event and count as explicit user approval.
  categoryOptions=()=>
   '<option value="" selected disabled>Choose a category</option>'+
   categoryChoices.map(option=>'<option value="'+escapeHTML(option)+'">'+
    escapeHTML(option)+'</option>').join(''),
  categoryRows=[
   ...categoryIssues.plans.map(item=>({...item,isPlan:true})),
   ...categoryIssues.transactions.map(item=>({...item,isPlan:false}))
  ],availableCategoryRows=categoryRows.filter(item=>!reviewSkipped.has(reviewCategoryKey(item.kind,item.id))),
  shownCategories=sortedReviewRows(availableCategoryRows,item=>item.date,
   item=>item.merchant,item=>item.amount).slice(0,categoryReviewLimit),
  selectableCategories=shownCategories,
  categoryRow=item=>{
   const label=item.isPlan?'Bill':'Transaction',key=reviewCategoryKey(item.kind,item.id);
   const openAttrs=item.isPlan?
    ' data-review-plan-kind="'+escapeHTML(item.kind)+'" data-review-plan-id="'+escapeHTML(item.id)+'"':
    ' data-review-bank-id="'+escapeHTML(item.id)+'" data-review-bank-account="'+escapeHTML(item.accountId||'')+'"';
   return '<div class="category-review-row" data-category-review-form data-review-order-date="'+escapeHTML(item.date||'')+'" data-review-order-amount="'+escapeHTML(item.amount||0)+'" data-category-kind="'+
    escapeHTML(item.kind)+'" data-category-id="'+escapeHTML(item.id)+'">'+
    '<label class="review-category-check"><input type="checkbox" data-review-select-row data-review-category-key="'+
     escapeHTML(key)+'" data-review-credit-type="'+
     (item.creditKind?(item.cardCredit?'card':'cash'):'category')+
     '" aria-label="Select '+escapeHTML(item.creditKind?'credit review':label.toLowerCase())+' '+escapeHTML(item.merchant)+'"'+
     (reviewCategorySelected.has(key)?' checked':'')+'><span class="visually-hidden">Select</span></label>'+
    '<button type="button" class="category-review-info category-review-open ledger-transaction-row"'+openAttrs+
     ' aria-label="Open '+escapeHTML(label.toLowerCase())+' details for '+escapeHTML(item.merchant)+'">'+
     '<span class="ledger-transaction-date">'+escapeHTML(item.date?dayLabel(item.date):'—')+'</span>'+
     '<span class="ledger-transaction-identity">'+
     (item.isPlan?'<span class="transaction-title-line"><strong class="transaction-merchant-title">'+
       escapeHTML(item.merchant)+'</strong></span>':
       transactionTitleWithNote(item.merchant,bankNoteKey(item.accountId||'',item.id)))+
     '<small>'+(item.splitRefundNeedsReview?escapeHTML(item.reason):item.creditKind?'Incoming credit — type needs review':label)+
      (item.suggested?' · Suggested: '+escapeHTML(item.suggested):'')+'</small></span>'+
     '<strong class="ledger-transaction-amount'+(item.isCredit?' incoming':'')+'">'+(item.isCredit?'+':'')+cash(item.amount)+'</strong>'+
     '<span class="ledger-transaction-action" aria-hidden="true">›</span></button>'+
    (item.creditKind?
     '<label class="minimal-control-label"><span class="visually-hidden">Credit type</span>'+
      '<select name="creditKind" aria-label="Confirm incoming credit type for '+
       escapeHTML(item.merchant)+' — saves when selected">'+
       '<option value="" selected disabled>Choose credit type</option>'+
       (item.cardCredit?
        '<option value="refund">Refund</option><option value="card_payment">Card payment</option>'+
        '<option value="transfer">Other credit</option>':
        '<option value="income">Income</option><option value="refund">Refund</option>'+
        '<option value="transfer">Transfer</option>')+'</select>':
     '<label class="minimal-control-label"><span class="visually-hidden">Category</span><select name="category" aria-label="Category for '+
      escapeHTML(item.merchant)+' — saves when selected">'+categoryOptions()+'</select>')+
    '<small data-category-review-status role="status" hidden>Saving…</small></label>'+
    (item.creditKind?'<div class="review-one-tap-choices">'+
     '<button type="button" class="review-dismiss" data-review-dismiss-category="'+
      escapeHTML(reviewCategoryDecisionKey(item))+'">Dismiss review</button></div>':
     ('<div class="review-one-tap-choices" aria-label="Choose category in one tap">'+
     [...new Set([item.suggested,'Groceries','Dining','Shopping','Healthcare']
      .map(c=>model.canonicalCategory(state(),c)).filter(c=>c&&c!=='Uncategorized'&&categoryChoices.includes(c)))]
      .slice(0,3).map(c=>'<button type="button" class="review-category-chip" data-review-quick-category="'+
       escapeHTML(c)+'" aria-label="Save '+escapeHTML(c)+' category">'+
       escapeHTML(c)+'</button>').join('')+
     (!item.isPlan?splitTrigger(model.records(state()).find(t=>String(t.id)===String(item.id))):'')+
     '<button type="button" class="review-skip" data-review-skip>Skip for now</button>'+
     '<button type="button" class="review-dismiss" data-review-dismiss-category="'+
      escapeHTML(reviewCategoryDecisionKey(item))+'">Dismiss</button></div>'))+
    '</div>';
  };
 // A refreshed bank sync or resolved item must not leave a stale bulk choice.
 const activeKeys=new Set(categoryRows.map(item=>reviewCategoryKey(item.kind,item.id)));
 for(const key of reviewCategorySelected)if(!activeKeys.has(key))reviewCategorySelected.delete(key);
 const reviewRecommendations=items=>sortedReviewRows(items,
  r=>r.lastDate||r.examples?.[0]?.date||r.nextDate,r=>r.merchant,r=>r.amount),
  reviewOverdue=items=>sortedReviewRows(items,
   item=>item.expectedDate,item=>item.merchant,item=>item.amount),
  reviewLegacy=items=>sortedReviewRows(items,
   ({auto,owner})=>owner?.lastDate||auto.date,
   ({auto})=>auto.merchant,({auto})=>auto.amount);
 const normalCard=r=>row(r);
 const legacyCard=({auto,owner,status})=>{
  const account=activeAccounts(s).find(a=>String(a.id)===String(auto.accountId)),
   ignoredByUser=status==='ignored',excluded=status==='excluded';
  return row(owner,{legacy:auto,accountName:account?.name||owner?.accountName,
   merchant:auto.merchant||'Unidentified payment',
   frequency:auto.cadence||owner?.frequency,
   nextDate:auto.date,amount:auto.amount,
   kind:auto.type==='income'?'Deposit':'Withdrawal',statusOverride:status,
   statusText:excluded?'Excluded in an earlier review or History setting':
    ignoredByUser?'Ignored, but still included in your forecast':
    'Needs a decision — currently included in your forecast'});
 };
 return '<div class="planner-page reviews-page">'+
  '<div class="review-intro">'+
    '<div><h2>Things to check</h2></div>'+
    '<label class="review-sort-label minimal-control-label"><span class="visually-hidden">Sort by</span><select data-review-sort aria-label="Sort Things to check">'+
     [['newest','Newest first'],['oldest','Oldest first'],
      ['amount-desc','Amount: high to low'],['amount-asc','Amount: low to high'],
      ['merchant','Merchant A–Z']].map(([value,label])=>
      '<option value="'+value+'"'+(reviewSort===value?' selected':'')+'>'+label+'</option>').join('')+
    '</select></label></div>'+
  '<div class="review-queue-controls">'+
   '<strong>'+queue.outstanding+' unresolved task'+(queue.outstanding===1?'':'s')+'</strong>'+
   '<label>Show <select data-review-focus aria-label="Filter review tasks">'+
    [['all','All tasks',queue.outstanding],['payments','Payments to verify',paneCounts.payments],
     ['earlier','Older forecasts',paneCounts.earlier],['suggestions','Repeating suggestions',paneCounts.suggestions],
     ['categories','Categories',paneCounts.categories]].map(([key,label,count])=>
      '<option value="'+key+'"'+(reviewPane===key?' selected':'')+'>'+label+' ('+count+')</option>').join('')+
   '</select></label></div>'+
  '<p class="review-count-audit" data-review-count-breakdown>'+
   '<span data-review-count-categories>Categories '+categoryCount+'</span> · '+
   '<span data-review-count-earlier>Older forecasts '+decisionsNeeded+'</span> · '+
   '<span data-review-count-suggestions>Suggestions '+pending.length+'</span> · '+
   '<span data-review-count-payments>Payments '+overdue.length+'</span>'+
   '<span data-review-count-ignored> · Ignored/excluded '+excludedCount+' (not counted)</span>'+
   (reviewSkipped.size?' · Skipped for now '+reviewSkipped.size+' (still counted)':'')+
  '</p>'+
  '<p class="review-action-guide">Dismissed category reviews and ignored recurring suggestions never count. Skip for now is temporary.</p>'+
  ((bundle?.missingMortgages||[]).length?
   '<section class="panel review-risk-banner"><strong>Possible missing mortgage</strong>'+
   '<p>Ledger found mortgage evidence that needs checking before relying on the projected low.</p>'+
   '<button type="button" class="btn" data-view="schedules">Check recurring bills</button></section>':'')+
  (reviewLastSave?'<p class="future-notice" role="status">Category saved. <button type="button" class="btn" data-review-undo>Undo last choice</button></p>':
   reviewNotice?'<p class="future-notice" role="status">'+escapeHTML(reviewNotice)+'</p>':'')+
  pane('payments')+
  (overdue.length||ignoredOverdue.length?'<section class="panel overdue-payments" data-overdue-review>'+
   '<div class="section-title"><h2>Payments to verify</h2>'+
    '<span class="status-tag warn">'+overdue.length+'</span></div>'+
   '<p class="lead">These payments have not been confirmed by the bank. Estimated cash withdrawals are skipped after '+window.HouseholdFutureLedger.overdueSkipDays(state().predictions)+' calendar days; linked card payments remain reserved.</p>'+
   '<details class="ledger-context-disclosure"><summary>Ignore vs. skip: what changes?</summary>'+
    '<p class="audit-footnote">Ignoring an alert only hides it from Review. An overdue estimated withdrawal remains reserved until the configured cutoff; an automatically skipped withdrawal is already removed. Moving changes this payment date; skipping removes just this occurrence. Actual bank records remain unchanged.</p></details>'+
   reviewOverdue(overdue).map(item=>{
    const expanded=overdueEditKey===item.key,
     cashAccounts=activeAccounts(s).filter(a=>accountType(a)!=='credit'),
     common='<label>Payment date <input type="date" name="date" required min="'+
      escapeHTML(shiftDay(s.asOf,1))+'" max="'+escapeHTML(shiftDay(s.asOf,horizon))+
      '" value="'+escapeHTML(item.proposedDate)+'"></label>';
    return '<article class="overdue-review-row" data-review-order-date="'+escapeHTML(item.expectedDate||'')+'" data-review-order-amount="'+escapeHTML(item.amount||0)+'" data-overdue-item="'+escapeHTML(item.key)+'">'+
     '<div class="overdue-review-heading"><strong class="overdue-review-merchant">'+escapeHTML(item.merchant)+'</strong>'+
      '<strong class="overdue-review-value">'+cash(item.amount)+'</strong>'+
      '<small>Expected '+escapeHTML(dayLabel(item.expectedDate))+(item.autoSkipped?' · Automatically skipped after '+item.skipDays+' days · Removed from forecast':' · Not confirmed by bank')+'</small></div>'+
     '<div class="overdue-review-actions">'+
      '<button type="button" class="btn" data-edit-overdue="'+escapeHTML(item.key)+'">'+
       (expanded?'Close editing':'Edit payment')+'</button>'+
      '<button type="button" class="btn" data-ignore-overdue="'+escapeHTML(item.key)+'">'+(item.autoSkipped?'Dismiss alert':'Ignore alert')+'</button>'+
      (item.autoSkipped?'':'<button type="button" class="btn" data-skip-overdue="'+escapeHTML(item.key)+'">Skip payment</button>')+'</div>'+
     (item.kind==='movement'?
      '<small>One linked checking-to-card transfer. Edit payment to move or adjust this occurrence.</small>':
     '<form data-overdue-date="'+escapeHTML(item.key)+'" data-overdue-mode="'+(expanded?'edit':'move')+'">'+
      (expanded?
       '<div class="overdue-edit-fields">'+
        '<label>Description <input name="merchant" maxlength="160" required value="'+
         escapeHTML(item.merchant)+'"></label>'+
        '<label>Amount ($) <input type="number" name="amount" min="0.01" max="999999999" step="0.01" required value="'+
         escapeHTML(item.amount)+'"></label>'+
        '<label>Checking account '+accountSelect(cashAccounts,item.accountId,'accountId')+'</label>'+
        common+'</div>'+
       '<div class="overdue-edit-actions"><button type="submit" class="btn primary">Save this payment</button>'+
        '<button type="button" class="btn" data-close-transaction-detail>Cancel</button></div>':
       common+'<button type="submit" class="btn primary">Move just this payment</button>')+
     '<small>Only this occurrence changes. Future repeating dates and actual bank records stay unchanged.</small>'+
     '</form>')+'</article>';
   }).join('')+
   (ignoredOverdue.length?
    '<details class="overdue-ignored" data-ignored-overdue><summary>Dismissed payment alerts ('+
      ignoredOverdue.length+')</summary>'+
     reviewOverdue(ignoredOverdue).map(item=>'<div class="overdue-ignored-row" data-ignored-overdue-item="'+
       escapeHTML(item.key)+'"><span><strong>'+escapeHTML(item.merchant)+' · '+cash(item.amount)+
       '</strong><small>Expected '+escapeHTML(dayLabel(item.expectedDate))+
       (item.autoSkipped?' · Automatically skipped; not in forecast':' · Still included in the forecast')+'</small></span>'+
       '<button type="button" class="btn" data-unignore-overdue="'+escapeHTML(item.key)+'">Undo ignore</button></div>').join('')+
     '</details>':'')+
   '</section>':'<p class="review-tab-empty">No payments to check.</p>')+
  '</div>'+pane('earlier')+
  (legacyItems.length?
   '<section class="panel legacy-repeating-panel" data-active-legacy-estimates>'+
    '<div class="section-title"><h2>Earlier estimates to confirm</h2>'+
     '<strong class="legacy-estimate-count" data-legacy-estimate-count="'+decisionsNeeded+'">'+
      decisionsNeeded+' TO REVIEW</strong></div>'+
    '<p class="lead">These '+legacyItems.length+' repeating payment'+
      (legacyItems.length===1?' is':'s are')+
      ' already affecting your projected balance without an approved prediction. '+
      (decisionsNeeded?decisionsNeeded+' still need'+(decisionsNeeded===1?'s':'')+' a decision. ':
       'All have review decisions. ')+
      'Ignoring one does not remove it from the forecast until the final switch below.</p>'+
    '<div class="legacy-estimate-list">'+reviewLegacy(legacyPending).map(legacyCard).join('')+'</div>'+
    (legacyIgnored.length?
     '<details class="ignored-legacy-estimates"><summary>Ignored earlier estimates ('+
      legacyIgnored.length+')</summary>'+
      '<p class="audit-footnote">These are excluded from Things to check counts but still affect your projected balance until you switch to saved predictions only.</p>'+
      '<div class="ignored-repeating-items">'+reviewLegacy(legacyIgnored).map(legacyCard).join('')+'</div></details>':'')+
    '<div class="recurrence-transition"><p class="lead">'+
      (decisionsNeeded?'Review or ignore the highlighted payment'+(decisionsNeeded===1?'':'s')+
       ' before switching.':'You can now turn off the older automatic estimates.')+
     '</p><button type="button" class="btn" data-activate-saved-schedules '+
      (decisionsNeeded?'disabled title="Review remaining automatic estimates first"':'')+
      '>Use saved predictions only</button></div>'+
   '</section>':'<p class="review-tab-empty">No earlier estimates to confirm.</p>')+
  '</div>'+pane('suggestions')+
  '<section class="panel recommended-repeating" data-recommended-repeating>'+
   '<div class="section-title"><h2>Suggested repeating payments</h2>'+
   '<span class="status-tag">'+pending.length+'</span></div>'+
   (pending.length?reviewRecommendations(pending).map(normalCard).join(''):
    '')+
   '</section>'+
  (ignored.length?
   '<details class="ignored-repeating" data-ignored-repeating'+
    (ignored.some(r=>expanded(r))?' open':'')+'><summary>Dismissed suggestions ('+
     ignored.length+')</summary><div class="ignored-repeating-items">'+
      reviewRecommendations(ignored).map(normalCard).join('')+'</div></details>':'')+
  '</div>'+
  pane('categories')+
  '<section class="panel category-review-panel" data-category-review>'+
   '<div class="section-title"><h2>Items to confirm</h2>'+
    '<span class="status-tag '+(categoryCount?'warn':'good')+'">'+categoryCount+'</span></div>'+
   (reviewSkipped.size?'<p class="review-skip-notice">'+reviewSkipped.size+
    ' skipped for now; still unresolved. <button type="button" class="btn" data-review-show-skipped>Show skipped</button></p>':'')+
   (categoryCount?
    '<div class="review-bulk-toolbar" data-review-bulk-toolbar>'+
     '<button type="button" class="btn" data-review-select-all>'+
      (selectableCategories.length&&selectableCategories.every(item=>reviewCategorySelected.has(
       reviewCategoryKey(item.kind,item.id)))?'Deselect shown':'Select all shown')+'</button>'+
     '<span data-review-bulk-count role="status" aria-live="polite">'+reviewCategorySelected.size+' selected</span>'+
     '<select data-review-bulk-category aria-label="Category for selected items"'+
      (reviewCategorySelected.size?'':' disabled')+'>'+categoryOptions()+'</select>'+
     '<button type="button" class="btn primary" data-review-bulk-apply disabled>Apply category</button>'+
     '<select data-review-bulk-credit aria-label="Credit type for selected credits" disabled>'+
      '<option value="" selected disabled>Choose credit type</option></select>'+
     '<button type="button" class="btn primary" data-review-bulk-credit-apply disabled>Apply credit type</button>'+
     '<button type="button" class="btn" data-review-bulk-dismiss disabled>Dismiss selected</button>'+
     '<button type="button" class="btn" data-review-bulk-clear'+
      (reviewCategorySelected.size?'':' disabled')+'>Clear</button>'+
    '</div>'+
    shownCategories.map(categoryRow).join('')+
    (availableCategoryRows.length>shownCategories.length?'<button type="button" class="btn" data-more-category-review>'+
     'Show more ('+(availableCategoryRows.length-shownCategories.length)+' remaining)</button>':''):
    '')+'</section>'+
   (dismissedCategories.length?
    '<details class="ignored-category-reviews"><summary>Dismissed category reviews ('+
     dismissedCategories.length+')</summary>'+
     '<p class="audit-footnote">Dismissed reviews do not count as tasks. The bank transaction and category stay unchanged.</p>'+
     sortedReviewRows(dismissedCategories,item=>item.date,item=>item.merchant,item=>item.amount)
      .map(item=>'<div class="overdue-ignored-row" data-ignored-category-item="'+
       escapeHTML(reviewCategoryDecisionKey(item))+'"><span><strong>'+
       escapeHTML(item.merchant)+'</strong><small>'+
       escapeHTML(item.date?dayLabel(item.date):'')+' · '+
       cash(item.amount)+' · '+escapeHTML(item.category||'Unassigned')+
       '</small></span><button type="button" class="btn" data-review-restore-category="'+
       escapeHTML(reviewCategoryDecisionKey(item))+'">Undo dismiss</button></div>').join('')+
    '</details>':'')+
   '</div>'+
  '</div>';
}

function incomeStatus(bundle,s,chosen,derived){
 const through=shiftDay(s.asOf,horizon),from=shiftDay(s.asOf,-100);
 const incoming=(derived?.events||[]).filter(t=>t.kind==='income'&&t.date>s.asOf&&t.date<=through);
 const recent=(bundle?.rows||[]).filter(t=>!t.pending&&t.date>=from&&t.date<=s.asOf&&
  (String(t.accountId||'')===String(chosen.id)||
   !t.accountId&&String(t.account||'')===String(chosen.transactionAccount||chosen.name)));
 const earned=recent.filter(t=>t.type==='income');
 const unlabeled=recent.filter(t=>t.type==='transfer'&&t.cashDirection==='in');
 const amount=incoming.reduce((sum,t)=>sum+Number(t.amount||0),0);
 let detail;
 if(incoming.length){
  detail=incoming.length+' dated deposit'+(incoming.length===1?'':'s')+' · '+cash(amount)+
   ' expected through '+dateLong(through)+'. These are estimates, not bank-issued payment confirmations.';
 }else if(earned.length){
  detail=earned.length+' income deposit'+(earned.length===1?' was':'s were')+
   ' found in the last 100 days, but none qualified as a predictable future date and amount.';
 }else if(unlabeled.length){
  detail=unlabeled.length+' incoming transfer'+(unlabeled.length===1?' is':'s are')+
   ' visible in the last 100 days, but transfers are not assumed to be payroll.';
 }else{
  detail='No recognizable paychecks were found in the last 100 days for this account. Check your bank history and refresh if needed.';
 }
 return '<section class="panel income-status" aria-label="Income prediction status">'+
  '<div><div class="section-title"><h2>Expected income</h2>'+
   '<span class="status-tag '+(incoming.length?'good':'warn')+'">'+
    (incoming.length?incoming.length+' PREDICTED':'NOT DETECTED')+'</span></div>'+
   '<p>'+escapeHTML(detail)+'</p></div>'+
  '<button type="button" class="btn" data-view="transactions">Review / add income</button>'+
  '</section>';
}
function upcomingCardBills(bundle,s){
 const all=(bundle?.payments?.statements||[]),cards=activeAccounts(s).filter(a=>accountType(a)==='credit');
 if(!cards.length)return '';
 const earliest=cards.map(c=>window.HouseholdPaymentObligations.upcomingStatementsForCard(
  all,c.id,s.asOf,1)[0]).filter(Boolean)
  .sort((a,b)=>a.withdrawalDate.localeCompare(b.withdrawalDate));
 return '<section class="panel upcoming-card-bills" aria-label="Upcoming credit card statements">'+
  '<div class="section-title"><h2>Upcoming credit-card bills</h2>'+
   '<button type="button" class="btn" data-view="settings">Set billing dates and autopay</button></div>'+
  (earliest.map(p=>'<div class="card-bill-row"><div><strong>'+escapeHTML(p.cardName)+
    '</strong><small>Cycle closes '+escapeHTML(dayLabel(p.closingDate))+
    ' · Due '+escapeHTML(dayLabel(p.dueDate))+
    (p.alreadyPaid?' · Paid '+escapeHTML(dayLabel(p.actualPaymentDate))+
      ' · '+cash(p.actualPaymentAmount)+' from '+escapeHTML(p.fromName):
     p.autopayEnabled?' · Planned '+escapeHTML(dayLabel(p.withdrawalDate))+
      ' from '+escapeHTML(p.fromName):' · No autopay')+
    (p.estimated?' · Estimated':' · Entered statement')+'</small></div>'+
    '<strong>'+(p.autopayEnabled?cash(p.amount):'No autopay')+'</strong></div>').join('')||
    '<p class="lead">No card statement forecasts are configured yet. Set up each card in Settings.</p>')+
  '<p class="audit-footnote">Estimates may differ from issuer statements due to balances, fees or incomplete activity.</p></section>';
}
function overviewPage(bundle,s,chosen,derived,fresh){
 const series=(derived?.series||[]).filter(x=>x.date<=shiftDay(s.asOf,horizon));
 const events=(derived?.events||[]).filter(x=>x.date>s.asOf&&x.date<=shiftDay(s.asOf,horizon))
  .sort((a,b)=>a.date.localeCompare(b.date)).slice(0,5);
 const notes=events.map(e=>{
  const key=e.transferGroupId?window.HouseholdPlannerTransactions.keyMovement(e.transferGroupId):
   e.predictionKey||window.HouseholdPlannerTransactions.keyEvent(e.id,e.accountId);
  return '<button type="button" class="overview-upcoming-item overview-upcoming-open ledger-transaction-row" data-open-transaction="'+
   escapeHTML(key)+'"><span class="ledger-transaction-date">'+escapeHTML(dayLabel(e.date))+
   '</span><span class="ledger-transaction-identity"><strong>'+escapeHTML(e.merchant)+'</strong></span>'+
   '<strong class="ledger-transaction-amount">'+cash(e.amount)+'</strong>'+
   '<span class="overview-details-indicator ledger-transaction-action">›</span></button>';
 }).join('');
 return '<div class="planner-page overview-page">'+
  accountCards(s,bundle?.projection,chosen)+hero(chosen,derived,s.asOf)+
  ((bundle?.missingMortgages?.length||bundle?.historyCandidates?.length||bundle?.routines?.review?.length||bundle?.automaticRecurrence?.review?.length||bundle?.duplicateConflicts?.length||bundle?.postedMatchReview?.length)?
    '<section class="panel review-spotlight"><div><strong>Recurring payments may need review</strong>'+
    '<p>Bank transactions or repeating payments need a decision before your forecast can be trusted.</p></div>'+
    '<button type="button" class="btn" data-view="reviews">Review suggestions</button></section>':'')+
  incomeStatus(bundle,s,chosen,derived)+upcomingCardBills(bundle,s)+
  '<section class="panel overview-chart" aria-label="Projected balance curve">'+
   '<div class="section-title"><h2>Balance trajectory</h2><p>Next '+horizon+' days</p></div>'+
   (derived&&fresh?miniChart(series,s.asOf):'<div class="empty-visual">A current account balance is required for a projection.</div>')+
   '<p class="chart-caption">'+(state().predictions?.recurringForecastMode==='approved-only'?
     'Only saved predictions, planned payments and governed card obligations affect future balances. Unapproved repeating patterns are suggestions only.':
     'This balance projection includes older detected estimates until reviewed. Save recurring plans and finish the switch on the Review tab.')+
   '</p></section>'+
  '<section class="panel"><div class="section-title"><h2>Next five expected movements</h2>'+
   '<button type="button" class="btn" data-view="transactions">View all and edit</button></div>'+
   (notes||'<p class="lead">No upcoming dated transactions identified.</p>')+
   '</section></div>';
}
function summaryPage(bundle,s,chosen,derived,fresh){
 // The Home page is the daily balance calendar; no parallel Trend page.
 return window.HouseholdPlannerSummary.render({
  snapshot:s,chosen,derived,bundle,days:horizon,
  prefs:state().predictions||{},accounts:activeAccounts(s),
  fresh,ready:window.HouseholdPaymentObligations.ready,view:'calendar'
 });
}
function settingsPage(bundle,s,chosen){
 const theme=themeSelection(),palettes=window.HouseholdLedgerTheme?.palettes||{};
 const paycheckIncome=presentation.monthlyPaycheckIncome(state().predictions?.futureRecurringRules),
  monthlyIncomeSettings='<section class="panel" aria-label="Estimated monthly income" data-monthly-income>'+
   '<div class="section-title"><h2>Estimated monthly income</h2></div>'+
   (paycheckIncome?'<p><strong data-monthly-income-cents="'+paycheckIncome.monthlyCents+'">'+
    cash(paycheckIncome.monthlyCents/100)+'</strong></p><p>'+
    paycheckIncome.paychecksCents.map(n=>cash(n/100)).join(' + ')+' (two alternating paychecks)</p>':
    '<p>Unavailable — two alternating every-four-week income schedules are required.</p>')+
   '<p class="audit-footnote">Uses one payment from each saved schedule. Three-paycheck months do not increase the estimate. Edit the repeating paycheck amounts in Bills.</p></section>';
 // Retain an already-saved older color as a visible, selected swatch rather
 // than silently replacing a household's preference during a palette refresh.
 const choicesFor=(key,choices)=>choices.some(choice=>choice.hex===theme[key])?choices:
  [{name:'Previously saved',hex:theme[key]},...choices];
 const themeNames={pink:'Pink',green:'Green',accent:'Future accent'};
 const themeSettings='<section class="panel ledger-theme-settings" aria-label="Theme colors">'+
  '<div class="section-title"><h2>Theme colors</h2></div>'+
  '<p class="lead">Choose from pale blush to richer rose, or from light sage to deep forest green. Changes are saved for your household and update Full and Lite. The third color is reserved for future features and is not used yet.</p>'+
  Object.entries(palettes).map(([key,choices])=>
   '<fieldset class="ledger-theme-group"><legend>'+themeNames[key]+'</legend>'+
   '<div class="ledger-theme-swatches">'+choicesFor(key,choices).map(choice=>
    '<label class="ledger-theme-choice"><input type="radio" name="ledger-theme-'+key+
     '" data-ledger-theme-color="'+key+'" value="'+choice.hex+'"'+
     (theme[key]===choice.hex?' checked':'')+(themeColorBusy?' disabled':'')+'>'+
     '<span class="ledger-theme-dot" style="--ledger-swatch:'+choice.hex+'"></span>'+
     '<span class="ledger-theme-name">'+escapeHTML(choice.name)+'</span></label>').join('')+
    '</div></fieldset>').join('')+
  '<p class="ledger-theme-feedback" role="status" aria-live="polite" data-ledger-theme-status>'+
   escapeHTML(themeColorNotice)+'</p></section>';
 const nicknames=state().predictions?.accountNicknames||{};
 const accountNames='<section class="panel ledger-account-names" aria-label="Account names">'+
  '<div class="section-title"><h2>Account names</h2></div>'+
  '<p class="lead">Give each bank or credit card a familiar name. These names appear across Ledger and are saved privately for your household. Bank records and account connections do not change.</p>'+
  activeAccounts(s).map(a=>{
   const original=s.accounts.find(raw=>String(raw.id)===String(a.id))||a;
   const nickname=typeof nicknames[a.id]==='string'?nicknames[a.id]:'';
   return '<form class="ledger-account-name-row" data-account-nickname="'+escapeHTML(a.id)+'">'+
    '<div class="ledger-account-name-identity"><strong>'+escapeHTML(a.name)+'</strong>'+
    '<small>Bank label: '+escapeHTML(original.name||'Account')+'</small></div>'+
    '<label class="minimal-control-label"><span class="visually-hidden">Name for '+escapeHTML(original.name||'Account')+'</span>'+
    '<input name="nickname" type="text" maxlength="48" autocomplete="off" value="'+escapeHTML(nickname)+
    '" placeholder="Enter a name" aria-label="Name for '+escapeHTML(original.name||'Account')+'"'+
    (accountNicknameBusy?' disabled':'')+'></label>'+
    '<button type="submit" class="btn primary"'+(accountNicknameBusy?' disabled':'')+'>Save</button>'+
    (nickname?'<button type="button" class="btn" data-clear-account-nickname="'+escapeHTML(a.id)+'"'+
     (accountNicknameBusy?' disabled':'')+'>Reset</button>':'')+
    '</form>';
  }).join('')+
  (accountNicknameNotice?'<p class="ledger-account-name-message" role="status">'+escapeHTML(accountNicknameNotice)+'</p>':'')+
  '</section>';
 const rules=Object.entries(state().learning?.categoryRules||{});
 const categoryLearning=rules.length?
  '<details class="panel mini-panel planner-settings" data-settings-learned-rules>'+
   '<summary>Learned categories</summary>'+
   '<p>Forgetting a rule keeps existing transaction categories.</p>'+
   rules.map(([key,rule])=>'<div class="future-skip-line">'+
    '<strong>'+escapeHTML(rule.merchant||'Merchant')+'</strong> · '+
    escapeHTML(rule.category||'Category')+' · '+
    escapeHTML(rule.mode==='auto'?'Automatic when safe':'Review first')+
    ' <button type="button" class="btn" data-forget-category-rule="'+escapeHTML(key)+
    '">Forget rule</button></div>').join('')+'</details>':'';
 return '<div class="planner-page settings-page"><div class="page-heading"><div>'+
  '<h2>Settings</h2></div></div>'+monthlyIncomeSettings+themeSettings+accountNames+
  '<section class="panel ledger-opening-page-settings">'+
   '<label for="ledger-opening-page">Default opening page</label>'+
   '<select id="ledger-opening-page" aria-label="Default opening page">'+
    OPENING_PAGES.map(([id,name])=>'<option value="'+id+'"'+
     (preferredOpeningPage()===id?' selected':'')+'>'+escapeHTML(name)+'</option>').join('')+
   '</select><small>Saved on this device. Used next time Ledger opens.</small></section>'+
  '<section class="panel"><div class="section-title"><h2>Balance safety</h2></div>'+
   '<form data-warning-form><label class="cash-cushion-label">Warn below ($)'+
    '<input type="number" name="warnBelow" min="0" step="1" max="999999999" value="'+
    escapeHTML(warningThreshold(state().predictions))+'" required></label>'+
    '<button class="btn primary" type="submit">Save</button></form></section>'+
  '<section class="panel" aria-label="Missing expected transactions"><div class="section-title"><h2>Missing expected transactions</h2></div>'+
   '<form data-overdue-cutoff-form><label class="cash-cushion-label">Automatically skip after (calendar days)'+
    '<input type="number" name="overdueSkipDays" min="1" max="60" step="1" value="'+
    window.HouseholdFutureLedger.overdueSkipDays(state().predictions)+'" required></label>'+
    '<button type="submit" class="btn primary">Save</button></form>'+
   '<p class="audit-footnote">Changes apply to current and future unpaid estimates. Increasing the limit may restore previously skipped estimates. Linked card payments are excluded.</p></section>'+
  (live()?'<section class="panel" aria-label="Amazon purchases">'+
    '<div class="section-title"><h2>Amazon purchases</h2></div>'+
    '<p>Automatically match Amazon orders without keeping a computer on. '+
    'Set up TinyFish once; a manual order-history import is still available.</p>'+
    '<a class="btn primary" href="/amazon-import">Set up Amazon updates</a></section>':'')+
   autopayPanel(s,bundle)+connectionPanel(s,bundle)+
  '<details class="panel ledger-advanced-settings"><summary>Advanced settings and diagnostics</summary>'+
  (state().predictions?.recurringForecastMode!=='approved-only'&&
   Object.keys(state().predictions?.futureRecurrenceExclusions||{}).length?
  '<section class="panel mini-panel" aria-label="Automatic prediction exclusions">'+
   '<div class="section-title"><h2>Auto-predict: Off</h2><span class="status-tag">'+
    Object.keys(state().predictions?.futureRecurrenceExclusions||{}).length+' EXCLUDED</span></div>'+
   '<p>These are previous inferred-estimate exclusions. Restore one here if needed before completing the prediction-only migration. Posted bank activity is unchanged.</p>'+
   Object.entries(state().predictions?.futureRecurrenceExclusions||{}).map(([key,item])=>
    '<div class="future-skip-line"><strong>'+escapeHTML(item.merchant)+'</strong> · '+
     escapeHTML(activeAccounts(s).find(a=>String(a.id)===String(item.accountId))?.name||item.accountId)+
     ' · '+escapeHTML(item.type)+(item.seriesKey?' · inferred series only':
      item.manualRuleId?' · one saved prediction':item.phaseDate?' · one payday phase':'')+
     ' <button type="button" class="btn" data-restore-recurrence="'+escapeHTML(key)+
     '">Restore legacy estimate</button></div>').join('')+
   '</section>':'')+
  auditPanel(chosen)+
   '<section class="panel mini-panel" aria-label="This device interaction timings">'+
   '<strong>Device performance (this tab only)</strong>'+
   '<p>Measures prepared page and report interactions after paint on this device. No measurements or financial data leave the browser. Results reset on reload; initial sign-in and cold page rebuilding are excluded.</p>'+
   '<p data-device-perf>'+escapeHTML(deviceTimingText())+'</p>'+
   '<button type="button" class="btn" data-device-perf-refresh>Update measurements</button>'+
   '</section></details>'+categoryLearning+
   (available()?'<section class="panel" aria-label="Private recovery backup"><div class="section-title"><h2>Recovery backup</h2></div>'+
    '<p>Keep an encrypted copy of your bank history and saved planning settings outside Render.</p>'+
    '<a class="btn" href="/bank-connect#backup">Download encrypted backup</a></section>':'')+
   (available()?'<section class="panel" aria-label="Share Ledger"><div class="section-title"><h2>Share Ledger</h2></div>'+
    '<p>Use this same private website on both phones to see the same household data. Send the link privately; the password must be shared separately.</p>'+
    '<button type="button" class="btn" data-share-ledger>Share website link</button>'+
    '<p>To make it an iPhone app: open the link in Safari, tap Share, then Add to Home Screen. An internet connection is required.</p></section>':'')+
   (available()?'<section class="panel" aria-label="Private sign-in"><div class="section-title"><h2>Sign-in</h2></div>'+
    '<p>This device stays signed in for up to 90 days. Signing out only ends this device’s session.</p>'+
    '<button type="button" class="btn" data-ledger-signout>Sign out</button></section>':'')+'</div>';
}
// Prepared views live only in this tab's memory. Never put real account data,
// markup or forecasts into localStorage, Cache Storage or a service worker.
const preparedViews=new Map();
const preparedHistoryViews=new Map();
const spendingDestinations=['categories','merchants','sizes','summary'];
const preparedDestinations=['summary','history','schedules','activity','reviews','settings'];
// Prepared financial pages stay in this browser tab's memory only. No stored HTML,
// service worker, localStorage data snapshots or additional server requests.
let preparedEpoch=0,preparedContext=null,preparedNotice=null,preparedReady=false;
let initialPreparationComplete=false,warmingEpoch=-1;
window.HouseholdPreparedViewStatus=()=>[
 ...preparedViews.keys()].filter(name=>Boolean(preparedViews.get(name)?.element))
 .concat(preparedReady&&preparedDestinations.includes(activeTab)&&
  $('planner-main')?.firstElementChild?.classList?.contains('planner-page')?[activeTab]:[]);
window.HouseholdPreparedViewGeneration=()=>preparedEpoch;
window.HouseholdPreparedSpendingStatus=()=>[
 ...preparedHistoryViews.keys()].filter(name=>Boolean(preparedHistoryViews.get(name)?.element))
 .concat(preparedReady&&activeTab==='history'&&spendingDestinations.includes(historyView)?[historyView]:[]);
window.HouseholdAllViewsReady=()=>preparedReady;
function preparationProgress(count){
 // Keep the first-load curtain visible until every destination and Spending
 // pane has been built. After startup, edits keep the current page usable
 // while a fresh set is prepared in small, yielding batches.
 if(initialPreparationComplete)return;
 const loading=$('planner-loading');
 if(loading){loading.hidden=false;if(loading.style)loading.style.display=''}
 const progress=$('planner-loading-progress');
 if(progress)progress.textContent='Preparing '+count+' of '+
  (preparedDestinations.length+spendingDestinations.length-1)+' pages…';
}
function finishPreparation(epoch){
 if(epoch!==preparedEpoch)return;
 preparedReady=true;
 initialPreparationComplete=true;
 const loading=$('planner-loading');
 if(loading){loading.hidden=true;if(loading.style)loading.style.display='none'}
 const shell=document.querySelector('main.shell');
 if(shell){shell.inert=false;shell.removeAttribute('aria-busy')}
}
function invalidatePreparedViews(){
 historyDataCache=null;
 preparedEpoch++;warmingEpoch=-1;preparedViews.clear();preparedHistoryViews.clear();
 preparedContext=null;preparedNotice=null;
 // After an edit, keep navigation responsive even while the next generation
 // warms. Never put the full-screen startup curtain back over the editor.
 preparedReady=initialPreparationComplete;
 preparationProgress(0);
}
function pageMarkup(bundle,s,selectedSource,derived,fresh,reviewData){
 return activeTab==='settings'?settingsPage(bundle,s,selectedSource):
  (activeTab==='history'||activeTab==='activity')?historyPage(bundle,s):
  activeTab==='recap'?financialRecapPage(bundle,s):
  activeTab==='schedules'?schedulesPage(bundle,s):
  activeTab==='reviews'?reviewsPage(bundle,s,reviewData||reviewQueue(bundle,s)):
   (activeTab==='overview'?overviewPage:(window.HouseholdPlannerSummary?.render?summaryPage:overviewPage))(bundle,s,selectedSource,derived,fresh);
}
// After initial startup, run offscreen rebuilds only in idle opportunities.
// Building a long Activity list is synchronous, so a chain of zero-delay
// timers could otherwise compete with the next tap after category edits.
function queuePreparationStep(next){
 if(initialPreparationComplete){
  if(typeof window.requestIdleCallback==='function'){
   window.requestIdleCallback(next,{timeout:400});
  }else setTimeout(next,50);
 }else setTimeout(next,0);
}
// Prepare every top-level page and every Spending subsection behind the
// opening curtain. Each step yields to the browser so the spinner and
// progress update can paint; no bank requests or forecast computations are
// repeated. Later data edits invalidate the generation and refresh it.
function warmPreparedViews(context){
 // Lightweight VM accounting tests have no real DOM or animation loop. Keep
 // their synchronous navigation contract without asking mocks to parse HTML.
 if(!$('planner-main')?.firstElementChild){finishPreparation(preparedEpoch);return}
 if(warmingEpoch===preparedEpoch)return;
 const epoch=preparedEpoch;
 warmingEpoch=epoch;
 const jobs=[
  ...preparedDestinations.filter(view=>view!==activeTab).map(view=>({view})),
  ...spendingDestinations.filter(pane=>pane!=='categories').map(pane=>({view:'history',pane}))
 ];
 const total=jobs.length+1;
 let completed=1;
 preparationProgress(completed);
 const next=()=>{
  if(epoch!==preparedEpoch)return;
  const job=jobs.shift();
  if(!job){finishPreparation(epoch);return}
  const previousTab=activeTab,previousHistory=historyView,
   previousPickerOpen=historyMonthPickerOpen,
   previousFutureExtent=historyMonthFutureExtent,
   previousMonths=historySelectedMonths?new Set(historySelectedMonths):null,
   previousSelection=[...historySelected];
  try{
   // Offscreen previews are closed by default. Do not inherit a visible
   // Summary/Budget popup or its twelve-month extension into Activity,
   // Merchants and Purchase sizes.
   historyMonthPickerOpen=false;
   historyMonthFutureExtent=0;
   // The visible page is already rendered. Do not replace it or change the
   // calendar month, Spending filters, selected tab, or review count.
   if(!(job.view===activeTab&&(!job.pane||job.pane===historyView))){
    activeTab=job.view;
    if(job.view==='history')historyView=job.pane||'categories';
    const host=document.createElement('div');
    host.innerHTML=pageMarkup(context.bundle,context.s,context.selectedSource,
     context.derived,context.fresh,context.reviewData);
    const element=host.firstElementChild;
    if(!element||!element.classList.contains('planner-page'))
     throw Error('Prepared page missing its root: '+(job.pane||job.view));
    if(job.pane)preparedHistoryViews.set(job.pane,{element,epoch});
    else preparedViews.set(job.view,{element,epoch});
   }
  }catch(error){
   // A failed page is not misrepresented as cached. The navigation fallback
   // will render it from authoritative in-memory state when requested.
   console.error('Could not prepare '+(job.pane||job.view),error);
  }finally{
   // Summary's twelve-month picker is a presentation-only expansion. Do
   // not let an offscreen prepared Summary lengthen Activity/Budget pickers.
   activeTab=previousTab;historyView=previousHistory;
   historyMonthPickerOpen=previousPickerOpen;
   historyMonthFutureExtent=previousFutureExtent;
   if(previousMonths)historySelectedMonths=previousMonths;
   historySelected.clear();
   for(const key of previousSelection)historySelected.add(key);
  }
  completed++;
  preparationProgress(completed);
  queuePreparationStep(next);
 };
 queuePreparationStep(next);
}
function activatePreparedView(view,from,fromHistoryView){
 const entry=preparedViews.get(view),root=$('planner-main');
 if(!preparedReady||!entry?.element||entry.epoch!==preparedEpoch||!root?.replaceChildren||
    !preparedNotice||requestedReal()&&!live())return false;
 // Move detached DOM nodes rather than recomputing or cloning long transaction
 // lists on every navigation. A non-Budget Spending subsection is not its
 // landing view: preserve the already prepared Budget landing instead.
 if(from&&from!==view&&preparedDestinations.includes(from)&&
    !(from==='history'&&fromHistoryView!=='categories')&&root.firstElementChild&&
    !root.firstElementChild.classList.contains('navigation-loading')){
  preparedViews.set(from,{element:root.firstElementChild,epoch:preparedEpoch});
 }
 preparedViews.delete(view);
 root.replaceChildren(entry.element);
 document.querySelectorAll('[data-view]').forEach(button=>{
  const current=navigationSelected(button,view);
  button.classList.toggle('active',current);
  if(current)button.setAttribute('aria-current','page');
  else button.removeAttribute('aria-current');
 });
 $('audit-launch').hidden=view!=='settings';
 const n=preparedNotice;
 $('planner-notice').innerHTML=n.bankWarning||
  (n.informational||view==='summary'&&!n.error&&!n.latestError?'':n.note);
 for(const form of root.querySelectorAll('form:has([data-history-link])')){
  if(form.hasAttribute('data-history-recurring-form')&&recurringDraft?.examples)
   form.dataset.linkedExampleIds=JSON.stringify(recurringDraft.examples);
  updateHistoryLinks(form);
 }
 for(const form of root.querySelectorAll('[data-card-rule]'))configureCardFields(form);
 if(view==='schedules'){
  applyScheduleSearch(root);
  switchExistingPane('data-bills-tab','data-bills-pane',billsPane);
 }
 if(view==='history'){
  // Budget is now visible, not a detached Spending subpage.
  preparedHistoryViews.delete('categories');
 }
 if(view==='history'||view==='activity')updateHistorySelectionSummary();
 return true;
}
// Spending's four presentation tabs change no bank data. Render only that
// current pane; keep all other main destinations ready for an instant tap.
function renderHistorySubview(previousView){
 const timingStart=window.performance?.now?.()??Date.now();
 const root=$('planner-main'),context=preparedContext;
 if(!preparedReady||!context||!root){render();return}
 const prior=root.firstElementChild;
 if(previousView&&spendingDestinations.includes(previousView)&&
    prior?.classList.contains('history-page')){
  preparedHistoryViews.set(previousView,{element:prior,epoch:preparedEpoch});
  if(previousView==='categories')
   preparedViews.set('history',{element:prior,epoch:preparedEpoch});
 }
 const cached=preparedHistoryViews.get(historyView);
 if(cached?.epoch===preparedEpoch&&cached.element){
  root.replaceChildren(cached.element);
  preparedHistoryViews.delete(historyView);
 }else{
  root.innerHTML=pageMarkup(context.bundle,context.s,context.selectedSource,
   context.derived,context.fresh,context.reviewData);
 }
 if(historyView==='categories')preparedViews.delete('history');
 updateHistorySelectionSummary();
 recordDeviceTiming('spendingFilter',timingStart);
}
// Bills and Review selectors do not edit financial inputs. Refresh only their
// view; keep the prepared Home and Spending DOM and canonical ledger intact.
function renderScheduleFilters(){
 if(!preparedContext||!preparedReady){render({navigationOnly:true});return}
 const c=preparedContext,root=$('planner-main');
 preparedViews.delete('schedules');
 root.innerHTML=schedulesPage(c.bundle,c.s);
 applyScheduleSearch(root);
 switchExistingPane('data-bills-tab','data-bills-pane',billsPane);
}
function renderReviewFilters(){
 if(!preparedContext||!preparedReady){render({navigationOnly:true});return}
 const c=preparedContext;
 preparedViews.delete('reviews');
 $('planner-main').innerHTML=reviewsPage(c.bundle,c.s,c.reviewData||reviewQueue(c.bundle,c.s));
 switchExistingPane('data-review-tab','data-review-pane',reviewPane);
}
// Invalidate only report views affected by a presentation filter. Month
// and account filters are shared by all Spending/Activity panes, whereas
// Activity search/sort and Budget display preferences are local.
function renderHistoryFilters(scope='shared'){
 const timingStart=window.performance?.now?.()??Date.now();
 if(!preparedContext||!preparedReady){render({navigationOnly:true});return}
 if(scope==='shared'){
  preparedViews.delete('history');preparedViews.delete('activity');
  preparedHistoryViews.clear();
 }else if(scope==='activity')preparedViews.delete('activity');
 else if(scope==='budget'||scope==='budget-summary'){
  preparedViews.delete('history');preparedHistoryViews.delete('categories');
  if(scope==='budget-summary')preparedHistoryViews.delete('summary');
 }else if(scope==='current'){
  if(activeTab==='activity')preparedViews.delete('activity');
  else if(activeTab==='history'){
   if(historyView==='categories')preparedViews.delete('history');
   preparedHistoryViews.delete(historyView);
  }
 }else throw Error('Unknown report refresh scope');
 const c=preparedContext;
 $('planner-main').innerHTML=pageMarkup(c.bundle,c.s,c.selectedSource,c.derived,c.fresh,c.reviewData);
 updateHistorySelectionSummary();
 workStats.filterRefreshes++;
 recordDeviceTiming(activeTab==='activity'?'activityFilter':'spendingFilter',timingStart);
}
function switchExistingPane(buttonAttr,paneAttr,newValue){
 const root=$('planner-main');
 for(const button of root?.querySelectorAll('['+buttonAttr+']')||[]){
  const current=button.getAttribute(buttonAttr)===newValue;
  button.classList.toggle('active',current);
  button.setAttribute('aria-pressed',String(current));
 }
 for(const pane of root?.querySelectorAll('['+paneAttr+']')||[])
  pane.hidden=newValue!=='all'&&pane.getAttribute(paneAttr)!==newValue;
}
function render({navigationOnly=false}={}){
 applyThemeColors();
 // Any full render, even an uncached navigation, gets a fresh coherent set.
 // Prepared-page activations bypass render() altogether.
 if(!navigationOnly)invalidatePreparedViews();
 const root=$('planner-main'),mode=$('ledger-mode-switch'),busy=requestedReal()&&!live(),
  sourceLoading=requestedReal()&&Boolean(window.HouseholdLiveSource?.loading);
 if(!root)return;
 const s=busy?{asOf:dateToday(),accounts:[]}:snapshot();
 mode.value=requestedReal()?'real':'demo';
 $('source-type').textContent=sourceTag();
 $('refresh-bank').hidden=!live();
 $('audit-launch').hidden=busy||!activeAccounts(s).length||activeTab!=='settings';
 document.querySelectorAll('[data-view]').forEach(button=>{
  const active=navigationSelected(button,activeTab);
  button.classList.toggle('active',active);
  if(active)button.setAttribute('aria-current','page');else button.removeAttribute('aria-current');
 });
 $('bank-connect').hidden=!available();
 if(sourceLoading){
  root.innerHTML='<section class="panel">Loading your private bank connection…</section>';
  const progress=$('planner-loading-progress');
  if(progress)progress.textContent='Loading your bank information…';
  return;
 }
 if(busy){updateReviewTabCount(null);
  $('planner-notice').innerHTML='<div class="notice'+(window.HouseholdLiveSource?.error?' danger':'')+'"><div><strong>Real bank information is not available yet.</strong> '+
  escapeHTML(window.HouseholdLiveSource?.error||'Loading your private bank connection…')+
  ' You can manage connections without switching to fictional balances.</div><a class="btn" href="/bank-connect">Bank connections</a></div>';
  root.innerHTML='<section class="panel"><div class="empty-visual">No bank balance forecast is being displayed until the Real connection is verified.</div></section>';finishPreparation(preparedEpoch);return}
 let bundle=null,error=null;
 try{bundle=forecastFor(s)}catch(e){error=String(e.message||e)}
 // Actual bank history must remain usable even if the separate future
 // balance projection cannot be calculated or needs a repaired account.
 if(!bundle&&['history','activity','reviews','recap'].includes(activeTab)){
  try{
   const rows=model.records(state()),accounts=activeAccounts(s),asOf=s.asOf||dateToday();
   const candidates=window.HouseholdFutureLedger.analyze(
    rows,accounts,asOf,state().predictions||{},90);
   bundle={rows,historyCandidates:candidates.review,
    routines:{review:[]},missingMortgages:[],
    automaticRecurrence:{review:[]},duplicateConflicts:candidates.conflicts};
  }catch(_error){/* The visible forecast error remains available above. */}
 }
 if(!bundle&&error)bundle={forecastError:error};
 const projection=bundle?.projection||null,selectedSource=selected(s);
 lastSuggestions=bundle?.routines?.review||[];
 lastMissingMortgages=bundle?.missingMortgages||[];
 lastHistoryRows=bundle?.rows||[];
 lastReviewCandidates=bundle?.historyCandidates||[];
 if(selectedSource)selectedAccount=selectedSource.id;
 // Derive the navigation count on every page, using the same unresolved
 // recommendations and legacy decisions shown inside Review.
 const reuseReview=navigationOnly&&bundle===lastReviewBundle&&lastReviewQueue;
 const reviewData=selectedSource&&Array.isArray(bundle?.rows)?
  (reuseReview?lastReviewQueue:reviewQueue(bundle,s)):null;
 lastReviewQueue=reviewData;lastReviewBundle=bundle;
 updateReviewTabCount(reviewData);
 const derived=projection?.accounts.find(x=>x.id===String(selectedAccount));
 const statuses=projection?.diagnostics||{};
 const missingCards=activeAccounts(s).filter(a=>accountType(a)==='credit'&&
  !window.HouseholdPaymentObligations.ready(state().predictions?.paymentRules?.[a.id],a,activeAccounts(s)));
 // Notices identify their resolution destination, rather than hiding a
 // non-actionable string behind a generic red banner. A card mismatch keeps
 // the precise private card and billing-cycle identity from the engine.
 const paymentWarnings=bundle?.payments?.warnings||[];
 const warningActions=bundle?.payments?.warningActions||[];
 const creditCards=activeAccounts(s).filter(a=>accountType(a)==='credit');
 const cardNotice=message=>{
  const matched=warningActions.find(w=>w.message===message&&
   w.kind==='card-payment-difference'&&
   creditCards.some(a=>String(a.id)===String(w.cardId)));
  if(matched){
   const saved=state().predictions?.cardPaymentReviewAcks?.[
    String(matched.cardId)+'|'+String(matched.periodEnd)];
   if(saved===matched.signature)return null;
   const namedCard=creditCards.find(a=>String(a.id)===String(matched.cardId));
   const original=s.accounts?.find(a=>String(a.id)===String(matched.cardId))?.name;
   const shown=original&&message.startsWith(original+':')?
    namedCard.name+message.slice(original.length):message;
   return {text:shown,action:'card-statement',
    cardId:String(matched.cardId),periodEnd:String(matched.periodEnd)};
  }
  const card=creditCards.find(a=>message.startsWith(String(s.accounts?.find(raw=>String(raw.id)===String(a.id))?.name||a.name)+':'));
  const sourceName=card&&s.accounts?.find(raw=>String(raw.id)===String(card.id))?.name;
  return {text:sourceName&&message.startsWith(sourceName+':')?
   card.name+message.slice(sourceName.length):message,action:card?'settings-card':'reviews-payments',
   cardId:card?String(card.id):''};
 };
 const caution=[
  ...(missingCards.length?[{text:'Credit-card payment prediction not set for '+
    missingCards.map(a=>a.name).join(', ')+'. Future checking withdrawals may be incomplete.',
   action:'settings-card'}]:[]),
  ...paymentWarnings.map(cardNotice).filter(Boolean).slice(0,3),
  ...(bundle?.recurrenceMigration&&!bundle.recurrenceMigration.approvedOnly&&
   bundle.recurrenceMigration.legacySeries.length?
   [{text:bundle.recurrenceMigration.legacySeries.length+
    ' unsaved automatic repeating estimate stream(s) still affect future balances. See the highlighted payments at the top of Review.',
    action:'reviews-suggestions'}]:[]),
  ...((bundle?.missingMortgages||[]).slice(0,2).map(m=>({
   text:'An actual '+cash(m.amount)+' mortgage payment from '+m.account+
   ' is not in the forecast. Review its proposed recurring prediction below.',
   action:'reviews-payments'}))),
  ...((bundle?.routines?.warnings||[]).slice(0,2).map(w=>({
   text:'Possible mortgage withdrawal not included: '+w.merchant+' ('+w.reason+
   '). Confirm its recurrence before relying on the projected balance.',
   action:'reviews-payments'}))),
  ...((bundle?.postedMatchReview||[]).length?[{
   text:'Some posted payments may cover one of several confirmed predictions. Choose the matching prediction in Review before relying on the projected balance.',
   action:'reviews-payments'}]:[]),
  ...((bundle?.forecast?.suppressedDuplicates||[]).length?[{
   text:'Older overlapping one-time forecasts were excluded to avoid duplicate payments.',
   action:'transactions'}]:[]),
  ...((statuses.unassigned||[]).length?[{
   text:'Some expected payments lack a confirmed account, so those are not included in the balance.',
   action:'reviews-categories'}]:[]),
  ...((statuses.unmatchedTransfers||[]).length?[{
   text:'Some predicted transfers do not have a verified counterpart; review before relying on cash coverage.',
   action:'reviews-payments'}]:[])
 ];
 let note='';
 if(error)note='<div class="notice danger"><strong>Forecast calculation unavailable.</strong> '+escapeHTML(error)+
  '. Your bank balances have not been changed.</div>';
 else if(latestError)note='<div class="notice danger">'+escapeHTML(latestError)+'</div>';
 else if(caution.length)note='<div class="notice danger forecast-review-notice">'+
  '<details class="ledger-warning-disclosure" data-forecast-warning>'+
  '<summary class="ledger-warning-summary"><strong>Forecast needs review</strong>'+
  '<span class="ledger-warning-count">'+caution.length+' item'+(caution.length===1?'':'s')+'</span>'+
  '<span class="ledger-warning-expand" aria-hidden="true">Details</span></summary>'+
  '<div class="forecast-review-items" aria-label="Forecast warnings">'+
  caution.map(item=>'<button type="button" class="forecast-review-link" '+
   'data-forecast-review="'+escapeHTML(item.action)+'"'+
   (item.cardId?' data-forecast-card-id="'+escapeHTML(item.cardId)+'"':'')+
   (item.periodEnd?' data-forecast-period="'+escapeHTML(item.periodEnd)+'"':'')+
   '><span>'+escapeHTML(item.text)+'</span>'+
   '<span class="forecast-review-chevron" aria-hidden="true">›</span></button>').join('')+
  '</div></details></div>';
 else note='<div class="notice"><div><strong>'+(live()?'Read-only bank feed':'Fictional planning preview')+'.</strong> '+
  (live()?'Balances are bank-reported; future movements are estimates.':'These balances and transactions are samples, not your actual household.')+
  '</div><span class="secondary">'+escapeHTML(s.asOf||dateToday())+'</span></div>';
 const informational=!error&&!latestError&&!caution.length;
 // Bank-auth errors take priority over prediction warnings and remain visible
 // on Calendar, Repeating and Bank activity until a successful bank refresh.
 const bankWarning=window.HouseholdLiveSource?.warningBanner?.()||'';
 $('planner-notice').innerHTML=bankWarning||
  (informational||activeTab==='summary'&&!error&&!latestError?'':note);
 const finePrint=$('planner-fine-print');
 if(finePrint){
  finePrint.hidden=!informational;
  finePrint.textContent=informational?
   (live()?'Bank balances are reported by your bank. Future transactions and balances are estimates.':
    'Demo uses fictional accounts and transactions, not your actual household.')+
   ' · As of '+(s.asOf||dateToday()):'';
 }
 if(!selectedSource){root.innerHTML='<section class="panel"><h2>No connected accounts</h2><p>Add a bank account to start planning.</p>'+
  (available()?'<a class="btn primary" href="/bank-connect">Connect a bank</a>':'')+'</section>';finishPreparation(preparedEpoch);return}
 const fresh=derived&&freshness(derived);
 const cashProjection=(derived?.series||[]).filter(x=>x.date<=shiftDay(s.asOf,horizon));
 let important=(derived?.events||[]).filter(e=>['expense','transfer_out'].includes(e.kind));
 const income=(derived?.events||[]).filter(e=>['income','transfer_in'].includes(e.kind));
 root.innerHTML=pageMarkup(bundle,s,selectedSource,derived,fresh,reviewData);
 for(const form of (typeof root.querySelectorAll==='function'?
  root.querySelectorAll('form:has([data-history-link])'):[])){
  if(form.hasAttribute('data-history-recurring-form')&&recurringDraft?.examples){
   form.dataset.linkedExampleIds=JSON.stringify(recurringDraft.examples);
  }
  updateHistoryLinks(form);
 }
 for(const form of (typeof root.querySelectorAll==='function'?
  root.querySelectorAll('[data-card-rule]'):[]))configureCardFields(form);
 drawTransactionDetail(bundle,s);
 if(activeTab==='schedules')applyScheduleSearch(root);
 if(activeTab==='history'||activeTab==='activity')updateHistorySelectionSummary();
 preparedNotice={bankWarning,note,informational,error,latestError};
 if(bundle?.projection&&selectedSource&&!transactionDetail){
  preparedContext={bundle,s,selectedSource,derived,fresh,reviewData};
  warmPreparedViews(preparedContext);
 }else finishPreparation(preparedEpoch);
}
document.addEventListener('submit',async e=>{
 const form=e.target.closest?.('[data-transaction-note-form]');
 if(!form)return;
 e.preventDefault();
 const key=form.dataset.transactionNoteForm,field=form.querySelector('[name=note]'),
  button=form.querySelector('[type=submit]'),status=form.querySelector('[data-note-status]');
 if(!key||!field)return;
 button.disabled=true;
 if(status)status.textContent='Saving…';
 try{
  const note=await saveTransactionNote(key,field.value);
  // Update the active row AND prebuilt inactive pages in place. Notes change
  // no banking arithmetic, so rebuilding the prepared views would be wasteful.
  const noteRoots=[document,...[...preparedViews.values(),...preparedHistoryViews.values()]
   .map(entry=>entry?.element).filter(Boolean)];
  for(const root of noteRoots){
   root.querySelectorAll('[data-note-title-key]').forEach(line=>{
    if(line.dataset.noteTitleKey!==key)return;
    let subtitle=line.querySelector('[data-note-subtitle]');
    if(!note){subtitle?.remove();return;}
    if(!subtitle){
     subtitle=document.createElement('span');
     subtitle.className='transaction-note-subtitle';
     subtitle.dataset.noteSubtitle=key;
     line.appendChild(subtitle);
    }
    subtitle.textContent=note;
    subtitle.title=note;
   });
   root.querySelectorAll('[data-edit-transaction-note]').forEach(trigger=>{
    if(trigger.dataset.editTransactionNote===key)
     trigger.setAttribute('aria-label',(note?'Edit':'Add')+' note for '+(trigger.dataset.noteName||'transaction'));
   });
   // Full Budget is a separately prepared Spending pane. Update the same
   // bank-keyed preview in every mounted/cached pane after the saved Note
   // returns, without recalculating source spending or losing expanded rows.
   root.querySelectorAll('[data-budget-note-key]').forEach(preview=>{
    if(preview.dataset.budgetNoteKey!==key)return;
    const displayed=presentation.notePreview(note);
    preview.textContent=displayed?'· '+displayed:'';
    preview.title=displayed;
   });
  }
  // Close only after the private preference save is confirmed. On failure,
  // keep the editor open and its unsaved text available for another attempt.
  dismissTransaction();
 }catch(err){
  button.disabled=false;
  if(status){status.textContent='Not saved: '+String(err.message||err);status.setAttribute('role','alert')}
 }
});
document.addEventListener('click',async e=>{
 const button=e.target.closest?.('[data-ledger-signout]');
 if(!button)return;
 button.disabled=true;
 try{
  const response=await fetch('/auth/logout',{method:'POST',credentials:'same-origin',
   cache:'no-store',headers:{'X-Pilot-Action':'1'}});
  if(!response.ok)throw Error('Sign out could not be confirmed');
  window.location.replace('/login');
 }catch(error){
  button.disabled=false;
  setNotice('Could not sign out. Check your connection and try again.');
 }
});
document.addEventListener('click',async e=>{
 if(!e.target.closest?.('[data-share-ledger]'))return;
 const url=window.location.origin+'/';
 try{
  if(navigator.share)await navigator.share({title:'Household Ledger',url});
  else if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(url);setNotice('Private Ledger link copied. Share the password separately.');}
  else window.prompt('Copy the private Ledger link',url);
 }catch(error){if(error?.name!=='AbortError')setNotice('Could not share automatically. Copy the Ledger URL from Safari instead.');}
});
document.addEventListener('click',async e=>{
 const trigger=e.target.closest?.('[data-edit-transaction-note]');
 if(!trigger)return;
 transactionDetail={kind:'note',key:trigger.dataset.editTransactionNote,
  name:trigger.dataset.noteName||'Transaction',date:trigger.dataset.noteDate||''};
 detailReturnFocus=trigger;
 // Notes are annotations. Prefer the already materialized financial bundle;
 // only fall back to a fresh build after a bank/date refresh or cold startup.
 const snap=snapshot(),prepared=preparedContext;
 const bundle=preparedReady&&prepared?.bundle&&prepared.s?.asOf===snap.asOf?
  prepared.bundle:forecastFor(snap);
 drawTransactionDetail(bundle,snap);
 document.querySelector('.transaction-detail [name=note]')?.focus();
});
document.addEventListener('click',e=>{
 const bank=e.target.closest?.('[data-review-bank-id]');
 if(bank){openReviewCategoryTransaction(bank);return}
 const plan=e.target.closest?.('[data-review-plan-kind]');
 if(plan){openReviewCategoryPlan(plan);return}
});
document.addEventListener('click',async e=>{
 const monthToggle=e.target.closest?.('[data-history-month-toggle]');
 if(monthToggle){
  historyMonthPickerOpen=!historyMonthPickerOpen;
  monthToggle.setAttribute('aria-expanded',String(historyMonthPickerOpen));
  const menu=document.querySelector('[data-history-month-menu]');
  if(menu){
   menu.hidden=!historyMonthPickerOpen;
   // A chronological Budget list may start years back. Open near its selection
   // without scrolling the page or changing the report.
   if(historyMonthPickerOpen&&!menu.querySelector('.history-month-actions')){
    const list=menu.querySelector('[data-history-month-list]'),
     selected=list?.querySelector('[data-history-month-option]:checked')?.closest('label');
    if(list&&selected)list.scrollTop+=selected.getBoundingClientRect().top-list.getBoundingClientRect().top-
     (list.clientHeight-selected.offsetHeight)/2;
   }
  }
  return;
 }
 const monthShortcut=e.target.closest?.('[data-history-month-current],[data-history-month-all]');
 if(monthShortcut){
  if(monthShortcut.hasAttribute('data-history-month-current'))
   historySelectedMonths=new Set([snapshot().asOf.slice(0,7)]);
  else historySelectedMonths=new Set([...document.querySelectorAll('[data-history-month-option]')]
   .map(input=>input.value));
  historyLimit=90;renderHistoryFilters();
  document.querySelector(monthShortcut.hasAttribute('data-history-month-current')?
   '[data-history-month-current]':'[data-history-month-all]')?.focus({preventScroll:true});
  return;
 }
 if(historyMonthPickerOpen&&!e.target.closest?.('[data-history-month-picker]')){
  historyMonthPickerOpen=false;
  const menu=document.querySelector('[data-history-month-menu]');
  if(menu)menu.hidden=true;
  document.querySelector('[data-history-month-toggle]')?.setAttribute('aria-expanded','false');
 }
 const forgetCategory=e.target.closest?.('[data-forget-category-rule]');
 if(forgetCategory){
  const key=forgetCategory.dataset.forgetCategoryRule,current=state(),
   previous=JSON.stringify(current.learning||{});
  forgetCategory.disabled=true;
  try{
   if(!model.removeCategoryRule(current,key))throw Error('Rule no longer exists');
   const result=live()?
    await window.HouseholdLiveSource.forgetCategoryRule(key):savePlanning();
   if(live()&&(!result||result.saved!==true))throw Error('Rule removal was not saved');
   render();
  }catch(error){
   current.learning=JSON.parse(previous);
   setNotice('Could not forget category rule: '+String(error.message||error));
  }
  return;
 }
 if(e.target.closest?.('[data-undo-forecast]')){
  e.preventDefault();await undoLastForecastChange();return;
 }
 const cardReviewToggle=e.target.closest?.('[data-card-payment-review-toggle]');
 if(cardReviewToggle){
  const cardId=cardReviewToggle.dataset.reviewCardId||'',
   periodEnd=cardReviewToggle.dataset.reviewPeriod||'',
   action=(forecastFor(snapshot())?.payments?.warningActions||[]).find(w=>
    w.kind==='card-payment-difference'&&String(w.cardId)===cardId&&
    w.periodEnd===periodEnd);
  if(!action){setNotice('This payment review has changed. Refresh the statement before acknowledging it.');return}
  const prefs=state().predictions??={},key=cardId+'|'+periodEnd,
   before={...(prefs.cardPaymentReviewAcks||{})},
   reviews=prefs.cardPaymentReviewAcks={...before};
  if(reviews[key]===action.signature)delete reviews[key];
  else reviews[key]=action.signature;
  cardReviewToggle.disabled=true;
  try{
   await reviewCatalogSave.catch(()=>{});
   const saved=await savePlanning();
   if(live()&&saved?.saved!==true)throw Error('The review acknowledgement was not saved');
   // An acknowledgement affects alerts only, not forecast arithmetic.
   // Reuse prepared calculation and existing navigation caches.
   render({navigationOnly:true});
  }catch(error){
   prefs.cardPaymentReviewAcks=before;
   setNotice('Could not save payment review: '+String(error.message||error));
  }
  return;
 }
 if(e.target.closest?.('[data-close-transaction-detail]')){dismissTransaction();return}
 const stopPlan=e.target.closest?.('[data-stop-plan]');
 if(stopPlan){
  const id=stopPlan.dataset.stopPlan,
   row=futureRows(forecastFor(snapshot()),snapshot()).find(r=>r.recurringRuleId===id);
  if(!row)return;
  if(planStopPending!==id){planStopPending=id;render();return}
  try{
   await commitForecastChange(()=>window.HouseholdPlannerTransactions.stopRecurrence(state(),row));
   planStopPending='';transactionDetail=null;scheduleMode='';scheduleTarget='';
   scheduleNotice='Stopped this repeating plan; actual bank history is unchanged.';
   if(detailOriginTab){activeTab=detailOriginTab;detailOriginTab=null}
   render();
  }catch(err){planStopPending='';scheduleNotice=String(err.message||err);render()}
  return;
 }
 const selectedPlanPayment=e.target.closest?.('[data-select-plan-payment]');
 if(selectedPlanPayment&&transactionDetail?.kind==='schedule'){
  const chosen=selectedPlanPayment.dataset.selectPlanPayment;
  transactionDetail.selectedKey=transactionDetail.selectedKey===chosen?'':chosen;
  transactionDetail.mode='edit';
  render();return;
 }
 if(e.target.closest?.('[data-cancel-inline-schedule]')){
  closeInlineTransaction();return;
 }
  const opening=e.target.closest?.('[data-open-transaction],[data-open-card-payment]');
 if(opening?.hasAttribute('data-open-card-payment')){
  const adjacent=opening.closest('[data-inline-row-wrapper]')?.querySelector('[data-open-transaction]');
  if(adjacent&&openInlineTransaction(adjacent))return;
 }
 if(opening?.hasAttribute('data-open-transaction')&&openInlineTransaction(opening))return;
 if(opening){
  if(opening.hasAttribute('data-open-transaction'))
   openPrediction(opening.dataset.openTransaction,opening);
  else{
   const row=futureRows(forecastFor(snapshot()),snapshot()).find(r=>
    r.kind==='movement'&&r.id===opening.dataset.openCardPayment);
   if(row)openPrediction(row.key,opening);
   else setNotice('This card payment has changed. Reopen its dated prediction.');
  }
  return;
 }
 // Payment-check alerts are independent of bank facts and saved predictions.
 // Ignore removes the alert only; Skip intentionally removes this one forecast occurrence.
 const overdueAction=e.target.closest?.('[data-edit-overdue],[data-ignore-overdue],'+
  '[data-unignore-overdue],[data-skip-overdue]');
 if(overdueAction){
  const key=overdueAction.dataset.editOverdue||overdueAction.dataset.ignoreOverdue||
   overdueAction.dataset.unignoreOverdue||overdueAction.dataset.skipOverdue,
   snap=snapshot(),item=forecastFor(snap)?.overduePayments?.find(x=>x.key===key);
  if(!item){reviewNotice='This payment changed or posted. Refresh Review.';render();return}
  if(overdueAction.hasAttribute('data-edit-overdue')){
   if(item.kind==='movement'){
    const row=futureRows(forecastFor(snap),snap).find(p=>p.kind==='movement'&&p.key===key);
    if(row)openPrediction(key,overdueAction);
    else{reviewNotice='This card payment changed. Refresh Things to check.';render()}
    return;
   }
   overdueEditKey=key;transactionDetail={kind:'overdue',key};render();
   document.querySelector('.transaction-detail [name=merchant]')?.focus();return;
  }
  if(overdueAction.hasAttribute('data-skip-overdue')&&
   !window.confirm('Skip this one unpaid payment? It will be REMOVED from projected withdrawals. Other recurring payments and bank records stay unchanged.'))return;
  overdueAction.disabled=true;
  try{
   if(overdueAction.hasAttribute('data-skip-overdue')){
    await commitForecastChange(()=>window.HouseholdPlannerTransactions.skip(state(),key,{
     label:item.merchant,date:item.expectedDate,accountId:item.accountId
    }));
    reviewNotice='Skipped just this predicted withdrawal. It is no longer reserved in the forecast; other repeating payments are unchanged.';
   }else{
    const ignore=overdueAction.hasAttribute('data-ignore-overdue');
    await commitForecastChange(()=>{
     state().predictions.overdueReviewDismissals??={};
     const dismissalKey=item.autoSkipped?key+'|auto-skipped':key;
     if(ignore)state().predictions.overdueReviewDismissals[dismissalKey]=item.expectedDate;
     else delete state().predictions.overdueReviewDismissals[dismissalKey];
    });
    reviewNotice=item.autoSkipped?(ignore?'Skipped-payment alert dismissed.':'Skipped-payment alert restored.'):
    (ignore?'Alert ignored. The unpaid withdrawal is still reserved in the forecast.':'Alert restored. The unpaid withdrawal remains in the forecast.');
   }
   overdueEditKey='';render();
  }catch(error){overdueAction.disabled=false;reviewNotice=String(error.message||error);render()}
  return;
 }
 const postedChoice=e.target.closest?.('[data-posted-match-bank][data-posted-match-rule]');
 if(postedChoice){
  const bankId=postedChoice.dataset.postedMatchBank,
   ruleId=postedChoice.dataset.postedMatchRule;
  try{
   const current=forecastFor(snapshot()),
    candidate=(current?.postedMatchReview||[]).find(item=>item.bankId===bankId&&
     item.candidates.some(c=>c.ruleId===ruleId));
   if(!candidate)throw Error('This bank payment has changed. Refresh Review.');
   await commitForecastChange(()=>window.HouseholdPlannerTransactions.linkPostedToSchedule(
    state(),bankId,ruleId,model.records(state()),activeAccounts(snapshot())));
   reviewNotice='Linked the posted payment to prediction #'+
    (scheduleListNumber(ruleId)||'?')+'. The forecast has been recalculated.';
   render();
  }catch(err){reviewNotice=String(err.message||err);render()}
  return;
 }
 const linkedSchedule=e.target.closest?.('[data-open-linked-schedule]');
 if(linkedSchedule){
  const id=linkedSchedule.dataset.openLinkedSchedule;
  if(!(state().predictions?.futureRecurringRules||[]).some(r=>r.id===id))return;
  detailOriginTab=activeTab;
  activeTab='schedules';billsPane='repeating';scheduleTarget=id;
  scheduleMode=linkedSchedule.dataset.schedulePanel==='estimate'?'estimate':'edit';
  transactionDetail={kind:'schedule',id,mode:scheduleMode};
  render();return;
 }
 const closeSchedule=e.target.closest?.('[data-schedule-close]');
 if(closeSchedule){
  if(transactionDetail)dismissTransaction();
  else{scheduleMode='';scheduleTarget='';schedulePreset=null;scheduleRemoveTarget='';render()}
  return;
 }
 const newSchedule=e.target.closest?.('[data-schedule-new]');
 if(newSchedule){
  if((recurrenceFormDirty('.schedule-page [data-schedule-edit-form]')||
   recurrenceFormDirty('.schedule-page [data-schedule-new-form]'))&&
   !window.confirm('Discard unsaved prediction changes?'))return;
  scheduleMode='new';scheduleTarget='';schedulePreset=null;scheduleNotice='';
  transactionDetail={kind:'schedule',mode:'new'};render();
  document.querySelector('.transaction-detail [name=merchant]')?.focus();
  return}
 const jump=e.target.closest?.('[data-schedule-view-calendar]');
 if(jump){
  if((recurrenceFormDirty('.schedule-page [data-schedule-edit-form]')||
   recurrenceFormDirty('.schedule-page [data-schedule-new-form]'))&&
   !window.confirm('Discard unsaved prediction changes to open Calendar?'))return;
  const s=snapshot(),b=forecastFor(s),ruleId=jump.dataset.scheduleViewCalendar,
   row=futureRows(b,s).find(r=>String(r.recurringRuleId||'')===String(ruleId));
  if(!row){setNotice('No upcoming payment is forecast for this prediction. Check its settings.');return}
  const accountId=String(row.kind==='movement'?row.fromAccountId:row.accountId);
  if(!activeAccounts(s).some(a=>String(a.id)===accountId)){
   setNotice('This payment needs a valid connected account.');return;
  }
  selectedAccount=accountId;
  window.HouseholdPlannerSummary?.setCalendarScope?.(accountId,false);
  activeTab='summary';scheduleMode='';scheduleTarget='';
  transactionDetail=null;render();
  window.HouseholdPlannerSummary?.navigate?.(row.date);
  document.querySelector('[data-calendar-day="'+row.date+'"]')?.scrollIntoView?.({block:'center'});
  return;
 }
 const scheduleEdit=e.target.closest?.('[data-schedule-edit]');
 if(scheduleEdit){
  if((recurrenceFormDirty('.schedule-page [data-schedule-edit-form]')||
   recurrenceFormDirty('.schedule-page [data-schedule-new-form]'))&&
   !window.confirm('Discard unsaved prediction changes?'))return;
  const id=scheduleEdit.dataset.scheduleEdit;
  const same=scheduleMode==='edit'&&scheduleTarget===id;
  scheduleRemoveTarget='';scheduleNotice='';
  scheduleMode='';scheduleTarget='';
  if(!openSchedulePlan(id,'',scheduleEdit))setNotice('That payment plan changed.');
  return;
 }
 const removeWindow=e.target.closest?.('[data-schedule-remove-estimate]');
 if(removeWindow){
  const id=removeWindow.dataset.scheduleRemoveEstimate,index=Number(removeWindow.dataset.estimateIndex);
  try{await commitForecastChange(()=>window.HouseholdPlannerTransactions.removeScheduleEstimate(state(),id,index));
   scheduleNotice='Estimated range cleared. All projected balances recalculated.';render()}
  catch(e){scheduleNotice=String(e.message||e);render()}
  return;
 }
 const cancelScheduleRemoval=e.target.closest?.('[data-schedule-cancel-remove]');
 if(cancelScheduleRemoval){
  scheduleRemoveTarget='';render();return;
 }
 const removeSchedule=e.target.closest?.('[data-schedule-remove]');
 if(removeSchedule){
  const id=removeSchedule.dataset.scheduleRemove;
  if(scheduleRemoveTarget!==id){scheduleRemoveTarget=id;render();return}
  try{await commitForecastChange(()=>window.HouseholdPlannerTransactions.removeRecurring(state(),id));
   scheduleMode='';scheduleTarget='';scheduleRemoveTarget='';
   scheduleNotice='Removed this prediction only. Bank transactions and other predictions were not changed.';transactionDetail=null;render()}
  catch(e){scheduleNotice=String(e.message||e);render()}
  return;
 }
 const calendar=window.HouseholdPlannerSummary;
 const repairClose=e.target.closest('[data-repair-close]'),repairOpen=e.target.closest('[data-repair-open]');
 if(repairClose||repairOpen){
  const popup=document.querySelector('.calendar-repair-overlay');
  if(popup){popup.hidden=!!repairClose; if(repairOpen)popup.querySelector('[data-repair-refresh]')?.focus();}
  return;
 }
 if(e.target.closest('[data-repair-refresh]')){
  const refresh=$('refresh-bank');
  if(live()&&refresh){refresh.click();return;}
  window.location.href='/bank-connect';return;
 }
 const whatIf=e.target.closest?.('[data-calendar-whatif]');
 if(whatIf){
  const info=window.HouseholdPlannerSummary?.whatIfContext?.();
  if(!info||info.card||info.date<=info.asOf){
   setNotice('Select a future day on a checking or savings calendar.');return;
  }
  transactionDetail={kind:'what-if',preset:info};detailReturnFocus=whatIf;
  drawTransactionDetail(forecastFor(snapshot()),snapshot());
  document.querySelector('[data-whatif-form] [name=amount]')?.focus();
  return;
 }
 const addCalendar=e.target.closest('[data-calendar-add]');
 const gap=e.target.closest('[data-calendar-fill-gap]');
 if(addCalendar||gap){
  const date=calendar.currentDay(),chosen=selected(snapshot()),suggestion=gap?
   calendar.currentGap(gap.dataset.calendarFillGap):null;
  if(!chosen||date<=snapshot().asOf)return;
  const preset={date,accountId:chosen.id,...(suggestion?{
   merchant:suggestion.merchant,amount:suggestion.amount,type:suggestion.type}:{})};
  if(typeof $('planner-main')?.insertAdjacentHTML!=='function'){
   calendar.openEditor({mode:'add',preset});return;
  }
  transactionDetail={kind:'new-payment',preset};
  detailReturnFocus=addCalendar||gap;
  drawTransactionDetail(forecastFor(snapshot()),snapshot());
  document.querySelector('.transaction-detail [name=merchant]')?.focus();
  return;
 }
 const editCalendar=e.target.closest('[data-calendar-edit]');
 if(editCalendar){
  const item=calendar.currentEvent(editCalendar.dataset.calendarEdit);
  if(!item)return;
  const s=snapshot(),all=futureRows(forecastFor(s),s);
  const row=item.transferGroupId?
   all.find(r=>r.kind==='movement'&&r.id===String(item.transferGroupId)):
   all.find(r=>r.kind==='event'&&r.id===String(item.id)&&
    r.accountId===String(item.accountId));
  if(!row){setNotice('This prediction changed. Open Payments to inspect it.');return}
  openPrediction(row.key,editCalendar);
  return;
 }
 if(e.target.closest('[data-calendar-cancel]')){if(transactionDetail)dismissTransaction();else calendar.closeEditor();return;}
 const skipCalendar=e.target.closest('[data-calendar-skip]');
 if(skipCalendar){
  const form=skipCalendar.closest('[data-calendar-quick-form]'),
   key=form?.dataset.calendarQuickKey,s=snapshot(),
   row=futureRows(forecastFor(s),s).find(r=>r.key===key);
  if(!row){setNotice('This prediction has changed. Try again.');return}
  skipCalendar.disabled=true;
  try{
   await commitForecastChange(()=>window.HouseholdPlannerTransactions.skip(state(),row.key,{
    label:row.merchant,date:row.date,accountId:row.accountId||row.fromAccountId,
    toAccountId:row.toAccountId}));
   latestError='';render();calendar.refreshNotice('Skipped this predicted occurrence. Other payments are unchanged.');
  }catch(err){skipCalendar.disabled=false;
   const target=form?.querySelector('[data-calendar-error]');
   if(target)target.textContent=String(err.message||err)}
  return;
 }
 const pickedMortgage=e.target.closest('[data-coverage-mortgage]');
 if(pickedMortgage){
  const identity=window.HouseholdPlannerCoverage?.getMortgageChoice(
   pickedMortgage.dataset.coverageMortgage);
  const exists=identity&&activeAccounts(snapshot()).some(a=>
   String(a.id)===identity.accountId&&accountType(a)!=='credit');
  if(!exists){setNotice('Select a predicted mortgage payment again.');return}
  pickedMortgage.disabled=true;
  try{
   await commitForecastChange(()=>{
    state().predictions.mortgageCoverageRules??={};
    state().predictions.mortgageCoverageRules[identity.accountId]=identity;
   });
   latestError='';render();
  }catch(error){setNotice('Mortgage identification could not be saved: '+
   String(error.message||error))}
  return;
 }
 const assignment=e.target.closest('[data-coverage-assign]');
 if(assignment){
  const choice=window.HouseholdPlannerCoverage?.getCategoryChoice(
   assignment.dataset.coverageAssign);
  const acc=activeAccounts(snapshot());
  const account=choice&&acc.find(a=>String(a.id)===String(choice.accountId));
  const category=String(choice?.category||'');
  const categoryValid=category==='income'||category==='other-bills'||
   category.startsWith('card|')&&acc.some(a=>String(a.id)===category.slice(5)&&
    accountType(a)==='credit');
  if(!account||accountType(account)==='credit'||!categoryValid){
   setNotice('Choose a predicted item again.');return;
  }
  assignment.disabled=true;
  try{
   await commitForecastChange(()=>{
    const p=state().predictions;
    p.coverageAssignments??={};
    const key=category+'|'+choice.accountId,
     arr=Array.isArray(p.coverageAssignments[key])?p.coverageAssignments[key]:[],
     identity=choice.identity,signature=JSON.stringify(identity),
     remaining=arr.filter(v=>JSON.stringify(v)!==signature);
    if(choice.remove||remaining.length<arr.length){
     if(remaining.length)p.coverageAssignments[key]=remaining;
     else delete p.coverageAssignments[key];
    }else{
     if(arr.length>=15)throw Error('This category already tracks 15 recurring streams.');
     p.coverageAssignments[key]=[...arr,identity];
    }
   });
   latestError='';render();
  }catch(error){setNotice('Coverage identification could not be saved: '+
   String(error.message||error))}
  return;
 }
 const resetMortgage=e.target.closest('[data-coverage-mortgage-reset]');
 if(resetMortgage){
  try{
   await commitForecastChange(()=>{
    delete state().predictions.mortgageCoverageRules?.[resetMortgage.dataset.coverageMortgageReset];
   });
   latestError='';render();
  }catch(error){setNotice('Mortgage identification could not be cleared: '+
   String(error.message||error))}
  return;
 }

 // History view switching and drill-down are read-only.
 const clearAll=e.target.closest?.('[data-history-clear-all]');
 if(clearAll){
  const asOf=snapshot().asOf||dateToday();
  historySelectedMonths=new Set([asOf.slice(0,7)]);
  historyAccount='all';historySearch='';historySort='newest';historyCategoryFilter='';
  historyMerchantFilter='';historyMerchantSearch='';historySizeFilter=-1;
  historyPurchaseDrill=false;historyMonthPickerOpen=false;historyMonthFutureExtent=0;
  historyLimit=90;historySelected.clear();
  renderHistoryFilters();return;
 }
 const historyTab=e.target.closest?.('[data-history-view]');
 if(historyTab){
  if(recurrenceFormDirty('.history-page [data-history-inline-detail] form')&&
    !window.confirm('Discard unsaved payment changes?'))return;
  const previousHistoryView=historyView;
  historyView=historyTab.dataset.historyView;historyMonthPickerOpen=false;
  if(previousHistoryView==='summary'&&historyView!=='summary')
   historyMonthFutureExtent=0;historySizeFilter=-1;historyCategoryFilter='';historyMerchantFilter='';historyPurchaseDrill=false;historyLimit=90;
  historyExpandedId='';historyExpandedAccount='';historyExpandedRuleId='';
  recurringDraft=null;transactionDetail=null;renderHistorySubview(previousHistoryView);return;
 }
 const merchant=e.target.closest?.('[data-history-drill-merchant]');
 if(merchant){
  if(recurrenceFormDirty('.history-page [data-history-inline-detail] form')&&
    !window.confirm('Discard unsaved payment changes?'))return;
  activeTab='activity';historyView='list';historyMerchantFilter=merchant.dataset.historyDrillMerchant;
  historySizeFilter=-1;historyCategoryFilter='';historyPurchaseDrill=false;
  historySearch='';historyLimit=90;
  preparedViews.delete('activity');render({navigationOnly:true});return;
 }
 if(e.target.closest?.('[data-history-clear-merchant]')){
  activeTab='history';historyView='merchants';historyMerchantFilter='';historyLimit=90;
  preparedHistoryViews.delete('merchants');render({navigationOnly:true});return;
 }
 const sizeBand=e.target.closest?.('[data-history-size-band]');
 if(sizeBand){
  const i=Number(sizeBand.dataset.historySizeBand);
  if(i<0||i>=historyBands.length)return;
  activeTab='activity';historyView='list';historySizeFilter=i;historyCategoryFilter='';
  historyMerchantFilter='';historyPurchaseDrill=true;historySearch='';historyLimit=90;
  preparedViews.delete('activity');render({navigationOnly:true});return;
 }
 if(e.target.closest?.('[data-history-clear-size]')){
  historySizeFilter=-1;historyPurchaseDrill=false;historyLimit=90;
  renderHistoryFilters('activity');return;
 }
 const categoryDrill=e.target.closest?.('[data-history-drill-category]');
 if(categoryDrill){
  const details=categoryDrill.closest('[data-history-category-row]')?.querySelector('[data-history-budget-details]');
  if(!details)return;
  details.hidden=!details.hidden;
  categoryDrill.setAttribute('aria-expanded',String(!details.hidden));
  return;
 }
 const savedBudget=e.target.closest?.('[data-show-saved-budget]');
 if(savedBudget&&latestCategorySave){
  historySelectedMonths=new Set([latestCategorySave.date.slice(0,7)]);
  activeTab='history';historyAccount='all';historyView='categories';historyMonthPickerOpen=false;
  preparedViews.delete('history');render({navigationOnly:true});
  // The action explicitly selects the transaction's posting month and all
  // accounts; it never edits a saved budget or changes source transactions.
  const categoryRow=[...document.querySelectorAll('[data-history-category-row]')]
   .find(row=>row.dataset.historyCategoryRow===latestCategorySave.category);
  categoryRow?.scrollIntoView?.({block:'center'});
  return;
 }
 const postedBill=e.target.closest?.('[data-open-bill-actual]');
 if(postedBill){
  transactionDetail={kind:'actual',id:postedBill.dataset.openBillActual,
   account:postedBill.dataset.billActualAccount};
  detailReturnFocus=postedBill;
  drawTransactionDetail(forecastFor(snapshot()),snapshot());return;
 }
 const historicalBill=e.target.closest?.('[data-open-bill-rule]');
 if(historicalBill){
  openSchedulePlan(historicalBill.dataset.openBillRule,'',historicalBill);return;
 }
 const noticeAction=e.target.closest?.('[data-forecast-review]');
 if(noticeAction){
  const target=noticeAction.dataset.forecastReview,cardId=noticeAction.dataset.forecastCardId||'';
  if(target==='card-statement'){
   const card=activeAccounts(snapshot()).find(a=>String(a.id)===cardId&&accountType(a)==='credit');
   if(!card){setNotice('This card is no longer connected. Refresh its account information.');return}
   billsStatementAccount=cardId;
   billsStatementPeriod=noticeAction.dataset.forecastPeriod||'';
   billsPane='statements';
   // Use the existing prepared Bills destination; rebuild only its selected
   // statement pane from the current in-memory bundle (no forecast reload).
   if(activeTab!=='schedules'){
    const tab=document.querySelector('.planner-nav-primary [data-view="schedules"]')||
     document.querySelector('[data-view="schedules"]');
    if(tab)tab.click();
    else {activeTab='schedules';render({navigationOnly:true})}
   }
   const host=$('planner-main')?.querySelector('[data-bills-pane="statements"]');
   if(host){
    const data=preparedContext;
    host.innerHTML=billsStatementsPage(data?.bundle||forecastFor(snapshot()),data?.s||snapshot());
    switchExistingPane('data-bills-tab','data-bills-pane','statements');
    const panel=host.querySelector('[data-bills-card]')||host;
    panel.setAttribute('tabindex','-1');
    panel.focus({preventScroll:true});
    panel.scrollIntoView?.({block:'start',behavior:'instant'});
   }else render({navigationOnly:true});
   return;
  }
  if(target==='transactions')billsPane='upcoming';
  const destination=target==='settings-card'?'settings':
   target==='transactions'?'schedules':'reviews';
  const nav=document.querySelector('.planner-nav-primary [data-view="'+destination+'"]')||
   document.querySelector('[data-view="'+destination+'"]');
  if(nav&&activeTab!==destination)nav.click();
  else if(activeTab!==destination){activeTab=destination;render({navigationOnly:true})}
  if(destination==='schedules'){
   switchExistingPane('data-bills-tab','data-bills-pane',billsPane);
  }
  if(destination==='settings'){
   const section=document.getElementById('card-autopay');
   if(section)section.open=true;
   const cardForm=cardId?[...document.querySelectorAll('[data-card-rule]')]
    .find(x=>x.dataset.cardRule===cardId):null;
   (cardForm||section)?.scrollIntoView?.({block:'start',behavior:'instant'});
  }else if(destination==='reviews'){
   const pane=target==='reviews-categories'?'categories':
    target==='reviews-suggestions'?'suggestions':'payments';
   const tab=document.querySelector('[data-review-tab="'+pane+'"]');
   if(tab&&reviewPane!==pane)tab.click();
   else if(!tab){reviewPane=pane;
    const picker=document.querySelector('[data-review-focus]');
    if(picker){picker.value=pane;switchExistingPane('data-review-tab','data-review-pane',pane)}
    else render({navigationOnly:true});}
  }
  return;
 }
 if(e.target.closest?.('[data-device-perf-refresh]')){
  const node=document.querySelector('[data-device-perf]');
  if(node)node.textContent=deviceTimingText();
  return;
 }
 const billsTab=e.target.closest?.('[data-bills-tab]');
 if(billsTab){
  const next=billsTab.dataset.billsTab;
  if(!['upcoming','repeating','statements'].includes(next)||next===billsPane)return;
  if((recurrenceFormDirty('.schedule-page [data-schedule-edit-form]')||
      recurrenceFormDirty('.schedule-page [data-schedule-new-form]'))&&
      !window.confirm('Discard unsaved prediction changes?'))return;
  scheduleMode='';scheduleTarget='';scheduleRemoveTarget='';
  billsPane=next;switchExistingPane('data-bills-tab','data-bills-pane',next);return;
 }
 const reviewTab=e.target.closest?.('[data-review-tab]');
 if(reviewTab){
  const next=reviewTab.dataset.reviewTab;
  if(!['categories','payments','earlier','suggestions'].includes(next)||next===reviewPane)return;
  const overdueDirty=[...document.querySelectorAll('.reviews-page [data-overdue-date]')]
   .some(form=>[...form.querySelectorAll('input,select,textarea')].some(field=>
    field.type!=='hidden'&&field.value!==field.defaultValue));
  if((reviewFormDirty()||overdueDirty)&&
     !window.confirm('Discard unsaved review changes?'))return;
  recurringDraft=null;overdueEditKey='';reviewPane=next;
  switchExistingPane('data-review-tab','data-review-pane',next);return;
 }
 if(e.target.closest('[data-bills-more]')){billsExpanded=!billsExpanded;renderScheduleFilters();return;}
 const view=e.target.closest('[data-view]');
 if(view){
  const timingStart=window.performance?.now?.()??Date.now();
  if(!preparedReady)return;
  const previousTab=activeTab,previousHistoryView=historyView;
  // The Summary can offer twelve future months; those optional unchecked
  // choices must not remain in the Activity/Budget month picker afterward.
  if(previousTab==='history'&&previousHistoryView==='summary')
   historyMonthFutureExtent=0;
  // Budget is the Bank History landing view when the main destination opens.
  // Keep the user's selected calendar months and account.
  if(['history','activity','recap'].includes(view.dataset.view)){
   historyView=view.dataset.view==='activity'?'list':
    view.dataset.view==='recap'?'summary':'categories';
   historyCategoryFilter='';historySizeFilter=-1;
   historyMerchantFilter='';historyPurchaseDrill=false;historyMonthPickerOpen=false;
  }
  if(view.dataset.view==='transactions')billsPane='upcoming';
  activeTab=view.dataset.view==='recap'?'history':
   view.dataset.view==='transactions'?'schedules':
   view.dataset.view==='trend'?'summary':view.dataset.view;
  transactionDetail=null;detailParentSchedule=null;detailOriginTab=null;
  document.getElementById('planner-menu')?.removeAttribute('open');
  editingKey='';showNewTransaction=false;transactionNotice='';recurringDraft=null;
  historyExpandedId='';historyExpandedAccount='';historyExpandedRuleId='';
  if(previousTab==='history'&&previousHistoryView!=='categories'&&
     previousTab!==activeTab){
   const previousPage=$('planner-main')?.firstElementChild;
   if(previousPage?.classList.contains('history-page'))
    preparedHistoryViews.set(previousHistoryView,
     {element:previousPage,epoch:preparedEpoch});
  }
  if(!activatePreparedView(activeTab,previousTab,previousHistoryView)){
   // Keep the prior unmodified DOM available for the next visit; a fallback
   // render must not discard the canonical forecast or previously visited pages.
   const root=$('planner-main');
   if(preparedReady&&preparedContext&&previousTab!==activeTab&&
      preparedDestinations.includes(previousTab)&&
      !(previousTab==='history'&&previousHistoryView!=='categories')&&
      root?.firstElementChild&&!root.firstElementChild.classList.contains('navigation-loading'))
    preparedViews.set(previousTab,{element:root.firstElementChild,epoch:preparedEpoch});
   if(preparedContext&&['history','activity'].includes(activeTab)){
    const c=preparedContext;
    $('planner-main').innerHTML=pageMarkup(c.bundle,c.s,c.selectedSource,c.derived,c.fresh,c.reviewData);
    updateHistorySelectionSummary();
   }else render({navigationOnly:true});
  }
  if(view.dataset.focusTarget)document.querySelector(view.dataset.focusTarget)?.scrollIntoView?.({block:'center',behavior:'instant'});
  // Tab navigation should not animate the global header's position.
  // 'auto' inherits html's smooth scrolling and briefly shifts the header.
  if(!view.dataset.focusTarget)window.scrollTo({top:0,behavior:'instant'});
  recordDeviceTiming('navigation',timingStart);
  return;
 }
 const selectBankPlan=e.target.closest?.('[data-history-inline-rule]');
 if(selectBankPlan){
  const ruleId=selectBankPlan.dataset.historyInlineRule,
   origin=selectBankPlan.closest('[data-history-entry]')?.dataset.historyEntry,
   bank=lastHistoryRows.find(t=>String(t.id)===origin);
  const options=bank?window.HouseholdPlannerTransactions.historicalScheduleMatches(
   bank,activeAccounts(snapshot()),state().predictions?.futureRecurringRules||[]):[];
  if(!options.some(r=>r.id===ruleId)){setNotice('That saved prediction changed. Reopen the bank payment.');return}
  historyExpandedRuleId=ruleId;recurringDraft=null;render();
  document.querySelector('.history-page [data-history-inline-detail] [name=merchant]')?.focus();
  return;
 }
 const closeBankInline=e.target.closest?.('[data-history-inline-close]');
 if(closeBankInline){
  historyExpandedId='';historyExpandedAccount='';historyExpandedRuleId='';recurringDraft=null;
  render();return;
 }
 const scheduleChoice=e.target.closest?.('[data-choose-history-schedule]');
 if(scheduleChoice){
  if(!openSchedulePlan(scheduleChoice.dataset.chooseHistorySchedule,'',scheduleChoice))
   setNotice('That prediction changed. Refresh bank history.');
  return;
 }
 const actualRow=e.target.closest?.('[data-historical-transaction]');
 if(actualRow&&(activeTab==='history'||activeTab==='activity')&&typeof $('planner-main')?.insertAdjacentHTML!=='function'){
  const id=actualRow.dataset.historicalTransaction,account=actualRow.dataset.historicalAccount,
   same=historyExpandedId===id&&historyExpandedAccount===account;
  if(same){
   if(recurrenceFormDirty('.history-page [data-history-inline-detail] form')&&
    !window.confirm('Discard unsaved prediction changes?'))return;
   historyExpandedId='';historyExpandedAccount='';historyExpandedRuleId='';recurringDraft=null;
   render();return;
  }
  if(recurrenceFormDirty('.history-page [data-history-inline-detail] form')&&
   !window.confirm('Discard unsaved prediction changes?'))return;
  const row=lastHistoryRows.find(t=>String(t.id)===id&&
   window.HouseholdPlannerHistory.accountOf(t,activeAccounts(snapshot()))===account);
  if(!row){setNotice('This bank record changed. Refresh Transactions.');return}
  const matches=window.HouseholdPlannerTransactions.historicalScheduleMatches(
   row,activeAccounts(snapshot()),state().predictions?.futureRecurringRules||[]);
  historyExpandedId=id;historyExpandedAccount=account;
  historyExpandedRuleId=matches.length===1?matches[0].id:'';
  transactionDetail=null;recurringDraft=null;
  if(!matches.length&&window.HouseholdPlannerHistory.canPlan(row)){
   try{
    const draft=window.HouseholdPlannerHistory.draftFor(
     row,lastHistoryRows,activeAccounts(snapshot()),snapshot().asOf);
    const category=model.canonicalCategory(state(),row.category)||'Uncategorized';
    recurringDraft={...draft,category,historyRowId:id};
   }catch(error){
    historyExpandedId='';setNotice(String(error.message||error));return;
   }
  }
  reviewNotice='';render();
  document.querySelector('.history-page [data-history-inline-detail] [name=merchant]')?.focus();
  return;
 }
 const fromHistory=e.target.closest('[data-history-plan]')||
  e.target.closest('[data-calendar-history-plan]')||actualRow;
 if(fromHistory){
  const account=fromHistory.dataset.historyAccount||fromHistory.dataset.historicalAccount;
  const historyId=fromHistory.dataset.historyPlan||fromHistory.dataset.calendarHistoryPlan||
   fromHistory.dataset.historicalTransaction;
  const row=lastHistoryRows.find(t=>String(t.id)===historyId&&
   window.HouseholdPlannerHistory.accountOf(t,activeAccounts(snapshot()))===account);
  if(!row){
   setNotice('That bank transaction is no longer available for review.');return;
  }
  // Actual bank data always opens the common detail panel. Any matched
  // recurring plans appear as links; no new competing schedule is created.
  const matching=window.HouseholdPlannerTransactions.historicalScheduleMatches(
   row,activeAccounts(snapshot()),state().predictions?.futureRecurringRules||[]);
  try{
   recurringDraft=null;
   if(!matching.length&&window.HouseholdPlannerHistory.canPlan(row)){
    recurringDraft=window.HouseholdPlannerHistory.draftFor(
     row,lastHistoryRows,activeAccounts(snapshot()),snapshot().asOf);
   }
   reviewNotice='';
  }catch(error){setNotice(String(error.message||error));return}
  detailReturnFocus=e.target;
  if(typeof $('planner-main')?.insertAdjacentHTML!=='function'){
   transactionDetail=null;activeTab='activity';render();return;
  }
  transactionDetail={kind:'actual',id:String(row.id),account};
  drawTransactionDetail(forecastFor(snapshot()),snapshot());
  document.querySelector('.transaction-detail-close')?.focus();
  return;
 }
 const restorePattern=e.target.closest('[data-restore-recurrence]');
 if(restorePattern){
  try{
   await commitForecastChange(()=>window.HouseholdPlannerTransactions.restoreRecurrence(
    state(),restorePattern.dataset.restoreRecurrence));
   recurringDraft=null;
   reviewNotice='Automatic recurrence detection is allowed again for this merchant.';
   transactionNotice=reviewNotice;
   render();
  }catch(err){setNotice(String(err.message||err))}
  return;
 }
 const cutover=e.target.closest('[data-activate-saved-schedules]');
 if(cutover){
  try{
   if(state().predictions?.recurringForecastMode==='approved-only')return;
   // Re-evaluate bank history at click time. A stale Review page cannot drop
   // an unsaved automatic cash movement that arrived after its last render.
   const fresh=forecastFor(snapshot()),current=repeatedRecommendations(fresh,snapshot());
   const active=fresh?.recurrenceMigration?.legacySeries||[],
    missing=active.filter(auto=>!current.some(r=>
     r.activeLegacyStreams?.includes(auto.seriesKey)&&r.status==='ignored'));
   if(missing.length)throw Error('Review the '+missing.length+
    ' remaining unconfirmed automatic payments before switching.');
   await commitForecastChange(()=>{state().predictions.recurringForecastMode='approved-only'});
   recurringDraft=null;
   reviewNotice='Saved predictions are now the only source of recurring forecasts. '+
    'Previously inferred, unsaved payments are no longer included; bank history is unchanged.';
   render();
  }catch(error){setNotice(String(error.message||error))}
  return;
 }
 const newRecommendation=e.target.closest('[data-review-recommendation]');
 if(newRecommendation){
  const candidate=lastRecommendedRepeating.find(r=>r.key===newRecommendation.dataset.reviewRecommendation);
  if(!candidate){setNotice('That recommendation changed. Open Review again.');return}
  const legacyKey=newRecommendation.dataset.legacySeries||'';
  if(recurringDraft?.reviewRowKey===candidate.key&&
    String(recurringDraft.reviewLegacyKey||'')===legacyKey){
   if(reviewFormDirty()&&!window.confirm('Discard unsaved prediction changes?'))return;
   recurringDraft=null;transactionDetail=null;reviewNotice='';render();return;
  }
  if(reviewFormDirty()&&!window.confirm('Discard unsaved prediction changes?'))return;
  const legacyMatch=legacyKey||null,
   legacy=legacyMatch?(forecastFor(snapshot())?.recurrenceMigration?.legacySeries||[])
    .find(auto=>auto.seriesKey===legacyMatch):null;
  if(legacyKey&&!legacy){setNotice('This automatic estimate changed. Reopen Review.');return}
  // Keep same-payee independent income streams distinct.
  const source=legacy?(legacy.historicalIds||[]).map(id=>
     lastHistoryRows.find(t=>String(t.id)===String(id))).filter(Boolean).at(-1):
    (candidate.examples||[]).map(e=>lastHistoryRows.find(t=>String(t.id)===String(e.id))).find(Boolean);
  try{
   // Reuse the same bank-aware form as History so alternating paychecks,
   // transfers and posted examples are linked safely to ONE approved plan.
   const draft=source?window.HouseholdPlannerHistory.draftFor(source,lastHistoryRows,
    activeAccounts(snapshot()),snapshot().asOf):null;
   if(!draft)throw Error('Bank evidence is no longer available. Keep this recommendation for review.');
   const proposedCategory=candidate.category||source.category,
    category=model.canonicalCategory(state(),proposedCategory)||'Uncategorized';
   recurringDraft={...draft,merchant:candidate.merchant,
    amount:legacy?.amount??draft.amount,
    frequency:legacy?.cadence||draft.frequency,
    nextDate:legacy?.date||draft.nextDate,
    category,
    // For alternating payroll phases only link rows from the chosen stream.
    examples:legacy?(legacy.historicalIds||[]).map(String):draft.examples||[],
    reviewRowKey:candidate.key,reviewLegacyKey:legacyKey};
   reviewNotice='';
   transactionDetail={kind:'suggestion',key:candidate.key};
   render();
   document.querySelector('.transaction-detail [name=merchant]')?.focus();
  }catch(error){setNotice(String(error.message||error))}
  return;
 }
 const ignoreRecommendation=e.target.closest('[data-ignore-recommendation],[data-unignore-recommendation]');
 if(ignoreRecommendation){
  const key=ignoreRecommendation.dataset.ignoreRecommendation||ignoreRecommendation.dataset.unignoreRecommendation,
   ignored=Boolean(ignoreRecommendation.dataset.ignoreRecommendation),
   legacyKey=ignoreRecommendation.dataset.reviewLegacy||'',
   candidate=lastRecommendedRepeating.find(r=>r.key===key);
  if(!candidate||legacyKey&&!candidate.activeLegacyStreams?.includes(legacyKey)){
   setNotice('That suggestion has changed.');return;
  }
  if(recurringDraft?.reviewRowKey===key&&reviewFormDirty()&&
    !window.confirm('Discard unsaved prediction changes?'))return;
  try{
   await commitForecastChange(()=>{
    const p=state().predictions;
    p.repeatingRecommendationDecisions??={};
    if(legacyKey){
     const sourceKey=legacyReviewKey(legacyKey);
     if(ignored)p.repeatingRecommendationDecisions[sourceKey]='ignored';
     else{
      delete p.repeatingRecommendationDecisions[sourceKey];
      // Old releases recorded only the suggestion identity. Undo must also
      // clear that legacy Ignore while sibling streams keep their own keys.
      delete p.repeatingRecommendationDecisions[key];
     }
    }else if(ignored)p.repeatingRecommendationDecisions[key]='ignored';
    else delete p.repeatingRecommendationDecisions[key];
   });
   if(recurringDraft?.reviewRowKey===key)recurringDraft=null;
   reviewNotice=ignored?'Marked ignored. This recommendation remains visible. Any older estimate stays in the forecast until you activate saved-predictions-only mode.':
    'Recommendation is available for approval again.';
   render();
  }catch(error){setNotice(String(error.message||error))}
  return;
 }
 const reviewCandidate=e.target.closest('[data-review-candidate]');
 if(reviewCandidate){
  const candidate=lastReviewCandidates.find(x=>x.key===reviewCandidate.dataset.reviewCandidate);
  if(!candidate){setNotice('Review candidates changed. Refresh bank history.');return}
  const source=lastHistoryRows.find(t=>String(t.id)===candidate.examples[0]?.id);
  recurringDraft={accountId:candidate.accountId,merchant:candidate.merchant,
   type:candidate.type,amount:candidate.amount,frequency:candidate.frequency,
   nextDate:candidate.nextDate,sourceRow:source,
   examples:candidate.examples.map(x=>x.id)};
  reviewNotice='';render();
  document.querySelector('[data-history-recurring-form]')?.scrollIntoView({behavior:'smooth',block:'start'});
  return;
 }
 const dismissCandidate=e.target.closest('[data-dismiss-candidate]');
 if(dismissCandidate){
  const item=lastReviewCandidates.find(x=>x.key===dismissCandidate.dataset.dismissCandidate);
  if(!item){setNotice('This suggestion is no longer available.');return}
  try{
   await commitForecastChange(()=>window.HouseholdPlannerTransactions.stopRecurrence(state(),{
    kind:'event',accountId:item.accountId,type:item.type,merchant:item.merchant
   }));
   recurringDraft=null;reviewNotice='Marked '+item.merchant+
    ' as not recurring. You can reverse this in Settings.';render();
  }catch(err){setNotice(String(err.message||err))}
  return;
 }
 if(e.target.closest('[data-cancel-review-form]')){
  recurringDraft=null;
  if(activeTab==='history'||activeTab==='activity'){historyExpandedId='';historyExpandedAccount='';historyExpandedRuleId=''}
  if(transactionDetail) dismissTransaction();
  else render();
  return;
 }
 if(e.target.closest('[data-history-clear-selection]')){
  historySelected.clear();
  document.querySelectorAll('.history-page [data-history-select]').forEach(input=>{
   input.checked=false;input.closest('.history-actual-row')?.classList.remove('selected');
  });
  updateHistorySelectionSummary();return;
 }
 const toggleReviewSelection=e.target.closest?.('[data-review-select-all]');
 if(toggleReviewSelection){
  if(reviewBulkSaving)return;
  const boxes=[...document.querySelectorAll('.reviews-page [data-review-select-row]')],
   allShown=boxes.length&&boxes.every(box=>box.checked);
  for(const box of boxes){
   box.checked=!allShown;
   if(allShown)reviewCategorySelected.delete(box.dataset.reviewCategoryKey);
   else reviewCategorySelected.add(box.dataset.reviewCategoryKey);
  }
  updateReviewBulkControls();return;
 }
 if(e.target.closest?.('[data-review-bulk-clear]')){
  if(reviewBulkSaving)return;
  reviewCategorySelected.clear();
  for(const box of document.querySelectorAll('.reviews-page [data-review-select-row]'))box.checked=false;
  updateReviewBulkControls();return;
 }
 const quickCategory=e.target.closest?.('[data-review-quick-category]');
 if(quickCategory){
  if(reviewBulkSaving)return;
  const row=quickCategory.closest('[data-category-review-form]'),
   select=row?.querySelector('select[name="category"]');
  if(!select||select.disabled||row.dataset.saving==='true')return;
  const choice=model.canonicalCategory(state(),quickCategory.dataset.reviewQuickCategory);
  if(!choice||choice==='Uncategorized')return;
  select.value=choice;
  select.dispatchEvent(new Event('change',{bubbles:true}));
  return;
 }
 // A saved dismissal is deliberately different from a temporary Skip for now.
 const dismissCategory=e.target.closest?.('[data-review-dismiss-category],[data-review-restore-category],[data-review-bulk-dismiss]');
 if(dismissCategory){
  if(reviewBulkSaving)return;
  const restore=dismissCategory.hasAttribute('data-review-restore-category'),
   all=model.categoryReviewQueue(state()),
   items=[...all.plans,...all.transactions],
   stored=state().predictions?.categoryReviewDismissals||{},
   eligible=items.filter(item=>
    (stored[reviewCategoryDecisionKey(item)]==='dismissed')===restore),
   key=dismissCategory.dataset.reviewDismissCategory||
    dismissCategory.dataset.reviewRestoreCategory,
   selected=dismissCategory.hasAttribute('data-review-bulk-dismiss')?
    eligible.filter(item=>reviewCategorySelected.has(
     reviewCategoryKey(item.kind,item.id))):
    eligible.filter(item=>reviewCategoryDecisionKey(item)===key);
  if(!selected.length){
   reviewNotice='This review changed. Refresh and try again.';
   renderReviewFilters();return;
  }
  if(selected.length>1&&!window.confirm('Dismiss '+selected.length+
   ' category review tasks? Bank categories and transactions will stay unchanged.'))return;
  reviewBulkSaving=true;dismissCategory.disabled=true;
  try{
   await persistCategoryReviewDismissals(selected,restore);
   for(const item of selected){
    reviewCategorySelected.delete(reviewCategoryKey(item.kind,item.id));
    reviewSkipped.delete(reviewCategoryKey(item.kind,item.id));
   }
   reviewNotice=restore?'Review restored.':
    selected.length+' category review'+(selected.length===1?'':'s')+
    ' dismissed. Bank categories are unchanged.';
   if(preparedContext&&preparedReady){
    const c=preparedContext,next=reviewQueue(c.bundle,c.s);
    c.reviewData=next;lastReviewQueue=next;
    reviewBulkSaving=false;updateReviewTabCount(next);renderReviewFilters();
   }else{reviewBulkSaving=false;render()}
  }catch(error){
   reviewBulkSaving=false;
   reviewNotice='Could not save dismissal: '+String(error.message||error);
   renderReviewFilters();
  }
  return;
 }
 const skipCategory=e.target.closest?.('[data-review-skip]');
 if(skipCategory){
  const row=skipCategory.closest('[data-category-review-form]');
  if(!row||row.dataset.saving==='true')return;
  const key=reviewCategoryKey(row.dataset.categoryKind,row.dataset.categoryId);
  reviewSkipped.add(key);
  reviewCategorySelected.delete(key); // A skipped row must never be included in a later batch.
  reviewLastSave=null;
  renderReviewFilters();
  return;
 }
 if(e.target.closest?.('[data-review-show-skipped]')){
  reviewSkipped.clear();renderReviewFilters();return;
 }
 if(e.target.closest?.('[data-review-undo]')){
  const previous=reviewLastSave;
  if(!previous)return;
  reviewLastSave=null;
  try{
   if(previous.kind==='transaction'){
    await saveTransactionCategory(previous.id,
     previous.hadOverride?previous.oldOverride:previous.oldCategory,
     previous.hadOverride,false);
   }else{
    await commitForecastChange(()=>{
     const predictions=state().predictions||{};
     const group=previous.kind==='schedule'?predictions.futureRecurringRules:
      previous.kind==='oneoff'?predictions.futureTransactionAdds:predictions.paymentBills;
     const entry=(group||[]).find(item=>String(item.id)===previous.id);
     if(!entry)throw Error('This bill changed. Open Bills to correct the category.');
     entry.category=previous.oldCategory;
     entry.categoryReviewed=previous.oldReviewed;
    });
   }
   reviewNotice='Last category decision undone.';
   render();
  }catch(error){
   reviewNotice='Undo could not be saved: '+String(error.message||error);
   render();
  }
  return;
 }
 // Bulk credit decisions are separate from spending categories. Apply only
 // to selected credit rows, leaving any selected category rows untouched.
 const applyReviewCredits=e.target.closest?.('[data-review-bulk-credit-apply]');
 if(applyReviewCredits){
  if(reviewBulkSaving)return;
  const chosen=document.querySelector('.reviews-page [data-review-bulk-credit]')?.value||'',
   source=model.categoryReviewQueue(state()),
   selected=[...source.plans,...source.transactions].filter(item=>
    item.creditKind&&reviewCategorySelected.has(reviewCategoryKey(item.kind,item.id)));
  if(!selected.length||!chosen)return;
  const allAllow=selected.every(item=>
   (item.cardCredit?['refund','card_payment','transfer']:
    ['income','refund','transfer']).includes(chosen));
  if(!allAllow){
   reviewNotice='This credit type is not valid for every selected account.';
   renderReviewFilters();return;
  }
  if(selected.length>1&&!window.confirm('Classify '+selected.length+
   ' selected bank credits as '+(chosen==='card_payment'?'card payments':chosen)+
   '? This changes their reporting classification, not the bank records.'))return;
  reviewBulkSaving=true;updateReviewBulkControls();
  let saved=0;const failed=[];
  for(const item of selected){
   try{
    await saveIncomingCreditKind(item.id,chosen);
    reviewCategorySelected.delete(reviewCategoryKey(item.kind,item.id));
    saved++;
   }catch(error){failed.push(String(item.merchant||'Credit')+': '+
    String(error.message||error));}
  }
  reviewBulkSaving=false;
  reviewNotice=(saved?saved+' credit'+(saved===1?'':'s')+
   ' classified as '+(chosen==='card_payment'?'card payment':chosen)+'. ':'')+
   (failed.length?failed.length+' could not be saved. '+
    failed.slice(0,2).join(' · '):'');
  render();return;
 }
 const applyReviewCategory=e.target.closest?.('[data-review-bulk-apply]');
 if(applyReviewCategory){
  if(reviewBulkSaving)return;
  const categorySelect=document.querySelector('.reviews-page [data-review-bulk-category]'),
   chosen=model.canonicalCategory(state(),categorySelect?.value);
  if(!chosen||chosen==='Uncategorized'||!reviewCategorySelected.size)return;
  const queue=model.categoryReviewQueue(state()),
   items=[...queue.plans,...queue.transactions].filter(item=>!item.creditKind&&
    reviewCategorySelected.has(reviewCategoryKey(item.kind,item.id)));
  if(!items.length){reviewCategorySelected.clear();render();return;}
  reviewBulkSaving=true;updateReviewBulkControls();
  applyReviewCategory.textContent='Saving 0 of '+items.length+'…';
  let saved=0;const failed=[];
  for(const item of items){
   try{
    // Explicit overrides only: bulk edits must not silently learn merchant
    // rules that would recategorize unselected bank transactions.
    if(item.kind==='transaction')await saveTransactionCategory(item.id,chosen,true,false);
    else await saveReviewPlanCategory(item.kind,item.id,chosen);
    reviewCategorySelected.delete(reviewCategoryKey(item.kind,item.id));
    saved++;
   }catch(error){failed.push(String(item.merchant||'Item')+': '+String(error.message||error));}
   applyReviewCategory.textContent='Saving '+(saved+failed.length)+' of '+items.length+'…';
  }
  reviewBulkSaving=false;
  reviewNotice=(saved?saved+' categor'+(saved===1?'y':'ies')+' saved. ':'')+
   (failed.length?failed.length+' could not be saved. '+failed.slice(0,2).join(' · '):'');
  render();return;
 }
 if(e.target.closest('[data-more-category-review]')){
  if(reviewBulkSaving)return;
  categoryReviewLimit+=40;render();return;
 }
 if(e.target.closest('[data-history-more]')){
  historyLimit+=90;renderHistoryFilters('activity');return;
 }
 if(e.target.closest('[data-clear-history-search]')){
  historySearch='';historyLimit=90;renderHistoryFilters('activity');return;
 }
 const mortgageReview=e.target.closest('[data-review-mortgage]');
 if(mortgageReview){
  const m=lastMissingMortgages.find(x=>x.id===mortgageReview.dataset.reviewMortgage);
  if(!m){setNotice('Mortgage history changed. Refresh and try again.');return}
  mortgageDraft={...m};activeTab='schedules';billsPane='upcoming';
  transactionFilter=m.accountId;
  showNewTransaction=true;editingKey='';transactionNotice='';
  render();
  $('future-new-form')?.scrollIntoView({behavior:'smooth',block:'center'});
  return;
 }
 const mortgageDismiss=e.target.closest('[data-dismiss-mortgage]');
 if(mortgageDismiss){
  const m=lastMissingMortgages.find(x=>x.id===mortgageDismiss.dataset.dismissMortgage);
  if(!m){setNotice('Mortgage history changed. Refresh and try again.');return}
  try{
   await commitForecastChange(()=>{
    state().predictions.mortgageReviewDismissals??=[];
    if(!state().predictions.mortgageReviewDismissals.includes(m.id))
     state().predictions.mortgageReviewDismissals.push(m.id);
   });
   mortgageDraft=null;render();
  }catch(err){setNotice(String(err.message||err))}
  return;
 }
 if(e.target.closest('[data-show-new]')){
  if(typeof $('planner-main')?.insertAdjacentHTML==='function'){
   transactionDetail={kind:'new-payment',preset:{accountId:selected(snapshot())?.id}};
   drawTransactionDetail(forecastFor(snapshot()),snapshot());return;
  }
  showNewTransaction=true;mortgageDraft=null;editingKey='';transactionNotice='';render();
  $('future-new-form')?.scrollIntoView({behavior:'smooth',block:'center'});return;
 }
 if(e.target.closest('[data-cancel-new]')){
  showNewTransaction=false;mortgageDraft=null;transactionNotice='';render();return;
 }
 if(e.target.closest('[data-cancel-future]')){
  if(e.target.closest('[data-inline-transaction-editor]')){closeInlineTransaction();return}
  if(transactionDetail?.kind==='schedule'&&transactionDetail.selectedKey){
   transactionDetail.selectedKey='';render();return;
  }
  dismissTransaction();return;
 }
 const edit=e.target.closest('[data-edit-future]');
 if(edit){showNewTransaction=false;transactionNotice='';
  if(!openInlineTransaction(edit))openPrediction(edit.dataset.editFuture,edit);
  return}
 const skip=e.target.closest('[data-skip-future]');
 if(skip){
  const row=futureRows(forecastFor(snapshot()),snapshot()).find(r=>r.key===skip.dataset.skipFuture);
  if(!row)return;
  try{
   await commitForecastChange(()=>window.HouseholdPlannerTransactions.skip(state(),row.key,
    {label:row.merchant,date:row.date,accountId:row.accountId||row.fromAccountId,
     toAccountId:row.toAccountId}));
   editingKey='';restoreScheduleAfterOccurrence();transactionNotice='Skipped '+row.merchant+' on '+dateLong(row.date)+'.';render();
  }catch(err){transactionNotice=String(err.message||err);render()}
  return;
 }
 const restore=e.target.closest('[data-restore-future]');
 if(restore){
  try{
   await commitForecastChange(()=>window.HouseholdPlannerTransactions.restore(state(),restore.dataset.restoreFuture));
   editingKey='';restoreScheduleAfterOccurrence();transactionNotice='Forecast occurrence restored.';render();
  }catch(err){transactionNotice=String(err.message||err);render()}
  return;
 }
 const removeAdded=e.target.closest('[data-remove-added]');
 if(removeAdded){
  try{
   await commitForecastChange(()=>window.HouseholdPlannerTransactions.removeAdded(state(),removeAdded.dataset.removeAdded));
   editingKey='';restoreScheduleAfterOccurrence();transactionNotice='Added transaction removed.';render();
  }catch(err){transactionNotice=String(err.message||err);render()}
  return;
 }
 const removeRecurring=e.target.closest('[data-remove-recurring]');
 if(removeRecurring){
  const row=futureRows(forecastFor(snapshot()),snapshot())
   .find(r=>r.key===removeRecurring.dataset.removeRecurring);
  if(!row){setNotice('The recurring prediction changed. Open Predictions and try again.');return}
  try{
   const result=await commitForecastChange(()=>window.HouseholdPlannerTransactions.stopRecurrence(state(),row));
   editingKey='';restoreScheduleAfterOccurrence();transactionNotice=result.autoSeries?
    'Removed only the inferred '+row.merchant+' series. Confirmed income predictions were preserved. Restore in Settings.':
    'Marked '+row.merchant+' as not recurring. Only its matching prediction was removed. Restore in Settings or History.';
   render();
  }catch(err){transactionNotice=String(err.message||err);render()}
  return;
 }
 const resetRecurring=e.target.closest('[data-reset-series]');
 if(resetRecurring){
  try{
   await commitForecastChange(()=>window.HouseholdPlannerTransactions.resetSeries(state(),resetRecurring.dataset.resetSeries));
   editingKey='';restoreScheduleAfterOccurrence();transactionNotice='Recurring prediction restored to its original forecast.';render();
  }catch(err){transactionNotice=String(err.message||err);render()}
  return;
 }
 const runAudit=e.target.closest('[data-run-backtest]');
 if(runAudit){
  const s=snapshot(),chosen=selected(s);
  if(!chosen)return;
  const accountId=String(chosen.id),prior=auditAccount===accountId?audit:null;
  const previousNumber=auditAccount===accountId?Number(auditMeta?.number||0):0;
  // The unified walk-forward check is fast and synchronous. Render its
  // result before the click finishes; never leave a stale closed panel.
  runAudit.disabled=true;runAudit.textContent='Checking…';
  auditAccount=accountId;
  try{
   const updated=window.HouseholdFutureLedger.backtest(
    model.records(state()),activeAccounts(s),s.asOf||dateToday(),accountId,6);
   auditMeta={number:previousNumber+1,checkedAt:new Date().toLocaleString('en-US'),
    unchanged:prior!==null&&JSON.stringify(prior)===JSON.stringify(updated)};
   audit=updated;auditError='';
  }catch(err){
   audit=null;auditError='The historical check could not be completed: '+String(err.message||err);
   auditMeta={number:previousNumber+1,checkedAt:new Date().toLocaleString('en-US'),unchanged:false};
  }
  // Update just the audit, so a rerun does not redraw the chart, reset
  // the page, or make the freshly completed result appear unresponsive.
  const existing=$('accuracy-audit');
  if(existing&&String(selected(s)?.id)===accountId){
   existing.outerHTML=auditPanel(chosen);
  }else render();
  const panel=$('accuracy-audit');
  if(panel)panel.open=true;
  if(runAudit.id==='audit-launch')panel?.scrollIntoView({behavior:'smooth',block:'start'});
  else panel?.querySelector('[data-run-backtest]')?.focus({preventScroll:true});
  return;
 }
 const main=e.target.closest('[data-set-main]');
 if(main){
  const current=activeAccounts(snapshot()).find(a=>String(a.id)===main.dataset.setMain);
  if(!current||!isChecking(current)){setNotice('Choose a checking account as your main account');return}
  try{
   await commitForecastChange(()=>{state().predictions.primaryAccountId=current.id});
   selectedAccount=current.id;latestError='';render();
  }catch(err){setNotice('Main account setting could not be saved: '+String(err.message||err))}
  return;
 }
 const remove=e.target.closest('[data-remove-card-rule]');
 if(remove){
  try{
   await commitForecastChange(()=>window.HouseholdLedgerData.removeCardPaymentRule(state(),remove.dataset.removeCardRule));
   latestError='';render();document.getElementById('card-autopay')?.setAttribute('open','');
  }catch(err){setNotice('Card payment prediction could not be saved: '+String(err.message||err))}
  return;
 }
 const account=e.target.closest('[data-account-id]');
 if(account){selectedAccount=account.dataset.accountId;render();return}
 if(e.target.closest('#refresh-bank')){window.HouseholdLiveSource?.refresh();return}
});

// A payee may legitimately have multiple independently confirmed predictions.
// Ask which EXISTING schedule to update; never create a second payment as a
// workaround for ambiguous identities. This dropdown remains in the form.
function showRecurringScheduleChoice(form,error){
 if(error?.code!=='RECURRING_SCHEDULE_CHOICE'||!Array.isArray(error.options)||
  !error.options.length)return false;
 let holder=form.querySelector('[data-recurring-schedule-choice]');
 if(!holder){
  holder=document.createElement('div');
  holder.className='recurring-schedule-choice';
  holder.dataset.recurringScheduleChoice='true';
  form.appendChild(holder);
 }
 const choices=error.options.map(r=>'<option value="'+escapeHTML(r.id)+'">'+
  escapeHTML(r.merchant||'Recurring payment')+' · '+escapeHTML(r.frequency||'Repeats')+
  ' · '+escapeHTML(dayLabel(r.anchorDate))+' · '+cash(r.amount)+'</option>').join('');
 holder.innerHTML='<label>Which existing payment prediction?'+
  '<select name="existingRuleId" required><option value="" selected disabled>Select a prediction</option>'+
  choices+'</select></label>'+
  '<p>Only the chosen recurring prediction will be updated. This does not add a second payment or change your bank history.</p>';
 holder.querySelector('select')?.focus();
 return true;
}
async function saveAccountNickname(id,value){
 if(accountNicknameBusy)return;
 const original=snapshot().accounts.find(a=>String(a.id)===String(id));
 if(!original){accountNicknameNotice='Account not found. Refresh Ledger.';render();return;}
 const nickname=String(value||'').trim().replace(/\s+/g,' ');
 if(nickname.length>48||/[\u0000-\u001f\u007f]/.test(nickname)){
  accountNicknameNotice='Use a name of 48 characters or fewer, without control characters.';
  render();return;
 }
 const prefs=state().predictions??={},
  before={...(prefs.accountNicknames||{})},next={...before};
 if(nickname&&nickname!==String(original.name||''))next[String(id)]=nickname;
 else delete next[String(id)];
 if(JSON.stringify(before)===JSON.stringify(next)){
  accountNicknameNotice='Name is already up to date.';render();return;
 }
 accountNicknameBusy=true;
 const form=[...document.querySelectorAll('[data-account-nickname]')].find(el=>el.dataset.accountNickname===String(id));
 form?.querySelectorAll('button,input').forEach(el=>el.disabled=true);
 try{
  prefs.accountNicknames=next;
  const result=await savePlanning();
  if(live()&&(!result||result.saved!==true))throw Error('The private server did not confirm the save.');
  accountNicknameNotice=nickname?'Name saved.':'Bank name restored.';
  accountNicknameBusy=false;
  // Rebuild cached labels, but the canonical forecast and bank history remain cached.
  render();
 }catch(error){
  prefs.accountNicknames=before;
  const msg=document.createElement('p');msg.setAttribute('role','alert');
  msg.className='ledger-account-name-error';
  msg.textContent='Could not save name: '+String(error.message||error);
  form?.appendChild(msg);
  form?.querySelectorAll('button,input').forEach(el=>el.disabled=false);
 }finally{accountNicknameBusy=false}
}
async function saveThemeColor(key,hex){
 const config=window.HouseholdLedgerTheme;
 if(themeColorBusy||!config.palettes[key]?.some(option=>option.hex===hex))return;
 const prefs=state().predictions??={},before=prefs.themeColors?{...prefs.themeColors}:null;
 const next={...themeSelection(),[key]:hex};
 if(JSON.stringify(before||config.defaults)===JSON.stringify(next))return;
 themeColorBusy=true;themeColorNotice='Saving…';
 const controls=[...document.querySelectorAll('[data-ledger-theme-color]')];
 controls.forEach(input=>input.disabled=true);
 const message=document.querySelector('[data-ledger-theme-status]');
 if(message)message.textContent=themeColorNotice;
 try{
  prefs.themeColors=next;
  applyThemeColors(false);
  const saved=await savePlanning();
  if(live()&&(!saved||saved.saved!==true))throw Error('The private server did not confirm the theme.');
  themeColorNotice='Theme colors saved.';
  // The private server recolors the PWA house after the save commits.
  applyThemeColors(true);
 }catch(error){
  if(before)prefs.themeColors=before;else delete prefs.themeColors;
  applyThemeColors();
  themeColorNotice='Could not save colors: '+String(error.message||error);
  controls.forEach(input=>{input.checked=themeSelection()[input.dataset.ledgerThemeColor]===input.value});
 }finally{
  themeColorBusy=false;controls.forEach(input=>input.disabled=false);
  if(message)message.textContent=themeColorNotice;
 }
}
document.addEventListener('change',e=>{
 const choice=e.target.closest?.('[data-ledger-theme-color]');
 if(choice)void saveThemeColor(choice.dataset.ledgerThemeColor,choice.value);
});
document.addEventListener('submit',e=>{
 const form=e.target.closest?.('[data-account-nickname]');
 if(!form)return;
 e.preventDefault();
 void saveAccountNickname(form.dataset.accountNickname,form.elements.namedItem('nickname')?.value);
});
document.addEventListener('click',e=>{
 const button=e.target.closest?.('[data-clear-account-nickname]');
 if(!button)return;
 e.preventDefault();
 void saveAccountNickname(button.dataset.clearAccountNickname,'');
});
async function commitForecastChange(action){
 await reviewCatalogSave.catch(()=>{});
 const current=state(),before=JSON.stringify(current.predictions||{}),operation=++forecastSaveSequence;
 lastForecastUndo=null;
 forecastSaveFeedback('Saving changes…');
 try{
  const result=action();
  const saved=await savePlanning();
  if(live()&&(!saved||saved.saved!==true))throw Error('The predicted transaction was not saved. Please try again.');
  const after=JSON.stringify(current.predictions||{});
  // A saved forecast edit changes financial authority. Expire derived pages
  // without locking navigation or discarding the visible editor.
  if(before!==after){
   forecastCache=null;invalidatePreparedViews();
  }
  // Do not offer to undo a previous bank snapshot, or a now-stale edit.
  if(operation===forecastSaveSequence){
   lastForecastUndo=current===state()&&before!==after?{source:current,before,after}:null;
   forecastSaveFeedback('Saved',Boolean(lastForecastUndo));
  }
  return result;
 }catch(err){
  current.predictions=JSON.parse(before);
  if(operation===forecastSaveSequence){lastForecastUndo=null;forecastSaveFeedback('Save failed');}
  throw err;
 }
}
async function undoLastForecastChange(){
 const undo=lastForecastUndo,current=state();
 if(!undo||undo.source!==current||JSON.stringify(current.predictions||{})!==undo.after){
  lastForecastUndo=null;
  forecastSaveFeedback('Undo unavailable because the predictions have changed.');
  return;
 }
 lastForecastUndo=null;
 const operation=++forecastSaveSequence;
 current.predictions=JSON.parse(undo.before);
 forecastSaveFeedback('Restoring previous predictions…');
 try{
  const saved=await savePlanning();
  if(live()&&(!saved||saved.saved!==true))throw Error('Undo was not saved');
  if(operation===forecastSaveSequence)forecastSaveFeedback('Previous change restored');
  render();
 }catch(error){
  current.predictions=JSON.parse(undo.after);
  if(operation===forecastSaveSequence){
   lastForecastUndo=undo;
   forecastSaveFeedback('Undo could not be saved. Try again.',true);
  }
  render();
 }
}
// Inline rename avoids a second management screen and preserves all private
// category classifications, budgets, merchant lessons and display order.
document.addEventListener('click',e=>{
 const open=e.target.closest?.('[data-history-category-rename-open]');
 const cancel=e.target.closest?.('[data-history-category-rename-cancel]');
 if(!open&&!cancel)return;
 const row=(open||cancel).closest('[data-history-category-item]');
 const form=row?.querySelector('[data-history-category-rename]');
 if(!row||!form)return;
 if(open){
  row.classList.add('renaming');
  form.hidden=false;
  const field=form.querySelector('[name=newCategoryName]');
  field?.focus();field?.select();
 }else{
  form.hidden=true;
  row.classList.remove('renaming');
 }
});
document.addEventListener('submit',async e=>{
 const form=e.target.closest?.('[data-history-category-rename]');
 if(!form)return;
 e.preventDefault();
 const field=form.querySelector('[name=newCategoryName]');
 const from=form.dataset.historyCategoryRename,to=field?.value||'';
 const button=form.querySelector('[type=submit]');
 if(button)button.disabled=true;
 const current=state(),previous={
  predictions:JSON.stringify(current.predictions||{}),
  categoryOverrides:JSON.stringify(current.categoryOverrides||{}),
  learning:JSON.stringify(current.learning||{})
 };
 try{
  const renamed=model.renameCategory(current,from,to);
  const saved=live()?await window.HouseholdLiveSource.renameCategory(renamed.from,renamed.to):
   savePlanning();
  if(live()&&(!saved||saved.saved!==true))throw Error('Category rename was not confirmed');
  if(scheduleCategoryFilter===renamed.from)scheduleCategoryFilter=renamed.to;
  if(historyCategoryFilter===renamed.from)historyCategoryFilter=renamed.to;
  historyCategoryNotice='Renamed '+renamed.from+' to '+renamed.to+'. Assignments and budgets kept.';
  forecastCache=null;
  render();
 }catch(error){
  current.predictions=JSON.parse(previous.predictions);
  current.categoryOverrides=JSON.parse(previous.categoryOverrides);
  current.learning=JSON.parse(previous.learning);
  if(button)button.disabled=false;
  const notice=form.closest('[data-history-category-manager]')?.querySelector('[data-history-category-manage-message]');
  if(notice)notice.textContent=String(error.message||error);
 }
});
// Custom category management belongs in Bank History → Categories, not Bills.
document.addEventListener('submit',async e=>{
 const form=e.target.closest?.('[data-history-category-add]');
 if(!form)return;
 e.preventDefault();
 const field=form.querySelector('[name=categoryName]'),button=form.querySelector('[type=submit]');
 if(button)button.disabled=true;
 try{
  const label=await commitForecastChange(()=>model.addCategory(state(),field.value));
  historyCategoryNotice='Added '+label+'. Select it on any transaction or bill.';
  render();
 }catch(error){
  if(button)button.disabled=false;
  const notice=form.closest('[data-history-category-manager]')?.querySelector('[data-history-category-manage-message]');
  if(notice)notice.textContent=String(error.message||error);
 }
});
document.addEventListener('click',async e=>{
 const button=e.target.closest?.('[data-history-category-delete]');
 if(!button)return;
 const label=button.dataset.historyCategoryDelete;
 if(!window.confirm('Delete "'+label+'"? Its transactions and bills will become Unassigned and appear in Things to check.'))return;
 button.disabled=true;
 try{
  const current=state(),previous={
   predictions:JSON.stringify(current.predictions||{}),
   categoryOverrides:JSON.stringify(current.categoryOverrides||{}),
   learning:JSON.stringify(current.learning||{})
  };
  try{
   model.removeCategory(current,label);
   if(live()){
    const saved=await window.HouseholdLiveSource.deleteCategory(label);
    if(!saved||saved.saved!==true)throw Error('Category deletion was not confirmed');
   }else savePlanning();
  }catch(error){
   current.predictions=JSON.parse(previous.predictions);
   current.categoryOverrides=JSON.parse(previous.categoryOverrides);
   current.learning=JSON.parse(previous.learning);
   throw error;
  }
  if(scheduleCategoryFilter===label)scheduleCategoryFilter='';
  if(historyCategoryFilter===label)historyCategoryFilter='';
  historyCategoryNotice='Deleted '+label+'. Affected items are Unassigned in Things to check.';
  render();
 }catch(error){
  button.disabled=false;
  const notice=button.closest('[data-history-category-manager]')?.querySelector('[data-history-category-manage-message]');
  if(notice)notice.textContent=String(error.message||error);
 }
});
// Store one correction and its conservative merchant lesson as one decision.
// Bank-provided source records and unrelated forecasts are never rewritten here.
async function saveTransactionCategory(id,category,confirm=false,remember=true){
 const current=state(),beforeOverrides=JSON.stringify(current.categoryOverrides||{}),
  beforeLearning=JSON.stringify(current.learning||{}),
  tx=(current.transactions||[]).find(row=>String(row.id)===String(id)),
  willLearn=remember&&tx?.type==='expense'&&!['Other','Uncategorized'].includes(category),
  basis=live()?window.HouseholdLiveSource.categoryEditBasis(current,id,willLearn):null;
 try{
  model.setCategory(current,id,category,confirm);
  const lesson=remember&&tx?.type==='expense'&&!['Other','Uncategorized'].includes(category)?
   model.learnCategory(current,id,category):null;
  const saved=live()?
   await window.HouseholdLiveSource.persistCategory(id,current.categoryOverrides?.[id]??null,Boolean(lesson),basis):
   savePlanning();
  if(live()&&(!saved||saved.saved!==true))throw Error('Category was not saved');
  if(live()&&lesson){
   if(!saved.learningMode)current.learning=JSON.parse(beforeLearning);
   else if(current.learning?.categoryRules?.[lesson.key])
    current.learning.categoryRules[lesson.key].mode=saved.learningMode;
  }
  const posted=(current.transactions||[]).find(row=>String(row.id)===String(id));
  latestCategorySave=posted?{id:String(id),date:String(posted.date||''),category}:null;
  // Once the edit is committed, close the month overlay so its floating
  // options cannot cover the Activity confirmation / View in Budget action.
  historyMonthPickerOpen=false;
  // A category correction changes historical reporting. Refresh only this
  // in-memory projection cache; do not refetch or mutate bank transactions.
  forecastCache=null;
  return lesson;
 }catch(error){
  current.categoryOverrides=JSON.parse(beforeOverrides);
  current.learning=JSON.parse(beforeLearning);
  throw error;
 }
}
// Use exactly the same forecast editor semantics for one or several Review bills.
async function saveIncomingCreditKind(id,kind){
 if(!['income','refund','transfer','card_payment','reset'].includes(kind))
  throw Error('Choose a credit type');
 const current=state(),before=JSON.stringify(current.reviews||{});
 if(live()){
  const saved=await window.HouseholdLiveSource.persistCreditKind(id,kind);
  if(saved?.saved!==true)throw Error('Credit classification was not saved');
 }
 try{
  current.reviews??={};
  current.reviews.transactionKinds={...(current.reviews.transactionKinds||{})};
  if(kind==='reset')delete current.reviews.transactionKinds[id];
  else current.reviews.transactionKinds[id]=kind;
  if(!live())savePlanning();
  // Invalidate all financial interpretations only after the scoped save.
  forecastCache=null;serverPreparedForecast=null;historyDataCache=null;
  invalidatePreparedViews();
 }catch(error){current.reviews=JSON.parse(before);throw error}
}
async function saveReviewPlanCategory(kind,id,chosen){
 await commitForecastChange(()=>{
  if(kind==='schedule')window.HouseholdPlannerTransactions.setScheduleCategory(state(),id,chosen);
  else{
   const group=kind==='oneoff'?state().predictions?.futureTransactionAdds:
    kind==='bill'?state().predictions?.paymentBills:null;
   const entry=(group||[]).find(row=>String(row.id)===String(id));
   if(!entry)throw Error('This bill changed. Refresh and try again.');
   entry.category=chosen;entry.categoryReviewed=true;
  }
 });
}
// Persist review-only decisions in encrypted preferences without rewriting
// bank classifications or the 1,095-day cash projection.
async function persistCategoryReviewDismissals(items,restore=false){
 await reviewCatalogSave.catch(()=>{});
 const prefs=state().predictions,old=JSON.stringify(prefs.categoryReviewDismissals||{});
 prefs.categoryReviewDismissals={...(prefs.categoryReviewDismissals||{})};
 for(const item of items){
  const key=reviewCategoryDecisionKey(item);
  if(restore)delete prefs.categoryReviewDismissals[key];
  else prefs.categoryReviewDismissals[key]='dismissed';
 }
 try{
  const saved=await savePlanning();
  if(live()&&(!saved||saved.saved!==true))throw Error('Dismissal was not saved');
 }catch(error){
  prefs.categoryReviewDismissals=JSON.parse(old);
  throw error;
 }
}
function updateReviewBulkControls(){
 const bar=document.querySelector('.reviews-page [data-review-bulk-toolbar]');
 if(!bar)return;
 const boxes=[...document.querySelectorAll('.reviews-page [data-review-select-row]')],
  checked=boxes.filter(box=>box.checked),
  count=checked.length,
  categories=checked.filter(box=>box.dataset.reviewCreditType==='category').length,
  cards=checked.filter(box=>box.dataset.reviewCreditType==='card').length,
  cash=checked.filter(box=>box.dataset.reviewCreditType==='cash').length,
  credits=cards+cash,
  allShown=boxes.length>0&&boxes.every(box=>box.checked),
  selectAll=bar.querySelector('[data-review-select-all]'),
  clear=bar.querySelector('[data-review-bulk-clear]'),
  picker=bar.querySelector('[data-review-bulk-category]'),
  apply=bar.querySelector('[data-review-bulk-apply]'),
  creditPicker=bar.querySelector('[data-review-bulk-credit]'),
  creditApply=bar.querySelector('[data-review-bulk-credit-apply]'),
  dismiss=bar.querySelector('[data-review-bulk-dismiss]'),
  choices=cards&&cash?
   [['refund','Refund'],['transfer','Other credit / transfer']]:
   cards?[['refund','Refund'],['card_payment','Card payment'],['transfer','Other credit']]:
   cash?[['income','Income'],['refund','Refund'],['transfer','Transfer']]:[];
 const previous=creditPicker.value,
  allowed=choices.map(([value])=>value);
 // Keep a previous selection only if the mix of credit-card and bank-account
 // rows still allows it. Never silently reuse Income on a card credit.
 const choiceSignature=allowed.join('|');
 if(creditPicker.dataset.choiceSignature!==choiceSignature){
  creditPicker.dataset.choiceSignature=choiceSignature;
  creditPicker.innerHTML='<option value="" disabled>Choose credit type</option>'+
   choices.map(([value,label])=>'<option value="'+value+'">'+label+'</option>').join('');
  creditPicker.value=allowed.includes(previous)?previous:'';
 }
 bar.querySelector('[data-review-bulk-count]').textContent=count+' selected';
 selectAll.textContent=allShown?'Deselect shown':'Select all shown';
 selectAll.disabled=reviewBulkSaving||!boxes.length;
 clear.disabled=reviewBulkSaving||!count;
 picker.disabled=reviewBulkSaving||!categories;
 apply.disabled=reviewBulkSaving||!categories||!picker.value;
 creditPicker.disabled=reviewBulkSaving||!credits;
 creditApply.disabled=reviewBulkSaving||!credits||!creditPicker.value;
 if(dismiss)dismiss.disabled=reviewBulkSaving||!count;
 for(const box of boxes)box.disabled=reviewBulkSaving;
}
document.addEventListener('change',e=>{
 if(e.target.matches?.('[data-review-select-row]')){
  if(reviewBulkSaving)return;
  const key=e.target.dataset.reviewCategoryKey;
  if(e.target.checked)reviewCategorySelected.add(key);
  else reviewCategorySelected.delete(key);
  updateReviewBulkControls();return;
 }
 if(e.target.matches?.('[data-review-bulk-category],[data-review-bulk-credit]'))
  updateReviewBulkControls();
});
// Credit identity and spending category are separate owner decisions.
document.addEventListener('change',async e=>{
 const select=e.target;
 if(!select.matches?.('[data-category-review-form] select[name="creditKind"],[data-actual-credit-kind]'))return;
 const id=select.dataset.actualCreditKind||select.closest('[data-category-review-form]')?.dataset.categoryId;
 const kind=String(select.value||''),status=select.closest('[data-category-review-form]')?.querySelector('[data-category-review-status]')||
  select.closest('.transaction-actual-category')?.querySelector('[data-actual-credit-status]');
 if(!id||!['income','refund','transfer','card_payment','reset'].includes(kind))return;
 if(select.disabled)return;
 select.disabled=true;if(status){status.hidden=false;status.textContent='Saving…'}
 try{
  await saveIncomingCreditKind(id,kind);
  reviewNotice=kind==='reset'?'Credit sent back to Review.':
   'Incoming credit confirmed as '+(kind==='card_payment'?'card payment':kind)+'.';
  render();
 }catch(error){
  select.disabled=false;
  select.value=state().reviews?.transactionKinds?.[id]||'';
  if(status){status.hidden=false;status.setAttribute('role','alert');
   status.textContent='Could not save: '+String(error.message||error)}
 }
});
// Selecting a category is explicit approval. The category issue remains
// visible until its private bank override or forecast edit has been saved.
document.addEventListener('change',async e=>{
 const select=e.target.closest?.('[data-actual-transaction-category]');
 if(!select)return;
 const id=select.dataset.actualTransactionCategory,
  status=select.closest('.transaction-actual-category')?.querySelector('[data-actual-category-status]'),
  chosen=model.canonicalCategory(state(),select.value);
 if(!chosen){if(status)status.textContent='Choose a valid category';return}
 select.disabled=true;
 if(status)status.textContent='Saving…';
 try{
  await saveTransactionCategory(id,chosen,true);
  reviewNotice='Category saved.';
  render();
 }catch(error){
  select.disabled=false;
  if(status){status.textContent='Could not save: '+String(error.message||error);
   status.setAttribute('role','alert')}
 }
});
document.addEventListener('change',async e=>{
 const select=e.target;
 if(!select.matches?.('[data-category-review-form] select[name="category"]'))return;
 if(reviewBulkSaving)return;
 const item=select.closest('[data-category-review-form]');
 if(!item||item.dataset.saving==='true')return;
 const kind=item.dataset.categoryKind,id=item.dataset.categoryId,
  chosen=model.canonicalCategory(state(),select.value);
 if(!chosen||chosen==='Uncategorized'){select.value='';return}
 const issues=model.categoryReviewQueue(state()),
  active=[...issues.transactions,...issues.plans].some(row=>row.kind===kind&&row.id===id);
 const overrides=state().categoryOverrides||{},hadOverride=Object.prototype.hasOwnProperty.call(overrides,id),
  source=(state().transactions||[]).find(row=>String(row.id)===id),
  group=kind==='schedule'?state().predictions?.futureRecurringRules:
   kind==='oneoff'?state().predictions?.futureTransactionAdds:state().predictions?.paymentBills,
  plan=(group||[]).find(row=>String(row.id)===id),
  undoChoice={kind,id,hadOverride,oldOverride:overrides[id],
   oldCategory:kind==='transaction'?
    (model.canonicalCategory(state(),source?.category||'Other')||'Other'):
    String(plan?.category||'Uncategorized'),oldReviewed:Boolean(plan?.categoryReviewed)};
 if(!active){
  select.value='';
  setNotice('This item changed. Refresh and try again.');
  return;
 }
 item.dataset.saving='true';
 item.setAttribute('aria-busy','true');
 select.disabled=true;
 const saveStatus=item.querySelector('[data-category-review-status]');
 if(saveStatus)saveStatus.hidden=false;
 const prior=item.querySelector('[data-category-review-error]');
 if(prior)prior.remove();
 try{
  if(kind==='transaction')await saveTransactionCategory(id,chosen,true,false);
  else await saveReviewPlanCategory(kind,id,chosen);
  reviewSkipped.delete(reviewCategoryKey(kind,id));
  reviewLastSave=undoChoice;
  reviewNotice='Category saved.';render();
 }catch(error){
  // Reset to the placeholder for easy retry, including reselecting the same
  // value on iPhone. Never hide an item if persistence was rejected.
  select.disabled=false;
  select.value='';
  if(saveStatus)saveStatus.hidden=true;
  item.dataset.saving='false';
  item.removeAttribute('aria-busy');
  let msg=item.querySelector('[data-category-review-error]');
  if(!msg){msg=document.createElement('small');msg.dataset.categoryReviewError='true';
   msg.setAttribute('role','alert');item.appendChild(msg)}
  msg.textContent='Could not save category: '+String(error.message||error);
 }
});
document.addEventListener('submit',async e=>{
 const form=e.target.closest?.('[data-schedule-new-form],[data-schedule-edit-form]');
 if(!form)return;
 e.preventDefault();
 const submit=form.querySelector('[type=submit]');if(submit)submit.disabled=true;
 try{
  const fields=Object.fromEntries(new FormData(form)),
   T=window.HouseholdPlannerTransactions,s=snapshot(),accounts=activeAccounts(s),
   originatingKey=form.closest('[data-inline-row-wrapper]')?.dataset.paymentKey||'';
  if(form.hasAttribute('data-schedule-new-form')&&!String(fields.merchant||'').trim())
   fields.merchant=String(fields.scheduleLabel||'').trim();
  let savedPlanId='';
  if(form.hasAttribute('data-schedule-new-form')){
   const saved=await commitForecastChange(()=>T.defineRecurring(state(),fields,accounts,s.asOf,null,
    model.records(state()),fields.historyExampleId?[fields.historyExampleId]:[]));
   savedPlanId=saved.id;
   scheduleNotice='Plan created. All its upcoming payments are shown below.';
  }else if(form.hasAttribute('data-schedule-edit-form')){
   const id=form.dataset.scheduleEditForm,r=(state().predictions?.futureRecurringRules||[]).find(x=>x.id===id);
   if(!r)throw Error('This prediction changed. Open it again.');
   const reference={kind:r.kind,recurringRuleId:id,
    sourceAccountId:r.originalAccountId||r.accountId||r.fromAccountId,
    fromAccountId:r.fromAccountId,toAccountId:r.toAccountId,
    accountId:r.accountId,originalMerchant:r.originalMerchant||r.merchant,
    originalType:r.originalType||r.type,sourceAmount:r.matchAmount||r.amount,date:r.sourceAnchorDate||r.anchorDate};
   await commitForecastChange(()=>T.defineRecurring(state(),fields,accounts,s.asOf,reference,model.records(state()),[]));
   savedPlanId=id;
   scheduleNotice='Saved — repeating prediction updated. Individual payment edits remain separate.';
  }
  schedulePreset=null;scheduleRemoveTarget='';
  if(activeTab==='schedules'&&savedPlanId&&!transactionDetail){
   scheduleMode='edit';scheduleTarget=savedPlanId;render();
   const card=[...document.querySelectorAll('[data-schedule-card]')].find(x=>x.dataset.scheduleCard===savedPlanId);
   card?.insertAdjacentHTML('afterbegin','<p class="inline-save-result" role="status">'+escapeHTML(scheduleNotice)+'</p>');
  }else if((activeTab==='history'||activeTab==='activity')&&savedPlanId&&!transactionDetail){
   historyExpandedRuleId=savedPlanId;recurringDraft=null;
   reviewNotice='Saved — repeating prediction updated. Bank records remain unchanged.';
   render();
  }else if(originatingKey&&savedPlanId){
   render();
   confirmInlineSave(originatingKey,'Saved — repeating plan defaults updated.');
  }else if(transactionDetail?.kind==='schedule'&&savedPlanId){
   scheduleMode='edit';scheduleTarget=savedPlanId;
   transactionDetail={kind:'schedule',id:savedPlanId,mode:'edit',selectedKey:''};
   render();
  }else{
   scheduleMode='';scheduleTarget='';transactionDetail=null;
   if(detailOriginTab){activeTab=detailOriginTab;detailOriginTab=null}
   render();
  }
 }catch(error){if(submit)submit.disabled=false;
  scheduleNotice=String(error.message||error);
  // Preserve entered dates/amounts on error; don't reset the form.
  let message=form.querySelector('[data-schedule-error]');
  if(!message){message=document.createElement('p');message.dataset.scheduleError='true';
   message.setAttribute('role','alert');form.appendChild(message)}
  message.textContent=scheduleNotice;
 }
});
document.addEventListener('submit',async e=>{
 const form=e.target.closest('[data-history-filter]');
 if(!form)return;
 e.preventDefault();
 const fields=Object.fromEntries(new FormData(form));
 historySearch=String(fields.search||'').trim().slice(0,100);
 // Submitting a search should dismiss the month popover: otherwise it can
 // overlay the Clear button and trap subsequent taps on narrow screens.
 historyMonthPickerOpen=false;
 historyAccount=String(fields.historyAccount||'all');
 historyCategoryFilter=String(fields.historyCategory||'');
 historySort=['newest','oldest','amount-desc','amount-asc','merchant','category']
  .includes(fields.historySort)?fields.historySort:historySort;
 historyLimit=90;
 renderHistoryFilters(activeTab==='activity'?'activity':'shared');
});
document.addEventListener('submit',async e=>{
 const form=e.target.closest('[data-history-recurring-form]');
 if(!form)return;
 e.preventDefault();
 const button=form.querySelector('button[type="submit"]');
 if(button)button.disabled=true;
 try{
  const draft=recurringDraft;
  if(!draft)throw Error('Select a posted bank payment again');
  const fields=Object.fromEntries(new FormData(form));
  if(fields.date>shiftDay(snapshot().asOf,horizon))
   throw Error('Next payment must fall within the three-year forecast window');
  const linked=fields.type==='transfer',bankType=draft.originalType||draft.sourceRow?.type||draft.type;
  // Future classification is chosen by the owner, not dictated by Plaid.
  // For an actual household transfer, store both account legs as ONE plan,
  // rather than predicting an outgoing debit and unrelated incoming credit.
  const candidate=linked?{
   kind:'movement',fromAccountId:fields.fromAccountId,toAccountId:fields.toAccountId,
   type:'transfer',amount:draft.amount,merchant:draft.merchant,
   date:draft.sourceRow?.date||draft.nextDate,sourceAmount:draft.amount,
   originalMerchant:draft.merchant,bankTransactionId:draft.sourceRow?.id
  }:{
   kind:'event',accountId:draft.accountId,type:bankType,amount:draft.amount,
   merchant:draft.merchant,date:draft.sourceRow?.date||draft.nextDate,
   sourceAmount:draft.amount,originalMerchant:draft.merchant,
   bankTransactionId:draft.sourceRow?.id
  };
  await commitForecastChange(()=>window.HouseholdPlannerTransactions.defineRecurring(
   state(),fields,activeAccounts(snapshot()),snapshot().asOf,candidate,
   model.records(state()),linked?[]:linkedHistoryIds(form)));
  const origin=draft.merchant;
  if(activeTab==='history'||activeTab==='activity'){
   historyExpandedId='';historyExpandedAccount='';historyExpandedRuleId='';
  }
  recurringDraft=null;transactionDetail=null;reviewNotice='Saved recurring forecast for '+origin+'.';
  transactionNotice=reviewNotice;
  const inlineKey=form.closest('[data-inline-row-wrapper]')?.dataset.paymentKey||
   (form.hasAttribute('data-future-edit-form')?form.dataset.futureEditForm:'');
  const savedMessage=form.hasAttribute('data-future-edit-form')?
   (fields.scope==='all'?'Saved — this and future payments updated.':'Saved — only this payment changed.'):null;
  render();
  if(savedMessage)confirmInlineSave(inlineKey,savedMessage);
 }catch(err){
  if(button)button.disabled=false;
  if(showRecurringScheduleChoice(form,err))return;
  let message=form.querySelector('.future-form-error');
  if(!message){
   message=document.createElement('p');message.className='future-form-error';
   message.setAttribute('role','alert');form.appendChild(message);
  }
  message.textContent=String(err.message||err);
 }
});

document.addEventListener('input',e=>{
 const form=e.target.closest?.('[data-whatif-form]');
 if(form)updateWhatIfPreview(form);
});
document.addEventListener('change',e=>{
 const form=e.target.closest?.('[data-whatif-form]');
 if(form)updateWhatIfPreview(form);
});
document.addEventListener('submit',async e=>{
 const form=e.target.closest?.('[data-whatif-form]');
 if(!form)return;
 e.preventDefault();
 const fields=Object.fromEntries(new FormData(form)),summary=window.HouseholdPlannerSummary,
  preview=summary?.previewWhatIf?.(fields),submit=form.querySelector('[type=submit]'),
  error=form.querySelector('[data-whatif-error]');
 if(!preview?.valid||!preview.saveReady){
  if(error)error.textContent=preview?.message||'Complete the payment details.';
  return;
 }
 if(submit)submit.disabled=true;
 try{
  const s=snapshot();
  if(!activeAccounts(s).some(a=>String(a.id)===String(fields.accountId)&&accountType(a)!=='credit'))
   throw Error('Choose a valid checking or savings account.');
  // Check the canonical projected rows again before saving, then reuse the
  // standard saved one-off path for duplicate detection and persistence.
  const fresh=summary.previewWhatIf(fields);
  if(!fresh.valid||!fresh.saveReady)throw Error(fresh.message||'Preview changed. Review again.');
  await commitForecastChange(()=>window.HouseholdPlannerTransactions.add(
   state(),fields,activeAccounts(s),s.asOf));
  transactionDetail=null;
  render();
  summary.navigate(fresh.effectiveDate);
  summary.refreshNotice('One-time payment saved. Balances were recalculated.');
 }catch(err){
  if(submit)submit.disabled=false;
  if(error)error.textContent='Could not save: '+String(err.message||err);
 }
});
document.addEventListener('submit',async e=>{
 const form=e.target.closest('[data-calendar-quick-form]');
 if(!form)return;
 e.preventDefault();
 const button=form.querySelector('[type=submit]');if(button)button.disabled=true;
 try{
  const s=snapshot(),accounts=activeAccounts(s),asOf=s.asOf,
   fields=Object.fromEntries(new FormData(form)),planner=window.HouseholdPlannerTransactions,
   mode=form.dataset.calendarQuickForm;
  if(fields.date>shiftDay(asOf,horizon))
   throw Error('Choose a date inside your forecast window.');
  if(mode==='edit'){
   const key=form.dataset.calendarQuickKey,
    row=futureRows(forecastFor(s),s).find(r=>r.key===key);
   if(!row)throw Error('This prediction changed. Reopen it and try again.');
   if(fields.scope==='all'){
    if(!row.seriesKey||!row.cadence)throw Error('This series cannot be edited here. Open Predictions.');
    const cadence=row.cadence==='twice-monthly'?'twice monthly':row.cadence;
    await commitForecastChange(()=>planner.saveSeriesEdit(
     state(),row.seriesKey,row.baseDate,fields,accounts,asOf,cadence,row.kind));
   }else await commitForecastChange(()=>planner.saveEdit(state(),key,fields,accounts,asOf));
  }else if(mode==='add'){
   if(fields.frequency&&fields.frequency!=='once')
    await commitForecastChange(()=>planner.defineRecurring(
     state(),fields,accounts,asOf,null,model.records(state()),[]));
   else await commitForecastChange(()=>planner.add(state(),fields,accounts,asOf));
  }else throw Error('Unknown calendar action.');
  latestError='';transactionDetail=null;render();
  window.HouseholdPlannerSummary.refreshNotice(mode==='edit'?'Prediction updated. All daily balances recalculated.':
   'Prediction added. All daily balances recalculated.');
 }catch(err){
  if(button)button.disabled=false;
  if(showRecurringScheduleChoice(form,err))return;
  const target=form.querySelector('[data-calendar-error]');
  if(target)target.textContent=String(err.message||err);
 }
});
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'&&historyMonthPickerOpen){
  historyMonthPickerOpen=false;
  const menu=document.querySelector('[data-history-month-menu]');
  if(menu)menu.hidden=true;
  const toggle=document.querySelector('[data-history-month-toggle]');
  toggle?.setAttribute('aria-expanded','false');toggle?.focus();return;
 }
 if(e.key==='Escape'&&document.querySelector('[data-inline-transaction-editor]')){
  closeInlineTransaction();return;
 }
 if(e.key==='Escape'&&transactionDetail){dismissTransaction();return}
 if((e.key==='Enter'||e.key===' ')&&e.target.matches?.('[data-historical-transaction]')){
  e.preventDefault();e.target.click();return;
 }
 if(e.key==='Escape'&&document.querySelector('[data-calendar-quick-form]')){
  window.HouseholdPlannerSummary.closeEditor();
  return;
 }
 if(e.key==='Escape')document.getElementById('planner-menu')?.removeAttribute('open');
});
document.addEventListener('input',e=>{
 const search=e.target.closest?.('[data-history-merchant-search]');
 if(!search)return;
 historyMerchantSearch=String(search.value||'').slice(0,100);
 const root=search.closest('[data-history-merchant-insights]');
 if(!root)return;
 const query=historyMerchantSearch.trim().toLocaleLowerCase('en-US');
 let shown=0,cents=0;
 root.querySelectorAll('[data-history-drill-merchant]').forEach(row=>{
  const matched=String(row.dataset.historyMerchantName||'').toLocaleLowerCase('en-US').includes(query);
  row.hidden=!matched;
  if(matched){shown++;cents+=Number(row.dataset.historyMerchantCents)||0}
 });
 root.querySelector('[data-history-merchant-total]').textContent=
  (cents<0?'−':'')+cash(Math.abs(cents)/100);
 root.querySelector('[data-history-merchant-count]').textContent=String(shown);
 const empty=root.querySelector('[data-history-merchant-empty]');
 if(empty){empty.hidden=shown>0;empty.textContent='No merchants match your search.'}
});
document.addEventListener('change',e=>{
 const selected=e.target.closest?.('[data-history-select]');
 if(selected){
  if(selected.checked)historySelected.add(selected.dataset.historySelect);
  else historySelected.delete(selected.dataset.historySelect);
  selected.closest('.history-actual-row')?.classList.toggle('selected',selected.checked);
  updateHistorySelectionSummary();return;
 }
 const selectAll=e.target.closest?.('[data-history-select-all]');
 if(selectAll){
  document.querySelectorAll('.history-page [data-history-select]').forEach(input=>{
   input.checked=selectAll.checked;
   if(input.checked)historySelected.add(input.dataset.historySelect);
   else historySelected.delete(input.dataset.historySelect);
   input.closest('.history-actual-row')?.classList.toggle('selected',input.checked);
  });
  updateHistorySelectionSummary();return;
 }
 const monthCheckbox=e.target.closest?.('[data-history-month-option]');
 if(monthCheckbox){
  const month=monthCheckbox.value;
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))return;
  if(monthCheckbox.checked)historySelectedMonths.add(month);
  else if(historySelectedMonths.size>1)historySelectedMonths.delete(month);
  else{monthCheckbox.checked=true;return}
  const scroll=monthCheckbox.closest('[data-history-month-list]')?.scrollTop||0;
  historyLimit=90;renderHistoryFilters();
  const monthList=document.querySelector('[data-history-month-list]');
  if(monthList)monthList.scrollTop=scroll;
  document.querySelector('[data-history-month-option][value="'+month+'"]')?.focus({preventScroll:true});
  return;
 }
 if(!e.target.matches?.('[data-calendar-type]'))return;
 const form=e.target.closest('[data-calendar-quick-form]');
 if(form)form.dataset.quickKind=e.target.value;
});

document.addEventListener('submit',async e=>{
 const form=e.target.closest('[data-overdue-date]');
 if(!form)return;
 e.preventDefault();
 const key=form.dataset.overdueDate,button=form.querySelector('button[type="submit"]'),
  snap=snapshot(),item=forecastFor(snap)?.overduePayments?.find(x=>x.key===key),
  detailed=form.dataset.overdueMode==='edit';
 if(!item){reviewNotice='This payment changed or posted. Refresh Review.';render();return}
 const fields=detailed?Object.fromEntries(new FormData(form)):{
  date:form.querySelector('[name=date]')?.value,
  merchant:item.merchant,amount:item.amount,accountId:item.accountId
 };
 const target=String(fields.date||'');
 if(!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(target)||target<=snap.asOf||
  target>shiftDay(snap.asOf,horizon)||
  [0,6].includes(new Date(target+'T12:00:00Z').getUTCDay())){
  reviewNotice='Choose a future business day for this payment.';return render();
 }
 const rule=(state().predictions?.futureRecurringRules||[]).find(r=>String(r.id)===String(item.ruleId)),
  transactionType=rule?.type==='transfer'?'transfer':'expense';
 if(button)button.disabled=true;
 try{
  await commitForecastChange(()=>window.HouseholdPlannerTransactions.saveEdit(
   state(),key,{...fields,type:transactionType,
    ...(transactionType==='transfer'?{cashDirection:'out'}:{})},
   activeAccounts(snap),snap.asOf));
  overdueEditKey='';transactionDetail=null;
  reviewNotice=(detailed?'Updated':'Moved')+' only this unpaid payment to '+dayLabel(target)+
   '. Other recurring dates and bank transactions are unchanged.';
  render();
 }catch(error){
  if(button)button.disabled=false;
  reviewNotice='Could not change this payment: '+String(error.message||error);
  const errorNode=form.querySelector('[role=alert]')||document.createElement('p');
  errorNode.setAttribute('role','alert');errorNode.textContent=reviewNotice;
  if(!errorNode.isConnected)form.appendChild(errorNode);
 }
});
document.addEventListener('submit',async e=>{
 const form=e.target.closest('[data-future-edit-form],[data-future-new-form],[data-warning-form],[data-overdue-cutoff-form]');
 if(!form)return;
 e.preventDefault();
 const button=form.querySelector('button[type="submit"]');
 if(button)button.disabled=true;
 const fields=Object.fromEntries(new FormData(form));
 // Rebuilding the Budget after a forecast save used to collapse its list.
 // Retain only its presentation state, never a stale copy of its amounts.
 const expandedBudget=activeTab==='history'&&form.hasAttribute('data-future-edit-form')?
  [...document.querySelectorAll('[data-history-budget-details]:not([hidden])')].map(el=>el.dataset.historyBudgetDetails):[];
 try{
  const s=snapshot(),accounts=activeAccounts(s),asOf=s.asOf||dateToday(),planner=window.HouseholdPlannerTransactions;
  if(form.hasAttribute('data-future-new-form')||form.hasAttribute('data-future-edit-form')){
   if(fields.date>shiftDay(asOf,horizon))throw Error('Choose a date within the next '+horizon+' forecast days.');
  }
  if(form.hasAttribute('data-future-edit-form')){
   const key=form.dataset.futureEditForm;
   const row=futureRows(forecastFor(s),s).find(item=>item.key===key);
   if(!row)throw Error('Forecast changed. Reopen the payment and try again.');
   if(fields.scope==='all'){
    const examples=linkedHistoryIds(form);
    await commitForecastChange(()=>{
     const existingRows=futureRows(forecastFor(s),s);
     const existingCadence=cadenceOption(row.cadence);
     // Converting an inferred payroll phase to an explicit recurring rule
     // must retain its distinct four-week identity.
     const useSeries=Boolean(!row.recurringRuleId&&row.seriesKey&&
      fields.frequency===existingCadence&&row.cadence&&!row.addedId&&
      !form.dataset.historyLinksChanged&&
      row.amountEstimate!=='four-week-paycheck');
     const saveCadence=row.cadence==='twice-monthly'?'twice monthly':row.cadence;
     const result=useSeries?
      planner.saveSeriesEdit(state(),row.seriesKey,row.baseDate,fields,accounts,asOf,saveCadence,row.kind):
      planner.defineRecurring(state(),{...fields,resetAmountWindows:'on'},
       accounts,asOf,row,model.records(state()),examples);
     const edits=state().predictions.futureTransactionEdits||{};
     for(const other of existingRows){
      // A confirmed plan's individually edited dates are independent.
      // Updating repeating defaults may replace the selected date's override,
      // but must never silently erase a different dated exception.
      if(other.key===row.key||
       !row.recurringRuleId&&row.seriesKey&&other.seriesKey===row.seriesKey&&
        other.baseDate>=row.baseDate)
       delete edits[other.key];
     }
     // Replacing inferred recurrence with an explicit schedule makes the old
     // per-series edit unnecessary; the confirmed rule is authoritative.
     if(!useSeries&&row.seriesKey)delete state().predictions.futureSeriesEdits?.[row.seriesKey];
     return result;
    });
    transactionNotice='Saved recurring prediction. All matching future payments will be forecast.';
   }else{
    await commitForecastChange(()=>planner.saveEdit(state(),key,fields,accounts,asOf));
    transactionNotice='Updated only this predicted payment.';
   }
   editingKey='';restoreScheduleAfterOccurrence();
  }else if(form.hasAttribute('data-future-new-form')){
   if(fields.frequency&&fields.frequency!=='once'){
    await commitForecastChange(()=>planner.defineRecurring(state(),fields,accounts,asOf,
     null,model.records(state()),linkedHistoryIds(form)));
    transactionNotice='Recurring payment created. Future occurrences were added to the forecast.';
   }else{
    await commitForecastChange(()=>planner.add(state(),fields,accounts,asOf));
    transactionNotice='Future transaction added to the selected account.';
   }
   showNewTransaction=false;mortgageDraft=null;
  }else if(form.hasAttribute('data-overdue-cutoff-form')){
   const raw=String(fields.overdueSkipDays??'').trim(),value=Number(raw);
   if(!raw||!window.HouseholdFutureLedger.validOverdueSkipDays(value))
    throw Error('Enter a whole number from 1 to 60 calendar days.');
   await commitForecastChange(()=>{state().predictions.overdueSkipDays=value});
   transactionNotice='Missing transaction cutoff saved.';
  }else if(form.hasAttribute('data-warning-form')){
   const raw=String(fields.warnBelow??'').trim(),value=Number(raw);
   if(!raw||!Number.isInteger(value)||value<0||value>999999999)
    throw Error('Enter a valid whole-dollar warning amount.');
   await commitForecastChange(()=>{
    state().predictions.warnBelow=value;
    model.setCashCushion(state(),value);
    state().predictions.lowAlertThreshold=value; // keep old saved readers in sync
   });
   transactionNotice='Low-balance warning saved.';
  }
  render();
  if(expandedBudget.length&&activeTab==='history'){
   for(const category of document.querySelectorAll('[data-history-category-row]')){
    if(!expandedBudget.includes(category.dataset.historyCategoryRow))continue;
    const trigger=category.querySelector('[data-history-drill-category]');
    if(trigger?.getAttribute('aria-expanded')==='false')trigger.click();
   }
  }
  if(form.hasAttribute('data-future-edit-form')&&fields.scope!=='all'){
   const current=snapshot(),row=futureRows(forecastFor(current),current)
    .find(item=>item.key===form.dataset.futureEditForm);
   if(row)forecastSaveFeedback('Saved · Expected '+dateLong(row.date),Boolean(lastForecastUndo));
   else forecastSaveFeedback('Saved · No longer in the current forecast',Boolean(lastForecastUndo));
  }
 }catch(err){
  if(button)button.disabled=false;
  if(showRecurringScheduleChoice(form,err))return;
  let error=form.querySelector('.future-form-error');
  if(!error){error=document.createElement('p');error.className='future-form-error';error.setAttribute('role','alert');form.appendChild(error)}
  error.textContent=String(err.message||err);
 }
});
document.addEventListener('submit',async e=>{
 const form=e.target.closest('[data-card-rule]');
 if(!form)return;
 e.preventDefault();
 const button=form.querySelector('button[type="submit"]');if(button)button.disabled=true;
 try{
  const cardId=form.dataset.cardRule,fields=Object.fromEntries(new FormData(form));
  const banks=activeAccounts(snapshot());
  const card=banks.find(a=>String(a.id)===cardId&&accountType(a)==='credit');
  const from=banks.find(a=>String(a.id)===fields.fromAccountId&&accountType(a)==='cash');
  if(!card||fields.autopayEnabled==='yes'&&!from)
   throw Error('Select the card and the checking/savings account that pays it');
  if(fields.nextPaymentDate<=dateToday())throw Error('Enter the next future withdrawal date');
  if(fields.nextPaymentDate>fields.nextDueDate)
   throw Error('The payment should not be after the card due date');
  if(!fields.autopayEnabled||!fields.method)
   throw Error('Choose autopay yes/no and a payment amount method');
  if(fields.method==='minimum'&&!(Number(fields.minimumAmount)>0))
   throw Error('Enter the minimum payment amount');
  if(fields.method==='fixed'&&!(Number(fields.fixedAmount)>0))
   throw Error('Enter the fixed payment amount');
  const rule={...fields,closingDay:Number(fields.billingEndDate.slice(-2)),
   lastStatementClose:fields.billingEndDate};
  await commitForecastChange(()=>window.HouseholdLedgerData.setCardPaymentRule(state(),cardId,rule));
  latestError='';render();document.getElementById('card-autopay')?.setAttribute('open','');
 }catch(err){
  if(button)button.disabled=false;
  let error=form.querySelector('.future-form-error');
  if(!error){error=document.createElement('p');error.className='future-form-error';error.setAttribute('role','alert');form.appendChild(error)}
  error.textContent=String(err.message||err);
 }
});
document.addEventListener('input',e=>{
 if(e.target.matches?.('[data-schedule-search]')){
  scheduleSearch=e.target.value;
  applyScheduleSearch(document.querySelector('#planner-main'));return;
 }
 if(e.target.matches?.('[data-history-link-search],[data-future-new-form] [name=merchant],'+
  '[data-future-edit-form] [name=merchant],[data-history-recurring-form] [name=merchant]')){
  const form=e.target.closest('form');updateHistoryLinks(form);
 }
});
// Save the Budget-specific visual order as a private planning preference.
 // Never update source transactions, budgets, or canonical forecasts.
function visibleBudgetCategoryOrder(){
 return [...document.querySelectorAll('.history-category-legend > [data-history-category-row]')]
  .map(row=>row.dataset.historyCategoryRow);
}
async function saveBudgetCategoryOrder(){
 if(historyCategoryOrderBusy)return;
 const next=visibleBudgetCategoryOrder();
 if(!next.length||new Set(next).size!==next.length)return;
 const prefs=state().predictions??={},
  original=Array.isArray(prefs.categoryDisplayOrder)?[...prefs.categoryDisplayOrder]:[];
 if(JSON.stringify(next)===JSON.stringify(original))return;
 historyCategoryOrderBusy=true;
 prefs.categoryDisplayOrder=next;
 try{
  const result=await savePlanning();
  if(live()&&(!result||result.saved!==true))throw Error('Category order save was not confirmed');
  historyBudgetMessage='';
 }catch(error){
  prefs.categoryDisplayOrder=original;
  historyBudgetMessage='Could not save category order. Try again.';
 }finally{
  historyCategoryOrderBusy=false;
  renderHistoryFilters('budget');
 }
}
document.addEventListener('pointerdown',e=>{
 const handle=e.target.closest?.('[data-history-category-handle]');
 if(!handle||e.button!==0||!e.isPrimary||historyBudgetBusy||historyCategoryOrderBusy)return;
 const row=handle.closest('[data-history-category-row]');
 if(!row)return;
 historyCategoryDrag={handle,row,pointerId:e.pointerId,startX:e.clientX,startY:e.clientY,moved:false};
 handle.setPointerCapture(e.pointerId);
 handle.focus();
 e.preventDefault();
});
document.addEventListener('pointermove',e=>{
 const drag=historyCategoryDrag;
 if(!drag||e.pointerId!==drag.pointerId)return;
 if(!drag.moved&&Math.hypot(e.clientX-drag.startX,e.clientY-drag.startY)<5)return;
 drag.moved=true;
 drag.row.classList.add('category-dragging');
 const hover=document.elementFromPoint(e.clientX,e.clientY)?.closest?.('[data-history-category-row]');
 if(!hover||hover===drag.row||hover.parentElement!==drag.row.parentElement)return;
 const midpoint=hover.getBoundingClientRect();
 if(e.clientY<midpoint.top+midpoint.height/2)hover.before(drag.row);
 else hover.after(drag.row);
});
document.addEventListener('pointerup',e=>{
 const drag=historyCategoryDrag;
 if(!drag||e.pointerId!==drag.pointerId)return;
 historyCategoryDrag=null;
 drag.row.classList.remove('category-dragging');
 if(drag.moved)void saveBudgetCategoryOrder();
});
document.addEventListener('pointercancel',e=>{
 if(!historyCategoryDrag||e.pointerId!==historyCategoryDrag.pointerId)return;
 historyCategoryDrag=null;
 renderHistoryFilters('budget'); // No financial input changed.
});
document.addEventListener('keydown',e=>{
 const handle=e.target.closest?.('[data-history-category-handle]');
 if(!handle||!['ArrowUp','ArrowDown'].includes(e.key))return;
 e.preventDefault();
 if(historyBudgetBusy||historyCategoryOrderBusy)return;
 const row=handle.closest('[data-history-category-row]');
 const other=e.key==='ArrowUp'?row?.previousElementSibling:row?.nextElementSibling;
 if(!other?.matches('[data-history-category-row]'))return;
 if(e.key==='ArrowUp')other.before(row);else other.after(row);
 const name=handle.dataset.historyCategoryHandle;
 void saveBudgetCategoryOrder().then(()=>{
  [...document.querySelectorAll('[data-history-category-handle]')]
   .find(el=>el.dataset.historyCategoryHandle===name)?.focus();
 });
});
document.addEventListener('change',async e=>{
 const budgetInput=e.target.closest?.('[data-history-budget]');
 if(budgetInput){
  if(historyBudgetBusy)return;
  const category=String(budgetInput.dataset.historyBudget||''),
   raw=String(budgetInput.value||'').trim(),
   value=raw===''?null:Number(raw);
  const invalid=!category||['__proto__','constructor','prototype'].includes(category)||
   (raw!==''&&(!Number.isFinite(value)||value<0||value>999999999||
    Math.abs(value*100-Math.round(value*100))>1e-6));
  if(invalid){
   budgetInput.setCustomValidity('Enter a nonnegative dollar amount with up to two decimal places.');
   budgetInput.reportValidity();return;
  }
  budgetInput.setCustomValidity('');
  const prefs=state().predictions??={},
   before=JSON.stringify(prefs.categoryMonthlyBudgets||{}),
   old=JSON.parse(before),next={...old};
  if(value===null)delete next[category];
  else next[category]=Math.round(value*100)/100;
  if(JSON.stringify(next)===before)return;
  historyBudgetBusy=true;
  document.querySelectorAll('[data-history-budget]').forEach(input=>input.disabled=true);
  historyBudgetMessage='Saving budget…';
  const managerWasOpen=!!budgetInput.closest('[data-history-category-manager]')?.open;
  try{
   // Saves private planning preferences, never bank facts or forecast entries.
   prefs.categoryMonthlyBudgets=next;
   const result=await savePlanning();
   if(live()&&(!result||result.saved!==true))throw Error('Budget save was not confirmed');
   historyBudgetMessage='Monthly budget saved';
   renderHistoryFilters('budget-summary');
   if(managerWasOpen){
    const manager=document.querySelector('[data-history-category-manager]');
    if(manager)manager.open=true;
    const refreshed=[...document.querySelectorAll('[data-history-budget]')]
     .find(input=>input.dataset.historyBudget===category);
    refreshed?.focus({preventScroll:true});
   }
  }catch(err){
   prefs.categoryMonthlyBudgets=old;
   historyBudgetMessage='Could not save budget. Try again.';
   document.querySelectorAll('[data-history-budget]').forEach(input=>input.disabled=false);
   const alert=document.createElement('span');
   alert.className='history-budget-error';alert.setAttribute('role','alert');
   alert.textContent='Could not save: '+String(err.message||err);
   budgetInput.closest('.history-manager-budget')?.appendChild(alert);
  }finally{historyBudgetBusy=false;}
  return;
 }
 const historyCategory=e.target.closest?.('[data-history-category]');
 if(historyCategory){
  const id=historyCategory.dataset.historyCategory,
   current=(state().transactions||[]).find(t=>String(t.id)===String(id)),
   originalCategory=current?model.categoryFor(state(),id):null;
  if(!current||!originalCategory){historyCategory.value=originalCategory||'Other';return}
  if(historyCategory.value===originalCategory)return;
  historyCategory.disabled=true;
  try{
   // A correction may teach uncertain future transactions at this merchant
   // without editing original bank facts or the predicted balance.
   await saveTransactionCategory(id,historyCategory.value);
   reviewNotice='';latestError='';render();
   document.querySelectorAll('[data-history-category]').forEach(select=>{
    if(select.dataset.historyCategory===id)select.focus({preventScroll:true});
   });
  }catch(err){
   historyCategory.disabled=false;historyCategory.value=originalCategory;
   const alert=document.createElement('span');alert.className='history-category-error';
   alert.setAttribute('role','alert');alert.textContent='Could not save category: '+String(err.message||err);
   historyCategory.parentElement.appendChild(alert);
  }
  return;
 }
 const quick=e.target.closest?.('[data-schedule-quick-category]');
 if(quick){
  const id=quick.dataset.scheduleQuickCategory,
   saved=(state().predictions?.futureRecurringRules||[]).find(rule=>String(rule.id)===String(id)),
   original=saved?.category||'Uncategorized',
   form=document.querySelector('[data-schedule-edit-form],[data-schedule-new-form]');
  if(!saved){quick.value=original;setNotice('Prediction changed. Refresh and try again.');return}
  if(quick.value===original)return;
  const dirty=form&&[...form.querySelectorAll('input,select,textarea')].some(field=>{
   if(field.type==='hidden')return false;
   if(field.type==='checkbox'||field.type==='radio')return field.checked!==field.defaultChecked;
   if(field.tagName==='SELECT')return [...field.options].some(o=>o.selected!==o.defaultSelected);
   return field.value!==field.defaultValue;
  });
  if(dirty&&!window.confirm('Discard unsaved prediction edits to change this category?')){
   quick.value=original;return;
  }
  quick.disabled=true;
  try{
   await commitForecastChange(()=>window.HouseholdPlannerTransactions.setScheduleCategory(state(),id,quick.value));
   scheduleNotice='';
   render();
   [...document.querySelectorAll('[data-schedule-quick-category]')].find(el=>
    el.dataset.scheduleQuickCategory===id)?.focus({preventScroll:true});
  }catch(err){quick.disabled=false;quick.value=original;
   scheduleNotice='Could not save category: '+String(err.message||err);
   const note=document.querySelector('.future-notice');
   if(note)note.textContent=scheduleNotice;
   else{quick.insertAdjacentHTML('afterend','<span class="schedule-quick-error" role="alert">'+
    escapeHTML(scheduleNotice)+'</span>');}
  }
  return;
 }
 if(e.target.matches?.('[data-review-focus]')){
  const next=e.target.value;
  if(!['all','payments','earlier','suggestions','categories'].includes(next))return;
  const dirty=reviewFormDirty()||
   [...document.querySelectorAll('.reviews-page [data-overdue-date]')].some(form=>
    [...form.querySelectorAll('input,select,textarea')].some(field=>
     field.type!=='hidden'&&field.value!==field.defaultValue));
  if(dirty&&!window.confirm('Discard unsaved review changes to filter tasks?')){
   e.target.value=reviewPane;return;
  }
  recurringDraft=null;overdueEditKey='';reviewPane=next;
  switchExistingPane('data-review-tab','data-review-pane',next);
  return;
 }
 if(e.target.matches?.('[data-review-sort]')){
  const next=e.target.value;
  if(!['newest','oldest','amount-desc','amount-asc','merchant'].includes(next))return;
  const overdueDirty=[...document.querySelectorAll('.reviews-page [data-overdue-date]')]
   .some(form=>[...form.querySelectorAll('input,select,textarea')].some(field=>{
    if(field.type==='hidden')return false;
    return field.value!==field.defaultValue;
   }));
  if((reviewFormDirty()||overdueDirty)&&
   !window.confirm('Discard unsaved review edits to sort Things to check?')){
   e.target.value=reviewSort;return;
  }
  reviewSort=next;categoryReviewLimit=40;
  renderReviewFilters();return;
 }
 const statementAccount=e.target.closest?.('[data-bills-statement-account]');
 if(statementAccount){
  billsStatementAccount=statementAccount.value;
  billsStatementPeriod=''; // New card selects its current/open or nearest cycle.
  renderScheduleFilters();return;
 }
 const statementPeriod=e.target.closest?.('[data-bills-statement-period]');
 if(statementPeriod){
  billsStatementPeriod=statementPeriod.value;
  renderScheduleFilters();return;
 }
 const billsMonth=e.target.closest?.('[data-bills-month]');
 if(billsMonth){
  const selected=billsMonth.value,
   available=new Set([...billsMonth.options].map(opt=>opt.value));
  if(selected&&!available.has(selected)){billsMonth.value=billsSelectedMonth;return}
  if((recurrenceFormDirty('.schedule-page [data-schedule-edit-form]')||
      recurrenceFormDirty('.schedule-page [data-schedule-new-form]'))&&
      !window.confirm('Discard unsaved prediction changes?')){
   billsMonth.value=billsSelectedMonth;return;
  }
  billsSelectedMonth=selected;
  scheduleMode='';scheduleTarget='';scheduleRemoveTarget='';
  renderScheduleFilters();return;
 }
 const kindFilter=e.target.closest?.('[data-schedule-kind-filter]');
 const sorter=e.target.closest?.('[data-schedule-sort]'),
  filter=e.target.closest?.('[data-schedule-category-filter]'),
  schedulePicker=e.target.name==='scheduleAccount'?e.target:null;
 if(sorter||filter||schedulePicker||kindFilter){
  const nextSort=sorter?sorter.value:scheduleSort,
   nextFilter=filter?filter.value:scheduleCategoryFilter,
   nextAccount=schedulePicker?schedulePicker.value:scheduleAccount,
   edit=document.querySelector('[data-schedule-edit-form],[data-schedule-new-form]');
  const dirty=edit&&[...edit.querySelectorAll('input,select,textarea')].some(field=>{
   if(field.type==='hidden')return false;
   if(field.type==='checkbox'||field.type==='radio')return field.checked!==field.defaultChecked;
   if(field.tagName==='SELECT')return [...field.options].some(o=>o.selected!==o.defaultSelected);
   return field.value!==field.defaultValue;
  });
  if(dirty&&!window.confirm('Discard unsaved prediction edits to reorganize the list?')){
   e.target.value=kindFilter?scheduleKindFilter:sorter?scheduleSort:schedulePicker?scheduleAccount:scheduleCategoryFilter;return;
  }
  scheduleSort=nextSort;scheduleCategoryFilter=nextFilter;scheduleAccount=nextAccount;
  if(kindFilter)scheduleKindFilter=kindFilter.value;
  scheduleMode='';scheduleTarget='';transactionDetail=null;renderScheduleFilters();return;
 }
 if(e.target.name==='separateSchedule'&&e.target.checked){
  const form=e.target.closest?.('[data-history-recurring-form]');
  // A second bill cannot claim the historical examples already associated
  // with its sibling merely because the payee name is identical.
  if(form&&recurringDraft?.sourceRow?.id){
   form.dataset.linkedExampleIds=JSON.stringify([String(recurringDraft.sourceRow.id)]);
   form.dataset.historyLinksChanged='1';
   updateHistoryLinks(form);
  }
  return;
 }
  if(e.target.matches?.('[data-schedule-type]')){
  const form=e.target.closest('form'),transfer=e.target.value==='transfer';
  form?.querySelectorAll('.schedule-transfer-account').forEach(el=>el.hidden=!transfer);
  const single=form?.querySelector('.schedule-single-account');if(single)single.hidden=transfer;
  if(transfer)form?.querySelector('[data-schedule-advanced]')?.setAttribute('open','');
  return;
 }
 if(e.target.matches?.('[data-card-rule] [name=method],[data-card-rule] [name=autopayEnabled]')){
  configureCardFields(e.target.closest('[data-card-rule]'));return;
 }
 if(e.target.matches?.('[data-history-example]')){
  const form=e.target.closest('form'),chosen=checkedHistoryIds(form),
   id=e.target.value;
  if(e.target.checked)chosen.add(id);else chosen.delete(id);
  form.dataset.linkedExampleIds=JSON.stringify([...chosen]);
  form.dataset.historyLinksChanged='1';
  updateHistoryLinks(form);return;
 }
 if(e.target.matches?.('[data-new-history-link] [data-frequency]')){
  const form=e.target.closest('form'),holder=form?.querySelector('[data-new-history-link]');
  if(holder){holder.hidden=e.target.value==='once';updateHistoryLinks(form)}
 }
 if(e.target.matches?.('[data-history-link]')||e.target.name==='accountId'||
  e.target.name==='fromAccountId'||e.target.name==='type')updateHistoryLinks(e.target.closest('form'));
 if(e.target.id==='history-recurrence-type'){
  const form=e.target.closest('form'),transfer=e.target.value==='transfer';
  form?.querySelectorAll('.history-transfer-only').forEach(el=>el.hidden=!transfer);
  const single=form?.querySelector('.history-single-account');
  if(single)single.hidden=transfer;
  updateHistoryLinks(form);
  return;
 }
 if(e.target.matches?.('[data-history-category-filter]')){
  const next=e.target.value;
  if(recurrenceFormDirty('.history-page [data-history-inline-detail] form')&&
   !window.confirm('Discard unsaved prediction changes to filter bank history?')){
   e.target.value=historyCategoryFilter;return;
  }
  historyCategoryFilter=next;historyLimit=90;
  historyExpandedId='';historyExpandedAccount='';historyExpandedRuleId='';recurringDraft=null;
  renderHistoryFilters('activity');return;
 }
 if(e.target.matches?.('[data-history-sort]')){
  const next=e.target.value;
  if(!['newest','oldest','amount-desc','amount-asc','merchant','category'].includes(next))return;
  if(recurrenceFormDirty('.history-page [data-history-inline-detail] form')&&
   !window.confirm('Discard unsaved prediction changes to sort bank activity?')){
   e.target.value=historySort;return;
  }
  historySort=next;historyLimit=90;
  historyExpandedId='';historyExpandedAccount='';historyExpandedRuleId='';recurringDraft=null;
  renderHistoryFilters('activity');return;
 }
 if(e.target.name==='historyAccount'){
  historyAccount=e.target.value;historyLimit=90;renderHistoryFilters();return;
 }
 if(e.target.name==='scope'){
  const form=e.target.closest('[data-future-edit-form]');
  const impact=form?.closest('[data-inline-transaction-editor]')?.querySelector('[data-edit-impact]')||
   document.querySelector('[data-edit-impact]');
  if(impact)impact.textContent=e.target.value==='all'?
   'All future payments will change. Bank records stay unchanged.':
   'Only this payment will change.';
  const section=form?.querySelector('.future-repeat-fields');
  if(section)section.hidden=e.target.value!=='all';
  if(e.target.value==='all')updateHistoryLinks(form);
  return;
 }
 if(e.target.matches?.('[data-schedule-new-form] [name=date],[data-schedule-edit-form] [name=date]')){
  const holder=e.target.closest('form')?.querySelector('[data-schedule-posting-date]'),
   posted=window.HouseholdPlannerTransactions.forecastBusinessDate(e.target.value,snapshot().asOf);
  if(holder){holder.hidden=posted===e.target.value;holder.textContent=holder.hidden?'':'On Calendar: '+dateLong(posted)}
  return;
 }
 if(e.target.matches?.('[data-frequency]')){
  const form=e.target.closest('form');
  const second=form?.querySelector('.future-second-day');
  if(second)second.hidden=e.target.value!=='twice-monthly';
  if(e.target.value==='twice-monthly'&&form?.matches?.('[data-schedule-new-form],[data-schedule-edit-form]'))
   form.querySelector('[data-schedule-advanced]')?.setAttribute('open','');
  const holder=form?.querySelector('[data-new-history-link]');
  if(holder){holder.hidden=e.target.value==='once';updateHistoryLinks(form)}
  return;
 }
 if(e.target.id==='transaction-filter'){
  transactionFilter=e.target.value;editingKey='';showNewTransaction=false;render();return;
 }
 if(e.target.id==='new-future-type'){
  const transfer=e.target.value==='transfer',form=e.target.closest('form');
  form?.querySelectorAll('.future-transfer-only').forEach(el=>el.hidden=!transfer);
  const ordinary=form?.querySelector('.new-standard-account');if(ordinary)ordinary.hidden=transfer;
  updateHistoryLinks(form);
  return;
 }
 if(e.target.id==='summary-account'){
  // Calendar account scope is presentation-only. Use the already prepared
  // canonical forecast; do not rebuild every tab on a dropdown change.
  if(activeTab==='summary'&&
    window.HouseholdPlannerSummary?.setCalendarScope?.(e.target.value))return;
  selectedAccount=e.target.value;render();return;
 }
});
document.addEventListener('change',e=>{
 if(e.target?.id!=='ledger-opening-page')return;
 const selected=e.target.value;
 if(OPENING_PAGES.some(([id])=>id===selected))
  localStorage.setItem(OPENING_PAGE_KEY,selected);
});
if(available()){
 window.HouseholdLiveSource.bind({
  render,
  enterReal(newState,newSnapshot,prepared){forecastCache=null;serverPreparedForecast=prepared||null;liveState=newState;liveSnapshot=newSnapshot;selectedAccount=null;window.HouseholdPlannerSummary?.setCalendarScope?.('all',false);latestError='';clearAudit()},
  enterDemo(){forecastCache=null;serverPreparedForecast=null;liveState=null;liveSnapshot=null;selectedAccount=null;window.HouseholdPlannerSummary?.setCalendarScope?.('all',false);clearAudit()},
  enterUnavailable(){forecastCache=null;serverPreparedForecast=null;liveState=null;liveSnapshot=null;selectedAccount=null;window.HouseholdPlannerSummary?.setCalendarScope?.('all',false);clearAudit()}
 });
}else{
 $('ledger-mode-switch').querySelector('option[value="real"]').disabled=true;
}
render();
// /healthz reveals only the currently running server revision; a GitHub merge
// is never treated as proof that the private Render service deployed it.
if(typeof fetch==='function')fetch('/healthz',{cache:'no-store'}).then(async response=>{
 if(!response.ok)return null;
 const data=await response.json();
 return data?.commit&&/^[a-f0-9]{40}$/i.test(data.commit)?data.commit:null;
}).then(sha=>{
 const target=document.getElementById('deployment-version');
 if(target)target.textContent=sha?'Focused Review v1 · Render '+sha.slice(0,9):'Focused Review v1 · Server unverified';
}).catch(()=>{});
})();
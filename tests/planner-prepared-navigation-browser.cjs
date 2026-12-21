'use strict';
// All fixtures are fictional. Visited DOM never persists outside this browser tab.
const assert=require('node:assert/strict'),path=require('node:path');
const {spawn}=require('node:child_process');
const {chromium,webkit}=require('./browser-harness.cjs');
module.exports=(async()=>{
 const port=19026,url='http://127.0.0.1:'+port+'/index.html';
 const server=spawn('python3',['-m','http.server',String(port),'--bind','127.0.0.1'],{
  cwd:path.resolve(__dirname,'..'),stdio:'ignore'
 });
 let chrome,iphone;
 const ready=async()=>{
  for(let i=0;i<90;i++){
   try{if((await fetch(url)).ok)return}catch{}
   await new Promise(r=>setTimeout(r,100));
  }
  throw Error('Fictional web server not ready');
 };
 try{
  await ready();
  chrome=await chromium.launch({headless:true});
  iphone=await webkit.launch({headless:true});
  for(const [browser,device] of [[chrome,'desktop Chromium'],[iphone,'iPhone WebKit']]){
   const context=await browser.newContext({viewport:device.startsWith('iPhone')?
    {width:390,height:844}:{width:1280,height:900}});
   const page=await context.newPage(),errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   // The fictional feed ends October 15. Anchor navigation to that fixture
   // so its expected rows do not age out of the real recurrence window.
   await page.clock.setFixedTime(new Date('2026-10-20T12:00:00Z'));
   await page.goto(url,{waitUntil:'load'});
   await page.locator('.summary-page').waitFor({state:'attached'});
   assert.equal(await page.locator('#planner-loading').count(),1,
    'Initial load has a full-screen preparation gate');
   const initialMonth=await page.locator('.calendar-month-title').innerText();
   await page.waitForFunction(()=>window.HouseholdAllViewsReady?.(),null,{timeout:35000});
   const readyMs=Math.round(await page.evaluate(()=>performance.now()));
   console.log(device+' fictional full Ledger, navigation start to verified prepared pages: '+readyMs+' ms');
   assert.equal(await page.locator('#planner-loading').isHidden(),true,
    'The opening curtain is removed after all financial pages are prepared');
   assert.deepEqual(await page.evaluate(()=>window.HouseholdPreparedViewStatus().sort()),
    ['activity','history','reviews','schedules','settings','summary'],
    'All six distinct destinations must be ready before the opening curtain closes');
   assert.deepEqual(await page.evaluate(()=>window.HouseholdPreparedSpendingStatus().sort()),
    ['merchants','sizes','summary'],
    'Merchants, Purchase Sizes and Spending Summary must also be prepared at startup');
   assert.equal(await page.locator('.summary-page').count(),1,
    'Preparation never replaces the visible Home calendar');
   assert.equal(await page.locator('[data-summary-trust]').count(),1,
    'Home explains forecast assumptions using the existing projection');
   assert.equal(await page.locator('[data-summary-trust]').evaluate(el=>el.open),false,
    'Forecast explanation stays collapsed on Home');
   assert.match(await page.locator('[data-summary-trust]').textContent(),/Excludes everyday unplanned spending/);
   await page.locator('[data-summary-trust] > summary').click();
   assert.equal(await page.locator('[data-summary-trust]').evaluate(el=>el.open),true,
    'Forecast explanation opens without changing balances');

   assert.equal(await page.locator('.calendar-month-title').innerText(),initialMonth,
    'Background preparation never changes the selected calendar month');
   // One Home calendar and one Upcoming list; no separate Trend
   // destination and no Bills-only / All-expected duplicate presentation.
   const beforeNested=await page.evaluate(()=>({
    epoch:window.HouseholdPreparedViewGeneration(),
    forecast:window.HouseholdPlannerWorkStats().forecastBuilds
   }));
   assert.equal(await page.locator('.home-subtabs').count(),0);
   assert.equal(await page.locator('[data-view="trend"]').count(),0);
   await page.locator('.planner-nav-primary [data-view="schedules"]').click();
   const billsWidth=await page.locator('.schedule-page').evaluate(el=>el.getBoundingClientRect().width);
   await page.locator('[data-bills-tab="upcoming"]').click();
   assert.equal(await page.locator('[data-upcoming-filter]').count(),0);
   assert.equal(await page.locator('[data-upcoming-scope]').count(),0);
   assert.equal(await page.locator('.bills-upcoming').isVisible(),true);
   assert.equal(await page.locator('.bills-upcoming .ledger-context-disclosure').evaluate(el=>el.open),false,
    'Bills explanation starts collapsed; transactions remain visible');
   assert.equal(await page.locator('.bills-upcoming-row').count()>0,true,
    'Upcoming lists canonical expected rows once');
   assert.equal(await page.locator('.transactions-page').count(),0);
   await page.locator('.planner-nav-primary [data-view="activity"]').click();
   assert.equal(await page.locator('.history-page .history-activity-filters').count(),1);
   const postedWidth=await page.locator('.posted-transactions-page').evaluate(el=>el.getBoundingClientRect().width);
   assert.ok(Math.abs(billsWidth-postedWidth)<=2,
    'Posted and Bills use the same width: '+JSON.stringify({billsWidth,postedWidth}));
   await page.locator('.planner-nav-primary [data-view="summary"]').click();
   const afterNested=await page.evaluate(()=>({
    epoch:window.HouseholdPreparedViewGeneration(),
    forecast:window.HouseholdPlannerWorkStats().forecastBuilds
   }));
   assert.deepEqual(afterNested,beforeNested,
    'Prepared Home, Bills and Posted navigation avoids forecast rebuilding');
   // Preserve the selected-day responsive layout checks at all device widths.
   for(const width of [320,390,...(device.startsWith('iPhone')?[]:[1280])]){
   await page.setViewportSize({width,height:844});
    const geometry=await page.evaluate(()=>{
     const host=document.querySelector('.summary-page');
     const fixture=document.createElement('section');
     fixture.className='calendar-day-detail';
     fixture.innerHTML='<div class="calendar-day-reconciliation"><div class="calendar-day-transactions">'+
      '<div class="calendar-monthly-entry calendar-detail-entry"><button class="calendar-monthly-row calendar-detail-item ledger-transaction-row" type="button">'+
      '<span class="calendar-monthly-date ledger-transaction-date">Nov 13</span>'+
      '<span class="calendar-monthly-name ledger-transaction-identity"><strong>Fictional Long Utility Merchant Description for a Test</strong></span>'+
      '<strong class="ledger-transaction-amount out">−$1,234.56</strong>'+
      '<span class="calendar-monthly-view ledger-transaction-action" aria-hidden="true">›</span>'+
      '</button></div></div></div>';
     host.appendChild(fixture);
     const row=fixture.querySelector('.ledger-transaction-row');
     const name=row.querySelector('.ledger-transaction-identity').getBoundingClientRect();
     const amount=row.querySelector('.ledger-transaction-amount').getBoundingClientRect();
     const action=row.querySelector('.ledger-transaction-action').getBoundingClientRect();
     const bounds=row.getBoundingClientRect();
     const result={columns:getComputedStyle(row).gridTemplateColumns.split(/\s+/).length,
      dateHidden:getComputedStyle(row.querySelector('.ledger-transaction-date')).display==='none',
      nameRight:name.right,amountLeft:amount.left,amountRight:amount.right,
      actionLeft:action.left,actionRight:action.right,rowRight:bounds.right,
      overflow:row.scrollWidth-row.clientWidth};
     fixture.remove();
     return result;
    });
    assert.equal(geometry.columns,3,device+' '+width+'px selected-day uses three tracks');
    assert.ok(geometry.dateHidden,device+' '+width+'px has no redundant date');
    assert.ok(geometry.nameRight<=geometry.amountLeft+1&&
     geometry.amountRight<=geometry.actionLeft+1&&
     geometry.actionRight<=geometry.rowRight+1&&geometry.overflow<=1,
     device+' '+width+'px must not overlap or clip amounts: '+JSON.stringify(geometry));
   }
   await page.setViewportSize({width:device.startsWith('iPhone')?390:1280,
    height:device.startsWith('iPhone')?844:900});
   // Every destination is already prepared. Rapid repeated taps should
   // swap cached DOM without a page loader; the latest selection wins.
   const rapid=await page.evaluate(()=>{
    document.querySelector('.planner-nav-primary [data-view="activity"]').click();
    const loader=Boolean(document.querySelector('#planner-main .ledger-page-wait'));
    document.querySelector('.planner-nav-primary [data-view="summary"]').click();
    return {loader,summarySelected:document.querySelector('.planner-nav-primary [data-view="summary"]').classList.contains('active')};
   });
   assert.equal(rapid.loader,false,'Prepared Activity must switch without a loading indicator');
   assert.equal(rapid.summarySelected,true,'Second Home tap is acknowledged immediately');
   await page.waitForTimeout(100);
   assert.equal(await page.locator('.summary-page').count(),1,
    'Rapid cached Activity/Home switches must leave the latest selected page visible');
   assert.equal(await page.locator('.ledger-page-wait').count(),0);
   const jump=async (view,expected)=>{
    const result=await page.evaluate(view=>{
     const button=document.querySelector('[data-view="'+view+'"]');
     const begin=performance.now();
     button.click();
     return {elapsed:performance.now()-begin,
      selected:button.classList.contains('active'),
      waiting:Boolean(document.querySelector('#planner-main .ledger-page-wait')),
      visible:document.querySelector('#planner-main>.planner-page')?.className,
      ready:window.HouseholdAllViewsReady(),
      generation:window.HouseholdPreparedViewGeneration()};
    },view);
    assert.ok(result.selected,'A tab must acknowledge its click synchronously: '+view);
    assert.ok(result.elapsed<180,
     device+' acknowledgment must not run forecast or heavy view rendering: '+JSON.stringify(result));
    if(!result.visible?.includes(expected))
     assert.equal(result.waiting,true,'Uncached '+view+' shows a loading state on the selected page');
    await page.waitForFunction(expected=>
     Boolean(document.querySelector('#planner-main>.planner-page')?.className.includes(expected))&&
     !document.querySelector('#planner-main .ledger-page-wait'),expected,{timeout:30000});
    assert.equal(await page.locator('.ledger-page-wait').count(),0,
     'The page-local loader is removed once destination appears');
   };
   await jump('history','history-page');
   // Budget lists months chronologically with only checkbox controls.
   const budgetMonthTrigger=page.locator('.history-page [data-history-month-toggle]');
   const budgetMonthBaseline=await page.evaluate(()=>({
    epoch:window.HouseholdPreparedViewGeneration(),work:window.HouseholdPlannerWorkStats()
   }));
   await budgetMonthTrigger.click();
   const monthChoices=await page.locator('[data-history-month-option]').evaluateAll(options=>
    options.map(option=>({month:option.value,checked:option.checked})));
   const currentBudgetMonth=monthChoices.find(option=>option.checked).month;
   const currentIndex=monthChoices.findIndex(option=>option.month===currentBudgetMonth);
   assert.ok(currentIndex>=3,'At least three prior months appear above the current month');
   assert.deepEqual(monthChoices.map(option=>option.month),monthChoices.map(option=>option.month).sort(),
    'Months are ordered oldest to newest');
   assert.ok(monthChoices[currentIndex+1].month>currentBudgetMonth,'Future months follow current month');
   assert.equal(await page.locator('.history-page .history-month-actions').count(),0,
    'Budget has no redundant month shortcut buttons');
   const previousBudgetMonth=monthChoices[currentIndex-1].month;
   const previousBudgetOption=page.locator('[data-history-month-option][value="'+previousBudgetMonth+'"]');
   const currentBudgetOption=page.locator('[data-history-month-option][value="'+currentBudgetMonth+'"]');
   await previousBudgetOption.check();
   assert.equal(await page.locator('[data-history-month-option]:checked').count(),2,
    'Multi-month Budget remains supported');
   await currentBudgetOption.uncheck();
   assert.deepEqual(await page.locator('[data-history-month-option]:checked').evaluateAll(options=>
    options.map(option=>option.value)),[previousBudgetMonth]);
   const historicalDates=await page.locator('.history-budget-detail-date').evaluateAll(rows=>
    rows.map(row=>row.textContent.slice(0,10)));
   assert.ok(historicalDates.every(date=>date.startsWith(previousBudgetMonth)),
    'Historical Budget contains only the selected prior month');
   await currentBudgetOption.check();
   await previousBudgetOption.uncheck();
   assert.deepEqual(await page.locator('[data-history-month-option]:checked').evaluateAll(options=>
    options.map(option=>option.value)),[currentBudgetMonth]);
   await budgetMonthTrigger.click();
   const budgetMonthAfter=await page.evaluate(()=>({
    epoch:window.HouseholdPreparedViewGeneration(),work:window.HouseholdPlannerWorkStats()
   }));
   assert.equal(budgetMonthAfter.epoch,budgetMonthBaseline.epoch);
   assert.equal(budgetMonthAfter.work.forecastBuilds,budgetMonthBaseline.work.forecastBuilds);
   assert.equal(budgetMonthAfter.work.historyNormalizations,budgetMonthBaseline.work.historyNormalizations);
   const budget=await page.locator('.history-spending-overview strong').innerText();
   const budgetDetails=page.locator('[data-budget-explanation]');
   assert.equal(await budgetDetails.evaluate(el=>el.open),false,
    'Budget calculation detail starts collapsed');
   await budgetDetails.locator('summary').click();
   assert.equal(await budgetDetails.evaluate(el=>el.open),true,
    'Budget calculation detail can be expanded without a financial edit');
   const reviewBadge=await page.locator('[data-review-tab-count]').textContent();
   await jump('schedules','schedule-page');
   await jump('activity','history-page');
   assert.equal(await page.locator('.history-activity-filters').count(),1,
    'Preloaded Activity must use transactions rather than Budget categories');
   // Sort/category filters touch only the visible report, not the canonical
   // three-year forecast or cached Home/Bills/Review pages.
   const preFilter=await page.evaluate(()=>({
    generation:window.HouseholdPreparedViewGeneration(),
    work:window.HouseholdPlannerWorkStats()
   }));
   await page.locator('.history-activity-filters [data-history-sort]').selectOption('oldest');
   const postFilter=await page.evaluate(()=>({
    generation:window.HouseholdPreparedViewGeneration(),
    work:window.HouseholdPlannerWorkStats(),
    cached:window.HouseholdPreparedViewStatus()
   }));
   assert.equal(postFilter.generation,preFilter.generation);
   assert.equal(postFilter.work.forecastBuilds,preFilter.work.forecastBuilds,
    'Sorting Activity never recalculates the forecast');
   assert.equal(postFilter.work.historyNormalizations,preFilter.work.historyNormalizations,
    'Sorting reuses the source-history cache');
   assert.ok(postFilter.work.filterRefreshes>preFilter.work.filterRefreshes,
    'Sorting uses the local report update');
   assert.ok(postFilter.cached.includes('summary')&&postFilter.cached.includes('schedules'),
    'Home and Bills remain prepared while filters update');
   await page.locator('.history-activity-filters [data-history-sort]').selectOption('newest');
   // Every read-only filter must preserve the prepared forecast and unrelated
   // page cache; these are work-count invariants, not machine-speed guesses.
   const assertCheapFilter=async label=>{
    const result=await page.evaluate(()=>({
     generation:window.HouseholdPreparedViewGeneration(),
     work:window.HouseholdPlannerWorkStats(),
     cached:window.HouseholdPreparedViewStatus()
    }));
    assert.equal(result.generation,preFilter.generation,label+' must retain prepared generation');
    assert.equal(result.work.forecastBuilds,preFilter.work.forecastBuilds,
     label+' must not build a financial forecast');
    assert.equal(result.work.historyNormalizations,preFilter.work.historyNormalizations,
     label+' must reuse normalized bank history');
    assert.ok(result.cached.includes('summary')&&result.cached.includes('schedules'),
     label+' must keep Home and Bills prepared');
   };
   const categories=await page.locator('.history-activity-filters [data-history-category-filter] option')
    .evaluateAll(options=>options.map(option=>option.value).filter(Boolean));
   if(categories.length){
    await page.locator('.history-activity-filters [data-history-category-filter]').selectOption(categories[0]);
    assert.equal(await page.locator('.history-activity-filters [data-history-category-filter]').inputValue(),categories[0]);
    const visibleCats=await page.locator('.history-entry [data-history-category]')
     .evaluateAll(selects=>selects.map(select=>select.value));
    assert.ok(visibleCats.every(value=>value===categories[0]),
     'Category filter must not display a different category');
    await assertCheapFilter('Category selection');
    await page.locator('.history-activity-filters [data-history-category-filter]').selectOption('');
   }
   const accounts=await page.locator('.history-activity-filters [name="historyAccount"] option')
    .evaluateAll(options=>options.map(option=>option.value).filter(value=>value!=='all'));
   if(accounts.length){
    await page.locator('.history-activity-filters [name="historyAccount"]').selectOption(accounts[0]);
    assert.equal(await page.locator('.history-activity-filters [name="historyAccount"]').inputValue(),accounts[0]);
    await assertCheapFilter('Account selection');
    await page.locator('.history-activity-filters [name="historyAccount"]').selectOption('all');
   }
   await page.locator('.history-activity-filters [data-history-month-toggle]').click();
   await page.locator('.history-activity-filters [data-history-month-all]').click();
   await assertCheapFilter('All-month selection');
   await page.locator('.history-activity-filters [data-history-month-current]').click();
   await assertCheapFilter('This-month selection');
   await page.locator('.history-activity-filters input[name="search"]').fill('fictional-never-match-987654');
   await page.locator('.history-activity-filters input[name="search"]').press('Enter');
   assert.equal(await page.locator('.history-activity-filters [data-history-month-menu]').isHidden(),true,
    'Submitting Activity search closes the month overlay so Clear is clickable');
   assert.equal(await page.locator('.history-entry').count(),0,'Search must filter visible records');
   await assertCheapFilter('Search submit');
   await page.locator('[data-clear-history-search]').click();
   assert.equal(await page.locator('.history-activity-filters input[name="search"]').inputValue(),'');
   await assertCheapFilter('Clear search');
   // Notes are private display metadata. Save and edit one fictional
   // transaction without recalculating forecasts or leaving the editor open.
   await page.locator('.history-activity-filters [data-history-month-toggle]').click();
   await page.locator('.history-activity-filters [data-history-month-all]').click();
   assert.ok(await page.locator('.history-entry .transaction-note-trigger').count()>0,
    'The fictional bank history has a transaction that accepts a personal note');
   const noteTrigger=page.locator('.history-entry .transaction-note-trigger').first();
   const beforeNote=await page.evaluate(()=>({
    epoch:window.HouseholdPreparedViewGeneration(),work:window.HouseholdPlannerWorkStats()
   }));
   await noteTrigger.click();
   await page.locator('.transaction-overlay .transaction-note-form textarea[name="note"]')
    .fill('Inspection and invoice confirmed');
   await page.locator('.transaction-overlay .transaction-note-form button[type="submit"]').click();
   await page.waitForFunction(()=>!document.querySelector('[data-transaction-overlay]'),
    null,{timeout:10000});
   const firstLine=page.locator('.history-entry').first().locator('.transaction-title-line');
   assert.equal(await firstLine.locator('.transaction-note-subtitle').textContent(),
    'Inspection and invoice confirmed','Saved note appears alongside the merchant');
   const afterNote=await page.evaluate(()=>({
    epoch:window.HouseholdPreparedViewGeneration(),work:window.HouseholdPlannerWorkStats(),
    cached:window.HouseholdPreparedViewStatus()
   }));
   assert.equal(afterNote.epoch,beforeNote.epoch,
    'Note save does not invalidate any prepared financial pages');
   assert.equal(afterNote.work.forecastBuilds,beforeNote.work.forecastBuilds,
    'Notes cannot rerun the canonical three-year forecast');
   assert.equal(afterNote.work.historyNormalizations,beforeNote.work.historyNormalizations,
    'Notes cannot normalize bank history again');
   assert.ok(afterNote.cached.includes('summary')&&afterNote.cached.includes('schedules'),
    'Home and Bills remain ready after an annotation save');
   // The merchant is truncated before it can displace the note, including at
   // the narrowest supported phone viewport. Both titles use the same type size.
   await page.setViewportSize({width:320,height:844});
   const inlineGeometry=await firstLine.evaluate(line=>{
    const merchant=line.querySelector('.transaction-merchant-title'),
     note=line.querySelector('.transaction-note-subtitle'),
     original=merchant.textContent;
    merchant.textContent='Fictional Very Long Utility Merchant Description That Needs Ellipsis';
    const a=merchant.getBoundingClientRect(),b=note.getBoundingClientRect(),
     box=line.getBoundingClientRect();
    const result={fontA:getComputedStyle(merchant).fontSize,
     fontB:getComputedStyle(note).fontSize,
     merchantTruncated:merchant.scrollWidth>merchant.clientWidth+1,
     adjacent:a.right<=b.left+1,noteInLine:b.right<=box.right+1,
     lineOverflow:line.scrollWidth-line.clientWidth};
    merchant.textContent=original;
    return result;
   });
   assert.equal(inlineGeometry.fontA,inlineGeometry.fontB,
    device+' note and merchant have exactly the same font size');
   assert.ok(inlineGeometry.merchantTruncated&&inlineGeometry.adjacent&&
    inlineGeometry.noteInLine&&inlineGeometry.lineOverflow<=1,
    device+' long merchant is ellipsized while note stays next to it: '+
    JSON.stringify(inlineGeometry));
   await page.setViewportSize({width:device.startsWith('iPhone')?390:1280,
    height:device.startsWith('iPhone')?844:900});
   await page.locator('.history-entry .transaction-note-trigger').first().click();
   assert.equal(await page.locator('.transaction-note-form textarea[name="note"]').inputValue(),
    'Inspection and invoice confirmed','Saved note reopens for editing');
   await page.locator('.transaction-note-form textarea[name="note"]')
    .fill('Updated fictional note');
   await page.locator('.transaction-note-form button[type="submit"]').click();
   await page.waitForFunction(()=>!document.querySelector('[data-transaction-overlay]'),
    null,{timeout:10000});
   assert.equal(await firstLine.locator('.transaction-note-subtitle').textContent(),
    'Updated fictional note','Editing a note updates its inline text immediately');
   await jump('summary','summary-page');
   await jump('activity','history-page');
   assert.equal(await page.locator('.history-entry').first()
    .locator('.transaction-note-subtitle').textContent(),
    'Updated fictional note','Prepared Activity retains the latest note');
   await jump('reviews','reviews-page');
   await jump('settings','settings-page');
   await jump('schedules','schedule-page');
   await page.locator('[data-bills-tab="upcoming"]').click();
   assert.equal(await page.locator('.bills-upcoming').isVisible(),true,
    'Every expected dated prediction appears within Bills > Upcoming');
   await jump('summary','summary-page');
   await jump('history','history-page');
   await jump('schedules','schedule-page');
   await jump('activity','history-page');
   assert.equal(await page.locator('.history-activity-filters').count(),1,
    'Returning to Activity reuses the correctly scoped page');
   const beforeRepeatedNav=await page.evaluate(()=>window.HouseholdPreparedViewGeneration());
   await jump('history','history-page');
   await jump('summary','summary-page');
   assert.equal(await page.evaluate(()=>window.HouseholdPreparedViewGeneration()),beforeRepeatedNav,
    'Repeated navigation reuses prepared nodes without invalidating or regenerating them');

   // One fictional actionable mismatch notice must open its exact connected
   // card on Bills > Statements, even when the original payment no longer
   // exists as a future prediction. This is navigation, not a bank edit.
   const noticeBaseline=await page.evaluate(()=>({
    generation:window.HouseholdPreparedViewGeneration(),
    work:window.HouseholdPlannerWorkStats()
   }));
   await page.evaluate(()=>{
    const root=document.querySelector('#planner-notice');
    root.insertAdjacentHTML('beforeend',
     '<div class="notice danger forecast-review-notice">'+
     '<details class="ledger-warning-disclosure" data-forecast-warning>'+
     '<summary class="ledger-warning-summary"><strong>Forecast needs review</strong><span>1 item</span><span>Details</span></summary>'+
     '<div class="forecast-review-items">'+
     '<button type="button" class="forecast-review-link" '+
     'data-forecast-review="card-statement" data-forecast-card-id="demo-visa" '+
     'data-forecast-period="2026-09-30">'+
     '<span>Fictional card payment differs from forecast</span>'+
     '<span class="forecast-review-chevron" aria-hidden="true">›</span></button>'+
     '</div></details></div>');
   });
   const noticeLink=page.locator('[data-forecast-review="card-statement"]');
   assert.equal(await page.locator('[data-forecast-warning]').evaluate(el=>el.open),false,
    'Forecast warning details are hidden by default');
   await page.locator('[data-forecast-warning] > summary').click();
   assert.equal(await page.locator('[data-forecast-warning]').evaluate(el=>el.open),true,
    'The warning detail can be expanded for actionable navigation');
   assert.equal(await noticeLink.count(),1,'Card warning exposes a clickable review destination');
   await noticeLink.click();
   assert.equal(await page.locator('.planner-nav-primary [data-view="schedules"][aria-current="page"]').count(),1,
    'Clicking the forecast warning opens Bills');
   assert.equal(await page.locator('[data-bills-pane="statements"]').isVisible(),true,
    'Card warning opens Statements instead of an unrelated Bills tab');
   assert.equal(await page.locator('[data-bills-statement-account]').inputValue(),'demo-visa',
    'Card warning selects its exact card, not the first available card');
   assert.equal(await page.locator('[data-bills-card="demo-visa"]').count(),1);
   assert.equal(await page.evaluate(()=>window.HouseholdPreparedViewGeneration()),
    noticeBaseline.generation,'Review navigation preserves the prepared view generation');
   assert.equal((await page.evaluate(()=>window.HouseholdPlannerWorkStats())).forecastBuilds,
    noticeBaseline.work.forecastBuilds,'Review navigation never re-runs forecasts');
   // Other actionable warnings also open their relevant review/setup views.
   await page.evaluate(()=>{
    document.querySelector('#planner-notice').insertAdjacentHTML('beforeend',
     '<div class="notice danger"><button type="button" data-forecast-review="settings-card" '+
     'data-forecast-card-id="demo-visa">Check fictional card setup</button></div>');
   });
   await page.getByRole('button',{name:'Check fictional card setup'}).click();
   assert.equal(await page.locator('.settings-page #card-autopay[open]').count(),1,
    'Credit-card setup warning opens the appropriate Settings section');
   assert.equal(await page.locator('.settings-page [data-card-rule="demo-visa"]').count(),1);
   await page.evaluate(()=>{
    document.querySelector('#planner-notice').insertAdjacentHTML('beforeend',
     '<div class="notice danger"><button type="button" '+
     'data-forecast-review="reviews-payments">Review a fictional payment</button></div>');
   });
   await page.getByRole('button',{name:'Review a fictional payment'}).click();
   assert.equal(await page.locator('[data-review-pane="payments"]').isVisible(),true,
    'Payment warning opens Things to check > Payments');
   await page.locator('.planner-nav-primary [data-view="summary"]').click();


   // Pure internal pane changes must be instant after the opening warmup.
   // All three are rendered before the first tap, not rebuilt on selection.
   await page.locator('.planner-nav-primary [data-view="history"]').click();
   const spendingEpoch=await page.evaluate(()=>window.HouseholdPreparedViewGeneration());
   for(const pane of ['merchants','sizes','summary','categories']){
    const result=await page.evaluate(pane=>{
     const button=document.querySelector('[data-history-view="'+pane+'"]');
     const begin=performance.now();
     button.click();
     return {elapsed:performance.now()-begin,
      selected:document.querySelector('[data-history-view="'+pane+'"]')?.getAttribute('aria-pressed'),
      active:document.querySelector('.history-page')?.className,
      prepared:window.HouseholdPreparedSpendingStatus()};
    },pane);
    assert.ok(result.elapsed<180,device+' Spending switch should reuse cached DOM: '+JSON.stringify(result));
    assert.equal(result.selected,'true','The selected Spending pane is acknowledged: '+pane);
    assert.equal(await page.evaluate(()=>window.HouseholdPreparedViewGeneration()),spendingEpoch);
   }
   // Merchants and Purchase Sizes use the same lightweight filter path as
   // Activity. A regression in either report must fail on both device engines.
   for(const pane of ['merchants','sizes']){
    await page.locator('[data-history-view="'+pane+'"]').click();
    const baseline=await page.evaluate(()=>({
     epoch:window.HouseholdPreparedViewGeneration(),
     work:window.HouseholdPlannerWorkStats()
    }));
    const assertReportOnly=async (operation,prior,expectOneReport=true)=>{
     const next=await page.evaluate(()=>({
      epoch:window.HouseholdPreparedViewGeneration(),
      work:window.HouseholdPlannerWorkStats(),
      cached:window.HouseholdPreparedViewStatus()
     }));
     assert.equal(next.epoch,baseline.epoch,pane+' '+operation+' preserves prepared pages');
     assert.equal(next.work.forecastBuilds,baseline.work.forecastBuilds,
      pane+' '+operation+' never recalculates balance projections');
     assert.equal(next.work.historyNormalizations,baseline.work.historyNormalizations,
      pane+' '+operation+' reuses historical transaction data');
     assert.ok(next.cached.includes('summary')&&next.cached.includes('schedules'),
      pane+' '+operation+' keeps Home and Bills prepared');
     if(expectOneReport)assert.equal(next.work.historyPageBuilds,prior.work.historyPageBuilds+1,
      pane+' '+operation+' renders only one report');
     return next;
    };
    await page.locator('.history-page [data-history-month-toggle]').click();
    await page.locator('.history-page [data-history-month-all]').click();
    let after=await assertReportOnly('all months',baseline);
    assert.equal(await page.locator('[data-history-view="'+pane+'"][aria-pressed="true"]').count(),1,
     'Month filter keeps the selected Spending view');
    const accountSelect=page.locator('.history-page select[name="historyAccount"]');
    const accountValues=await accountSelect.locator('option').evaluateAll(options=>
     options.map(option=>option.value).filter(value=>value&&value!=='all'));
    if(accountValues.length){
     await accountSelect.selectOption(accountValues[0]);
     after=await assertReportOnly('account',after);
     assert.equal(await page.locator('.history-page select[name="historyAccount"]').inputValue(),accountValues[0],
      'Filtered account remains visibly selected');
     await page.locator('.history-page select[name="historyAccount"]').selectOption('all');
     after=await assertReportOnly('all accounts',after);
    }
    const monthTrigger=page.locator('.history-page [data-history-month-toggle]');
    if(await monthTrigger.getAttribute('aria-expanded')==='true')await monthTrigger.click();
    await monthTrigger.click();
    await page.locator('.history-page [data-history-month-current]').click();
    await assertReportOnly('this month',after);
   }
   // Pure internal pane changes must not restart the expensive preparation
   // cycle or stall an unrelated main tab.
   await page.locator('.planner-nav-primary [data-view="history"]').click();
   const priorGeneration=await page.evaluate(()=>window.HouseholdPreparedViewGeneration());
   await page.locator('[data-history-view="merchants"]').click();
   assert.equal(await page.evaluate(()=>window.HouseholdPreparedViewGeneration()),priorGeneration,
    'Spending subtabs only redraw the active pane');
   assert.equal(await page.evaluate(()=>window.HouseholdAllViewsReady()),true);
   await page.locator('.planner-nav-primary [data-view="schedules"]').click();
   await page.locator('[data-bills-tab="repeating"]').click();
   assert.equal(await page.locator('[data-bills-pane="repeating"]').isVisible(),true);
   assert.equal(await page.evaluate(()=>window.HouseholdPreparedViewGeneration()),priorGeneration,
    'Bills panes reuse the existing page');
   const billsSort=page.locator('[data-schedule-sort]').first();
   if(await billsSort.count()){
    const from=await billsSort.inputValue();
    const to=await billsSort.locator('option').evaluateAll((options,current)=>
     options.map(x=>x.value).find(x=>x&&x!==current),from);
    if(to){
     const baseline=await page.evaluate(()=>({
      epoch:window.HouseholdPreparedViewGeneration(),work:window.HouseholdPlannerWorkStats()
     }));
     await billsSort.selectOption(to);
     const after=await page.evaluate(()=>({
      epoch:window.HouseholdPreparedViewGeneration(),work:window.HouseholdPlannerWorkStats()
     }));
     assert.equal(after.epoch,baseline.epoch,'Bills list sort does not invalidate the application');
     assert.equal(after.work.forecastBuilds,baseline.work.forecastBuilds,
      'Bills sort never recomputes future balances');
    }
   }
   await page.locator('.top-actions [data-view="reviews"]').click();
   await page.locator('[data-review-focus]').selectOption('payments');
   assert.equal(await page.locator('[data-review-pane="payments"]').isVisible(),true);
   assert.equal(await page.evaluate(()=>window.HouseholdPreparedViewGeneration()),priorGeneration,
    'Review panes reuse the existing page');
   const reviewSortInput=page.locator('[data-review-sort]').first();
   if(await reviewSortInput.count()){
    const baseline=await page.evaluate(()=>({
     epoch:window.HouseholdPreparedViewGeneration(),work:window.HouseholdPlannerWorkStats()
    }));
    const original=await reviewSortInput.inputValue();
    await reviewSortInput.selectOption(original==='oldest'?'newest':'oldest');
    const after=await page.evaluate(()=>({
     epoch:window.HouseholdPreparedViewGeneration(),work:window.HouseholdPlannerWorkStats()
    }));
    assert.equal(after.epoch,baseline.epoch,'Review sorting only redraws Review');
    assert.equal(after.work.forecastBuilds,baseline.work.forecastBuilds,
     'Review sorting cannot trigger a cash forecast');
   }
   await page.locator('.planner-nav-primary [data-view="history"]').click();
   assert.equal(await page.evaluate(()=>window.HouseholdAllViewsReady()),true);
   assert.equal(await page.locator('[data-history-view="categories"][aria-pressed="true"]').count(),1,
    'Opening Spending always returns to Budget');
   assert.equal(await page.locator('.history-spending-overview strong').innerText(),budget,
    'Background preparation and invalidation preserve financial totals');
   assert.equal(await page.locator('[data-review-tab-count]').textContent(),reviewBadge,
    'Background preparation and invalidation preserve Review count');
   // Phase 3: visual Budget ordering and target amounts update their own
   // report without evicting prepared Home, Bills, Activity or re-forecasting.
   const beforeBudgetView=await page.evaluate(()=>({
    epoch:window.HouseholdPreparedViewGeneration(),work:window.HouseholdPlannerWorkStats(),
    cached:window.HouseholdPreparedViewStatus()
   }));
   const handles=page.locator('.history-category-legend [data-history-category-handle]');
   assert.ok(await handles.count()>1,'Fictional Budget has movable categories');
   const firstBudgetName=await page.locator('.history-category-legend > [data-history-category-row]')
    .first().getAttribute('data-history-category-row');
   await handles.first().focus();
   await handles.first().press('ArrowDown');
   await page.waitForFunction(before=>
    document.querySelector('.history-category-legend > [data-history-category-row]')?.
     getAttribute('data-history-category-row')!==before,firstBudgetName,{timeout:8000});
   const afterBudgetOrder=await page.evaluate(()=>({
    epoch:window.HouseholdPreparedViewGeneration(),work:window.HouseholdPlannerWorkStats(),
    cached:window.HouseholdPreparedViewStatus()
   }));
   assert.equal(afterBudgetOrder.epoch,beforeBudgetView.epoch,
    'Changing Budget visual order does not invalidate prepared views');
   assert.equal(afterBudgetOrder.work.forecastBuilds,beforeBudgetView.work.forecastBuilds,
    'Category order never rebuilds the financial forecast');
   assert.equal(afterBudgetOrder.work.historyNormalizations,beforeBudgetView.work.historyNormalizations);
   for(const view of ['activity','summary','schedules','reviews','settings'])
    if(beforeBudgetView.cached.includes(view))
     assert.ok(afterBudgetOrder.cached.includes(view),
      'Category ordering retains the prepared '+view+' destination');
   assert.ok(afterBudgetOrder.cached.includes('summary')&&
    afterBudgetOrder.cached.includes('schedules'),
    'Home and Bills stay ready after a Budget-only reorder');
   await page.locator('[data-history-category-manager]').evaluate(manager=>{manager.open=true});
   const budgetField=page.locator('[data-history-budget]').first();
   const monthlyTarget=await budgetField.getAttribute('data-history-budget');
   const oldTarget=await budgetField.inputValue();
   const newTarget=oldTarget==='163.27'?'163.28':'163.27';
   await budgetField.fill(newTarget);
   await budgetField.press('Tab');
   await page.waitForFunction(({category,value})=>
    document.querySelector('[data-history-budget="'+category+'"]')?.value===value&&
    document.querySelector('.history-budget-feedback')?.textContent?.includes('Monthly budget saved'),
    {category:monthlyTarget,value:newTarget},{timeout:10000});
   const afterTarget=await page.evaluate(()=>({
    epoch:window.HouseholdPreparedViewGeneration(),work:window.HouseholdPlannerWorkStats(),
    cached:window.HouseholdPreparedViewStatus()
   }));
   assert.equal(afterTarget.epoch,beforeBudgetView.epoch,
    'Budget target change remains scoped to Budget/Month insights');
   assert.equal(afterTarget.work.forecastBuilds,beforeBudgetView.work.forecastBuilds);
   assert.equal(afterTarget.work.historyNormalizations,beforeBudgetView.work.historyNormalizations);
   for(const view of ['activity','summary','schedules','reviews','settings'])
    if(beforeBudgetView.cached.includes(view))
     assert.ok(afterTarget.cached.includes(view),
      'Budget target change preserves unrelated prepared '+view);
   assert.ok(afterTarget.cached.includes('summary')&&afterTarget.cached.includes('schedules'),
    'Home and Bills remain ready after a monthly budget save');

   // The calendar module has independent month state. Neither warming nor
   // showing cached pages may reset it or break next/previous/Today.
   await page.locator('.planner-nav-primary [data-view="summary"]').click();
   const before=await page.locator('.calendar-month-title').innerText();
   await page.locator('[data-calendar-nav="1"]').click();
   const future=await page.locator('.calendar-month-title').innerText();
   assert.notEqual(future,before,'Next month still advances');
   await page.locator('[data-calendar-nav="-1"]').click();
   assert.equal(await page.locator('.calendar-month-title').innerText(),before);
   await page.locator('[data-calendar-nav="1"]').click();
   await page.locator('[data-calendar-today]').click();
   assert.equal(await page.locator('.calendar-month-title').innerText(),before,
    'Today returns from a future month');
   // Regression: saving a category in Spending expires prepared Activity.
   // Hold idle warming in this fictional browser so we exercise a genuinely
   // cold Activity tap, instead of a prepared-cache hit.
   await page.locator('.planner-nav-primary [data-view="history"]').click();
   await page.locator('[data-history-category-manager]').evaluate(manager=>{manager.open=true});
   await page.evaluate(()=>{
    window.__queuedNavigationRebuilds=[];
    window.requestIdleCallback=callback=>{
     window.__queuedNavigationRebuilds.push(callback);
     return window.__queuedNavigationRebuilds.length;
    };
   });
   const categoryName='Fictional Navigation Test Category';
   const editGeneration=await page.evaluate(()=>window.HouseholdPreparedViewGeneration());
   await page.locator('[data-history-category-add] input[name="categoryName"]').fill(categoryName);
   await page.locator('[data-history-category-add] button[type="submit"]').click();
   await page.waitForFunction(previous=>
    window.HouseholdPreparedViewGeneration()>=previous+2,editGeneration,{timeout:10000});
   assert.equal(await page.locator('[data-history-category-item="'+categoryName+'"]').count(),1,
    'The category edit is saved before navigating away');
   const coldJump=async view=>{
    const immediate=await page.evaluate(async view=>{
     const button=document.querySelector('.planner-nav-primary [data-view="'+view+'"]');
     const start=performance.now();button.click();
     const instant={duration:performance.now()-start,
      selected:button.classList.contains('active'),
      busy:document.querySelector('#planner-main')?.getAttribute('aria-busy'),
      loading:!!document.querySelector('#planner-main .ledger-page-wait')};
     // Observe the first frame in the same click task, so the driver cannot
     // check a later frame after the destination has already finished.
     instant.frameLoading=await new Promise(resolve=>
      requestAnimationFrame(()=>resolve(!!document.querySelector('#planner-main .ledger-page-wait'))));
     return instant;
    },view);
    assert.ok(immediate.duration<180&&immediate.selected&&immediate.loading&&
     immediate.busy==='true'&&immediate.frameLoading,
     device+' uncached '+view+' selects and paints a local loader: '+JSON.stringify(immediate));
    await page.waitForFunction(view=>Boolean(document.querySelector('#planner-main>.planner-page'))&&
     !document.querySelector('#planner-main .ledger-page-wait')&&
     (view==='activity'?!!document.querySelector('.history-activity-filters'):
      !!document.querySelector('.history-spending-overview')),view,{timeout:30000});
    assert.notEqual(await page.locator('#planner-main').getAttribute('aria-busy'),'true',
     'The page returns to idle once rebuilt');
   };
   await coldJump('activity');
   assert.ok(await page.locator('.history-activity-filters [data-history-category-filter] option').evaluateAll(
    (options,category)=>options.some(option=>option.value===category),categoryName),
    'The edited category is present in Activity after a cold navigation');
   // A posted expense recategorized in Activity must immediately explain
   // where its Budget amount went; following the link selects its posted
   // month, not the current calendar month or an unrelated account.
   await page.locator('.history-activity-filters [data-history-month-toggle]').click();
   await page.locator('.history-activity-filters [data-history-month-all]').click();
   const octoberSample=await page.evaluate(()=>{
    const found=[...document.querySelectorAll('.history-entry')].find(row=>
     row.querySelector('[data-history-sort-date="2026-10-06"]')&&
     row.querySelector('.history-actual-description')?.textContent?.includes('Costco Warehouse'));
    return found?.querySelector('[data-history-category]')?.getAttribute('data-history-category')||null;
   });
   assert.ok(octoberSample,device+': fictional October purchase exists in Activity');
   await page.locator('[data-history-category="'+octoberSample+'"]').selectOption(categoryName);
   await page.waitForFunction(()=>
    document.querySelector('.history-budget-feedback')?.textContent?.includes('Saved to Fictional Navigation Test Category'),null,{timeout:20000});
   assert.match(await page.locator('.history-budget-feedback').innerText(),/October 2026/,
    'Activity save explains the bank posting month rather than the current Budget month');
   await page.locator('[data-show-saved-budget]').click();
   assert.equal(await page.locator('[data-history-view="categories"][aria-pressed="true"]').count(),1);
   assert.match(await page.locator('[data-history-month-toggle]').getAttribute('aria-label'),
    /October 2026/,'Budget shortcut selects the original transaction month');
   assert.equal(await page.locator('.history-page select[name="historyAccount"]').inputValue(),'all',
    'Budget shortcut clears account mismatch only when explicitly requested');
   const updated=await page.locator('[data-history-category-row="'+categoryName+'"] [data-budget-marker]').innerText();
   assert.match(updated,/205\.44/,
    device+': saved category shows October Budget spending exactly once');
   const groceries=await page.locator('[data-history-category-row="Groceries"] [data-budget-marker]').innerText();
   assert.match(groceries,/200\.40/,
    device+': original October Groceries category no longer includes recategorized purchase');
   await page.locator('.planner-nav-primary [data-view="history"]').click();
   assert.equal(await page.locator('[data-history-category-item="'+categoryName+'"]').count(),1,
    'Returning to Spending keeps the saved category');

   // Release 2 — Home scenarios reuse the common editor and cannot modify the
   // canonical projection before an explicit save, on either target browser.
   await page.locator('.planner-nav-primary [data-view="summary"]').click();
   const findFuture=()=>page.evaluate(()=>{
    const asOf=window.HouseholdPlannerSummary?.whatIfContext?.()?.asOf;
    return [...document.querySelectorAll('[data-calendar-day]')]
     .map(el=>el.dataset.calendarDay).find(day=>day>asOf&&
      [1,2,3,4,5].includes(new Date(day+'T12:00:00Z').getUTCDay()))||null;
   });
   let trialDay=await findFuture();
   if(!trialDay){await page.locator('[data-calendar-nav="1"]').click();trialDay=await findFuture()}
   assert.ok(trialDay,device+': future business date is available');
   await page.locator('[data-calendar-day="'+trialDay+'"]').click();
   assert.equal(await page.locator('[data-calendar-whatif]').isEnabled(),true);
   const beforeScenario=await page.evaluate(()=>({
    forecast:window.HouseholdPlannerWorkStats().forecastBuilds,
    generation:window.HouseholdPreparedViewGeneration()
   }));
   await page.locator('[data-calendar-whatif]').click();
   const form=page.locator('[data-whatif-form]'),name='Fictional Release Two Sample Expense';
   assert.equal(await page.locator('.transaction-detail [data-whatif-form]').count(),1,
    'Home scenarios use the shared transaction detail dialog');
   await form.locator('[name=amount]').fill('37.25');
   await form.locator('[name=merchant]').fill(name);
   const preview=await page.evaluate(()=>
    window.HouseholdPlannerSummary.previewWhatIf(Object.fromEntries(
     new FormData(document.querySelector('[data-whatif-form]')))));
   assert.equal(preview.valid,true);
   assert.equal(preview.afterDay,Math.round((preview.beforeDay-37.25)*100)/100,
    'Exactly one cash withdrawal changes that projected day');
   assert.ok(preview.afterLow<=preview.beforeLow,'Expense cannot raise the monthly low');
   assert.match(await form.locator('[data-whatif-preview]').innerText(),/Lowest balance in/);
   const afterScenario=await page.evaluate(()=>({
    forecast:window.HouseholdPlannerWorkStats().forecastBuilds,
    generation:window.HouseholdPreparedViewGeneration()
   }));
   assert.deepEqual(afterScenario,beforeScenario,'Preview has no canonical recalculation');
   const fit=await form.evaluate(el=>({
    left:el.getBoundingClientRect().left,right:el.getBoundingClientRect().right,
    viewport:innerWidth,scrollWidth:document.documentElement.scrollWidth
   }));
   assert.ok(fit.left>=-1&&fit.right<=fit.viewport+1&&fit.scrollWidth<=fit.viewport+3,
    device+': what-if stays inside the phone width '+JSON.stringify(fit));
   await form.locator('[data-close-transaction-detail]').click();
   assert.equal(await page.locator('[data-whatif-form]').count(),0);
   const check=async()=>page.evaluate(({date,merchant})=>{
    const c=window.HouseholdPlannerSummary.whatIfContext();
    return window.HouseholdPlannerSummary.previewWhatIf({
     date,merchant,amount:'37.25',type:'expense',accountId:c.accountId});
   },{date:trialDay,merchant:name});
   assert.equal((await check()).valid,true,'Cancel did not save any payment');
   await page.locator('[data-calendar-whatif]').click();
   await page.locator('[data-whatif-form] [name=amount]').fill('37.25');
   await page.locator('[data-whatif-form] [name=merchant]').fill(name);
   await page.locator('[data-whatif-form] button[type=submit]').click();
   await page.locator('[data-whatif-form]').waitFor({state:'detached',timeout:25000});
   const duplicate=await check();
   assert.equal(duplicate.valid,false,'Cannot count the same saved payment again');
   assert.match(duplicate.message,/already in the forecast/);
   // Release 3: actual interaction timing is gathered in the local browser
   // after paint, without storing or transmitting a financial data payload.
   await page.waitForFunction(()=>window.HouseholdLedgerDeviceTiming?.().navigation.samples>=2,
    null,{timeout:8000});
   const timing=await page.evaluate(()=>window.HouseholdLedgerDeviceTiming());
   assert.ok(timing.navigation.samples>=2&&
    Number.isFinite(timing.navigation.medianMs)&&timing.navigation.medianMs>=0,
    'Prepared navigation reports local, nonnegative paint timing');
   assert.ok(timing.activityFilter.samples+timing.spendingFilter.samples>0,
    'Report filtering contributes timing samples without rebuilding forecasts');
   assert.deepEqual(Object.keys(timing).sort(),
    ['activityFilter','navigation','spendingFilter']);
   assert.equal(JSON.stringify(timing).includes('Costco Warehouse'),false,
    'No merchant or financial record appears in performance measurements');
   await page.locator('#planner-menu>summary').click();
   await page.locator('#planner-menu [data-view="settings"]').click();
   await page.locator('.settings-page').waitFor({state:'visible'});
   await page.locator('.ledger-advanced-settings').evaluate(el=>el.open=true);
   await page.locator('[data-device-perf-refresh]').click();
   assert.match(await page.locator('[data-device-perf]').innerText(),/Prepared page switches/);
   assert.match(await page.locator('[data-device-perf]').innerText(),/median/);
   // These fictional nickname edits change labels, not account IDs or cash flow.
   // The preceding what-if saved a financial edit; one stale-cache refresh
   // can be necessary. Label changes must never affect bank facts or
   // repeatedly rebuild the canonical projection.
   const beforeAliasBuilds=await page.evaluate(()=>window.HouseholdPlannerWorkStats().forecastBuilds);
   const beforeAliasBankFacts=await page.evaluate(()=>
    window.HouseholdBankFeed.getSnapshot('2026-10-19').accounts.map(a=>[a.id,a.current,a.available]));
   const saveAlias=async(id,name)=>{
    const form=page.locator('[data-account-nickname="'+id+'"]');
    await form.locator('input[name="nickname"]').fill(name);
    await form.locator('button[type=submit]').click();
    await page.waitForFunction(({id,name})=>{
     const form=document.querySelector('[data-account-nickname="'+id+'"]');
     return form?.querySelector('input[name=nickname]')?.value===name&&
      form?.querySelector('button[type=submit]')?.disabled===false&&
      document.querySelector('.ledger-account-name-message')?.textContent?.includes('saved');
    },{id,name},{timeout:20000});
   };
   await saveAlias('demo-checking','Daily Checking');
   await saveAlias('demo-visa','Household Credit');
   const afterAliasBuilds=await page.evaluate(()=>window.HouseholdPlannerWorkStats().forecastBuilds);
   assert.ok(afterAliasBuilds-beforeAliasBuilds<=1,
    device+': account names should not repeatedly recalculate forecasts after a prior financial edit');
   assert.deepEqual(await page.evaluate(()=>
    window.HouseholdBankFeed.getSnapshot('2026-10-19').accounts.map(a=>[a.id,a.current,a.available])),
    beforeAliasBankFacts,device+': nickname saves cannot alter source balances or IDs');
   const geometry=await page.locator('[data-account-nickname="demo-checking"]').evaluate(row=>({
    overflow:document.documentElement.scrollWidth-innerWidth,
    fieldHeight:row.querySelector('input').getBoundingClientRect().height,
    buttonHeight:row.querySelector('button').getBoundingClientRect().height
   }));
   assert.ok(geometry.overflow<=3&&geometry.fieldHeight>=44&&geometry.buttonHeight>=44,
    device+': account name controls fit the phone and remain accessible: '+JSON.stringify(geometry));
   await page.locator('.planner-nav-primary [data-view="summary"]').click();
   await page.waitForFunction(()=>window.HouseholdAllViewsReady(),null,{timeout:35000});
   assert.match(await page.locator('#summary-account').innerText(),/Daily Checking/);
   assert.match(await page.locator('#summary-account').innerText(),/Household Credit/);
   assert.doesNotMatch(await page.locator('#summary-account').innerText(),/0042|3201/,
    'Nicknamed accounts do not show the former masked numbers');
   await page.locator('.planner-nav-primary [data-view="schedules"]').click();
   assert.match(await page.locator('.bills-upcoming-filters select').last().innerText(),/Daily Checking/);
   await page.locator('[data-bills-tab="statements"]').click();
   assert.match(await page.locator('[data-bills-statement-account]').innerText(),/Household Credit/);
   await page.reload({waitUntil:'load'});
   await page.waitForFunction(()=>window.HouseholdAllViewsReady(),null,{timeout:35000});
   await page.locator('#planner-menu>summary').click();
   await page.locator('#planner-menu [data-view="settings"]').click();
   assert.equal(await page.locator('[data-account-nickname="demo-checking"] input').inputValue(),'Daily Checking',
    'Account nickname survives a new browser load');
   assert.equal(await page.locator('[data-account-nickname="demo-visa"] input').inputValue(),'Household Credit',
    'Credit-card nickname survives a new browser load');
   await page.locator('[data-clear-account-nickname="demo-checking"]').click();
   await page.waitForFunction(()=>
    document.querySelector('[data-account-nickname="demo-checking"] input')?.value==='',
    null,{timeout:20000});
   await page.locator('.planner-nav-primary [data-view="summary"]').click();
   assert.match(await page.locator('#summary-account').innerText(),/Everyday Checking/,
    'Reset restores the bank-provided account name');
   await context.close();
   assert.deepEqual(errors,[],device+' console errors');
  }
  console.log('PASS prepared page switching, revalidation, financial totals and calendar navigation in Chromium/iPhone WebKit');
 }finally{
  await chrome?.close();await iphone?.close();server.kill();
 }
})().catch(e=>{console.error(e);process.exitCode=1});

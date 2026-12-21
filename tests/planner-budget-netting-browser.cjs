'use strict';
// Fictional end-to-end UI: card repayments remain cash-flow forecasts but
// Summary monthly bills count only recurring/scheduled card purchases.
const assert=require('node:assert/strict'),path=require('node:path');
const {spawn}=require('node:child_process'),{chromium,webkit}=require('./browser-harness.cjs');
module.exports=(async()=>{
 const port=19871,server=spawn('python3',['-m','http.server',String(port),'--bind','127.0.0.1'],
  {cwd:path.resolve(__dirname,'..'),stdio:'ignore'});
 let chrome,iphone;
 const url='http://127.0.0.1:'+port+'/index.html';
 try{
  for(let i=0;i<100;i++){
   try{if((await fetch(url)).ok)break}catch{}
   await new Promise(resolve=>setTimeout(resolve,100));
  }
  chrome=await chromium.launch({headless:true});
  iphone=await webkit.launch({headless:true});
  for(const [browser,name] of [[chrome,'Chromium'],[iphone,'iPhone WebKit']]){
   const context=await browser.newContext({
    viewport:name==='Chromium'?{width:1280,height:900}:{width:390,height:844}
   });
   await context.addInitScript(()=>{
    const Base=Date;
    class Clock extends Base{
     constructor(...v){super(...(v.length?v:['2026-10-19T12:00:00Z']))}
     static now(){return new Base('2026-10-19T12:00:00Z').getTime()}
    }
    window.Date=Clock;
   });
   const page=await context.newPage(),errors=[];
   page.on('pageerror',error=>errors.push(error.message));
   await page.route('**/demo-data.js',async route=>{
    const response=await route.fetch(),js=await response.text();
    // This function's source is appended to the fictional demo file; it runs
    // before planner.js imports the demo state, not on a real bank server.
    function injectFictionalActivity(){
     const original=window.createHouseholdLedgerDemo;
     window.createHouseholdLedgerDemo=function(){
      const data=original();
      const account=(id,type,name)=>({id,type,name});
      data.accounts=[
       account('demo-checking','checking','Checking'),
       account('demo-savings','savings','Savings'),
       account('demo-visa','credit','Visa'),
       account('demo-mastercard','credit','Mastercard')
      ];
      const extra=(id,date,merchant,amount,category,type,accountId,plaidAmount)=>({
       id,date,merchant,amount,category,type,accountId,
       account:accountId==='demo-visa'?'Visa':'Checking',pending:false,
       demo:true,source:{provider:'demo',verified:true,plaidAmount}
      });
      // The Visa subscription and scheduled charge are monthly Summary bills.
      // The full Visa repayment affects checking cash flow but is not an
      // additional household expense in the monthly bill summary.
      data.predictions={
       categoryMonthlyBudgets:{Groceries:1000,Housing:3000},
       transactionNotes:{['bank:'+JSON.stringify(['demo-visa','ui-weekend-pending-card'])]:
        'Possible Amazon: Fictional tripod and accessories'},
       recurringForecastMode:'approved-only',
       futureRecurringRules:[
        {id:'fictional-mortgage',kind:'event',type:'expense',accountId:'demo-checking',
         frequency:'monthly',anchorDate:'2026-10-02',date:'2026-10-02',
         merchant:'Mortgage',amount:2650,category:'Housing'},
        {id:'fictional-daycare',kind:'event',type:'expense',accountId:'demo-checking',
         frequency:'monthly',anchorDate:'2026-10-03',date:'2026-10-03',
         merchant:'Daycare',amount:825,category:'Kids & Family'},
        {id:'fictional-energy',kind:'event',type:'expense',accountId:'demo-checking',
         frequency:'monthly',anchorDate:'2026-10-04',date:'2026-10-04',
         merchant:'Puget Sound Energy',amount:106.70,category:'Utilities'},
        {id:'fictional-zelle-childcare',kind:'event',type:'transfer',
         cashDirection:'out',accountId:'demo-checking',
         frequency:'monthly',anchorDate:'2026-10-08',date:'2026-10-08',
         merchant:'Fictional Zelle Childcare',amount:125,category:'Kids & Family'},
        {id:'fictional-visa-sub',kind:'event',type:'expense',accountId:'demo-visa',
         frequency:'monthly',anchorDate:'2026-10-05',date:'2026-10-05',
         merchant:'Fictional Visa Subscription',amount:25,category:'Subscriptions'}
       ],
       futureTransactionAdds:[
        {id:'fictional-visa-pay',type:'transfer',date:'2026-11-12',
         merchant:'Fictional Visa Payment',amount:600,
         fromAccountId:'demo-checking',toAccountId:'demo-visa'},
        {id:'fictional-scheduled-visa-charge',type:'expense',
         date:'2026-11-18',merchant:'Fictional Scheduled Card Charge',
         amount:15,category:'Insurance',accountId:'demo-visa'},
        {id:'fictional-scheduled-checking-charge',type:'expense',
         date:'2026-11-19',merchant:'Fictional Scheduled Checking Charge',
         amount:100,category:'Health',accountId:'demo-checking'},
        {id:'fictional-savings-move',type:'transfer',date:'2026-11-13',
         merchant:'Fictional Savings Transfer',amount:500,
         fromAccountId:'demo-checking',toAccountId:'demo-savings'},
        ...Array.from({length:6},(_,i)=>({
         id:'fictional-early-bill-'+i,type:'expense',
         date:'2026-10-'+String(20+i).padStart(2,'0'),
         merchant:'Fictional Earlier Bill '+i,amount:10+i,
         accountId:'demo-checking',...(i===0?{category:'Uncategorized'}:{})
        }))
       ]
      };
      data.transactions.push(
       extra('ui-recurring-card-bill','2026-10-05',
        'Fictional Visa Subscription',25,'Subscriptions','expense','demo-visa',25),
       extra('ui-incidental-card-shopping','2026-10-06',
        'Fictional Unscheduled Card Shopping',50,'Subscriptions','expense','demo-visa',50),
       extra('ui-incidental-checking-bill','2026-10-07',
        'Fictional Unscheduled Utility',99,'Utilities','expense','demo-checking',99),
       {...extra('ui-confirmed-zelle','2026-10-08','Fictional Zelle Childcare',
         125,'Kids & Family','transfer','demo-checking',125),cashDirection:'out'},
       // An October Sunday pending Visa purchase still belongs to October
       // Budget, not Friday's shifted forecast or the later posting date.
       {...extra('ui-weekend-pending-card','2026-10-18','Fictional Weekend Hardware',90,
        'Uncategorized','expense','demo-visa',90),pending:true},
       {...extra('ui-pending-card-payment','2026-10-18','Credit card payment',220,
        'Shopping','expense','demo-checking',220),pending:true},
       extra('ui-card-health','2026-10-09','Fictional Clinic',100,'Health',
        'expense','demo-visa',100),
       extra('ui-card-health-refund','2026-10-13','Refund Fictional Clinic',40,'Other',
        'refund','demo-visa',-40),
       extra('ui-old-entertainment','2026-09-19','Fictional Stage',60,'Entertainment',
        'expense','demo-visa',60),
       extra('ui-later-refund','2026-10-15','Refund Fictional Stage',25,'Other',
        'refund','demo-visa',-25),
       extra('ui-disguised-payment','2026-10-14','ACH PMT 831',100,'Shopping',
        'expense','demo-checking',100),
       extra('ui-card-credit','2026-10-16','ACCOUNT CREDIT 831',100,'Other',
        'refund','demo-visa',-100)
      );
      return data;
     };
    }
    await route.fulfill({response,body:js+'\n('+injectFictionalActivity.toString()+')();'});
   });
   await page.goto(url,{waitUntil:'load'});
   assert.equal(await page.locator(
    '.home-intro,.home-next-step,.home-all-set,.home-next-bill,.calendar-first-tip,.home-long-range').count(),0,
    name+': Home opens on calendar data, not introductory text');
   assert.equal(await page.locator('.summary-page > .summary-stage').count(),1,
    name+': forecast metrics and calendar are the first surface');
   await page.locator('.planner-nav-primary [data-view="schedules"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   const currentBills=await page.locator('.bills-upcoming').innerText();
   assert.match(currentBills,/Fictional Earlier Bill/,
    name+': Upcoming lists the next checking withdrawals');
   const billTrigger=page.locator('.bills-upcoming-row').filter({hasText:'Fictional Earlier Bill 0'});
   const forecastKey=await billTrigger.getAttribute('data-open-transaction');
   assert.ok(forecastKey,name+': Upcoming exposes the canonical forecast key');
   await billTrigger.click();
   const forecastForm=page.locator('[data-future-edit-form]');
   assert.equal(await forecastForm.getAttribute('data-future-edit-form'),forecastKey);
   const editorFields=await forecastForm.locator('input,select,button').evaluateAll(nodes=>
    nodes.map(n=>[n.tagName,n.name,n.type,n.textContent,n.value]));
   await page.locator('.transaction-detail-close').click();
   await page.locator('[data-bills-pane="upcoming"] [data-bills-month]').selectOption('2026-11');
   const novemberBills=await page.locator('.bills-upcoming').innerText();
   assert.match(novemberBills,/Fictional Visa Payment/,
    name+': Upcoming includes the cash-to-card payment once');
   assert.match(novemberBills,/Fictional Savings Transfer/,
    name+': One Upcoming list includes linked savings transfers');
   assert.equal(await page.locator('.bills-upcoming-row[data-bills-kind="transfer"]')
    .filter({hasText:'Fictional Savings Transfer'}).count(),1,
    name+': Transfer is displayed once, not counted as a second checking expense');
   assert.match(novemberBills,/Fictional Visa Subscription/,
    name+': Explicit recurring card purchase is visible in Upcoming');
   assert.match(novemberBills,/Fictional Scheduled Card Charge/,
    name+': Dated credit-card purchase is visible alongside other bills');
   assert.ok(await page.locator('.bills-upcoming-row[data-bills-kind="card-charge"]')
    .filter({hasText:'Fictional Scheduled Card Charge'}).count()>0,
    name+': Card charge is labeled and cannot be totaled as checking cash');
   const checkingTotal=Number((await page.locator('[data-bills-upcoming-sum]').innerText())
    .replace(/[^0-9.-]/g,'')),
    cashOnly=await page.locator('.bills-upcoming-row[data-bills-kind="cash"]>strong')
     .evaluateAll(nodes=>nodes.reduce((n,x)=>n+Number(x.textContent.replace(/[^0-9.-]/g,'')),0));
   assert.equal(checkingTotal,Math.round(cashOnly*100)/100,
    name+': Checking total excludes displayed card charges and includes card settlement once');
   assert.match(novemberBills,/Fictional Scheduled Checking Charge/,
    name+': Checking charge remains in Upcoming');
   await page.locator('[data-bills-pane="upcoming"] [data-bills-month]').selectOption('');
   await page.locator('[data-bills-more]').click();
   assert.match(await page.locator('.bills-range-toggle').innerText(),/30 days/,
    name+': Bills can expand to a 90-day view without modifying forecasts');
   await page.locator('.planner-nav-primary [data-view="history"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   assert.equal(await page.locator('[data-history-view="categories"][aria-pressed="true"]').count(),1,
    name+': Budget opens by default');
   const budgetPercent=await page.locator('[data-history-total-budget-percent]').innerText();
   const category=key=>page.locator('[data-history-category-row="'+key+'"] .history-category-actual').innerText();
   assert.equal(await category('Health'),'$60.00',
    name+': card purchase $100 less same-month $40 merchant refund is $60');
   assert.equal(await category('Entertainment'),'$0.00',
    name+': a prior-month refund does not reduce this month’s Budget');
   assert.equal(await category('Shopping'),'$141.73',
    name+': disguised $100 repayment does not add to checking-side category spending');
   assert.equal(await category('Uncategorized'),'$100.00',
    name+': Unassigned includes the provisional bank purchase and expected forecast');
   const provisional=await page.locator('[data-history-category-row="Uncategorized"]').innerText();
   assert.match(provisional,/View 2 transactions · 1 expected/,
    name+': the Lite-style transaction count includes one bank purchase and one expected expense');
   assert.doesNotMatch(provisional,/\bpending\b/i,
    name+': Budget no longer labels purchases as pending');
   assert.doesNotMatch(await page.locator('[data-history-category-row="Shopping"]').innerText(),
    /pending/,'A pending card repayment must not be mistaken for provisional shopping');
   const widths=await page.locator('.history-budget-fill').evaluateAll(rows=>
    rows.map(x=>parseFloat(x.style.width)));
   assert.ok(widths.every(n=>Number.isFinite(n)&&n>=0&&n<=100),
    name+': refunds never produce a negative or invalid progress width');
   assert.equal(await page.locator('.history-donut,.history-legend-dot').count(),0,
    name+': Budget omits the unused pie chart and color legend');
   // Summary Spent remains posted-only. Budget also reserves pending card
   // purchases, while card repayments and cash transfers remain excluded.
   const overview=await page.locator('.history-spending-overview').innerText(),
    parts=overview.match(/(\$[\d,.]+) spent · (\$[\d,.]+) expected/),
    budgetUsed=await page.locator('.history-spending-overview strong').innerText(),
    centsOf=value=>Math.round(Number(String(value).replace(/[^0-9.-]/g,''))*100);
   assert.ok(parts,name+': Budget displays pending purchases within spent, distinct from predicted expenses');
   assert.ok(centsOf(parts[2])>=7500,
    name+': Budget includes upcoming one-offs and still-unpaid confirmed bills');
   assert.equal(await category('Housing'),'$2,650.00',
    name+': an already-due mortgage remains in Budget until matched to spending');
   assert.equal(centsOf(budgetUsed),centsOf(parts[1])+centsOf(parts[2]),
    name+': Budget totals remain the sum of spent (posted plus pending) and expected');
   const unassigned=page.locator('[data-history-category-row="Uncategorized"]');
   assert.match(await unassigned.locator('.history-category-name').innerText(),/Unassigned/,
    name+': internal Uncategorized is shown as Unassigned');
   await unassigned.locator('[data-history-drill-category]').click();
   const details=unassigned.locator('[data-history-budget-details]');
   assert.equal(await details.isVisible(),true,
    name+': clicking Unassigned expands its own matching Budget transactions');
   assert.equal(await details.locator('[data-budget-source="pending"]').count(),1,
    name+': bank purchase appears even while provisional');
   assert.equal(await details.locator('[data-budget-source="expected"]').count(),1,
    name+': future predicted expense appears without pretending to be posted');
   assert.match(await details.innerText(),/Fictional Weekend Hardware/);
   assert.match(await details.innerText(),/Fictional Earlier Bill 0/);
   const itemizedCents=await details.locator('[data-budget-cents]').evaluateAll(rows=>
    rows.reduce((sum,row)=>sum+Number(row.dataset.budgetCents),0));
   assert.equal(itemizedCents,centsOf(await category('Uncategorized')),
    name+': itemized Unassigned amounts reconcile exactly to the Budget total');
   const expectedEdit=details.locator('[data-budget-source="expected"] button[data-open-transaction]');
   assert.equal(await expectedEdit.count(),1,name+': the complete expected Budget row is actionable');
   assert.equal(await expectedEdit.getAttribute('data-open-transaction'),forecastKey,
    name+': Budget resolves exactly the same occurrence as Upcoming');
   await expectedEdit.click();
   assert.equal(await forecastForm.getAttribute('data-future-edit-form'),forecastKey);
   assert.deepEqual(await forecastForm.locator('input,select,button').evaluateAll(nodes=>
    nodes.map(n=>[n.tagName,n.name,n.type,n.textContent,n.value])),editorFields,
    name+': Budget and Upcoming open the identical forecast editor');
   assert.equal(await page.locator('.transaction-note-form [name="note"]').count(),1);
   await page.locator('.transaction-detail-close').click();
   assert.ok(await details.isVisible(),name+': closing the editor returns to the expanded Budget');
   // The previous regression only opened the form. Exercise a real save,
   // inspect the rebuilt Budget, reopen, and verify persisted preferences.
   await expectedEdit.click();
   const dateInput=forecastForm.locator('[name=date]');
   assert.equal(await dateInput.getAttribute('min'),'2026-10-19',
    name+': an expected payment may be moved onto today');
   await dateInput.fill('2026-10-24');
   assert.match(await forecastForm.locator('[data-future-posting-date]').innerText(),/Oct.*23/,
    name+': weekend adjustment is visible before saving');
   await forecastForm.locator('button[type=submit]').click();
   await page.locator('[data-transaction-overlay]').waitFor({state:'hidden'});
   assert.ok(await details.isVisible(),name+': saving preserves expanded Budget');
   assert.match(await expectedEdit.innerText(),/2026-10-23/,
    name+': the canonical posting date updates in Budget after a real save');
   assert.match(await page.locator('#planner-save-feedback').innerText(),/Saved.*Oct.*23/);
   await expectedEdit.click();
   assert.equal(await dateInput.inputValue(),'2026-10-24',
    name+': reopening preserves the requested date rather than silently replacing it');
   await dateInput.fill('2026-10-19');
   await forecastForm.locator('button[type=submit]').click();
   await page.locator('[data-transaction-overlay]').waitFor({state:'hidden'});
   assert.match(await expectedEdit.innerText(),/2026-10-19/,
    name+': saving a same-day expense updates Budget immediately');
   await expectedEdit.click();
   await dateInput.fill('2026-10-20');
   await forecastForm.locator('button[type=submit]').click();
   await page.locator('[data-transaction-overlay]').waitFor({state:'hidden'});
   assert.match(await expectedEdit.innerText(),/2026-10-20/);
   // Save a different date on a second fixture later, after the other
   // assertions depending on the original dates have completed.
   const edit=details.locator('button.history-budget-edit[data-history-plan]');
   assert.equal(await edit.count(),1,name+': bank-observed items remain editable');
   assert.match(await edit.first().innerText(),/Fictional Weekend Hardware/,
    name+': the whole Budget transaction row opens full detail, not a tiny Edit button');
   assert.match(await edit.first().innerText(),/Fictional tripod and accessories/,
    name+': Full Budget previews personal and matched-item Notes as Lite does');
   assert.doesNotMatch(await edit.first().innerText(),/Possible Amazon:/,
    name+': Full Budget uses the same trimmed note display as Lite');
   assert.match(await edit.first().innerText(),/2026-10-18 · Pending · .*Visa/,
    name+': Full Budget includes the full transaction date, status and account');
   const editSize=await edit.first().evaluate(el=>({
    height:el.getBoundingClientRect().height,width:el.getBoundingClientRect().width
   }));
   assert.ok(editSize.height>=44&&editSize.width>150,
    name+': Full Budget offers a generous tappable entire transaction row');
   await edit.first().click();
   assert.equal(await page.locator('[data-transaction-overlay]').count(),1,
    name+': tapping the row opens the complete Full Ledger transaction editor');
   assert.equal(await page.locator('[data-actual-transaction-category]').count(),1,
    name+': Full Budget transaction panel includes category editing');
   assert.equal(await page.locator('.transaction-note-form [name="note"]').count(),1,
    name+': Full Budget transaction panel includes note editing');
   await page.locator('.transaction-note-form [name="note"]').fill('Updated fictional Budget Note');
   await page.locator('.transaction-note-form [type="submit"]').click();
   await page.locator('[data-transaction-overlay]').waitFor({state:'hidden'});
   assert.match(await edit.first().innerText(),/Updated fictional Budget Note/,
    name+': saving through Full detail immediately refreshes the Budget note preview');
   assert.equal(await details.locator('[data-budget-note-preview]').count(),1,
    name+': the updated note stays on the same expanded Budget transaction row');
   const firstCard=page.locator('[data-history-category-row="Uncategorized"]');
   assert.equal(await firstCard.locator('.history-budget-card-head').count(),1,
    name+': Full Budget uses Lite-style heading with amount, not a compressed table');
   assert.equal(await firstCard.locator('.history-budget-card-meta').count(),1,
    name+': Full Budget includes the target and bank/expected breakdown');
   const cardLayout=await firstCard.evaluate(el=>({
    cols:getComputedStyle(el).gridTemplateColumns,
    overflow:el.scrollWidth-el.clientWidth,
    bar:el.querySelector('[data-history-budget-bar]')?.getBoundingClientRect().width
   }));
   assert.ok(cardLayout.overflow<=3&&cardLayout.bar>120,
    name+': Full Budget card and progress bar fit narrow screens without clipping');
   assert.equal(await page.locator('[data-history-category-insights]').count(),1,
    name+': Budget category expansion does not switch to posted-only Activity');
   await unassigned.locator('[data-history-drill-category]').click();
   assert.equal(await details.isHidden(),true,name+': category details can be collapsed');
   const budgetDisclosure=page.locator('[data-budget-explanation]');
   assert.equal(await budgetDisclosure.evaluate(el=>el.open),false,
    name+': budget calculation explanation is closed by default');
   await budgetDisclosure.locator('summary').click();
   assert.match(await budgetDisclosure.innerText(),/\bpending\b/i,
    name+': pending and posted bank activity share actual-spending accounting');
   await page.locator('.planner-nav-primary [data-view="history"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   await page.locator('[data-history-view="summary"]').click();
   assert.equal(await page.locator('[data-history-view="summary"][aria-pressed="true"]').count(),1,
    name+': Summary is the fourth Spending subtab');
   assert.equal(centsOf(await page.locator('[data-recap-spent] strong').innerText()),
    centsOf(parts[1]),
    name+': Summary includes the fictional $90 bank-pending purchase in actual spending');
   assert.equal(await page.locator('.financial-recap-page [data-history-month-picker]').count(),1,
    name+': Summary shares the calendar-month picker');
   assert.equal(await page.locator('.financial-recap-page input:not([data-history-month-option]),.financial-recap-page button:not([data-history-month-toggle]):not([data-history-month-current]):not([data-history-month-all])').count(),0,
    name+': Summary can select report months but cannot edit financial information');
   assert.ok((await page.locator('[data-recap-budget] small').innerText()).startsWith(budgetPercent+' used'),name+': Insights and Budget percentages reconcile including pending');
   assert.match(await page.locator('[data-recap-budget]').innerText(),/Bank recorded \$[\d,.]+/);
   const beforeScope=await page.evaluate(()=>({generation:HouseholdPreparedViewGeneration(),builds:HouseholdPlannerWorkStats().forecastBuilds}));
   await page.locator('.financial-recap-page [name="historyAccount"]').selectOption('demo-visa');
   const cardRecapBudget=await page.locator('[data-recap-budget] small').innerText();
   await page.locator('[data-history-view="categories"]').click();
   assert.ok(cardRecapBudget.startsWith((await page.locator('[data-history-total-budget-percent]').innerText())+' used'),name+': Card-only account scope ties between reports');
   await page.locator('[data-history-view="summary"]').click();
   await page.locator('.financial-recap-page [name="historyAccount"]').selectOption('all');
   assert.deepEqual(await page.evaluate(()=>({generation:HouseholdPreparedViewGeneration(),builds:HouseholdPlannerWorkStats().forecastBuilds})),beforeScope);
   const moneyCents=text=>Math.round(Number(String(text).replace(/[^0-9.-]/g,''))*100),
    octoberBills=moneyCents(await page.locator('[data-recap-bills] strong').innerText()),
    octoberBreakdown=await page.locator('[data-recap-bills] small').innerText(),
    paidMatch=octoberBreakdown.match(/Paid (\$[\d,.]+) · Upcoming (\$[\d,.]+)/);
   assert.ok(paidMatch,name+': October shows posted and remaining bills');
   const paidOctober=moneyCents(paidMatch[1]),upcomingOctober=moneyCents(paidMatch[2]);
   assert.equal(paidOctober,373170,
    name+': posted recurring cash bills, outward Zelle bill and card subscription all count');
   assert.doesNotMatch(await page.locator('.financial-recap-card').first().innerText(),
    /Fictional Unscheduled Utility/,
    name+': checking purchases do not become bills solely because their category says Utilities');
   assert.equal(upcomingOctober,7500,
    name+': six future October checking bills total $75');
   assert.equal(octoberBills,paidOctober+upcomingOctober,
    name+': current calendar month includes posted plus upcoming bills without averaging');
   // Saved checking and Visa rules plus one-time schedules across both
   // accounts are November bills. The repayment and savings transfer are not.
   await page.locator('[data-history-month-toggle]').click();
   await page.locator('[data-history-month-option][value="2026-11"]').check();
   await page.locator('[data-history-month-option][value="2026-10"]').uncheck();
   assert.equal(await page.locator('[data-recap-bills] strong').innerText(),'$3,846.70',
    name+': November includes scheduled checking, outward Zelle and credit-card expenses');
   const billCategories=await page.locator('.financial-recap-card').first().innerText();
   assert.match(billCategories,/Subscriptions/);
   assert.match(billCategories,/\$25\.00/,
    name+': recurring card subscription is reported at the charge amount');
   assert.match(billCategories,/Housing|\$2,650\.00/,
    name+': recurring checking mortgage also appears in monthly bills');
   assert.match(billCategories,/Health|\$100\.00/,
    name+': expressly scheduled checking charge is included');
   assert.doesNotMatch(billCategories,/Credit card payments|\$600\.00/,
    name+': card repayment cannot inflate monthly bill categories');
   await page.locator('[data-history-month-option][value="2026-10"]').check();
   assert.equal(moneyCents(await page.locator('[data-recap-bills] strong').innerText()),
    octoberBills+384670,
    name+': two selected months add checking, Zelle and card November bill schedules');
   await page.locator('[data-history-month-option][value="2026-10"]').uncheck();
   await page.locator('[data-history-month-toggle]').click();
   assert.doesNotMatch(billCategories,/Fictional Unscheduled Card Shopping/,
    name+': unscheduled card purchases never become monthly bills');
   assert.doesNotMatch(billCategories,/Savings Transfer/,
    name+': internal cash transfer is not a bill');
   assert.equal(await page.locator('.financial-recap-upcoming').evaluate(el=>el.open),false,
    name+': duplicate upcoming bills start collapsed for less visual clutter');
   await page.locator('.financial-recap-upcoming > summary').click();
   assert.match(await page.locator('.financial-recap-upcoming').innerText(),
    /Fictional Visa Payment/,
    name+': credit-card payment appears even when five earlier bills precede it');
   assert.equal(await page.locator('.financial-recap-upcoming .financial-recap-rows .financial-recap-row').count(),5,
    name+': Summary preserves the five earliest bills in chronological order');
   assert.doesNotMatch(await page.locator('.financial-recap-upcoming .financial-recap-rows').innerText(),
    /Fictional Visa Payment/,
    name+': the next card payment occurs after the first five in this fixture');
   assert.equal(await page.locator('[data-recap-next-card-payment]').count(),1,
    name+': the next card payment is separately visible without hiding the first five');
   assert.equal((await page.locator('.financial-recap-upcoming').innerText().then(v=>
    v.match(/Fictional Visa Payment/g)||[])).length,1,
    name+': the linked card payment is shown only once');
   assert.doesNotMatch(await page.locator('.financial-recap-upcoming').innerText(),/Fictional Savings Transfer/,
    name+': internal savings transfer must not appear as a bill');

   // Verify the change survives reload without changing the existing
   // fixture totals or its first-five ordering before these assertions.
   await page.locator('.planner-nav-primary [data-view="history"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   await page.locator('[data-history-view="categories"]').click();
   await page.locator('[data-history-month-toggle]').click();
   await page.locator('[data-history-month-option][value="2026-10"]').check();
   await page.locator('[data-history-month-option][value="2026-11"]').uncheck();
   await page.locator('[data-history-month-toggle]').click();
   await page.locator('[data-history-category-row="Uncategorized"] [data-history-drill-category]').click();
   const savedExpected=page.locator('[data-history-category-row="Uncategorized"] [data-budget-source="expected"] button[data-open-transaction]');
   await savedExpected.click();
   await page.locator('[data-future-edit-form] [name=date]').fill('2026-10-21');
   await page.locator('[data-future-edit-form] button[type=submit]').click();
   await page.locator('[data-transaction-overlay]').waitFor({state:'hidden'});
   assert.match(await savedExpected.innerText(),/2026-10-21/);
   // A saved recurring checking-to-card repayment must still appear in
   // Summary's NEXT FIVE cash outflows, but not in expense-only Bills.
   // Store only fictional demo preferences.
   await page.evaluate(()=>{
    const key='household-planner-sample-settings-v1',
     saved=JSON.parse(localStorage.getItem(key)||'{}');
    saved.futureRecurringRules=[...(saved.futureRecurringRules||[]),{
     id:'fictional-recurring-card-pay',kind:'movement',type:'transfer',
     fromAccountId:'demo-checking',toAccountId:'demo-visa',
     date:'2026-10-22',anchorDate:'2026-10-22',frequency:'monthly',
     merchant:'Fictional Recurring Card Repayment',amount:321,category:'Other'
    }];
    localStorage.setItem(key,JSON.stringify(saved));
   });
   await page.reload({waitUntil:'load'});
   await page.locator('.planner-nav-primary [data-view="schedules"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   const persistedBill=page.locator('.bills-upcoming-row').filter({hasText:'Fictional Earlier Bill 0'});
   await persistedBill.click();
   assert.equal(await page.locator('[data-future-edit-form] [name=date]').inputValue(),'2026-10-21',
    name+': saved Budget date survives full reload and opens from Bills');
   await page.locator('.transaction-detail-close').click();
   const recurring=page.locator('[data-schedule-card="fictional-recurring-card-pay"]');
   assert.equal(await recurring.count(),1,
    name+': recurring card repayment is now visible in the complete Repeating catalog');
   assert.equal(await recurring.getAttribute('data-schedule-listed-kind'),'transfers',
    name+': card repayment stays a transfer, not a new expense');
   await page.locator('[data-bills-tab="repeating"]').click();
   await page.locator('[data-schedule-kind-filter]').selectOption('expense');
   assert.equal(await page.locator('[data-schedule-card="fictional-recurring-card-pay"]').count(),0,
    name+': expense-only filter correctly excludes linked card repayments');
   await page.locator('[data-schedule-kind-filter]').selectOption('all');
   await page.locator('[data-bills-tab="upcoming"]').click();
   assert.match(await page.locator('.bills-upcoming').innerText(),/Fictional Recurring Card Repayment/,
    name+': recurring card repayment is visible in Upcoming cash bills');
   await page.locator('.planner-nav-primary [data-view="history"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   await page.locator('[data-history-view="summary"]').click();
   await page.locator('.financial-recap-upcoming > summary').click();
   const firstFive=await page.locator('.financial-recap-upcoming .financial-recap-rows').innerText();
   assert.match(firstFive,/Fictional Recurring Card Repayment/,
    name+': next-week card repayment remains in Summary cash forecasts despite Bills exclusion');
   assert.equal(await page.locator('[data-recap-next-card-payment]').count(),0,
    name+': the card payment within first five must not require an extra row');


   // Configured card autopay is generated from a statement rule instead of
   // the Bills recurring editor. Its linked cash withdrawal must use the
   // same Summary inclusion logic, with the card purchase itself excluded.
   await page.evaluate(()=>{
    const key='household-planner-sample-settings-v1',
     saved=JSON.parse(localStorage.getItem(key)||'{}');
    saved.futureRecurringRules=[];
    saved.paymentRules={'demo-visa':{
     billingStartDate:'2026-09-19',billingEndDate:'2026-10-18',
     nextPaymentDate:'2026-10-22',nextDueDate:'2026-10-23',
     fromAccountId:'demo-checking',method:'statement',
     autopayEnabled:true,lastStatementBalance:420,closingDay:18
    }};
    localStorage.setItem(key,JSON.stringify(saved));
   });
   await page.reload({waitUntil:'load'});
   await page.locator('.planner-nav-primary [data-view="schedules"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   await page.locator('[data-bills-tab="statements"]').click();
   const cardSelect=page.locator('[data-bills-statement-account]'),
    periodSelect=page.locator('[data-bills-statement-period]'),
    statement=page.locator('[data-bills-pane="statements"] [data-bills-statement]');
   assert.equal(await cardSelect.count(),1,name+': select exactly one card');
   assert.equal(await periodSelect.count(),1,name+': select exactly one statement');
   assert.equal(await cardSelect.inputValue(),'demo-visa',
    name+': configured card is initially selected');
   assert.equal(await statement.count(),1,
    name+': only the selected statement is rendered');
   assert.equal(await page.locator('.bills-card-statements').count(),1,
    name+': only one card detail is rendered');
   const options=await periodSelect.locator('option').evaluateAll(nodes=>
    nodes.map(n=>({value:n.value,label:n.textContent})));
   assert.ok(options.length>=2&&options.every(x=>/\b20\d{2}\b.*\b20\d{2}\b/.test(x.label))&&
    options.some(x=>x.label.includes('2026')),
    name+': every billing range shows full years, including future-year cycles');
   const currentChoice=await periodSelect.inputValue();
   assert.equal(currentChoice,'2026-11-18',
    name+': the open billing period is the initial selection');
   assert.match(await statement.innerText(),/Current · open/);
   assert.match(await statement.innerText(),/Posted net charges/);
   assert.match(await statement.innerText(),/Predicted net charges/);
   assert.match(await statement.innerText(),/Ledger planned payment/);
   assert.match(await statement.innerText(),/2026/,
    name+': rendered statement period includes the year');
   await periodSelect.selectOption('2026-10-18');
   assert.equal(await statement.count(),1);
   assert.match(await statement.innerText(),/Sep 19, 2026/);
   assert.match(await statement.innerText(),/Oct 18, 2026/);
   assert.equal(await page.locator('.bills-statement-line').count()>0,true,
    name+': prior billing cycle retains its transaction rows');
   const pastDates=(await page.locator('.bills-statement-line > span:first-child')
    .allTextContents()).map(text=>Date.parse(text.trim()+', 2026'));
   assert.ok(pastDates.length>=3&&new Set(pastDates).size>1&&
    pastDates.every((date,index)=>Number.isFinite(date)&&
     date>=Date.parse('2026-09-19')&&date<=Date.parse('2026-10-18')&&
     (!index||pastDates[index-1]>=date)),
    name+': historical statement shows multiple dated charges newest to oldest');
   await periodSelect.selectOption(currentChoice);
   const currentDates=(await page.locator('.bills-statement-line > span:first-child')
    .allTextContents()).map(text=>Date.parse(text.trim()+', 2026'));
   assert.ok(currentDates.every((date,index)=>Number.isFinite(date)&&
    date>=Date.parse('2026-10-19')&&date<=Date.parse('2026-11-18')&&
    (!index||currentDates[index-1]>=date)),
    name+': current statement also keeps predicted and posted charges newest first');
   assert.equal(await statement.count(),1);
   assert.match(await statement.innerText(),/Current · open/);
   await cardSelect.selectOption('demo-mastercard');
   assert.equal(await page.locator('.bills-card-statements').count(),1,
    name+': changing cards does not add more card sections');
   assert.equal(await page.locator('[data-bills-card="demo-visa"]').count(),0);
   assert.equal(await page.locator('[data-bills-card="demo-mastercard"]').count(),1);
   assert.equal(await periodSelect.inputValue(),'',
    name+': unconfigured card does not inherit Visa statement choice');
   await cardSelect.selectOption('demo-visa');
   assert.equal(await periodSelect.inputValue(),currentChoice,
    name+': returning to configured card restores its current statement');
   for(const width of [320,390,768,1280]){
    await page.setViewportSize({width,height:844});
    const geometry=await page.locator('.schedule-page').evaluate(root=>{
     const tabs=[...root.querySelectorAll('.ledger-section-tabs [data-bills-tab]')]
      .map(el=>el.getBoundingClientRect()),
      controls=[...root.querySelectorAll('.bills-statement-filters :is(select,.bills-statement-settings)')]
       .map(el=>el.getBoundingClientRect());
     return {tabs:tabs.map(r=>({top:r.top,width:r.width,right:r.right})),
      controls:controls.map(r=>({center:r.top+r.height/2,height:r.height,left:r.left,right:r.right,width:r.width})),
      viewport:innerWidth,overflow:document.documentElement.scrollWidth-innerWidth};
    });
    assert.ok(geometry.tabs.length===3&&
     geometry.tabs.every(r=>Math.abs(r.top-geometry.tabs[0].top)<=2)&&
     geometry.tabs.every(r=>Math.abs(r.width-geometry.tabs[0].width)<=2)&&
     geometry.controls.length===3&&
     geometry.controls.every(r=>r.height===36)&&
     geometry.controls.every((r,i)=>Math.abs(r.center-geometry.controls[0].center)<=2&&
      (!i||r.left>=geometry.controls[i-1].right))&&
     geometry.controls.every(r=>r.width>65&&r.right<=width+2)&&
     geometry.overflow<=3,
     name+': tabs and all three statement controls fit on their respective rows at '+width+
     'px: '+JSON.stringify(geometry));
   }
   await page.setViewportSize({width:name==='Chromium'?1280:390,height:name==='Chromium'?900:844});
   assert.equal(await page.locator('[data-bills-tab]').count(),3);
   await page.locator('.planner-nav-primary [data-view="history"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   await page.locator('[data-history-view="summary"]').click();
   await page.locator('.financial-recap-upcoming > summary').click();
   const autopayFive=await page.locator('.financial-recap-upcoming .financial-recap-rows').innerText();
   assert.match(autopayFive,/Credit-card payment \(autopay\)/,
    name+': configured card autopay next week must be one of Summary next five');

   await page.locator('.planner-nav-primary [data-view="history"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   await page.locator('[data-history-month-toggle]').click();
   await page.locator('[data-history-month-option][value="2026-09"]').check();
   await page.locator('[data-history-month-option][value="2026-10"]').uncheck();
   await page.locator('[data-history-month-option][value="2026-11"]').uncheck();
   await page.locator('[data-history-month-toggle]').click();
   assert.ok(await page.locator('[data-history-category-row="Entertainment"]').isVisible(),
    name+': refunds appear with their original purchases in Budget');
   assert.equal(await page.locator('[data-history-category-row="Entertainment"] .history-category-actual').innerText(),'$35.00',
    name+': original month shows $60 purchase less $25 subsequent refund');
   await page.locator('[data-history-category-row="Entertainment"] [data-history-drill-category]').click();
   assert.equal(await page.locator('[data-history-category-row="Entertainment"] [data-budget-cents="-2500"]').isVisible(),true,
    name+': posted credit remains visible on the original purchase month');
   assert.deepEqual(errors,[],name+': no browser exceptions in Budget');

   // Cross-month manual credit purchase: inject a future one-off into demo
   // preferences after the previous assertions so their totals stay intact.
   await page.evaluate(()=>{
    const key='household-planner-sample-settings-v1',
     saved=JSON.parse(localStorage.getItem(key)||'{}');
    saved.futureTransactionAdds=[...(saved.futureTransactionAdds||[]),{
     id:'fictional-holiday-card-purchase',type:'expense',date:'2026-12-31',
     accountId:'demo-visa',merchant:'Fictional Holiday Purchase',amount:87,
     category:'Insurance'
    }];
    localStorage.setItem(key,JSON.stringify(saved));
   });
   await page.reload({waitUntil:'load'});
   await page.locator('.planner-nav-primary [data-view="history"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   await page.locator('[data-history-view="categories"]').click();
   await page.locator('[data-history-month-toggle]').click();
   await page.locator('[data-history-month-option][value="2026-12"]').check();
   for(const month of ['2026-09','2026-10','2026-11'])
    await page.locator('[data-history-month-option][value="'+month+'"]').uncheck();
   await page.locator('[data-history-month-toggle]').click();
   const insurance=page.locator('[data-history-category-row="Insurance"]');
   await insurance.locator('[data-history-drill-category]').click();
   const holidayPurchase=insurance.locator('[data-budget-source="expected"] button[data-open-transaction]').filter({hasText:'Fictional Holiday Purchase'});
   assert.match(await holidayPurchase.innerText(),/2026-12-31/);
   await holidayPurchase.click();
   await page.locator('[data-future-edit-form] [name=date]').fill('2027-01-01');
   assert.ok(await page.locator('[data-future-posting-date]').isHidden(),
    name+': an explicit card purchase holiday is not shifted back');
   await page.locator('[data-future-edit-form] button[type=submit]').click();
   await page.locator('[data-transaction-overlay]').waitFor({state:'hidden'});
   assert.equal(await holidayPurchase.count(),0,name+': December no longer reserves the January purchase');
   await page.locator('[data-history-month-toggle]').click();
   await page.locator('[data-history-month-option][value="2027-01"]').check();
   await page.locator('[data-history-month-option][value="2026-12"]').uncheck();
   await page.locator('[data-history-month-toggle]').click();
   const insuranceToggle=insurance.locator('[data-history-drill-category]');
   if(await insuranceToggle.getAttribute('aria-expanded')==='false')await insuranceToggle.click();
   assert.match(await holidayPurchase.innerText(),/2027-01-01/,
    name+': January Budget includes the exact date once');
   // Independent fictional bank receipt, injected after the existing Budget
   // assertions so the statement regression cannot perturb their fixtures.
   await page.route('**/demo-data.js',async route=>{
    const response=await route.fetch(),js=await response.text();
    function pendingStatementFixture(){
     const original=window.createHouseholdLedgerDemo;
     window.createHouseholdLedgerDemo=function(){
      const data=original();
      data.accounts=[
       {id:'demo-checking',name:'Fictional Checking',type:'checking',current:3000,available:3000},
       {id:'demo-visa',name:'Fictional Visa',type:'credit',current:1000}
      ];
      data.transactions=[{
       id:'bank-pending-statement',date:'2026-10-19',merchant:'Fictional Visa Credit Card Payment',
       accountId:'demo-checking',account:'Fictional Checking',amount:420,
       type:'transfer',accountingKind:'card_payment',cashDirection:'out',
       pending:true,demo:true
      }];
      data.predictions={
       recurringForecastMode:'approved-only',futureRecurringRules:[],futureTransactionAdds:[],
       paymentRules:{'demo-visa':{
        billingStartDate:'2026-09-19',billingEndDate:'2026-10-18',
        closingDay:18,nextPaymentDate:'2026-10-20',nextDueDate:'2026-10-20',
        fromAccountId:'demo-checking',method:'fixed',fixedAmount:420,autopayEnabled:true
       }}
      };
      return data;
     };
    }
    await route.fulfill({response,body:js+'\n('+pendingStatementFixture.toString()+')();'});
   });
   await page.evaluate(()=>{
    localStorage.clear();
    // Demo bank records come from the page fixture, whereas card payment
    // preferences are read from the saved sample settings on reload.
    localStorage.setItem('household-planner-sample-settings-v1',JSON.stringify({
     recurringForecastMode:'approved-only',futureRecurringRules:[],futureTransactionAdds:[],
     paymentRules:{'demo-visa':{
      billingStartDate:'2026-09-19',billingEndDate:'2026-10-18',
      closingDay:18,nextPaymentDate:'2026-10-20',nextDueDate:'2026-10-20',
      fromAccountId:'demo-checking',method:'fixed',fixedAmount:420,autopayEnabled:true
     }}
    }));
   });
   await page.reload({waitUntil:'load'});
   await page.locator('.planner-nav-primary [data-view="schedules"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   await page.locator('[data-bills-tab="statements"]').click();
   const diagnostic=await page.evaluate(()=>{
    const card=document.querySelector('[data-bills-statement-account]'),
     period=document.querySelector('[data-bills-statement-period]'),
     settings=JSON.parse(localStorage.getItem('household-planner-sample-settings-v1')||'{}');
    return {cards:[...(card?.options||[])].map(o=>({value:o.value,label:o.textContent})),
     selected:card?.value,periods:[...(period?.options||[])].map(o=>({value:o.value,label:o.textContent})),
     disabled:period?.disabled,savedRules:Object.keys(settings.paymentRules||{}),
     billsText:document.querySelector('.bills-card-statements')?.textContent?.slice(0,500)};
   });
   assert.equal(await page.locator('[data-bills-statement-period]').isEnabled(),true,
    name+': selected fictional statement must be configured: '+JSON.stringify(diagnostic));
   await page.locator('[data-bills-statement-period]').selectOption('2026-10-18');
   const pendingStatementText=await page.locator('.bills-statement-detail').innerText();
   assert.match(pendingStatementText,/Payment status\s*Received · pending/,
    name+': a bank-observed pending card payment is received, not unconfirmed');
   assert.match(pendingStatementText,/Bank-recorded payment\s*\$420\.00/,
    name+': Statements shows the exact bank amount rather than the old estimate');
   assert.match(pendingStatementText,/Bank payment date\s*Oct 19/,
    name+': Statements shows the bank-observed day, not the planned due date');
   assert.doesNotMatch(pendingStatementText,/Not yet recorded|Payment status\s*Posted/,
    name+': pending receipt cannot masquerade as posted or unpaid');
   await page.locator('[data-bills-statement-period]').selectOption('2026-11-18');
   assert.match(await page.locator('.bills-statement-detail').innerText(),
    /Payment status\s*Not yet recorded/,
    name+': the following statement remains unpaid; one bank payment cannot settle two cycles');
   assert.deepEqual(errors,[],name+': Statements pending receipt renders without browser errors');
   await context.close();
  }
  console.log('PASS Budget net refunds + card settlements in desktop Chromium and iPhone WebKit');
 }finally{await chrome?.close();await iphone?.close();server.kill()}
})().catch(error=>{console.error(error);process.exitCode=1});
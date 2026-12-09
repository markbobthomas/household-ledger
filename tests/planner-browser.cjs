'use strict';
// Fictional-data interaction regression for the current novice-first UI.
// Covers desktop Chromium and iPhone WebKit. Forecast/bank safety remains in
// tests/ci-suite.cjs banking; these checks never connect to real Plaid data.
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const path=require('node:path');
const {chromium,webkit}=require('./browser-harness.cjs');

module.exports=(async()=>{
 const port=18765;
 const server=spawn('python3',['-m','http.server',String(port),'--bind','127.0.0.1'],
  {cwd:path.resolve(__dirname,'..'),stdio:'ignore'});
 let chrome,iphone;
 const url='http://127.0.0.1:'+port+'/index.html';
 const ready=async()=>{for(let n=0;n<100;n++){
  try{const r=await fetch(url);if(r.ok)return}catch{}
  await new Promise(resolve=>setTimeout(resolve,100));
 }throw Error('Fictional fixture web server failed to start')};
 const fixedDate=()=>{const Base=Date;class Fixed extends Base{
  constructor(...xs){if(xs.length)super(...xs);else super('2026-10-19T12:00:00Z')}
  static now(){return new Base('2026-10-19T12:00:00Z').getTime()}
 }window.Date=Fixed};
 // The same month checklist controls all reports. Choose actual calendar months.
 async function chooseMonths(page,months){
  await page.locator('[data-history-month-toggle]').click();
  const offered=await page.locator('[data-history-month-option]').evaluateAll(xs=>xs.map(x=>x.value));
  assert.ok(months.every(m=>offered.includes(m)),
   'Expected complete calendar months '+JSON.stringify(months)+'; offered '+JSON.stringify(offered));
  // Keep the popup open: checking and unchecking updates the report immediately.
  for(const month of months){
   try{await page.locator('[data-history-month-option][value="'+month+'"]').check({timeout:4500})}
   catch(error){
    const diag=await page.evaluate(()=>({
     active:document.querySelector('.planner-page')?.className,
     picker:document.querySelector('[data-history-month-picker]')?.outerHTML.slice(0,500),
     menuVisible:Boolean(document.querySelector('[data-history-month-menu]')?.getClientRects().length),
     menuHidden:document.querySelector('[data-history-month-menu]')?.hidden,
     expanded:document.querySelector('[data-history-month-toggle]')?.getAttribute('aria-expanded'),
     options:[...document.querySelectorAll('[data-history-month-option]')].map(x=>({v:x.value,visible:Boolean(x.getClientRects().length)})),
     notice:document.querySelector('#planner-notice')?.textContent.slice(0,200)
    }));
    throw new Error('Could not check '+month+'; '+JSON.stringify(diag)+'; '+error.message);
   }
  }
  for(const month of offered.filter(m=>!months.includes(m)))
   await page.locator('[data-history-month-option][value="'+month+'"]').uncheck();
  await page.locator('[data-history-month-toggle]').click();
 }
 async function chooseAllMonths(page){
  await page.locator('[data-history-month-toggle]').click();
  const shortcut=page.locator('[data-history-month-all]');
  if(await shortcut.count())await shortcut.click();
  else{
   const offered=await page.locator('[data-history-month-option]').evaluateAll(xs=>xs.map(x=>x.value));
   for(const month of offered)
    await page.locator('[data-history-month-option][value="'+month+'"]').check();
   assert.deepEqual(await selectedMonths(page),offered.slice().sort(),
    'The Budget checkbox list supports selecting every offered month');
  }
  await page.locator('[data-history-month-toggle]').click();
 }
 const selectedMonths=page=>page.locator('[data-history-month-option]:checked')
  .evaluateAll(inputs=>inputs.map(input=>input.value).sort());
 // Every real or predicted transaction uses DATE / NAME / AMOUNT / ACTION.
 async function verifyTransactionAnatomy(page,selector,location){
  assert.ok(await page.locator(selector).count()>0,
   'Missing transaction row in '+location);
  const p=await page.locator(selector).first().evaluate(row=>{
   const box=sel=>row.querySelector(sel)?.getBoundingClientRect();
   const date=box('.ledger-transaction-date'),name=box('.ledger-transaction-identity'),
    amount=box('.ledger-transaction-amount'),action=box('.ledger-transaction-action');
   return {display:getComputedStyle(row).display,
    date:date?.left,name:name?.left,amount:amount?.left,action:action?.left,
    width:row.getBoundingClientRect().width,
    scrollWidth:document.documentElement.scrollWidth,viewport:innerWidth};
  });
  assert.ok(p.display==='grid'&&[p.date,p.name,p.amount,p.action].every(Number.isFinite)&&
   p.date<p.name&&p.name<p.amount&&p.amount<p.action&&p.width>180,
   'Shared four-column transaction order in '+location+': '+JSON.stringify(p));
  assert.ok(p.scrollWidth<=p.viewport+3,
   'Transaction row must not overflow the viewport in '+location+': '+JSON.stringify(p));
 }


 // A previous styling layer enlarged the Note button beyond its grid track.
 // Assert measured geometry on fictional data so later visual changes cannot
 // silently reintroduce touching category and action controls.
 async function verifyEditableGutters(page,kind,width){
  const selectors=kind==='activity'?
   {parent:'.history-entry .history-actual-row',a:'.ledger-row-category-wrap select',
    b:'.transaction-note-trigger'}:
   {parent:'.schedule-card .schedule-compact-row',a:'.ledger-row-category-wrap select',
    b:'.schedule-more > summary'};
  const geo=await page.locator(selectors.parent).first().evaluate((row,selectors)=>{
   const a=row.querySelector(selectors.a),b=row.querySelector(selectors.b);
   if(!a||!b)return null;
   const x=a.getBoundingClientRect(),y=b.getBoundingClientRect(),
    z=row.getBoundingClientRect();
   return {left:x.left,right:x.right,top:x.top,height:x.height,width:x.width,
    bLeft:y.left,bRight:y.right,bTop:y.top,bHeight:y.height,bWidth:y.width,
    rowRight:z.right,rowOverflow:row.scrollWidth-row.clientWidth,
    viewportOverflow:document.documentElement.scrollWidth-innerWidth,
    noteLabel:selectors.b==='.transaction-note-trigger'?
     getComputedStyle(b,'::after').content:null};
  },selectors);
  assert.ok(geo,kind+' Category and adjacent action both exist at '+width);
  assert.ok(geo.height>=43&&geo.bHeight>=43&&geo.width>=85&&geo.bWidth>=42,
   kind+' editable controls need accessible hit areas at '+width+': '+JSON.stringify(geo));
  assert.ok(geo.right+6<=geo.bLeft&&Math.abs(geo.top-geo.bTop)<=7,
   kind+' category/action controls need a clear gutter at '+width+': '+JSON.stringify(geo));
  assert.ok(geo.bRight<=geo.rowRight+1&&geo.rowOverflow<=1&&geo.viewportOverflow<=3,
   kind+' controls may not overflow the row at '+width+': '+JSON.stringify(geo));
  if(kind==='activity')
   assert.ok(geo.bWidth>=70&&geo.noteLabel.includes('Note'),
    'Note action retains its visible label at '+width+': '+JSON.stringify(geo));
 }
 async function verifySeparateActionSpacing(page,selector,width){
  if(!await page.locator(selector).count())return;
  const measure=await page.locator(selector).first().evaluate(container=>{
   const boxes=[...container.querySelectorAll(':scope > button,:scope > .btn')]
    .filter(el=>!el.hidden&&getComputedStyle(el).display!=='none')
    .map(el=>el.getBoundingClientRect());
   const gaps=[];
   for(let i=0;i<boxes.length;i++)for(let j=i+1;j<boxes.length;j++){
    const a=boxes[i],b=boxes[j],
     vertical=Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top),
     horizontal=Math.min(a.right,b.right)-Math.max(a.left,b.left);
    if(vertical>4)gaps.push(Math.max(a.left,b.left)-Math.min(a.right,b.right));
    else if(horizontal>4)gaps.push(Math.max(a.top,b.top)-Math.min(a.bottom,b.bottom));
   }
   return {gaps,overflow:document.documentElement.scrollWidth-innerWidth};
  });
  assert.ok(measure.gaps.every(gap=>gap>=5)&&measure.overflow<=3,
   selector+' separate actions must not touch at '+width+': '+JSON.stringify(measure));
 }

 // Verify the OPEN menu, not only the closed Account/Months triggers.
 async function verifyMonthOptionsDoNotOverlap(page,label){
  await page.locator('.history-budget-month-field [data-history-month-toggle]').click();
  const b=await page.evaluate(()=>{
   const menu=document.querySelector('.history-filters [data-history-month-menu]'),
    option=menu.querySelector('.history-month-option'),
    input=option.querySelector('input[type="checkbox"]'),
    text=option.querySelector('span'),next=option.nextElementSibling,
    rect=el=>el?.getBoundingClientRect();
   const [m,o,c,t,n]=[menu,option,input,text,next].map(rect);
   return {open:!menu.hidden,display:getComputedStyle(option).display,
    checkboxWidth:c.width,checkboxHeight:c.height,
    checkboxRight:c.right,textLeft:t.left,
    centerDelta:Math.abs((c.top+c.bottom-t.top-t.bottom)/2),
    gapToNext:n?.top-o.bottom??null,
    menuLeft:m.left,menuRight:m.right,viewport:innerWidth,
    scrollWidth:document.documentElement.scrollWidth};
  });
  assert.ok(b.open&&b.display==='grid'&&b.checkboxWidth>=14&&b.checkboxWidth<=20&&
   b.checkboxHeight>=14&&b.checkboxHeight<=20,
   'Checkbox rows must not inherit full-size form controls at '+label+': '+JSON.stringify(b));
  assert.ok(b.checkboxRight+6<=b.textLeft&&b.centerDelta<=5&&
   (b.gapToNext===null||b.gapToNext>=-1),
   'Checkboxes must not overlap month names or adjacent rows at '+label+': '+JSON.stringify(b));
  assert.ok(b.menuLeft>=-1&&b.menuRight<=b.viewport+1&&b.scrollWidth<=b.viewport+3,
   'Opened menu stays within the viewport at '+label+': '+JSON.stringify(b));
  await page.locator('.history-budget-month-field [data-history-month-toggle]').click();
 }


 // Activity shows Months first without changing its shared calendar selection behavior.
 async function verifyActivityFilterLayout(page,mobile){
  assert.equal(await page.locator('.history-page .history-view-toolbar').count(),0,
   'Activity has no detached Months toolbar');
  const form=page.locator('.history-page .history-activity-filters');
  assert.equal(await form.count(),1);
  assert.equal(await form.locator('[data-history-month-picker]').count(),1);
  const order=await form.evaluate(node=>[...node.children].map(el=>{
   if(el.matches('.history-activity-month-field'))return 'Months';
   if(el.matches('.history-search-wrap'))return 'Search';
   if(el.querySelector('[name="historyAccount"]'))return 'Account';
   if(el.querySelector('[name="historySort"]'))return 'Sort';
   if(el.querySelector('[name="historyCategory"]'))return 'Category';
   return null;
  }).filter(Boolean));
  assert.deepEqual(order,['Months','Search','Account','Sort','Category'],
   'Activity begins with Months in visual, DOM and keyboard order');
  for(const width of (mobile?[320,390]:[768,1024,1280])){
   await page.setViewportSize({width,height:mobile?844:900});
   const geo=await form.evaluate(node=>{
    const rect=sel=>{
     const box=node.querySelector(sel)?.getBoundingClientRect();
     return box?{left:box.left,top:box.top,right:box.right,
      bottom:box.bottom,width:box.width,height:box.height}:null;
    };
    const bar=node.getBoundingClientRect();
    return {months:rect('.history-month-trigger'),search:rect('[name="search"]'),
     account:rect('[name="historyAccount"]'),sort:rect('[name="historySort"]'),
     category:rect('[name="historyCategory"]'),left:bar.left,right:bar.right,
     scroll:document.documentElement.scrollWidth,viewport:innerWidth};
   });
   const activityType=await form.evaluate(node=>{
    const font=selector=>{
     const s=getComputedStyle(node.querySelector(selector));
     return {size:s.fontSize,weight:s.fontWeight,family:s.fontFamily};
    };
    return {month:font('.history-month-trigger strong'),
     account:font('[name="historyAccount"]')};
   });
   assert.equal(activityType.month.size,width<=650?'13px':'14px',
    'Transactions Months uses the shared filter type size');
   assert.deepEqual(activityType.month,activityType.account,
    'Transactions Months and Account controls use matching typography');
   assert.ok(geo.scroll<=width+3&&
    [geo.months,geo.search,geo.account,geo.sort,geo.category].every(v=>
     v&&v.width>=65&&v.left>=geo.left-2&&v.right<=geo.right+2),
    'Activity controls stay within one surface at '+width+': '+JSON.stringify(geo));
   if(width>1100){
    assert.ok(geo.months.right<=geo.search.left+2&&
     geo.search.right<=geo.account.left+2&&
     geo.account.right<=geo.sort.left+2&&geo.sort.right<=geo.category.left+2&&
     Math.abs(geo.months.top-geo.search.top)<=3&&
     Math.abs(geo.months.height-geo.account.height)<=3,
     'Months leads the five-control desktop row at '+width+': '+JSON.stringify(geo));
   }else if(width>650){
    assert.ok(geo.months.right<=geo.search.left+2&&
     Math.abs(geo.months.top-geo.search.top)<=3&&
     geo.months.bottom<=geo.account.top-3&&
     geo.account.right<=geo.sort.left+2&&geo.sort.right<=geo.category.left+2&&
     Math.abs(geo.account.top-geo.category.top)<=3,
     'Tablet shows Months then Search, with the remaining filters beneath at '+width+': '+JSON.stringify(geo));
   }else{
    assert.ok(geo.months.bottom<=geo.search.top-3&&
     geo.search.bottom<=geo.account.top-3&&
     geo.account.right<=geo.sort.left+2&&
     geo.sort.bottom<=geo.category.top-3,
     'Phone stacks Months, Search, Account/Sort and Category in order at '+width+': '+JSON.stringify(geo));
   }
   await verifyMonthOptionsDoNotOverlap(page,'Activity '+width+'px');
  }
  await page.setViewportSize({width:mobile?390:1280,height:mobile?844:900});
 }


 // Equivalent page filters must share geometry, type scale, and visual chrome.
 async function verifySpendingFilterWidthParity(page,mobile){
  const widths=mobile?[320,390]:[768,1280];
  for(const width of widths){
   await page.setViewportSize({width,height:mobile?844:900});
   let budget=null;
   for(const view of ['categories','merchants','sizes','summary']){
    await page.locator('[data-history-view="'+view+'"]').click();
    const layout=await page.evaluate(view=>{
     const form=document.querySelector(view==='summary'?
      '.history-page .financial-recap-header.ledger-primary-filter-bar':
      '.history-page .history-budget-filters');
     if(!form)return null;
     const month=form.querySelector('.history-month-trigger'),
      account=form.querySelector('[name="historyAccount"]');
     const rect=node=>{
      const box=node?.getBoundingClientRect();
      return box?{left:box.left,width:box.width,height:box.height}:null;
     };
     const type=node=>{
      if(!node)return null;
      const s=getComputedStyle(node);
      return {size:s.fontSize,weight:s.fontWeight,family:s.fontFamily};
     };
     const surface=node=>{
      if(!node)return null;
      const s=getComputedStyle(node);
      return {radius:s.borderRadius,bg:s.backgroundColor,border:s.borderColor};
     };
     const tab=document.querySelector('.history-page .spending-tabs .history-subtab');
     return {month:rect(month),account:rect(account),
      monthText:type(month?.querySelector('strong')),accountText:type(account),
      monthSurface:surface(month),accountSurface:surface(account),
      tabText:type(tab),surface:form.getBoundingClientRect().toJSON(),
      pageWidth:document.documentElement.scrollWidth};
    },view);
    assert.ok(layout&&layout.month&&layout.account,
     view+' reports Months/Account selectors at '+width+'px');
    assert.ok(layout.pageWidth<=width+3,
     view+' toolbar must not cause horizontal scrolling at '+width+'px: '+JSON.stringify(layout));
    assert.equal(layout.monthText.size,width<=650?'13px':'14px',
     view+' month control uses the shared type scale at '+width+'px');
    assert.deepEqual(layout.monthText,layout.accountText,
     view+' month/account font size, weight, line height and family must agree');
    assert.deepEqual(layout.monthSurface,layout.accountSurface,
     view+' month/account backgrounds, borders and corner radii must agree');
    assert.equal(layout.tabText.size,width<=650?'12px':'13px',
     view+' tab typography is consistent at '+width+'px');
    if(!budget){budget=layout;continue;}
    for(const key of ['month','account']){
     for(const measure of ['left','width','height']){
      assert.ok(Math.abs(layout[key][measure]-budget[key][measure])<=1.5,
       view+' '+key+' '+measure+' must match Budget at '+width+'px: '+
        JSON.stringify({budget,report:layout}));
     }
    }
    for(const key of ['monthText','accountText','monthSurface','accountSurface']){
     assert.deepEqual(layout[key],budget[key],
      view+' '+key+' must match Budget at '+width+'px');
    }
    assert.equal(layout.tabText.family,budget.tabText.family,
     view+' navigation font family must match Budget');
    // Active tabs intentionally have stronger weight than inactive tabs.
    assert.ok(Math.abs(layout.surface.left-budget.surface.left)<=1.5&&
     Math.abs(layout.surface.width-budget.surface.width)<=1.5,
     view+' toolbar surface must match Budget at '+width+'px');
    if(view==='summary'){
     const font=await page.locator('.financial-recap-card h3').first()
      .evaluate(el=>getComputedStyle(el).fontSize);
     assert.equal(font,width<=650?'15px':'16px',
      'Month insights section headings share the app typography hierarchy');
    }
   }
  }
  await page.setViewportSize({width:mobile?390:1280,height:mobile?844:900});
  await page.locator('[data-history-view="categories"]').click();
 }

 // Merchants and Purchase Sizes: month first, then account, then category.
 async function verifyReportFilters(page,view,mobile){
  assert.equal(await page.locator('.history-view-toolbar [data-history-month-toggle]').count(),0,
   view+' has no detached Months control');
  assert.equal(await page.locator('.history-report-filters [name="historyAccount"]').count(),1);
  assert.equal(await page.locator('.history-report-filters [name="historyCategory"]').count(),1);
  assert.equal(await page.locator('.history-report-filters [data-history-month-toggle]').count(),1);
  const domOrder=await page.locator('.history-report-filters').evaluate(form=>
   [...form.children].filter(el=>el.matches('.history-report-month-field')||
    el.querySelector('[name="historyAccount"]')||
    el.querySelector('[name="historyCategory"]'))
    .map(el=>el.matches('.history-report-month-field')?'Months':
     el.querySelector('[name="historyAccount"]')?'Account':'Category'));
  assert.deepEqual(domOrder,['Months','Account','Category'],
   view+' keyboard and document order follows the visible controls');
  for(const width of (mobile?[320,390]:[768,1280])){
   await page.setViewportSize({width,height:mobile?844:900});
   const g=await page.evaluate(()=>{
    const toolbar=document.querySelector('.history-report-filters');
    const rect=q=>toolbar.querySelector(q).getBoundingClientRect().toJSON();
    return {m:rect('.history-month-trigger'),a:rect('[name="historyAccount"]'),
     c:rect('[name="historyCategory"]'),f:toolbar.getBoundingClientRect().toJSON(),
     scroll:document.documentElement.scrollWidth};
   });
   const {m,a,c,f,scroll}=g;
   assert.ok(Math.abs(a.top-m.top)<=3&&m.right<=a.left+1&&
    Math.abs(a.height-m.height)<=3&&a.width>75&&m.width>75,
    view+' Months/Account order and alignment '+width+': '+JSON.stringify(g));
   assert.ok(m.left>=f.left-1&&a.right<=f.right+1&&scroll<=width+3,
    view+' filter controls inside surface '+width+': '+JSON.stringify(g));
   if(width>650)assert.ok(Math.abs(a.top-c.top)<=3&&a.right<=c.left+1&&
    Math.abs(a.height-c.height)<=3&&c.width>75,
    view+' has three aligned desktop columns '+width+': '+JSON.stringify(g));
   else assert.ok(c.top>=a.bottom+3&&c.left>=f.left-1&&
    c.right<=f.right+1&&c.width>=m.width+a.width,
    view+' Category wraps below Months and Account '+width+': '+JSON.stringify(g));
   await verifyMonthOptionsDoNotOverlap(page,view+' '+width+'px');
  }
  await page.setViewportSize({width:mobile?390:1280,height:mobile?844:900});
 }

 try{
  await ready();
  chrome=await chromium.launch({headless:true});
  iphone=await webkit.launch({headless:true});
  for(const [browser,mobile] of [[chrome,false],[iphone,true]]){
   const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1280,height:900}});
   await context.addInitScript(fixedDate);
   const page=await context.newPage(),errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   await page.goto(url,{waitUntil:'load'});
   await page.locator('#planner-main .planner-page').first().waitFor();
   assert.equal(await page.locator('h1').innerText(),'Ledger');
   // The refresh is presentation-only, with the same routes and inputs.
   // Verify that the new visual theme actually loads instead of silently
   // falling back to the industrial stylesheet after a cached deployment.
   const newTheme=await page.evaluate(()=>{
    const css=selector=>getComputedStyle(document.querySelector(selector));
    const nav=css('.main-navigation'),header=css('.topbar'),
     selected=css('.main-navigation .tab-link.active'),
     logo=getComputedStyle(document.querySelector('.topbar h1'),'::before');
    return {background:css('body').backgroundColor,
     nav:nav.backgroundColor,rounding:parseFloat(nav.borderTopLeftRadius),
     header:header.backgroundColor,active:selected.backgroundColor,
     mark:logo.content,accent:css('.btn.primary').borderTopLeftRadius};
   });
   assert.equal(newTheme.background,'rgb(243, 245, 247)',
    'The graphite Ledger stylesheet must be loaded');
   assert.equal(newTheme.nav,'rgb(20, 32, 45)',
    'Primary navigation uses the high-contrast graphite surface');
   assert.ok(newTheme.rounding>=5&&newTheme.rounding<=9,
    'Navigation uses the restrained shared corner radius');
   assert.equal(newTheme.header,'rgba(0, 0, 0, 0)',
    'Header stays an unobtrusive content row');
   assert.equal(newTheme.active,'rgb(39, 55, 71)',
    'Current destination is visibly selected on graphite');
   assert.notEqual(newTheme.mark,'none','Ledger retains a visible brand mark');
   const sharedColors=await page.evaluate(()=>{
    const css=getComputedStyle(document.documentElement);
    const container=document.createElement('div');container.className='history-page';
    const under=document.createElement('div');under.className='history-budget-fill';
    const over=document.createElement('div');over.className='history-budget-track over';
    const fill=document.createElement('span');fill.className='history-budget-fill';
    over.append(fill);container.append(under,over);document.body.append(container);
    const result={pink:css.getPropertyValue('--ledger-pink').trim(),
     green:css.getPropertyValue('--ledger-green').trim(),
     under:getComputedStyle(under).backgroundColor,
     over:getComputedStyle(fill).backgroundColor,
     icon:getComputedStyle(document.querySelector('.topbar h1'),'::before').backgroundImage};
    container.remove();return result;
   });
   assert.equal(sharedColors.pink,'#e7afc0','Full Ledger reads the shared pastel-pink token');
   assert.equal(sharedColors.green,'#406e56','Full Ledger reads the shared forest-green token');
   assert.equal(sharedColors.under,'rgb(64, 110, 86)','Full Budget uses the shared forest green rather than blue');
   assert.equal(sharedColors.over,'rgb(231, 175, 192)','Full Budget uses the shared pastel pink rather than red');
   const pinkTextColor=await page.evaluate(()=>{
    const el=document.createElement('span');el.style.color='var(--ledger-pink-ink)';
    document.body.append(el);const color=getComputedStyle(el).color;el.remove();return color;
   });
   assert.match(sharedColors.icon,/ledger-icon[.]png/,'Full header contains the new house icon');
   assert.deepEqual(await page.locator('.planner-nav-primary .tab-link').allTextContents(),
    ['Home','Spending','Bills','Transactions']);
   assert.deepEqual(await page.locator('.planner-nav-primary .tab-link').evaluateAll(
    nodes=>nodes.map(node=>node.dataset.view)),
    ['summary','history','schedules','activity'],
    'Desktop and iPhone use the same navigation order and destination mapping');
   assert.equal(await page.locator('.topbar [data-view="reviews"]').count(),1,
    'Things to check is a visible action outside three main destinations');
   assert.equal(await page.locator('.topbar .top-actions > #planner-save-feedback').count(),1,
    'Save/Undo is attached to the header beside Review');
   assert.equal(await page.locator('.content > #planner-save-feedback').count(),0,
    'Save/Undo no longer occupies a row below navigation');
   assert.equal(await page.locator('.main-navigation [data-view="reviews"]').count(),0,
     'Things to check no longer consumes a second navigation row');
    assert.equal(await page.locator('.planner-nav-primary svg').count(),4,
    'Each primary destination has its own navigation icon');
   assert.equal(await page.locator('.planner-nav-primary [data-view="transactions"]').count(),0);
   // Home is a balance-and-calendar surface, not an explanatory landing page.
   assert.equal(await page.locator(
    '.home-intro,.home-next-step,.home-all-set,.home-next-bill,.home-long-range,.calendar-first-tip').count(),0,
    'No instructional cards, setup text, or long-range disclosure above the Calendar');
   assert.equal(await page.locator('.summary-page > .summary-stage').count(),1,
    'The Calendar surface is the direct Home landing view');
   assert.equal(await page.locator('#summary-account').inputValue(),'all',
    'Calendar starts in All accounts while the visible balance is main checking');
   assert.ok((await page.locator('.summary-bank').innerText()).includes('Main checking'),
    'All accounts never pretends that adding card debt to cash is one combined balance');
   // Keep Home calendar days close to the account/month controls in desktop
   // Chromium and iPhone WebKit without hiding either financial metric.
   const homeGeometry=await page.evaluate(()=>{
    const box=selector=>{
     const r=document.querySelector(selector)?.getBoundingClientRect();
     return r?{top:r.top,bottom:r.bottom,left:r.left,right:r.right,height:r.height}:null;
    };
    const stage=box('.summary-page > .summary-stage');
    const toolbar=box('.summary-page .calendar-toolbar');
    const metrics=box('.summary-page .summary-numbers');
    const day=box('.summary-page .calendar-day');
    const cards=[...document.querySelectorAll('.summary-page .summary-numbers>div')]
     .map(el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,height:r.height}});
    return {stage,toolbar,metrics,day,cards,viewport:innerWidth,
     scrollWidth:document.documentElement.scrollWidth};
   });
   assert.equal(homeGeometry.cards.length,2,'Home keeps both financial metrics');
   assert.ok(homeGeometry.cards[0].right<=homeGeometry.cards[1].left+1,
    'Home metrics should not overlap: '+JSON.stringify(homeGeometry));
   assert.ok(homeGeometry.day.top-homeGeometry.stage.top<=(mobile?240:205),
    'Show the first calendar day higher on Home: '+JSON.stringify(homeGeometry));
   assert.ok(homeGeometry.day.top-homeGeometry.toolbar.bottom<=(mobile?140:130),
    'No unnecessary blank gap before calendar days: '+JSON.stringify(homeGeometry));
   assert.ok(homeGeometry.scrollWidth<=homeGeometry.viewport+3,
    'Compact Home must not introduce horizontal overflow: '+JSON.stringify(homeGeometry));
   assert.equal(await page.locator('[data-summary-month-low] .summary-overline').innerText(),
    'Lowest in shown month','The low balance card refers to the visible calendar month');
   const monthLowValue=()=>page.locator('[data-summary-month-low-value]').innerText(),
    monthLowDate=()=>page.locator('[data-calendar-month-low]').getAttribute('data-calendar-month-low');
   const originalValue=await monthLowValue(),originalDate=await monthLowDate(),
    originalMonth=await page.locator('.calendar-month-title').innerText();
   assert.ok(originalDate,'Shown-month low has a navigable forecast date');
   assert.equal(new Intl.DateTimeFormat('en-US',{month:'long',year:'numeric',timeZone:'UTC'})
    .format(new Date(originalDate+'T12:00:00Z')),originalMonth,
    'Initial low date belongs to shown calendar month');
   await page.locator('[data-calendar-nav="1"]').click();
   assert.notEqual(await page.locator('.calendar-month-title').innerText(),originalMonth,
    'Month navigation changes the calendar grid');
   const nextDate=await monthLowDate(),nextValue=await monthLowValue();
   assert.ok(nextDate&&nextDate.slice(0,7)!==originalDate.slice(0,7),
    'Changing month recalculates the month-low date');
   await page.locator('[data-calendar-month-low]').click();
   assert.equal(await page.evaluate(()=>window.HouseholdPlannerSummary.currentDay()),nextDate,
    'Month-low date opens the exact lowest balance day');
   assert.equal(await monthLowValue(),nextValue,
    'Selecting the lowest day preserves the month low card');
   await page.locator('[data-calendar-nav="-1"]').click();
   assert.equal(await page.locator('.calendar-month-title').innerText(),originalMonth,
    'Previous month returns to the original month');
   assert.equal(await monthLowValue(),originalValue,
    'Month-low amount recalculates when returning');
   assert.equal(await monthLowDate(),originalDate,
    'Month-low date recalculates when returning');
   await page.locator('[data-calendar-nav="1"]').click();
   await page.locator('[data-calendar-today]').click();
   assert.equal(await monthLowDate(),originalDate,
    'Today returns the low card to its original month');
   assert.equal(await page.locator('#planner-menu [data-view="recap"]').count(),0,
    'Summary is no longer hidden inside More');
   // Bigger, readable type on desktop, with proportionate mobile type.
   // Compare actual spending at the progress-track endpoint and read-only target.
   await page.locator('.planner-nav-primary [data-view="history"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   const firstBudgetTotal=await page.locator('[data-history-category-insights] .history-spending-overview strong').innerText();
   const firstBudgetPercent=await page.locator('[data-history-total-budget-percent]').allTextContents();
   const priorReviewCount=await page.locator('.topbar [data-review-tab-count]').textContent();
   await page.locator('.planner-nav-primary [data-view="summary"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   // Spend-only navigation must not rebuild invisible Activity rows or re-run
   // Review recommendations. Banking history, forecasts, budgets and badges
   // must remain unchanged when returning to Spending.
   await page.evaluate(()=>{
    const h=window.HouseholdPlannerHistory,counts={matches:0,recommendations:0};
    const match=h.historicalScheduleMatches,recommend=h.recommendedRepeating;
    window.__spendingNavWork={counts,restore(){
     h.historicalScheduleMatches=match;h.recommendedRepeating=recommend;
    }};
    h.historicalScheduleMatches=function(...args){
     counts.matches++;return match.apply(this,args);
    };
    h.recommendedRepeating=function(...args){
     counts.recommendations++;return recommend.apply(this,args);
    };
   });
   await page.locator('.planner-nav-primary [data-view="history"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   const navWork=await page.evaluate(()=>{
    const work=window.__spendingNavWork;
    work.restore();
    return {...work.counts};
   });
   assert.deepEqual(navWork,{matches:0,recommendations:0},
    'Returning to Budget does not build hidden Activity editors or recalculate Review suggestions');
   assert.equal(await page.locator('[data-history-category-insights] .history-spending-overview strong').innerText(),
    firstBudgetTotal,'Fast Budget navigation preserves posted + predicted spending');
   assert.deepEqual(await page.locator('[data-history-total-budget-percent]').allTextContents(),
    firstBudgetPercent,'Fast Budget navigation preserves saved budget percentage');
   assert.equal(await page.locator('.topbar [data-review-tab-count]').textContent(),priorReviewCount,
    'Fast navigation keeps the same pending Review badge');
   const budgetType=await page.evaluate(()=>{
    const root=document.querySelector('[data-history-category-insights]'),
     row=root?.querySelector('.history-category-item'),
     size=el=>el?parseFloat(getComputedStyle(el).fontSize):null,
     box=el=>el?.getBoundingClientRect(),
     name=row?.querySelector('.history-category-name'),
     count=row?.querySelector('.history-budget-expand,.history-budget-expand-empty'),
     actual=row?.querySelector('.history-category-actual'),
     input=row?.querySelector('.history-budget-target'),
     cols=root?.querySelector('.history-category-columns'),
     target=row?.querySelector('.history-budget-target');
    return {body:size(document.body),name:size(name),count:size(count),
     amount:size(actual),input:size(input),heading:size(cols),
     nav:size(document.querySelector('.main-navigation .tab-link')),
     targetLeft:box(target)?.left,amountRight:box(actual)?.right,
     rowWidth:box(row)?.width,scrollWidth:document.documentElement.scrollWidth,
     viewport:innerWidth};
   });
   assert.ok(budgetType.name>=(mobile?13:18),
    'Budget category titles must be significantly more readable: '+JSON.stringify(budgetType));
   assert.ok(budgetType.amount>=(mobile?12:16)&&
    budgetType.input>=(mobile?12:15),
    'Budget actual and read-only monthly target remain readable');
   if(!mobile){
    assert.ok(budgetType.body>=15&&budgetType.nav>=15&&budgetType.heading>=12,
     'Desktop text and Budget table headings are enlarged');
    assert.ok(budgetType.count>=12,'Desktop category transaction counts are readable');
   }
   assert.ok(budgetType.rowWidth>0,
    'The simplified Budget rows remain visible with readable actual and target values');
   assert.ok(budgetType.scrollWidth<=budgetType.viewport+1,
    'Larger Budget type must not create horizontal page overflow');
   const budgetFilterGeometry=await page.evaluate(()=>{
    const tabs=document.querySelector('.history-page>.history-view-toolbar').getBoundingClientRect(),
     toolbar=document.querySelector('.history-page>.history-budget-filters').getBoundingClientRect();
    return {gap:toolbar.top-tabs.bottom,left:toolbar.left,right:toolbar.right,width:toolbar.width};
   });
   await page.locator('[data-history-view="summary"]').click();
   assert.equal(await page.locator('[data-history-view="summary"][aria-pressed="true"]').count(),1);
   assert.equal(await page.locator('[data-financial-recap]').count(),1);
   for(const key of ['bills','spent','income','budget']){
    assert.equal(await page.locator('[data-recap-'+key+']').count(),1,
     'Summary includes '+key+' metric in '+(mobile?'iPhone':'desktop')+' mode');
   }
   assert.equal(await page.locator('.financial-recap-card').count(),3);
   assert.equal(await page.locator('.financial-recap-page [data-history-month-picker]').count(),1,
    'Summary reuses the Spending calendar-month checklist');
   assert.equal(await page.locator('.financial-recap-header.ledger-primary-filter-bar').count(),1,
    'Month insights uses the same filter bar as other Spending pages');
   const insightsFilterGeometry=await page.evaluate(()=>{
    const tabs=document.querySelector('.history-page>.history-view-toolbar').getBoundingClientRect(),
     toolbar=document.querySelector('.financial-recap-header.ledger-primary-filter-bar').getBoundingClientRect();
    return {gap:toolbar.top-tabs.bottom,left:toolbar.left,right:toolbar.right,width:toolbar.width};
   });
   assert.ok(Math.abs(insightsFilterGeometry.gap-budgetFilterGeometry.gap)<=1&&
    Math.abs(insightsFilterGeometry.left-budgetFilterGeometry.left)<=1&&
    Math.abs(insightsFilterGeometry.right-budgetFilterGeometry.right)<=1&&
    Math.abs(insightsFilterGeometry.width-budgetFilterGeometry.width)<=1,
    'Month insights filter bar must share the exact Budget spacing and horizontal frame: '+
     JSON.stringify({budgetFilterGeometry,insightsFilterGeometry}));
   for(const width of (mobile?[320,390]:[768,1280])){
    await page.setViewportSize({width,height:mobile?844:900});
    const controls=await page.locator('.financial-recap-header.ledger-primary-filter-bar')
     .evaluate(bar=>{
      const month=bar.querySelector('.history-month-trigger'),
       account=bar.querySelector('select[name="historyAccount"]'),
       m=month?.getBoundingClientRect(),a=account?.getBoundingClientRect(),
       ms=getComputedStyle(month),as=getComputedStyle(account);
      return {monthTop:m.top,accountTop:a.top,monthHeight:m.height,accountHeight:a.height,
       monthLeft:m.left,monthRight:m.right,accountLeft:a.left,accountRight:a.right,
       monthRadius:ms.borderRadius,accountRadius:as.borderRadius,
       monthBackground:ms.backgroundColor,accountBackground:as.backgroundColor,
       scrollWidth:document.documentElement.scrollWidth};
     });
    assert.ok(Math.abs(controls.monthTop-controls.accountTop)<=2&&
     controls.monthHeight>=43&&controls.accountHeight>=43&&
      Math.abs(controls.monthHeight-controls.accountHeight)<=1&&
     controls.monthRight+7<=controls.accountLeft&&
     controls.monthRadius===controls.accountRadius&&
     controls.monthBackground===controls.accountBackground&&
     controls.scrollWidth<=width+3,
     'Month insights dropdowns match the aligned standard toolbar at '+width+': '+
      JSON.stringify(controls));
   }
   await page.setViewportSize({width:mobile?390:1280,height:mobile?844:900});
   assert.equal(await page.locator('.financial-recap-page input:not([data-history-month-option]),.financial-recap-page select:not([name="historyAccount"])').count(),0,
    'Summary contains no editable financial fields');
   assert.ok(await page.locator('[data-recap-bills]').innerText().then(v=>v.includes('Scheduled expenses')),
    'Single-month bills are a selected-month sum, not a 12-month average');
   assert.doesNotMatch(await page.locator('[data-recap-bills]').innerText(),/12-month average/);
   // Summary totals count only saved recurring or explicitly scheduled
   // expenses across accounts, not category-based guesses from Demo history.
   const recapMoney=async key=>{
    const amount=await page.locator('[data-recap-'+key+'] strong').innerText();
    return amount==='Not set'?null:Math.round(Number(amount.replace(/[^0-9.-]/g,''))*100);
   };
   const october={spent:await recapMoney('spent'),income:await recapMoney('income'),
    budget:await recapMoney('budget'),bills:await recapMoney('bills')};
   assert.equal(october.bills,0,
    'Demo has no confirmed scheduled bills, so posted mortgage-like labels alone do not count');
   assert.match(await page.locator('[data-recap-bills] small').innerText(),/Paid .*Upcoming/,
    'Summary distinguishes paid bills from future estimates without extra controls');
   assert.deepEqual(await selectedMonths(page),['2026-10'],
    'Summary initially shows the current calendar month');
   await chooseMonths(page,['2026-09']);
   const september={spent:await recapMoney('spent'),income:await recapMoney('income'),
    budget:await recapMoney('budget'),bills:await recapMoney('bills')};
   assert.equal(september.bills,0,
    'A completed month with posted activity but no confirmed schedules shows zero bills');
   assert.ok(september.bills<september.spent,
    'Regular bills exclude unrelated posted groceries, shopping and restaurant purchases');
   await chooseMonths(page,['2026-11']);
   const novemberBills=await recapMoney('bills');
   assert.ok(Number.isInteger(novemberBills)&&novemberBills>=0,
    'Next calendar month is selectable and shows its actual predicted bill total');
   assert.match(await page.locator('[data-recap-bills]').innerText(),/November 2026/);
   const categoryBillCents=async()=>page.locator('.financial-recap-card').first()
    .locator('.financial-recap-row strong').evaluateAll(xs=>xs.reduce((sum,x)=>
     sum+Math.round(Number(x.textContent.replace(/[^0-9.-]/g,''))*100),0));
   assert.equal(await categoryBillCents(),novemberBills,
    'Selected-month bill category amounts add up to the same total');
   await chooseMonths(page,['2026-10','2026-11']);
   assert.equal(await recapMoney('bills'),october.bills+novemberBills,
    'Two selected months sum posted bills plus actual dated bill predictions, not yearly averages');
   assert.equal(await categoryBillCents(),october.bills+novemberBills);
   await chooseMonths(page,['2026-09','2026-10']);
   assert.deepEqual(await selectedMonths(page),['2026-09','2026-10']);
   for(const key of ['spent','income','budget']){
    const combined=await recapMoney(key);
    if(october[key]!==null&&september[key]!==null)
     assert.equal(combined,october[key]+september[key],
      'Summary '+key+' totals exactly sum selected whole calendar months');
   }
   assert.equal(await recapMoney('bills'),october.bills+september.bills,
    'Past plus current sums posted bills with current-month upcoming bills');
   assert.equal(await categoryBillCents(),october.bills+september.bills,
    'Past and upcoming bill category amounts reconcile to the full-month total');
   assert.match(await page.locator('[data-recap-spent]').innerText(),/2 months selected/);
   await page.setViewportSize({width:320,height:844});
   const summaryWidth=await page.evaluate(()=>({content:document.documentElement.scrollWidth,viewport:innerWidth}));
   assert.ok(summaryWidth.content<=summaryWidth.viewport+1,
    'Summary selector never causes phone-width overflow: '+JSON.stringify(summaryWidth));
   await page.setViewportSize({width:mobile?390:1280,height:mobile?844:900});
   await page.locator('.planner-nav-primary [data-view="history"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   assert.deepEqual(await selectedMonths(page),['2026-09','2026-10'],
    'Selection persists when returning from Summary to Budget');
   // Restore the default period using the Budget's checkbox-only list.
   await chooseMonths(page,['2026-10']);
   assert.deepEqual(await selectedMonths(page),['2026-10']);
   await page.locator('.planner-nav-primary [data-view="history"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   assert.equal(await page.locator('[data-history-view="categories"][aria-pressed="true"]').count(),1);


   // Responsive navigation and calendar must never push the entire page sideways.
   for(const width of (mobile?[320,390,744]:[768,1024,1280])){
    await page.setViewportSize({width,height:mobile?844:900});
    for(const tab of ['summary','schedules','history','activity']){
     await page.locator('.planner-nav-primary [data-view="'+tab+'"]').click();
     // Uncached pages acknowledge the tab immediately and finish rendering
     // after a paint opportunity. Verify geometry only after that transition.
     await page.waitForFunction(tab=>{
      const expected={summary:'summary-page',schedules:'schedule-page',
       history:'history-page',activity:'history-page'}[tab];
      return document.querySelector('#planner-main>.planner-page')?.classList.contains(expected)&&
       !document.querySelector('#planner-main .ledger-page-wait');
     },tab,{timeout:30000});
     assert.equal(await page.locator('.planner-nav-primary .tab-link.active').count(),1);
     if(tab==='history'){
       assert.equal(await page.locator('[data-history-view="categories"][aria-pressed="true"]').count(),1,
        'Spending opens Budget by default');
      }
      if(tab==='activity'){
       // Standalone Activity opens posted transactions directly.
      // A malformed category control once closed the History page early,
      // shrinking ledger rows to a narrow vertical strip. Measure geometry
      // and check the DOM hierarchy, not merely document horizontal overflow.
      const geometry=await page.evaluate(()=>{
       const pageEl=document.querySelector('.history-page'),
        list=pageEl?.querySelector('.history-list-surface'),
        row=list?.querySelector('.history-actual-row'),
        entry=list?.querySelector('.history-entry'),
        trigger=row?.querySelector('.history-row-open'),
        category=pageEl?.querySelector('.history-category-controls');
       if(!pageEl||!list||!entry||!row||!trigger||!category)return null;
       const outer=pageEl.getBoundingClientRect(),
        frame=list.getBoundingClientRect(),item=row.getBoundingClientRect(),
        action=trigger.getBoundingClientRect();
       return {pageWidth:outer.width,frameWidth:frame.width,
        rowWidth:item.width,buttonWidth:action.width,
        rowLeft:item.left,frameLeft:frame.left,
        categoryTag:category.tagName,
        descriptionWidth:row.querySelector('.history-actual-description')?.getBoundingClientRect().width};
      });
      assert.ok(geometry,'History controls, list and rows must all remain inside the History page');
      assert.equal(geometry.categoryTag,'DIV','Category control must be a valid div element');
      assert.ok(geometry.rowWidth>=geometry.frameWidth-35,
       'History row should fill its ledger frame: '+JSON.stringify(geometry));
      assert.ok(geometry.buttonWidth>=geometry.frameWidth*.5,
       'History button must not collapse into a narrow vertical strip: '+JSON.stringify(geometry));
      assert.ok(geometry.descriptionWidth>=40,
       'Merchant description must have usable horizontal space: '+JSON.stringify(geometry));
      assert.ok(Math.abs(geometry.rowLeft-geometry.frameLeft)<26,
        'History row must stay aligned with its list container: '+JSON.stringify(geometry));
       assert.equal(await page.locator('.history-search-wrap .visually-hidden').count(),1);
       assert.equal(await page.locator('[data-history-category-filter]').getAttribute('aria-label'),
        'Filter transactions by category');
     }
     if(tab==='schedules'){
       await page.locator('[data-bills-tab="repeating"]').click();
       const layout=await page.evaluate(()=>{
        const label=document.querySelector('.schedule-page .schedule-category-controls>label'),
         control=label?.querySelector('[data-schedule-category-filter]');
        if(!label||!control)return null;
        const caption=label.querySelector('.visually-hidden'),labelBox=label.getBoundingClientRect(),
         select=control.getBoundingClientRect(),captionBox=caption?.getBoundingClientRect();
        return {captionWidth:captionBox?.width,captionHeight:captionBox?.height,
         selectTop:select.top,selectBottom:select.bottom,labelTop:labelBox.top,
         accessible:control.getAttribute('aria-label'),
         overflow:document.documentElement.scrollWidth-innerWidth,
         options:[...control.options].map(o=>o.value)};
       });
       assert.ok(layout&&layout.captionWidth<=1&&layout.captionHeight<=1&&
        layout.selectTop>=layout.labelTop&&layout.selectBottom>layout.selectTop&&
        layout.accessible==='Filter repeating payments by category'&&layout.overflow<=3,
        'Bills Category control must be self-explanatory, accessible and aligned at '+width+': '+JSON.stringify(layout));
       assert.equal(layout.options[1],'Other','Other is the first named category in Bills');
       assert.equal(await page.locator('.schedule-search-wrap .visually-hidden').count(),1);
       assert.equal(await page.locator('[data-schedule-search]').getAttribute('placeholder'),'Search payments');
       assert.equal(await page.locator('.schedule-page [data-schedule-category-add],.schedule-page .schedule-category-manager').count(),0,
        'Category creation is no longer part of the Bills toolbar');
      }
      if(tab==='summary'){
       const metricLayout=await page.evaluate(()=>{
        const root=document.querySelector('.summary-page .summary-numbers');
        const cards=[root?.querySelector('.summary-bank'),root?.querySelector('.summary-monthly')];
        if(cards.some(card=>!card))return null;
        const box=el=>el.getBoundingClientRect();
        const labels=cards.map((card,i)=>box(i?card.querySelector('.summary-overline'):card.querySelector('small:first-child')));
        const values=cards.map(card=>box(card.querySelector('strong')));
        const bankValue=cards[0].querySelector('[data-bank-available-value]');
        return {labelBottoms:labels.map(b=>b.bottom),valueBottoms:values.map(b=>b.bottom),
         bankColor:bankValue?getComputedStyle(bankValue).color:null,
         bankText:bankValue?.textContent||''};
       });
       if(metricLayout){
        const spread=xs=>Math.max(...xs)-Math.min(...xs);
        assert.ok(spread(metricLayout.labelBottoms)<=2,
         'Calendar metric labels must align at '+width+': '+JSON.stringify(metricLayout));
        assert.ok(spread(metricLayout.valueBottoms)<=2,
         'Calendar metric values must align at '+width+': '+JSON.stringify(metricLayout));
        if(metricLayout.bankColor&&!/^-|Not reported/.test(metricLayout.bankText.trim()))
         assert.equal(metricLayout.bankColor,'rgb(23, 38, 53)',
          'Available Balance uses neutral graphite, leaving color for risks');
       }
      }
      const headerGeometry=await page.evaluate(()=>{
       const title=document.querySelector('.topbar h1').getBoundingClientRect(),
        review=document.querySelector('.topbar .attention-link').getBoundingClientRect(),
        menu=document.querySelector('.topbar .planner-menu>summary').getBoundingClientRect();
       return {titleRight:title.right,reviewLeft:review.left,reviewRight:review.right,
        menuLeft:menu.left,reviewTop:review.top,menuTop:menu.top};
      });
      assert.ok(headerGeometry.titleRight<=headerGeometry.reviewLeft+1,
       'Review must not cover the brand at '+width+': '+JSON.stringify(headerGeometry));
      assert.ok(headerGeometry.reviewRight<=headerGeometry.menuLeft+1,
       'Review and More must not overlap at '+width+': '+JSON.stringify(headerGeometry));
      assert.ok(Math.abs(headerGeometry.reviewTop-headerGeometry.menuTop)<12,
       'Review and More must share the header row at '+width+': '+JSON.stringify(headerGeometry));
      const size=await page.evaluate(()=>({body:document.body.scrollWidth,
      root:document.documentElement.scrollWidth,window:innerWidth}));
     assert.ok(size.root<=width+3&&size.body<=width+3,
      'No horizontal page overflow at '+width+'px on '+tab+': '+JSON.stringify(size));
    }
   }
   await page.setViewportSize({width:mobile?390:1280,height:mobile?844:900});

   await page.locator('.planner-nav-primary [data-view="history"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   assert.equal(await page.locator('.history-subtab').count(),4);
   assert.deepEqual((await page.locator('.history-subtab').allTextContents()).map(s=>s.trim()),
    ['Budget','Merchants','Purchase sizes','Month insights'],
    'Budget is the first named Bank History view');
   const tabGeometry=await page.locator('.spending-tabs .history-subtab').evaluateAll(tabs=>{
    const boxes=tabs.map(tab=>tab.getBoundingClientRect());
    return {widths:boxes.map(b=>b.width),rows:[...new Set(boxes.map(b=>Math.round(b.top)))],
     scrollWidth:document.documentElement.scrollWidth,viewport:innerWidth};
   });
   assert.ok(Math.max(...tabGeometry.widths)-Math.min(...tabGeometry.widths)<=2&&
    tabGeometry.rows.length===(mobile?2:1)&&
    tabGeometry.scrollWidth<=tabGeometry.viewport+3,
    'Spending tabs remain equal-width and symmetric: '+JSON.stringify(tabGeometry));
   await verifySpendingFilterWidthParity(page,mobile);
   assert.equal(await page.locator('.spending-tabs .history-subtab>span').count(),0,
    'No decorative glyphs repeat the Spending tab names');
   assert.equal(await page.locator('[data-history-view="categories"][aria-pressed="true"]').count(),1,
    'Budget opens by default rather than Transactions');
   assert.equal(await page.locator('[data-history-sort]').count(),0,
    'Transaction sort selector does not misleadingly control Budget order');
    for(const report of ['merchants','sizes']){
     await page.locator('[data-history-view="'+report+'"]').click();
     const field=await page.evaluate(()=>{
      const label=document.querySelector('.history-page .history-category-controls>label'),
       select=label?.querySelector('select'),
       account=document.querySelector('.history-page select[name="historyAccount"]');
      if(!label||!select||!account)return null;
      const caption=label.querySelector('.visually-hidden'),
        selectRect=select.getBoundingClientRect(),labelRect=label.getBoundingClientRect(),
        accountRect=account.getBoundingClientRect(),
        captionRect=caption?.getBoundingClientRect();
       return {labelTop:labelRect.top,selectTop:selectRect.top,
        height:selectRect.height,captionWidth:captionRect?.width,
        accessible:select.getAttribute('aria-label'),
        categoryLeft:selectRect.left,categoryTop:selectRect.top,categoryRight:selectRect.right,
        accountLeft:accountRect.left,accountRight:accountRect.right,accountBottom:accountRect.bottom};
      });
      assert.ok(field&&field.captionWidth<=1&&field.height>=30&&
       field.selectTop>=field.labelTop&&field.accessible==='Filter transactions by category',
       'Category dropdown has no redundant visible label and stays aligned on '+report+': '+JSON.stringify(field));
     if(report!=='list'&&mobile)
      assert.ok(field.categoryTop>=field.accountBottom+3&&
       field.categoryLeft<=field.accountLeft+1&&field.categoryRight>=field.accountRight-1,
       'Category wraps below Months and Account on phone: '+JSON.stringify(field));
    }
    await page.locator('.planner-nav-primary [data-view="activity"]').click();
    await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   await verifyActivityFilterLayout(page,mobile);
   await verifyTransactionAnatomy(page,'.history-actual-row .ledger-transaction-row','Posted Activity');
   assert.equal(await page.locator('.history-period-controls [data-history-month-picker]').count(),1);
   assert.equal(await page.locator('[data-history-month-toggle]').count(),1);
   assert.equal(await page.locator('[data-history-months],[data-history-month]').count(),0);
   assert.equal(await page.locator('.planner-nav-primary [data-view="activity"][aria-current="page"]').count(),1);
   assert.deepEqual(await selectedMonths(page),['2026-10'],
    'All Bank History subtabs default to the current calendar month');
   assert.match(await page.locator('[data-history-month-toggle]').innerText(),/October 2026/);
   await page.locator('[data-history-month-toggle]').click();
   assert.equal(await page.locator('[data-history-month-option]').count(),4,
    'Each available calendar month appears as an independent checkbox');
   await page.keyboard.press('Escape');
   assert.equal(await page.locator('[data-history-month-menu]').isVisible(),false,
    'Escape closes the month picker');
   const historySoftStyle=await page.locator('.history-page .history-list-surface').evaluate(el=>{
    const s=getComputedStyle(el);
    return {radius:parseFloat(s.borderTopLeftRadius),background:s.backgroundColor};
   });
   assert.ok(historySoftStyle.radius>=5&&historySoftStyle.radius<=9,
    'History uses the shared compact surface radius');
   assert.equal(historySoftStyle.background,'rgb(255, 255, 255)');
   const currentDates=await page.locator('.history-actual-row').evaluateAll(rows=>
    rows.map(row=>row.dataset.historySortDate));
   assert.ok(currentDates.every(date=>date.startsWith('2026-10')),
    'Current-month view does not include the previous month as a rolling 30-day window');

   // Bank History multi-select is a read-only, immediate sum of displayed rows.
   const boxes=page.locator('.history-page [data-history-select]'),
    total=page.locator('[data-history-selected-total]'),
    count=page.locator('[data-history-selected-count]');
   assert.ok(await boxes.count()>=2,'Two fictional bank rows exist for multi-selection');
   // A personal note is private display metadata tied to one actual
   // bank record. It shares the merchant title line and the editor dismisses
   // automatically on successful save (including edit and clearing).
   const noteRow=page.locator('.history-entry:has([data-history-select])').first();
   const noteEdit=noteRow.locator('[data-edit-transaction-note]');
   assert.equal(await noteEdit.count(),1,'Every actual transaction offers an edit-note cue');
   await noteEdit.click();
   const noteForm=page.locator('.transaction-detail [data-transaction-note-form]');
   assert.equal(await noteForm.count(),1);
   const noteKey=await noteForm.getAttribute('data-transaction-note-form');
   const noteField=noteForm.locator('textarea[name=note]');
   assert.equal(await noteField.count(),1,'Note is a multiline editor');
   const shortHeight=await noteField.evaluate(el=>el.clientHeight);
   const noteText='Fictional family supply purchase with several items for the household, including a replacement storage container and additional supplies for the weekend.';
   assert.ok(noteText.length<=160);
   await noteField.fill(noteText);
   const geometry=await noteField.evaluate(el=>({height:el.clientHeight,scroll:el.scrollHeight,width:el.clientWidth,
    labelWidth:el.parentElement.clientWidth,fieldBottom:el.getBoundingClientRect().bottom,
    saveTop:el.closest('form').querySelector('button').getBoundingClientRect().top}));
   assert.ok(geometry.height>=shortHeight&&(mobile?geometry.height>shortHeight:true),'Long note grows on a phone: '+JSON.stringify(geometry));
   assert.ok(geometry.scroll<=geometry.height+1,'Entire note fits without internal scrolling: '+JSON.stringify(geometry));
   assert.ok(Math.abs(geometry.labelWidth-geometry.width)<=3&&geometry.saveTop>=geometry.fieldBottom,'Note uses full width with save below');
   await noteField.fill('Short');
   assert.ok(await noteField.evaluate(el=>el.clientHeight)<=shortHeight+1,'Note shrinks when shortened');
   await noteField.fill(noteText);
   await noteForm.locator('[type=submit]').click();
   await page.waitForFunction(()=>!document.querySelector('[data-transaction-overlay]'),
    null,{timeout:10000});
   assert.equal(await page.locator('.transaction-detail').count(),0,
    'Successful note save closes the edit window automatically');
   const notePrefs=await page.evaluate(()=>JSON.parse(localStorage.getItem(
    'household-planner-sample-settings-v1')||'{}'));
   assert.equal(notePrefs.transactionNotes?.[noteKey],noteText);
   assert.equal(await noteRow.locator('.transaction-title-line .transaction-note-subtitle').innerText(),
    noteText,'Saved note appears next to the merchant on the same first line');
   await page.reload({waitUntil:'load'});
   await page.locator('.planner-nav-primary [data-view="activity"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   const persistedRow=page.locator('[data-edit-transaction-note]').first();
   assert.equal(await persistedRow.getAttribute('data-edit-transaction-note'),noteKey,
    'Account and transaction ID survive reload');
   assert.equal(await persistedRow.locator('xpath=..').locator('.transaction-note-subtitle').innerText(),noteText,
    'Note subtitle survives reloading the transaction list');
   await persistedRow.click();
   const reopenedNote=page.locator('.transaction-detail textarea[name=note]');
   assert.equal(await reopenedNote.inputValue(),noteText,'Entire existing note is editable');
   assert.ok(await reopenedNote.evaluate(el=>el.scrollHeight<=el.clientHeight+1),'Saved note opens fully expanded');
   await reopenedNote.fill('');
   await page.locator('.transaction-detail [data-transaction-note-form] [type=submit]').click();
   await page.waitForFunction(()=>!document.querySelector('[data-transaction-overlay]'),
    null,{timeout:10000});
   assert.equal(await page.locator('.history-entry .transaction-note-subtitle').count(),0,
    'Clearing a note removes its inline text and closes the editor');
   const clearedPrefs=await page.evaluate(()=>JSON.parse(localStorage.getItem(
    'household-planner-sample-settings-v1')||'{}'));
   assert.ok(!Object.hasOwn(clearedPrefs.transactionNotes||{},noteKey),
    'Clearing a note preserves bank records and removes the private overlay');

   assert.equal(await boxes.count(),await page.locator('.history-actual-row').count(),
    'Each transaction has exactly one selection checkbox');
   assert.equal(await total.innerText(),'Net total: $0.00');
   await boxes.nth(0).check();
   await boxes.nth(1).check();
   assert.equal(await count.innerText(),'2 selected');
   assert.equal(await page.locator('[data-transaction-overlay]').count(),0,
    'Checking transactions must not open the payment detail editor');
   const expectedCents=await boxes.evaluateAll(inputs=>inputs.filter(input=>input.checked)
    .reduce((sum,input)=>{
     const row=input.closest('.history-actual-row'),
      sign=row.querySelector('.ledger-money-sign')?.textContent?.trim();
     return sum+Math.round(Number(row.dataset.historySortAmount)*100)*(sign==='+'?1:-1);
    },0));
   const money=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'})
    .format(Math.abs(expectedCents)/100);
   assert.equal(await total.innerText(),'Net total: '+
    (expectedCents<0?'−':expectedCents>0?'+':'')+money,
    'Two selected rows have a cent-accurate signed net sum');
   assert.equal(await page.locator('.history-actual-row.selected').count(),2);
   await boxes.nth(0).uncheck();
   assert.equal(await count.innerText(),'1 selected');
   assert.equal(await page.locator('[data-history-select-all]').evaluate(el=>el.indeterminate),true,
    'Select-all shows a partial selection');
   await page.locator('[data-history-select-all]').check();
   assert.equal(await count.innerText(),(await boxes.count())+' selected');
   await page.locator('[data-history-clear-selection]').click();
   assert.equal(await count.innerText(),'0 selected');
   assert.equal(await total.innerText(),'Net total: $0.00');
   assert.equal(await page.locator('.history-actual-row.selected').count(),0);
   await boxes.nth(0).check();
   await chooseAllMonths(page);
   assert.equal(await count.innerText(),'1 selected',
    'Increasing the visible transaction range retains checked displayed rows');
   await page.locator('.planner-nav-primary [data-view="history"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   assert.equal(await page.locator('[data-history-selection-summary]').count(),0,
    'The multi-selection UI belongs only to Transactions view');
   await page.locator('.planner-nav-primary [data-view="history"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   assert.equal(await page.locator('[data-history-category-insights]').count(),1);
   // Create and delete categories in Bank History → Categories only.
   assert.equal(await page.locator('[data-history-category-manager]').count(),1);
   assert.equal(await page.locator('[data-history-category-delete="Other"]').count(),1,
    'Built-in Other is deletable like every other named category');
   await page.locator('.history-category-manager>summary').click();
   await page.locator('[data-history-category-add] [name=categoryName]').fill('Fictional Pet Care');
   await page.locator('[data-history-category-add] button[type=submit]').click();
   assert.equal(await page.locator('.history-category-manage-status').innerText(),
    'Added Fictional Pet Care. Select it on any transaction or bill.');
   assert.equal(await page.locator('[data-history-category-row="Fictional Pet Care"]').count(),1,
    'Newly added categories appear immediately with no purchases or budget');
   assert.equal(await page.locator('[data-history-category-row="Fictional Pet Care"] .history-category-actual').innerText(),
    '$0.00','Unused category displays zero spending');
   assert.equal(await page.locator('.history-category-glyph').count(),0,
    'Categories have no decorative logos or symbols');
   assert.equal(await page.locator('[data-history-category-row="Income"],[data-history-category-row="Transfer"]').count(),0,
    'Income and Transfer are not spending-budget rows');
   assert.equal(await page.locator('[data-history-budget="Income"],[data-history-budget="Transfer"]').count(),0,
    'Non-spending categories have no monthly budget inputs');
   assert.equal(await page.locator('[data-history-category-delete="Income"],[data-history-category-delete="Transfer"]').count(),2,
    'Income and Transfer remain in the category manager, not deleted from the catalog');

   // Edit the amount in Manage, then rename without losing the saved target.
   assert.equal(await page.locator('.history-category-item [data-history-budget]').count(),0,
    'Budget report rows must contain no editable amounts');
   await page.locator('.history-category-manager>summary').click();
   await page.locator('[data-history-budget="Fictional Pet Care"]').fill('45.50');
   await page.locator('[data-history-budget="Fictional Pet Care"]').press('Tab');
   await page.waitForFunction(()=>JSON.parse(localStorage.getItem(
    'household-planner-sample-settings-v1')||'{}').categoryMonthlyBudgets?.['Fictional Pet Care']===45.5);
   assert.equal(await page.locator('.history-category-manager').evaluate(el=>el.open),true,
    'Manage stays open after an amount is saved');
   await page.locator('[data-history-category-rename-open="Fictional Pet Care"]').click();
   const renameEditor=page.locator('[data-history-category-rename="Fictional Pet Care"]');
   assert.equal(await renameEditor.isVisible(),true,'Rename editor opens inline');
   await renameEditor.locator('[name=newCategoryName]').fill('Groceries');
   await renameEditor.locator('[type=submit]').click();
   assert.match(await page.locator('[data-history-category-manage-message]').innerText(),
    /already exists/,'Duplicate category names are rejected without altering data');
   await renameEditor.locator('[name=newCategoryName]').fill('Fictional Animal Care');
   await renameEditor.locator('[type=submit]').click();
   assert.equal(await page.locator('.history-category-manage-status').innerText(),
    'Renamed Fictional Pet Care to Fictional Animal Care. Assignments and budgets kept.');
   assert.equal(await page.locator('[data-history-category-row="Fictional Pet Care"]').count(),0);
   assert.equal(await page.locator('[data-history-budget-display="Fictional Animal Care"]')
    .getAttribute('data-budget-monthly'),'45.50');
   await page.reload();
   await page.locator('.planner-nav-primary [data-view="history"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   assert.equal(await page.locator('[data-history-budget="Fictional Animal Care"]').inputValue(),'45.50',
    'Renamed category budget remains editable in Manage after reload');
   await page.locator('.history-category-manager>summary').click();
   assert.equal(await page.locator('[data-history-category-delete="Fictional Animal Care"]').count(),1);
   page.once('dialog',dialog=>dialog.accept());
   await page.locator('[data-history-category-delete="Fictional Animal Care"]').click();
   assert.equal(await page.locator('.history-category-manage-status').innerText(),
    'Deleted Fictional Animal Care. Affected items are Unassigned in Things to check.');
   assert.equal(await page.locator('[data-history-category-delete="Fictional Animal Care"]').count(),0);
   assert.equal(await page.locator('[data-history-category-row="Fictional Animal Care"]').count(),0,
    'Deleted renamed categories are removed from the spending list too');
   const catalog=await page.evaluate(()=>JSON.parse(localStorage.getItem('household-planner-sample-settings-v1')||'{}'));
   assert.ok(!(catalog.scheduleCategories||[]).includes('Fictional Pet Care'),
    'Deleted category stays absent from saved preferences');
   
   await chooseMonths(page,['2026-10']);
   assert.equal(await page.locator('.history-donut,.history-legend-dot').count(),0,
    'Budget uses the full-width list without the redundant pie or legend colors');
   assert.ok(await page.locator('.history-category-item').count()>0,
    'Category legend is populated from fictional posted purchase records');
   assert.equal(await page.locator('[data-history-budget-bar]').count(),
    await page.locator('.history-category-item').count(),
    'Each category shows a budget usage bar');
   const unsetBar=page.locator('[data-history-budget-bar][data-budget-status="unset"]').first();
   if(await unsetBar.count())assert.equal(
    Number.parseFloat(await unsetBar.locator('.history-budget-fill').evaluate(el=>el.style.width)),0,
    'Without a target, the usage bar is empty');
   assert.equal(await page.locator('[data-history-total-budget]').count(),1,
    'Categories view includes one overall budget summary');
   // Existing non-spending budget preferences must not inflate the denominator,
   // even though classification labels are still available elsewhere.
   const oldIncomeTarget=await page.evaluate(()=>{
    const raw=JSON.parse(localStorage.getItem('household-planner-sample-settings-v1')||'{}');
    raw.categoryMonthlyBudgets={...(raw.categoryMonthlyBudgets||{}),
     Income:9750,Transfer:8200};
    localStorage.setItem('household-planner-sample-settings-v1',JSON.stringify(raw));
    return raw.categoryMonthlyBudgets;
   });
   assert.equal(oldIncomeTarget.Income,9750);
   await page.reload();
   await page.locator('.planner-nav-primary [data-view="history"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   assert.equal(await page.locator('[data-history-category-row="Income"],[data-history-category-row="Transfer"]').count(),0);
   const budgetTotal=await page.locator('[data-history-total-budget] small').allTextContents();
   assert.ok(budgetTotal.every(text=>!text.includes('$17,950')),
    'Pre-existing Income and Transfer monthly targets are excluded from the spending-budget denominator');
   await page.locator('[data-history-view="summary"]').click();
   const summaryBudget=await page.locator('[data-recap-budget] strong').innerText();
   assert.notEqual(summaryBudget,'$17,950.00',
    'Summary budget also excludes previously saved Income and Transfer targets');
   assert.equal(await page.locator('[data-recap-income]').count(),1,
    'Income remains a separate Summary metric');
   await page.locator('[data-history-view="categories"]').click();

   assert.equal(await page.locator('.history-spending-overview').count(),1,
    'Compact category view shows one spending total and purchase count');
   assert.equal(await page.locator('.history-category-panel-heading h2').count(),0,
    'Spending is already identified by the selected tab; the budget toolbar has no repeat title');
   assert.equal(await page.locator('.history-insight-note,.history-budget-explanation').count(),0,
    'Redundant explanatory paragraphs are removed');
   assert.equal(await page.locator('.history-spending-overview').innerText().then(x=>/average/i.test(x)),false,
    'The average is not displayed in the budget overview');
   assert.equal(await page.locator('.history-category-layout').count(),0,
    'Budget category columns are no longer constrained by a chart layout');
   assert.equal(await page.locator('.history-view-toolbar [data-history-month-toggle]').count(),0,
    'Budget month picker no longer occupies the navigation row');
   assert.equal(await page.locator('.history-budget-month-field [data-history-month-toggle]').count(),1,
    'Budget month picker shares the account filter row');
   const budgetFilterOrder=await page.locator('.history-budget-filters').evaluate(form=>
    [...form.children].filter(el=>el.matches('.history-budget-month-field')||
     el.querySelector('[name="historyAccount"]'))
     .map(el=>el.matches('.history-budget-month-field')?'Months':'Account'));
   assert.deepEqual(budgetFilterOrder,['Months','Account'],
    'Budget month selection precedes Account in document and keyboard order');
   assert.equal(await page.locator('.history-budget-month-field>span').count(),0,
    'The selected calendar months identify the dropdown without a visible heading');
   assert.equal(await page.locator('.history-budget-filters>label:has([name="historyAccount"]) .visually-hidden').count(),1,
    'The account filter has an accessible name without a visible heading');
   const accountAndMonths=await page.evaluate(()=>{
    const account=document.querySelector('.history-budget-filters [name="historyAccount"]').getBoundingClientRect(),
     month=document.querySelector('.history-budget-filters .history-month-trigger').getBoundingClientRect(),
     form=document.querySelector('.history-budget-filters').getBoundingClientRect();
    return {accountTop:account.top,monthTop:month.top,accountBottom:account.bottom,
     monthBottom:month.bottom,accountHeight:account.height,monthHeight:month.height,
     accountLeft:account.left,accountRight:account.right,monthLeft:month.left,monthRight:month.right,formRight:form.right};
   });
   assert.ok(Math.abs(accountAndMonths.accountTop-accountAndMonths.monthTop)<=2&&
    Math.abs(accountAndMonths.accountBottom-accountAndMonths.monthBottom)<=2&&
    Math.abs(accountAndMonths.accountHeight-accountAndMonths.monthHeight)<=1&&
    accountAndMonths.monthRight<=accountAndMonths.accountLeft+1&&
    accountAndMonths.accountRight<=accountAndMonths.formRight,
    'Account and Months dropdowns must align precisely in one row: '+JSON.stringify(accountAndMonths));
   await page.locator('.history-budget-month-field [data-history-month-toggle]').click();
   assert.ok(await page.locator('[data-history-month-option][value="2026-09"]').count()>0,
    'Earlier complete calendar months are available for historical Budget review');
   await page.locator('.history-budget-month-field [data-history-month-toggle]').click();
   await verifyMonthOptionsDoNotOverlap(page,mobile?'390px iPhone WebKit':'1280px desktop Chromium');
   let expectedBudgetOrder=await page.locator('.history-category-item')
    .evaluateAll(items=>items.map(item=>item.dataset.historyCategoryRow));
   assert.deepEqual(expectedBudgetOrder,[...expectedBudgetOrder].sort((a,b)=>a.localeCompare(b)),
    'Before manual placement, Budget categories use stable alphabetical order, not target amounts');
   const assertBudgetSorted=async()=>{
    const actual=await page.locator('.history-category-item').evaluateAll(items=>items.map(item=>({
     name:item.dataset.historyCategoryRow,budget:item.querySelector('[data-history-budget-display]').dataset.budgetMonthly
    })));
    assert.deepEqual(actual.map(row=>row.name),expectedBudgetOrder,
     'Changing monthly targets or months does not reorder Budget categories');
    assert.ok(actual.some(row=>row.budget===''),'Unbudgeted categories stay visible');
   };
   await assertBudgetSorted();
   const budgetGrid=await page.locator('.history-category-item').first().evaluate(row=>{
    const bounds=el=>el.getBoundingClientRect(),
     card=bounds(row),
     head=bounds(row.querySelector('.history-budget-card-head')),
     track=bounds(row.querySelector('.history-budget-track')),
     amount=bounds(row.querySelector('.history-category-actual')),
     label=bounds(row.querySelector('.history-category-label-cell')),
     info=bounds(row.querySelector('.history-budget-card-meta'));
    return {cardWidth:card.width,headLeft:head.left,headRight:head.right,
     headBottom:head.bottom,trackWidth:track.width,trackLeft:track.left,
     trackRight:track.right,trackTop:track.top,amountLeft:amount.left,
     amountRight:amount.right,labelLeft:label.left,labelRight:label.right,
     infoTop:info.top,infoBottom:info.bottom};
   });
   assert.ok(budgetGrid.trackWidth>=budgetGrid.cardWidth-40&&
    budgetGrid.trackWidth>(mobile?220:400),
    'Lite-parity Budget progress spans the category card, not a cramped table column');
   assert.ok(budgetGrid.amountLeft>=budgetGrid.labelLeft-1&&
    budgetGrid.amountRight<=budgetGrid.headRight+2&&
    budgetGrid.amountLeft>=budgetGrid.labelRight-8,
    'Budget dollars sit in the category header opposite the name without overlapping it');
   assert.ok(budgetGrid.infoTop>=budgetGrid.headBottom-2&&
    budgetGrid.trackTop>=budgetGrid.infoBottom-2,
    'Desktop and phone both place budget details above the full-width bar');
   const checkOverall=async months=>{
    const rows=await page.locator('.history-category-item').evaluateAll(items=>
     items.map(item=>({
      spent:Number(item.querySelector('.history-category-actual').textContent.replace(/[^0-9.-]/g,'')),
      budget:item.querySelector('[data-history-budget-display]').dataset.budgetMonthly
     })));
    const totals=rows.reduce((sum,row)=>{
     sum.spentCents+=Math.round(row.spent*100);
     if(row.budget!=='')sum.limitCents+=Math.round(Number(row.budget)*100)*months;
     return sum;
    },{spentCents:0,limitCents:0});
    const summary=page.locator('[data-history-total-budget]');
    assert.equal(await summary.locator('p,small').count(),1,
     'Budget summary contains just one short budget amount label');
    const remaining=summary.locator('[data-history-total-budget-remaining]');
    assert.equal(await remaining.count(),1,
     'Budget displays remaining dollars as the primary balance');
    const balanceCents=totals.limitCents-totals.spentCents;
    assert.equal(Number(await remaining.getAttribute('data-budget-remaining-cents')),balanceCents,
     'Remaining balance equals all selected monthly targets minus posted, provisional and expected spending');
    if(balanceCents<0){
     assert.match(await remaining.innerText(),/^Over by \$/,
      'Overspending is labeled as an overage, not a negative amount left');
     assert.equal(await remaining.evaluate(el=>getComputedStyle(el).color),
      pinkTextColor,'Overall over-budget amount uses the accessible brand-pink ink');
    }else{
     assert.match(await remaining.innerText(),/^\$/,
      'Available budget is displayed as an ordinary dollar amount');
    }
    if(totals.limitCents<=0){
     assert.equal(await summary.locator('[data-history-total-budget-percent]').count(),0,
      'No misleading percentage is shown without a positive overall budget');
    }else{
     const percent=Number((await summary.locator('[data-history-total-budget-percent]').innerText()).replace('%',''));
     assert.equal(percent,Math.round(totals.spentCents/totals.limitCents*100),
      'Overall percentage includes unbudgeted category spending in its numerator');
     const bar=await summary.locator('.history-budget-summary-track>span').evaluate(el=>parseFloat(el.style.width));
     assert.ok(Math.abs(bar-Math.max(0,Math.min(100,totals.spentCents/totals.limitCents*100)))<.02,
      'Summary bar caps at 100% without capping the stated percentage');
     assert.match(await summary.locator('.history-budget-summary-track').getAttribute('aria-label'),
      /including unbudgeted category spending/,
      'Inclusive spending is conveyed without another visible explanatory paragraph');
    }
   };
   const categoryName=await page.locator('.history-category-item').filter({hasText:/[1-9][0-9]* transactions/}).first().getAttribute('data-history-category-row'),
    budgetCategory=page.locator('.history-category-item[data-history-category-row="'+categoryName+'"]');
   assert.equal(await budgetCategory.locator('[data-history-budget]').count(),0,
    'Budget report rows are read-only; amount editing belongs exclusively in Manage');
   assert.equal(await budgetCategory.locator('[data-history-budget-display]').count(),1,
    'Saved monthly target stays visible beside the progress bar');
   const editBudget=async(category,value)=>{
    const manager=page.locator('.history-category-manager');
    if(!await manager.evaluate(el=>el.open))await manager.locator('summary').click();
    const input=manager.locator('[data-history-budget="'+category+'"]');
    assert.equal(await input.count(),1,'Category amount can be edited in Manage');
    await input.fill(value);
    await input.press('Tab');
    await page.waitForFunction(({category,value})=>{
     const saved=JSON.parse(localStorage.getItem('household-planner-sample-settings-v1')||'{}');
     return saved.categoryMonthlyBudgets?.[category]===(value===''?undefined:Number(value));
    },{category,value});
    assert.equal(await page.locator('[data-history-budget-display="'+category+'"]')
     .getAttribute('data-budget-monthly'),value===''?'':Number(value).toFixed(2));
   };
   assert.equal(await page.locator('.history-category-columns').isVisible(),false,
    'Lite-style Budget cards replace the old cramped table headings');
   assert.equal(await budgetCategory.locator('.history-budget-card-head').count(),1,
    'Each Budget category has one prominent heading and spending amount');
   assert.equal(await budgetCategory.locator('.history-budget-card-meta').count(),1,
    'The budget target and bank-versus-expected breakdown remain visible');
   assert.equal(await budgetCategory.locator('[data-budget-marker]').count(),1,
    'Actual spending is represented once in the category-card header');
   assert.equal(await budgetCategory.locator('.history-budget-difference.over').count(),0,
    'Within-budget rows do not add an overage caption');
   await editBudget(categoryName,'275.50');
   await editBudget(categoryName,'');
   assert.equal(await budgetCategory.locator('[data-history-budget-bar]').getAttribute('data-budget-status'),'unset',
    'Clearing a manager target unsets its budget without changing spending');
   await editBudget(categoryName,'275.50');
   await assertBudgetSorted();
   await checkOverall(1);
   // Reorder by pointer on desktop and keyboard on WebKit (also works on touch).
   // The saved custom order must survive a reload and later target changes.
   assert.ok(expectedBudgetOrder.length>2,'Fixture has enough categories for manual ordering');
   const movingName=expectedBudgetOrder[0],secondName=expectedBudgetOrder[1],
    movingHandle=page.locator('.history-category-item').first()
     .locator('[data-history-category-handle]');
   if(mobile){
    await movingHandle.focus();
    await movingHandle.press('ArrowDown');
   }else{
    await movingHandle.scrollIntoViewIfNeeded();
    const from=await movingHandle.boundingBox(),
     to=await page.locator('.history-category-item').nth(1).boundingBox();
    await page.mouse.move(from.x+from.width/2,from.y+from.height/2);
    await page.mouse.down();
    await page.mouse.move(to.x+to.width/2,to.y+to.height*.8,{steps:8});
    await page.mouse.up();
   }
   expectedBudgetOrder=[secondName,movingName,...expectedBudgetOrder.slice(2)];
   await page.waitForFunction(order=>{
    const saved=JSON.parse(localStorage.getItem('household-planner-sample-settings-v1')||'{}');
    return JSON.stringify(saved.categoryDisplayOrder)===JSON.stringify(order);
   },expectedBudgetOrder);
   await assertBudgetSorted();
   await page.reload();
   await page.locator('.planner-nav-primary [data-view="history"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   await assertBudgetSorted();
   assert.match(await page.locator('[data-history-category-row="'+categoryName+'"] [data-history-budget-bar]')
    .getAttribute('aria-label'),/spent(?: \+ expected)? of .* budget/,
    'The saved budget appears in the accessible progress description');
   assert.equal(await page.locator('.history-list-surface').count(),0,
    'Category view shows its tailored chart rather than duplicating line-item history');
   await chooseMonths(page,['2026-10','2026-09','2026-08']);
   assert.match(await page.locator('.history-budget-summary-track').getAttribute('aria-label'),/including unbudgeted category spending/,
    'Multi-month budget comparison retains all purchase spending');
   assert.equal(await page.locator('[data-history-budget-display="'+categoryName+'"]')
    .getAttribute('data-budget-monthly'),'275.50',
    'Read-only target carries across report periods');
   await checkOverall(3);
   const budgetRow=page.locator('[data-history-category-row="'+categoryName+'"]');
   const threeActual=Number((await budgetRow.locator('.history-category-actual').innerText()).replace(/[^0-9.]/g,''));
   const threeBar=Number.parseFloat(await budgetRow.locator('.history-budget-fill').evaluate(el=>el.style.width));
   assert.ok(Math.abs(threeBar-Math.min(100,threeActual/(275.5*3)*100))<.02,
    'Three months of purchases use three times the monthly budget');
   if(threeActual>.01){
    await editBudget(categoryName,'0.01');
    await assertBudgetSorted();
    assert.equal(await budgetRow.locator('[data-history-budget-bar]').getAttribute('data-budget-status'),'over');
    const overage=budgetRow.locator('.history-budget-difference.over');
    assert.equal(await overage.count(),1,'Over-budget rows show an explicit dollar overage beside the cap');
    assert.equal(Number(await overage.getAttribute('data-budget-overage-cents')),
     Math.round(threeActual*100)-3,'Overage compares spent + expected against three monthly targets');
    assert.match(await overage.innerText(),/Over \$.*3 mo/,
     'Multi-month overspending is labeled as an overage for the selected period');
    const overageBounds=await overage.evaluate(el=>{
     const r=el.getBoundingClientRect(),budget=el.closest('.history-category-budget').getBoundingClientRect();
     return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,
      budgetRight:budget.right,screen:document.documentElement.scrollWidth,viewport:innerWidth,
      color:getComputedStyle(el).color};
    });
    assert.ok(overageBounds.left>=-1&&overageBounds.right<=overageBounds.budgetRight+1&&
     overageBounds.screen<=overageBounds.viewport+3,
     'The overage fits under the target with no horizontal spill: '+JSON.stringify(overageBounds));
    assert.equal(overageBounds.color,pinkTextColor,
     'Overage uses the accessible derived pastel-pink ink');
    const overageColor=await budgetRow.locator('.history-category-actual').evaluate(el=>({
     over:el.classList.contains('over'),color:getComputedStyle(el).color
    }));
    assert.equal(overageColor.over,true,'Over-budget spent amount receives its own overage state');
    assert.equal(overageColor.color,pinkTextColor,
     'Over-budget dollar amount uses pastel-pink derived ink');
    assert.equal(await budgetRow.locator('.history-budget-fill').evaluate(el=>getComputedStyle(el).backgroundColor),
      'rgb(231, 175, 192)','Over-budget progress fill uses the shared pastel pink');
     assert.equal(Number.parseFloat(await budgetRow.locator('.history-budget-fill').evaluate(el=>el.style.width)),100,
     'The over-budget fill caps at its full track width');
    await checkOverall(3);
    await editBudget(categoryName,'275.50');
    await assertBudgetSorted();
    await checkOverall(3);
   }
   // Budget: future months must use the same dated expense predictions as
   // current months, across checking and credit, without counting transfers.
   await chooseMonths(page,['2026-10']);
   const budgetCategoryCents=async name=>Math.round(Number((await page.locator(
    '[data-history-category-row="'+name+'"] .history-category-actual').innerText())
    .replace(/[^0-9.-]/g,''))*100);
   const beforeOctober=await budgetCategoryCents(categoryName);
   await chooseMonths(page,['2026-11']);
   const beforeNovember=await budgetCategoryCents(categoryName);
   await page.evaluate(category=>{
    const key='household-planner-sample-settings-v1',
     raw=JSON.parse(localStorage.getItem(key)||'{}');
    raw.futureTransactionAdds=[...(raw.futureTransactionAdds||[]),
     {id:'future-add|budget-fixture-checking',date:'2026-10-28',accountId:'demo-checking',
      merchant:'Fictional Utility Charge',amount:91.25,type:'expense',category},
     {id:'future-add|budget-fixture-card',date:'2026-11-12',accountId:'demo-visa',
      merchant:'Fictional Card Utility',amount:123.45,type:'expense',category},
     {id:'future-add|budget-fixture-transfer',date:'2026-11-13',
      fromAccountId:'demo-checking',toAccountId:'demo-visa',
      merchant:'Fictional Card Settlement',amount:123.45,type:'transfer'}];
    localStorage.setItem(key,JSON.stringify(raw));
   },categoryName);
   await page.reload();
   await page.locator('.planner-nav-primary [data-view="history"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   await chooseMonths(page,['2026-10']);
   assert.equal(await budgetCategoryCents(categoryName)-beforeOctober,9125,
    'Current-month Budget combines existing posted spending with future bill estimates');
   assert.match(await page.locator('[data-history-category-row="'+categoryName+'"] .history-budget-expand').innerText(),
    /expected/, 'Budget identifies predicted purchases beside the Lite-style transaction link');
   await chooseMonths(page,['2026-11']);
   assert.equal(await budgetCategoryCents(categoryName)-beforeNovember,12345,
    'Future Budget counts credit card expected charges, not the settlement');
   await chooseMonths(page,['2026-10','2026-11']);
   assert.equal(await budgetCategoryCents(categoryName),beforeOctober+beforeNovember+9125+12345,
    'Multi-month Budget adds posted and projected expenses from every selected month');
   await page.locator('[data-history-view="summary"]').click();
   assert.match(await page.locator('[data-recap-budget] small').innerText(),
    /Bank recorded \$[\d,.]+ · Expected \$[\d,.]+/, 'Summary Budget shows the same bank-recorded and expected components');
   await page.evaluate(()=>{
    const key='household-planner-sample-settings-v1',
     raw=JSON.parse(localStorage.getItem(key)||'{}');
    raw.futureTransactionAdds=(raw.futureTransactionAdds||[]).filter(row=>
     !String(row.id).startsWith('future-add|budget-fixture-'));
    localStorage.setItem(key,JSON.stringify(raw));
   });
   await page.reload();
   await page.locator('.planner-nav-primary [data-view="history"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   await chooseMonths(page,['2026-10','2026-09','2026-08']);
   for(const width of (mobile?[320,390]:[768,1280])){
    await page.setViewportSize({width,height:mobile?844:900});
    await verifyMonthOptionsDoNotOverlap(page,width+'px '+(mobile?'iPhone WebKit':'desktop Chromium'));
    const selectorAlignment=await page.evaluate(()=>{
     const account=document.querySelector('.history-budget-filters [name="historyAccount"]')?.getBoundingClientRect(),
      month=document.querySelector('.history-budget-filters .history-month-trigger')?.getBoundingClientRect(),
      scrollWidth=document.documentElement.scrollWidth;
     return {accountTop:account.top,monthTop:month.top,accountLeft:account.left,
      monthRight:month.right,accountHeight:account.height,monthHeight:month.height,scrollWidth};
    });
    assert.ok(Math.abs(selectorAlignment.accountTop-selectorAlignment.monthTop)<=2&&
     Math.abs(selectorAlignment.accountHeight-selectorAlignment.monthHeight)<=1&&
     selectorAlignment.monthRight<=selectorAlignment.accountLeft+1&&
     selectorAlignment.scrollWidth<=width+3,
     'Account and Months dropdowns stay precisely aligned at '+width+': '+JSON.stringify(selectorAlignment));
    const compact=await page.evaluate(()=>{
     const manage=document.querySelector('.history-category-manager>summary').getBoundingClientRect(),
      table=document.querySelector('.history-category-table').getBoundingClientRect(),
      panel=document.querySelector('[data-history-category-insights]').getBoundingClientRect();
     return {manageRight:manage.right,panelRight:panel.right,tableWidth:table.width,
      panelWidth:panel.width,manageWidth:manage.width};
    });
    assert.ok(compact.manageWidth>=40&&compact.panelRight-compact.manageRight<52,
     'Category management stays visible and right aligned at '+width+': '+JSON.stringify(compact));
    const budgetHeading=await page.evaluate(()=>{
     const rect=selector=>document.querySelector(selector)?.getBoundingClientRect();
     const heading=document.querySelector('.history-category-panel-heading');
     const spent=rect('.history-category-panel-heading .history-spending-overview strong');
     const manage=rect('.history-category-panel-heading .history-category-manager>summary');
     const total=rect('.history-category-panel-heading .history-spending-overview');
     const headingRect=heading?.getBoundingClientRect();
     return {children:heading?.children.length,spentTop:spent?.top,
      spentBottom:spent?.bottom,spentRight:spent?.right,manageTop:manage?.top,
      manageBottom:manage?.bottom,manageLeft:manage?.left,
      headingBottom:headingRect?.bottom,totalBottom:total?.bottom,
      scrollWidth:document.documentElement.scrollWidth,viewport:innerWidth};
    });
    assert.ok(budgetHeading.children===2&&
      Math.abs(budgetHeading.spentTop-budgetHeading.manageTop)<=8&&
      budgetHeading.manageTop<=budgetHeading.spentBottom&&
      budgetHeading.spentRight<=budgetHeading.manageLeft+1&&
      budgetHeading.headingBottom<=Math.max(budgetHeading.totalBottom,budgetHeading.manageBottom)+12&&
      budgetHeading.scrollWidth<=width+3,
      'Spent total and Manage must share a compact header row at '+width+
      ': '+JSON.stringify(budgetHeading));
    assert.ok(compact.tableWidth>compact.panelWidth*.8,
     'Budget categories use the panel width rather than a half-width chart legend at '+width);
    const dimensions=await budgetRow.evaluate(row=>{
     const bounds=el=>el.getBoundingClientRect(),
      rect=selector=>bounds(row.querySelector(selector)),
      card=bounds(row),head=rect('.history-budget-card-head'),
      name=rect('.history-category-name'),label=rect('.history-category-label-cell'),
      amount=rect('.history-category-actual'),meta=rect('.history-budget-card-meta'),
      target=rect('.history-budget-target'),
      bar=rect('[data-history-budget-bar]'),
      toggle=rect('.history-budget-expand'),
      targetStyle=getComputedStyle(row.querySelector('.history-budget-target')),
      over=row.querySelector('.history-budget-difference.over');
     return {cardWidth:card.width,cardHeight:card.height,
      headLeft:head.left,headRight:head.right,headBottom:head.bottom,
      nameLeft:name.left,nameRight:name.right,
      labelLeft:label.left,labelRight:label.right,
      amountLeft:amount.left,amountRight:amount.right,
      metaTop:meta.top,metaBottom:meta.bottom,
      targetTop:target.top,targetBottom:target.bottom,
      targetHeight:target.height,targetPosition:targetStyle.position,
      targetMinHeight:targetStyle.minHeight,targetTextAlign:targetStyle.textAlign,
      barTop:bar.top,barBottom:bar.bottom,barWidth:bar.width,
      toggleTop:toggle.top,toggleBottom:toggle.bottom,
      overPosition:over?getComputedStyle(over).position:null,
      viewport:document.documentElement.scrollWidth};
    });
    assert.ok(dimensions.barWidth>=dimensions.cardWidth-40&&
     dimensions.barWidth>=(width<=650?240:500)&&dimensions.viewport<=width+3,
     'Full Budget progress spans the usable card width without overflow at '+
      width+'px: '+JSON.stringify(dimensions));
    assert.ok(dimensions.nameLeft>=dimensions.headLeft-1&&
     dimensions.nameRight<=dimensions.amountLeft+2&&
     dimensions.amountRight<=dimensions.headRight+2&&
     dimensions.nameLeft<=dimensions.labelRight,
     'Compact Lite-style category name stays LEFT, amount stays RIGHT at '+
      width+'px: '+JSON.stringify(dimensions));
    assert.ok(dimensions.metaTop>=dimensions.headBottom-2&&
     dimensions.targetHeight<=25&&dimensions.targetPosition==='static'&&
     dimensions.targetTextAlign==='left'&&
     (dimensions.overPosition===null||dimensions.overPosition==='static'),
     'Budget amount and overage are inline instead of old absolute centered columns at '+
      width+'px: '+JSON.stringify(dimensions));
    assert.ok(dimensions.barTop>=dimensions.metaBottom-2&&
     dimensions.toggleTop>=dimensions.barBottom-2,
     'Budget target precedes the bar and the View transactions link follows it at '+
      width+'px: '+JSON.stringify(dimensions));
    if(width===390){
     const simpleCard=await page.locator('[data-history-category-row="Groceries"]').evaluate(row=>({
      height:row.getBoundingClientRect().height,
      expanded:!row.querySelector('[data-history-budget-details]')?.hidden
     }));
     if(!simpleCard.expanded)assert.ok(simpleCard.height<=165,
      'Collapsed category must be compact, not the oversized centered mobile card: '+
       JSON.stringify(simpleCard));
    }
   }
   await page.setViewportSize({width:mobile?390:1280,height:mobile?844:900});
   await chooseAllMonths(page);
   const firstCategory=page.locator('.history-category-item').filter({hasText:/[1-9][0-9]* transactions/}).first();
   await firstCategory.locator('[data-history-drill-category]').click();
   assert.equal(await page.locator('[data-history-view="categories"][aria-pressed="true"]').count(),1,
    'Budget category drill-down stays in Budget rather than dropping expected or provisional items');
   const categoryItems=firstCategory.locator('[data-history-budget-details]');
   assert.equal(await categoryItems.isVisible(),true,
    'Budget category opens its underlying spent and expected items');
   assert.ok(await categoryItems.locator('[data-budget-source]').count()>0,
    'Expanded category shows the transactions that make up its total');
   // Posted bank purchases used to have no way to open the category editor
   // from Budget, even when provisional pending purchases had a button.
   const spentCategory=page.locator('.history-category-item')
    .filter({has:page.locator('[data-budget-source="spent"]')}).first();
   assert.ok(await spentCategory.count()>0,'Fixture contains a posted Budget purchase');
   if(!await spentCategory.locator('[data-history-budget-details]').isVisible())
    await spentCategory.locator('[data-history-drill-category]').click();
   const postedRows=spentCategory.locator('[data-budget-source="spent"]');
   assert.equal(await postedRows.locator('[data-history-plan][data-history-account]').count(),
    await postedRows.count(),'Every posted Budget purchase opens the category editor');
   const pendingRows=page.locator('[data-budget-source="pending"]');
   assert.equal(await pendingRows.locator('[data-history-plan][data-history-account]').count(),
    await pendingRows.count(),'Pending Budget purchases keep the same edit action');
   await postedRows.first().locator('[data-history-plan]').click();
   const categoryEditor=page.locator('.transaction-detail [data-actual-transaction-category]');
   assert.equal(await categoryEditor.count(),1,
    'Posted Budget action opens the existing category editor rather than a separate save path');
   assert.ok(await categoryEditor.locator('option').count()>1,
    'Posted Budget category editor offers alternative categories');
   await page.locator('.transaction-detail-close').click();

   await page.locator('.planner-nav-primary [data-view="history"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
    await page.locator('[data-history-view="sizes"]').click();
   await verifyReportFilters(page,'Purchase sizes',mobile);
   assert.equal(await page.locator('[data-history-size-insights]').count(),1);
   assert.equal(await page.locator('[data-history-size-insights] > h2,[data-history-size-insights] > p').count(),0,
    'Purchase size report has visual bands and totals without a duplicate title or explanatory paragraph');
   assert.equal(await page.locator('[data-history-size-band]').count(),6);
   const band=page.locator('[data-history-size-band]').filter({hasText:/[1-9][0-9]* purchases/}).first();
   if(await band.count()){
    const index=Number(await band.getAttribute('data-history-size-band'));
    const ranges=[[0,25],[25,50],[50,100],[100,250],[250,500],[500,Infinity]];
    await band.click();
    const values=await page.locator('.history-actual-row').evaluateAll(rows=>rows.map(r=>({
     n:Number(r.dataset.historySortAmount),kind:r.dataset.historyKind,caption:r.innerText
    })));
    assert.ok(values.length>0,'A nonempty purchase bucket opens matching bank records');
    for(const value of values){
     assert.ok(value.n>=ranges[index][0]&&value.n<ranges[index][1],
      'The purchase drilldown must not include unrelated dollar amounts');
     assert.doesNotMatch(value.caption,/· Pending ·/,'Pending items excluded from purchase drilldown');
    }
    await page.locator('[data-history-clear-size]').click();
   }

   // Merchant view: one intuitive calendar-month spend total per merchant,
   // independent of the existing Category and Purchase Sizes analysis.
   await page.locator('.planner-nav-primary [data-view="history"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
    await page.locator('[data-history-view="merchants"]').click();
   await verifyReportFilters(page,'Merchants',mobile);
   assert.equal(await page.locator('[data-history-merchant-insights]').count(),1);
   assert.equal(await page.locator('[data-history-merchant-insights] > h2,'+
    '[data-history-merchant-insights] > .history-insight-note').count(),0,
    'Merchant report is readable from amounts, names and bars without instructional copy');
   assert.equal(await page.locator('.history-list-surface').count(),0,
    'Merchant analysis does not duplicate individual bank rows');
   await chooseMonths(page,['2026-10']);
   assert.deepEqual(await selectedMonths(page),['2026-10']);
   const amazon=page.locator('[data-history-drill-merchant="amazon"]'),
    costcoWarehouse=page.locator('[data-history-drill-merchant="costco warehouse"]'),
    costcoGas=page.locator('[data-history-drill-merchant="costco gas"]');
   assert.equal(await amazon.count(),1,'Amazon purchases are grouped into one merchant');
   assert.equal(await amazon.locator('.history-merchant-amount').innerText(),'$77.91',
    'Amazon is summed only for the current calendar month');
   assert.match(await amazon.innerText(),/1 purchase/);
   assert.equal(await costcoWarehouse.count(),1);
   assert.equal(await costcoGas.count(),1,
    'Costco warehouse and gas are distinct merchants');
   const allCents=await page.locator('[data-history-drill-merchant]').evaluateAll(rows=>
    rows.reduce((sum,row)=>sum+Number(row.dataset.historyMerchantCents||0),0));
   const currency=n=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'})
    .format(Math.abs(n)/100);
   assert.equal(await page.locator('[data-history-merchant-total]').innerText(),
    (allCents<0?'−':'')+currency(allCents),
    'Period total equals sum of the individually grouped merchant net spends');

   assert.equal(await page.locator('.history-merchant-search-label .visually-hidden').count(),1);
   assert.equal(await page.locator('[data-history-merchant-search]').getAttribute('placeholder'),'Search merchants');
   await page.locator('[data-history-merchant-search]').fill('Ama');
   assert.equal(await page.locator('[data-history-drill-merchant]:visible').count(),1,
    'Merchant search narrows visible rows');
   assert.equal(await page.locator('[data-history-merchant-count]').innerText(),'1');
   assert.equal(await page.locator('[data-history-merchant-total]').innerText(),'$77.91');
   await page.locator('[data-history-merchant-search]').fill('nonesuchfictional');
   assert.equal(await page.locator('[data-history-drill-merchant]:visible').count(),0);
   assert.equal(await page.locator('[data-history-merchant-total]').innerText(),'$0.00');
   await page.locator('[data-history-merchant-search]').fill('');
   await chooseMonths(page,['2026-10','2026-09','2026-08']);
   assert.ok((await amazon.innerText()).includes('purchases'),
    'Expanding the calendar-month period aggregates more Amazon purchases');
   await amazon.click();
   assert.equal(await page.locator('.planner-nav-primary [data-view="activity"][aria-current="page"]').count(),1,
    'Choosing a merchant drills into the existing Transactions page');
   assert.ok(await page.locator('.history-actual-row').count()>1);
   assert.ok(await page.locator('.history-actual-row').evaluateAll(rows=>rows.every(row=>
    /Amazon/i.test(row.querySelector('.history-actual-description strong')?.textContent||''))),
    'Merchant drilldown contains no unrelated transactions');
   assert.deepEqual(await selectedMonths(page),['2026-08','2026-09','2026-10'],
    'Merchant drilldown preserves the month selection');
   assert.match(await page.locator('.history-active-filter').innerText(),/Merchant: Amazon/);
   await page.locator('[data-history-clear-merchant]').click();
   assert.equal(await page.locator('[data-history-view="merchants"][aria-pressed="true"]').count(),1,
    'Back to Merchants returns to its grouped spend view');
   for(const width of (mobile?[320,390]:[768,1280])){
    await page.setViewportSize({width,height:mobile?844:900});
    const size=await page.evaluate(()=>document.documentElement.scrollWidth);
    assert.ok(size<=width+3,'Merchants layout fits '+width+'px viewport: '+size);
    assert.equal(await page.locator('[data-history-view="merchants"]').isVisible(),true);
   }
   await page.setViewportSize({width:mobile?390:1280,height:mobile?844:900});
   await page.locator('.planner-nav-primary [data-view="activity"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});

   await chooseMonths(page,['2026-09']);
   assert.deepEqual(await selectedMonths(page),['2026-09']);
   const recordDates=await page.locator('.history-actual-row').evaluateAll(rows=>
    rows.map(row=>row.dataset.historySortDate));
   assert.ok(recordDates.every(date=>date.startsWith('2026-09')),
    'A selected month restricts every line-item bank record');
   await chooseAllMonths(page);
   // Nonadjacent months must omit September instead of taking a continuous range.
   await chooseMonths(page,['2026-10','2026-08']);
   assert.deepEqual(await selectedMonths(page),['2026-08','2026-10']);
   const nonadjacent=await page.locator('.history-actual-row').evaluateAll(rows=>
    rows.map(row=>row.dataset.historySortDate.slice(0,7)));
   assert.ok(nonadjacent.includes('2026-08')&&nonadjacent.includes('2026-10')&&
    nonadjacent.every(month=>month==='2026-08'||month==='2026-10'),
    'August and October selected, but September excluded');
   await page.locator('.planner-nav-primary [data-view="history"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   assert.deepEqual(await selectedMonths(page),['2026-08','2026-10'],
    'Checked months remain selected across all four reports');
   await checkOverall(2);
   const twoMonthRow=page.locator('[data-history-category-row="'+categoryName+'"]');
   const twoMonthSpent=Number((await twoMonthRow.locator('.history-category-actual').innerText()).replace(/[^0-9.]/g,''));
   const twoMonthWidth=Number.parseFloat(await twoMonthRow.locator('.history-budget-fill').evaluate(el=>el.style.width));
   assert.ok(Math.abs(twoMonthWidth-Math.min(100,twoMonthSpent/(275.5*2)*100))<.02,
    'Nonadjacent calendar months compare against exactly two monthly budgets');
   await page.locator('.planner-nav-primary [data-view="activity"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   await chooseAllMonths(page);
   await page.reload({waitUntil:'load'});
   await page.locator('.planner-nav-primary [data-view="history"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   await page.locator('.planner-nav-primary [data-view="history"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   assert.equal(await page.locator('[data-history-budget-display="'+categoryName+'"]')
    .getAttribute('data-budget-monthly'),'275.50',
    'A monthly target remains visible after reload');
   assert.deepEqual(await selectedMonths(page),['2026-10'],
    'Reload resets the view to the current calendar month');
   const categoryAmount=async name=>Number((await page.locator(
    '[data-history-category-row="'+name+'"] .history-category-actual').innerText())
    .replace(/[^0-9.-]/g,''));
   const utilitiesBefore=await categoryAmount('Utility'),
    subscriptionsBefore=await categoryAmount('Subscriptions');

   // A category edit teaches a merchant lesson, which Settings can forget
    // without reverting the transaction's individual saved correction.
    await page.locator('.planner-nav-primary [data-view="activity"]').click();
    await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
    const lessonRow=page.locator('.history-entry').filter({hasText:'Xfinity Internet'}).first();
    assert.equal(await lessonRow.count(),1,'Fictional merchant exists for category learning');
    await lessonRow.locator('[data-history-category]').selectOption('Subscriptions');
    await page.waitForFunction(()=>Object.keys(JSON.parse(localStorage.getItem(
     'household-planner-sample-settings-v1')||'{}').learning?.categoryRules||{}).length>0);
    const categoryLesson=await page.evaluate(()=>JSON.parse(localStorage.getItem(
     'household-planner-sample-settings-v1')||'{}'));
    assert.ok(Object.values(categoryLesson.learning.categoryRules).some(rule=>
     rule.merchant==='Xfinity Internet'&&rule.category==='Subscriptions'),
     'A category correction stores its merchant lesson');
    await page.locator('.planner-nav-primary [data-view="history"]').click();
    await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
    assert.equal(Math.round(await categoryAmount('Subscriptions')*100),
     Math.round(subscriptionsBefore*100)+7999,
     'A saved posted purchase immediately moves into the selected budget category');
    assert.equal(Math.round(await categoryAmount('Utility')*100),
     Math.round(utilitiesBefore*100)-7999,
     'The old budget category no longer counts that same purchase');
    await page.locator('.planner-nav-primary [data-view="activity"]').click();
    await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
    await page.locator('#planner-menu > summary').click();
    await page.locator('#planner-menu [data-view="settings"]').click();
    await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
    const settingsTitleSize=await page.locator('.settings-page .page-heading h2')
     .evaluate(el=>getComputedStyle(el).fontSize);
    assert.equal(settingsTitleSize,mobile?'18px':'20px',
     'Settings uses the shared page-heading type scale');
    const learnedRules=page.locator('[data-settings-learned-rules]');
    assert.equal(await learnedRules.count(),1,'Learned categories is a collapsible section');
    assert.equal(await learnedRules.evaluate(el=>el.open),false,
     'Learned categories is collapsed by default on both desktop and iPhone');
    assert.equal(await learnedRules.locator('[data-forget-category-rule]').count(),1,
     'Collapsing rules retains the existing Forget control');
    assert.equal(await learnedRules.locator('[data-forget-category-rule]').isVisible(),false,
     'Forget control is not displayed while the section is collapsed');
    await learnedRules.locator('summary').click();
    assert.equal(await learnedRules.evaluate(el=>el.open),true,
     'Clicking the heading expands existing merchant rules');
    assert.equal(await learnedRules.locator('[data-forget-category-rule]').isVisible(),true);
    await learnedRules.locator('summary').click();
    assert.equal(await learnedRules.evaluate(el=>el.open),false,
     'Clicking the heading again collapses rules without deleting them');
    await learnedRules.locator('summary').click();
    await learnedRules.locator('[data-forget-category-rule]').click();
    await page.waitForFunction(()=>Object.keys(JSON.parse(localStorage.getItem(
     'household-planner-sample-settings-v1')||'{}').learning?.categoryRules||{}).length===0);
    const afterForget=await page.evaluate(()=>JSON.parse(localStorage.getItem(
     'household-planner-sample-settings-v1')||'{}'));
    assert.ok(Object.values(afterForget.categoryOverrides||{}).includes('Subscriptions'),
     'Forgetting a merchant rule leaves the individual correction intact');
    await page.locator('.planner-nav-primary [data-view="history"]').click();
    await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   assert.equal(await page.locator('[data-history-view="categories"][aria-pressed="true"]').count(),1,
    'Reopening Bank History from Settings also defaults to Budget');
   await page.locator('.planner-nav-primary [data-view="activity"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});

    // Actual bank records are inspectable through the shared panel, never editable.
   const bankRow=page.locator('.history-row-open').first();
   if(await bankRow.count()){
    await bankRow.click();
    assert.equal(await page.locator('[data-transaction-overlay]').count(),1,
     'Bank History opens the universal detail surface');
    assert.equal(await page.locator('.transaction-detail [data-close-transaction-detail]').count(),1);
    await page.locator('.transaction-detail-close').click();
   }

   await page.locator('.planner-nav-primary [data-view="schedules"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   await page.locator('[data-bills-tab="upcoming"]').click();
   assert.equal(await page.locator('[data-bills-tab]').count(),3,
    'Bills uses the shared Spending segmented navigation');
   assert.equal(await page.locator('[data-bills-pane="upcoming"]').isVisible(),true);
   assert.equal(await page.locator('[data-bills-pane="repeating"]').isVisible(),false);
   const upcomingBillsMonth=page.locator('[data-bills-pane="upcoming"] [data-bills-month]'),
    repeatingBillsMonth=page.locator('[data-bills-pane="repeating"] [data-bills-month]');
   assert.equal(await upcomingBillsMonth.count(),1);
   assert.equal(await repeatingBillsMonth.count(),1);
   const upcomingStyle=await page.evaluate(()=>{
    const month=document.querySelector('[data-bills-pane="upcoming"] [data-bills-month]'),
     account=document.querySelector('[data-bills-pane="upcoming"] [name="transactionFilter"]'),
     nav=document.querySelector('.schedule-page .ledger-section-tabs .history-subtab'),
     type=node=>{
      const s=getComputedStyle(node);
      return {size:s.fontSize,weight:s.fontWeight,family:s.fontFamily,
       radius:s.borderRadius,bg:s.backgroundColor,border:s.borderColor};
     };
    return {month:type(month),account:type(account),navSize:getComputedStyle(nav).fontSize};
   });
   assert.deepEqual(upcomingStyle.month,upcomingStyle.account,
    'Bills Upcoming Months/Account must share typography and surface styles');
   assert.equal(upcomingStyle.month.size,mobile?'13px':'14px',
    'Bills Upcoming prominent filters match Spending font size');
   assert.equal(upcomingStyle.navSize,mobile?'12px':'13px',
    'Bills subtab typography matches Spending');
   assert.equal(await upcomingBillsMonth.inputValue(),'',
    'Upcoming defaults to next 30 days and Repeating opens all expenses');
   assert.equal(await upcomingBillsMonth.locator('option').first().innerText(),'Next 30 days');
   const offeredBillMonths=await upcomingBillsMonth.locator('option').evaluateAll(nodes=>
    nodes.map(node=>node.value));
   assert.deepEqual(offeredBillMonths.slice(0,4),['','2026-10','2026-11','2026-12']);
   assert.ok(offeredBillMonths.includes('2026-09')&&offeredBillMonths.includes('2026-07')&&
    offeredBillMonths.includes('2027-10'),
    'Bills offers historical bank months as well as the current and upcoming year');
   await upcomingBillsMonth.selectOption('2026-11');
   const billTotalText=await page.locator('[data-bills-upcoming-sum]').innerText();
   const expectedUpcoming=await page.locator('.bills-upcoming-row[data-bills-kind="cash"]>strong')
    .evaluateAll(nodes=>nodes.reduce((sum,node)=>
     sum+Number(node.textContent.replace(/[^0-9.-]/g,'')),0));
   assert.equal(Number(billTotalText.replace(/[^0-9.-]/g,'')),Math.round(expectedUpcoming*100)/100,
    'Upcoming checking total sums only cash withdrawals and linked card repayments');
   const cardChargeTotal=await page.locator('.bills-upcoming-row[data-bills-kind="card-charge"]>strong')
    .evaluateAll(nodes=>nodes.reduce((sum,node)=>
     sum+Number(node.textContent.replace(/[^0-9.-]/g,'')),0));
   assert.equal(Number((await page.locator('[data-bills-upcoming-card-sum]').innerText())
    .replace(/[^0-9.-]/g,'')),Math.round(cardChargeTotal*100)/100,
    'Card purchase total is presented separately rather than withdrawing checking funds');
   assert.equal(await page.locator('[data-bills-more]').count(),0,
    'Choosing a calendar month replaces the old 30/90 day range toggle');
   assert.ok(await page.locator('.bills-upcoming-row').evaluateAll(rows=>
    rows.every(el=>/Nov /.test(el.querySelector('.bills-upcoming-date')?.textContent||''))),
    'Upcoming shows only dated payments in the selected calendar month');
   await page.locator('[data-bills-tab="repeating"]').click();
   assert.equal(await repeatingBillsMonth.inputValue(),'2026-11',
    'Selected month is retained when switching to Repeating');
   const repeatingTypography=await page.locator('.schedule-page .schedule-toolbar.ledger-toolbar')
    .evaluate(toolbar=>[...toolbar.querySelectorAll('select,input:not([type="checkbox"])')]
     .filter(el=>!el.hidden).map(el=>getComputedStyle(el).fontSize));
   assert.ok(repeatingTypography.length>=4&&
    repeatingTypography.every(size=>size===(mobile?'11px':'12px')),
    'Dense Repeating toolbar fields share a deliberate compact type scale: '+
     JSON.stringify(repeatingTypography));
   assert.ok((await page.locator('[data-bills-repeating-total]').innerText()).startsWith('Total shown: '),
    'Repeating shows a live total beside the filtered list count');
   assert.equal(await page.locator('.schedule-toolbar').evaluate(el=>
    el.firstElementChild?.matches('.bills-month-field')),true,
    'Month selection is first in Repeating controls');
   await repeatingBillsMonth.selectOption('2026-12');
   await page.locator('[data-bills-tab="upcoming"]').click();
   assert.equal(await upcomingBillsMonth.inputValue(),'2026-12',
    'Choosing month in Repeating also controls Upcoming');
   await upcomingBillsMonth.selectOption('');
   assert.equal(await page.locator('[data-bills-more]').count(),1,
    'Unfiltered Upcoming retains the original 30/90-day toggle');
   for(const width of (mobile?[320,390]:[768,1280])){
    await page.setViewportSize({width,height:mobile?844:900});
    const grid=await page.locator('.schedule-page .ledger-section-tabs .history-subtab')
     .evaluateAll(items=>items.map(x=>x.getBoundingClientRect().toJSON()));
    const filter=await upcomingBillsMonth.evaluate(el=>{
     const container=el.closest('.bills-upcoming-filters').getBoundingClientRect(),
      select=el.getBoundingClientRect(),
      account=el.closest('.bills-upcoming-filters').querySelector('[name="transactionFilter"]'),
      other=account.getBoundingClientRect(),
      style=getComputedStyle(el),otherStyle=getComputedStyle(account);
     return {left:select.left,right:select.right,top:select.top,bottom:select.bottom,
      containerLeft:container.left,containerRight:container.right,
      accountLeft:other.left,accountTop:other.top,accountHeight:other.height,
      monthRadius:style.borderRadius,accountRadius:otherStyle.borderRadius,
      monthBackground:style.backgroundColor,accountBackground:otherStyle.backgroundColor};
    });
    assert.ok(grid.length===3&&Math.abs(grid[0].width-grid[1].width)<=2&&
    Math.abs(grid[1].width-grid[2].width)<=2&&
     Math.abs(grid[0].top-grid[1].top)<=2&&
     filter.right<=filter.containerRight+2&&filter.left>=filter.containerLeft-2&&
     Math.abs(filter.top-filter.accountTop)<=2&&
     filter.accountHeight>=43&&Math.abs(filter.bottom-filter.top-filter.accountHeight)<=1&&
     filter.right<=filter.accountLeft+1&&
     filter.monthRadius===filter.accountRadius&&
     filter.monthBackground===filter.accountBackground&&
     await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+3),
     'Bills month selector and tabs fit without clipping at '+width+'px: '+
      JSON.stringify(filter));
   }
   await page.setViewportSize({width:mobile?390:1280,height:mobile?844:900});
   await page.locator('[data-bills-tab="repeating"]').click();
   const positions=await page.locator('.schedule-toolbar.ledger-toolbar').evaluate(el=>
    [...el.children].map(n=>{
     const r=n.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom};
    }));
   assert.equal(new Set(positions.map(p=>Math.round(p.top))).size,mobile?2:1,
    'Repeating toolbar aligns in one desktop row or two narrow-screen rows');
   assert.ok(positions.every(p=>p.right<=
    Math.max(...positions.map(x=>x.right))+1));
   await page.locator('[data-bills-tab="statements"]').click();
   assert.equal(await page.locator('[data-bills-pane="statements"]').isVisible(),true,
    'Statements is a dedicated third Bills subtab');
   await page.locator('[data-bills-tab="repeating"]').click();
   assert.equal(await page.locator('[data-bills-pane="upcoming"]').isVisible(),false);
   assert.equal(await page.locator('[data-bills-pane="repeating"]').isVisible(),true);
   if(await page.locator('.schedule-row-main.ledger-transaction-row').count()){
    const dimensions=await page.locator('.schedule-row-main.ledger-transaction-row').first()
     .evaluate(row=>{
      const identity=row.querySelector('.ledger-transaction-identity').getBoundingClientRect(),
       amount=row.querySelector('.ledger-transaction-amount').getBoundingClientRect(),
       action=row.querySelector('.ledger-transaction-action').getBoundingClientRect();
      return {identity:identity.left,amount:amount.left,action:action.left,
       width:row.getBoundingClientRect().width,overflow:document.documentElement.scrollWidth-innerWidth};
     });
    assert.ok(dimensions.identity<dimensions.amount&&dimensions.amount<dimensions.action&&
     dimensions.width>180&&dimensions.overflow<=3,
     'Repeating uses a date-free three-column catalog layout: '+JSON.stringify(dimensions));
    assert.equal(await page.locator('.schedule-row-main .schedule-row-next').count(),0,
     'Repeating rule rows never show occurrence dates');
   }else assert.equal(await page.locator('.schedule-row-main').count(),0,
    'Empty Bills test fixtures have no saved schedule rows to compare');
   assert.equal(await page.locator('.bills-heading p,.bills-manage-heading p').count(),0,
    'Bills presents dated predicted withdrawals and schedule controls without instructional paragraphs');
   assert.equal(await page.locator('.bills-heading h2').innerText(),'All expected activity');
   assert.equal(await page.locator('.bills-manage-heading h2').innerText(),'Recurring bills',
    'Bills names the recurring section without repeating an action');
   await page.locator('[data-bills-tab="upcoming"]').click();
   const billHeader=await page.locator('.bills-heading').evaluate(el=>{
    const heading=el.querySelector('h2').getBoundingClientRect(),
     count=el.querySelector('.bills-upcoming-total').getBoundingClientRect();
    return {headingRight:heading.right,countLeft:count.left,
     value:el.querySelector('.bills-upcoming-total').textContent.trim()};
   });
   assert.ok(billHeader.headingRight<=billHeader.countLeft+2&&/^\d+$/.test(billHeader.value),
    'Upcoming Bills count is small, numeric and aligned with the header');
   await page.locator('[data-bills-tab="repeating"]').click();
   const newRepeat=page.locator('[data-schedule-new]').first();
   await newRepeat.click();
   assert.equal(await page.locator('.transaction-detail [data-schedule-new-form]').count(),1,
    'Create repeating payment in the shared editor');
   // Check actual forms and controls, not just the page scroll width: a
   // fixed-position editor can overrun the device without widening the page.
   const assertPhoneEditorFits=async context=>{
    for(const width of [320,390]){
     await page.setViewportSize({width,height:600});
     const geometry=await page.evaluate(()=>{
      const outer=document.querySelector('.transaction-overlay'),
       dialog=document.querySelector('.transaction-detail'),
       body=dialog?.querySelector('.transaction-detail-body'),
       close=dialog?.querySelector('.transaction-detail-close');
      const dr=dialog?.getBoundingClientRect(),
       br=body?.getBoundingClientRect(),cr=close?.getBoundingClientRect(),
       vr={width:innerWidth,height:innerHeight},outside=[];
      for(const node of dialog?.querySelectorAll('input,select,textarea,button')||[]){
       if(node.getClientRects().length===0)continue;
       const rect=node.getBoundingClientRect();
       if(rect.left<br.left-2||rect.right>br.right+2)
        outside.push({tag:node.tagName,name:node.name||node.textContent.trim().slice(0,25),
         left:rect.left,right:rect.right,bodyLeft:br.left,bodyRight:br.right});
      }
      // The header close button is intentionally outside the scrollable body.
      return {viewport:vr,outerWidth:outer?.getBoundingClientRect().width,
       dialogLeft:dr?.left,dialogRight:dr?.right,dialogTop:dr?.top,dialogBottom:dr?.bottom,
       bodyWidth:body?.clientWidth,bodyScrollWidth:body?.scrollWidth,
       closeRight:cr?.right,closeTop:cr?.top,closeBottom:cr?.bottom,
       inputWidths:outside,docScrollWidth:document.documentElement.scrollWidth};
     });
     assert.ok(geometry.dialogLeft>=-1&&geometry.dialogRight<=width+1&&
       geometry.outerWidth<=width+1&&geometry.inputWidths.length===0&&
       geometry.bodyScrollWidth<=geometry.bodyWidth+2&&
       geometry.docScrollWidth<=width+2&&geometry.dialogTop>=-1&&
       geometry.dialogBottom<=600+1&&geometry.closeRight<=width+1&&
       geometry.closeTop>=0&&geometry.closeBottom<=600+1,
       context+' dialog and controls must fit iPhone '+width+'x600: '+JSON.stringify(geometry));
    }
    await page.setViewportSize({width:mobile?390:1280,height:mobile?844:900});
   };
   await assertPhoneEditorFits('Add repeating');
   await page.locator('.transaction-detail-close').click();
   const editRepeat=page.locator('[data-schedule-edit]').first();
   if(await editRepeat.count()){
    await editRepeat.click();
    assert.equal(await page.locator('.transaction-detail [data-schedule-edit-form]').count(),1,
     'Edit saved schedule without a second inline form');
    await assertPhoneEditorFits('Edit repeating');
    await page.locator('.transaction-detail-close').click();
   }

   await page.locator('.planner-nav-primary [data-view="activity"]').click();
   await page.locator('.planner-nav-primary [data-view="schedules"]').click();
    await page.locator('[data-bills-tab="upcoming"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   assert.equal(await page.locator('[data-upcoming-filter]').count(),0);
   if(await page.locator('.bills-upcoming-row').count()){
    await page.locator('.bills-upcoming-row').first().click();
    assert.equal(await page.locator('[data-transaction-overlay]').count(),1,
     'Upcoming rows open the canonical transaction detail');
    await page.locator('.transaction-detail-close').click();
   }
   await page.locator('.planner-nav-primary [data-view="summary"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   const next=page.locator('[data-calendar-day="2026-10-20"]');
   if(await next.count()){
    await next.click();
    if(await page.locator('.calendar-day-detail .ledger-transaction-row').count())
     await verifyTransactionAnatomy(page,'.calendar-day-detail .ledger-transaction-row','Calendar');
    await page.locator('[data-calendar-add]').first().click();
    assert.equal(await page.locator('.transaction-detail [data-calendar-quick-form="add"]').count(),1,
     'Calendar uses the shared creation panel');
    await assertPhoneEditorFits('Calendar add payment');
    const create=page.locator('.transaction-detail [data-calendar-quick-form="add"]');
    await create.locator('[name=merchant]').fill('Fictional interface test expense');
    await create.locator('[name=amount]').fill('15.50');
    await create.locator('[name=frequency]').selectOption('once');
    await create.locator('button[type=submit]').click();
    await page.locator('[data-transaction-overlay]').waitFor({state:'detached'});
    const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem(
     'household-planner-sample-settings-v1')||'{}'));
    assert.ok(Object.keys(saved.futureTransactionAdds||{}).length>0,
     'A planned payment persists only in fictional forecast preferences');
    const saveFeedback=page.locator('.topbar #planner-save-feedback');
    await saveFeedback.waitFor({state:'visible'});
    assert.equal(await saveFeedback.locator('span').innerText(),'Saved');
    const undo=saveFeedback.locator('[data-undo-forecast]');
    assert.equal(await undo.count(),1,'Saved forecast has one header Undo action');
    assert.equal(await undo.innerText(),'Undo','Undo uses the compact header label');
    assert.equal(await undo.getAttribute('aria-label'),'Undo last change');
    for(const width of (mobile?[320,390]:[768,1280])){
     await page.setViewportSize({width,height:mobile?844:900});
     const geometry=await page.evaluate(()=>{
      const rect=selector=>document.querySelector(selector).getBoundingClientRect();
      const title=rect('.topbar h1'),review=rect('.topbar .attention-link'),
       feedback=rect('.topbar #planner-save-feedback'),
       undo=rect('.topbar [data-undo-forecast]'),
       menu=rect('.topbar .planner-menu>summary');
      return {titleRight:title.right,reviewLeft:review.left,reviewRight:review.right,
       feedbackLeft:feedback.left,feedbackRight:feedback.right,undoLeft:undo.left,
       undoRight:undo.right,menuLeft:menu.left,overflow:document.documentElement.scrollWidth-innerWidth};
     });
     assert.ok(geometry.titleRight<=geometry.reviewLeft+2&&
      geometry.reviewRight<=geometry.feedbackLeft+2&&
      geometry.undoLeft>=geometry.feedbackLeft-1&&
      geometry.feedbackRight<=geometry.menuLeft+2&&geometry.undoRight<=geometry.menuLeft+2&&
      geometry.overflow<=3,
      'Save/Undo stays beside Review without clipping at '+width+': '+JSON.stringify(geometry));
    }
    await page.setViewportSize({width:mobile?390:1280,height:mobile?844:900});
   }

   await page.locator('.attention-link[data-view="reviews"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   assert.equal(await page.locator('.review-intro h2').innerText(),'Things to check');
   const activeLegacyCounter=page.locator('[data-legacy-estimate-count]');
   if(await activeLegacyCounter.count()){
    const listedCount=await page.locator('.legacy-estimate-list > .review-candidate').count();
    assert.equal(Number(await activeLegacyCounter.getAttribute('data-legacy-estimate-count')),
     listedCount,'Earlier estimate count excludes ignored items in collapsed archive');
    assert.match(await activeLegacyCounter.innerText(),/TO REVIEW/,
     'Ignored legacy estimates are not labeled as new tasks');
    const archive=page.locator('.ignored-legacy-estimates');
    if(await archive.count()){
     const archivedCount=await archive.locator('.review-candidate').count();
     assert.equal(await archive.locator('summary').innerText(),
      'Ignored earlier estimates ('+archivedCount+')',
      'Archived estimates remain accessible and have a separate accurate count');
     assert.equal(await archive.locator('details').count(),0);
    }
   }
   const countAudit=page.locator('[data-review-count-breakdown]');
   assert.equal(await countAudit.count(),1,
    'Review explicitly exposes what contributes to the unresolved badge');
   const countParts=await countAudit.evaluate(node=>{
    const parse=key=>Number(node.querySelector('[data-review-count-'+key+']')
     .textContent.match(/\d+/)?.[0]||0);
    return {categories:parse('categories'),earlier:parse('earlier'),
     suggestions:parse('suggestions'),payments:parse('payments'),
     ignored:parse('ignored')};
   });
   const unresolvedFromHeader=Number((await page.locator('.review-queue-controls>strong').innerText())
    .match(/\d+/)?.[0]||0);
   assert.equal(countParts.categories+countParts.earlier+countParts.suggestions+
    countParts.payments,unresolvedFromHeader,
    'The visible component counts equal the unresolved task count exactly');
   assert.equal(Number(await page.locator('.topbar [data-review-tab-count]').innerText().catch(()=>0)),
    unresolvedFromHeader,'The top badge matches the explained unresolved count');
   assert.equal(countParts.ignored,await page.locator(
    '.ignored-legacy-estimates [data-legacy-estimate],'+
    '.ignored-repeating [data-recommended-repeat],'+
    '.overdue-ignored [data-ignored-overdue-item]').count(),
    'Every archived ignored/excluded item is visible but not counted');
   const reviewTitleSize=await page.locator('.reviews-page .review-intro h2')
    .evaluate(el=>getComputedStyle(el).fontSize);
   assert.equal(reviewTitleSize,mobile?'18px':'20px',
    'Review page title matches Settings heading hierarchy');
   assert.equal(await page.locator('[data-review-tab]').count(),0,
    'Review has one risk-ranked queue, not a four-tab navigation');
   const reviewSections=['payments','earlier','suggestions','categories'];
   assert.deepEqual(await page.locator('[data-review-pane]').evaluateAll(items=>
    items.map(x=>x.dataset.reviewPane)),reviewSections,
    'Forecast-impacting tasks precede ordinary categorization');
   assert.equal(await page.locator('[data-review-focus]').inputValue(),'all');
   for(const section of reviewSections)
    assert.equal(await page.locator('[data-review-pane="'+section+'"]').isVisible(),true,
     'All task groups are visible in the default queue');
   for(const width of (mobile?[320,390]:[768,1280])){
    await page.setViewportSize({width,height:mobile?844:900});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+3),true,
     'Review queue fits without horizontal overflow at '+width+'px');
   }
   await page.setViewportSize({width:mobile?390:1280,height:mobile?844:900});
   const beforeFocus=await page.evaluate(()=>({
    generation:window.HouseholdPreparedViewGeneration(),
    builds:window.HouseholdPlannerWorkStats().forecastBuilds
   }));
   await page.locator('[data-review-focus]').selectOption('payments');
   assert.equal(await page.locator('[data-review-pane="payments"]').isVisible(),true);
   for(const section of reviewSections.filter(x=>x!=='payments'))
    assert.equal(await page.locator('[data-review-pane="'+section+'"]').isVisible(),false);
   assert.deepEqual(await page.evaluate(()=>({
    generation:window.HouseholdPreparedViewGeneration(),
    builds:window.HouseholdPlannerWorkStats().forecastBuilds
   })),beforeFocus,'Review filters reuse prepared forecast and DOM');
   await page.locator('[data-review-focus]').selectOption('all');
   await page.locator('[data-review-focus]').selectOption('categories');
   assert.equal(await page.locator('.reviews-page .review-priority,.review-intro p,'+
    '.category-review-panel > .lead').count(),0,
    'Review relies on section labels and actionable status rather than repeated instructional prose');
   assert.equal(await page.locator('[data-category-review]').count(),1,
    'Missing or uncertain transaction and bill categories have a persistent review section');
   assert.equal(await page.locator('.review-intro-icon').count(),0,
    'Review has one clear heading without a second alert symbol');
   const reviewBadges=await page.locator('.reviews-page .section-title .status-tag').allTextContents();
   assert.ok(reviewBadges.every(text=>/^\d+$/.test(text.trim())),
    'Section labels and counts replace repeated TO REVIEW words');
   const reviewTitleLayout=await page.evaluate(()=>{
    const title=document.querySelector('.review-intro h2').getBoundingClientRect(),
     sort=document.querySelector('.review-intro [data-review-sort]').getBoundingClientRect();
    return {titleRight:title.right,sortLeft:sort.left,
     titleTop:title.top,sortTop:sort.top,scroll:document.documentElement.scrollWidth,viewport:innerWidth};
   });
   assert.ok(reviewTitleLayout.scroll<=reviewTitleLayout.viewport+3&&
    (reviewTitleLayout.titleRight<=reviewTitleLayout.sortLeft+2||
     reviewTitleLayout.sortTop>reviewTitleLayout.titleTop),
    'Review header keeps its title and sort from overlapping: '+JSON.stringify(reviewTitleLayout));
   assert.equal(await page.locator('.reviews-page .review-sort-label .visually-hidden').count(),1,
    'Review sorter selected value needs no second visible caption');
   // Category choice must share the amount's vertical center on full-width
   // rows; on phones it stays beneath the transaction without clipping.
   const categoryPickers=page.locator('[data-category-review-form] > label.minimal-control-label');
   if(await categoryPickers.count()){
    for(const width of (mobile?[320,390]:[768,1280])){
     await page.setViewportSize({width,height:mobile?844:900});
     const layout=await page.locator('[data-category-review-form]').first().evaluate(row=>{
      const box=el=>el.getBoundingClientRect();
      const action=box(row.querySelector('.category-review-open')),
       amount=box(row.querySelector('.ledger-transaction-amount')),
       picker=box(row.querySelector('select[name="category"]')),
       container=box(row);
      return {amountMid:(amount.top+amount.bottom)/2,
       pickerMid:(picker.top+picker.bottom)/2,
       actionBottom:action.bottom,pickerTop:picker.top,
       pickerLeft:picker.left,pickerRight:picker.right,
       rowLeft:container.left,rowRight:container.right,
       overflow:document.documentElement.scrollWidth-innerWidth};
     });
     if(width>650)assert.ok(Math.abs(layout.amountMid-layout.pickerMid)<=3,
      'Category picker centers beside dollar amount at '+width+'px: '+JSON.stringify(layout));
     else assert.ok(layout.pickerTop>=layout.actionBottom-2,
      'Category picker stacks below transaction on phone at '+width+'px: '+JSON.stringify(layout));
     assert.ok(layout.pickerLeft>=layout.rowLeft-2&&
      layout.pickerRight<=layout.rowRight+2&&layout.overflow<=3,
      'Category control fits without clipping at '+width+'px: '+JSON.stringify(layout));
    }
    await page.setViewportSize({width:mobile?390:1280,height:mobile?844:900});
    assert.ok(await categoryPickers.evaluateAll(labels=>labels.every(label=>{
     const caption=label.querySelector('.visually-hidden'),
      picker=label.querySelector('select[name="category"]');
     return caption&&caption.getBoundingClientRect().width<=1&&
      picker?.getAttribute('aria-label')?.startsWith('Category for ')&&
      picker?.options[0]?.textContent==='Choose a category';
    })), 'Review rows display only the category choice but retain accessible names');
    assert.ok(await page.locator('[data-category-review-form] .ledger-transaction-identity small')
     .evaluateAll(notes=>notes.every(note=>!/Missing category|Unassigned category/i.test(note.textContent))),
     'Review category context must not repeat in every transaction subtitle');
   }
   // Category dismissal is durable, distinct from Skip for now, and subtracts
   // exactly one task while leaving the underlying bank transaction intact.
   const dismissable=page.locator('[data-category-review-form] [data-review-dismiss-category]').first();
   if(await dismissable.count()){
    const key=await dismissable.getAttribute('data-review-dismiss-category'),
     before=Number((await page.locator('.review-queue-controls>strong').innerText()).match(/\d+/)[0]),
     archivedBefore=await page.locator('[data-ignored-category-item]').count();
    await dismissable.click();
    assert.equal(Number((await page.locator('.review-queue-controls>strong').innerText()).match(/\d+/)[0]),
     before-1,'Dismiss one category review and reduce the top unresolved count by one');
    assert.equal(await page.locator('[data-ignored-category-item]').count(),archivedBefore+1,
     'Dismissed category review is archived but not counted');
    const archived=page.locator('.ignored-category-reviews');
    await archived.locator('summary').click();
    await archived.locator('[data-review-restore-category]').first().click();
    assert.equal(Number((await page.locator('.review-queue-controls>strong').innerText()).match(/\d+/)[0]),
     before,'Undo dismissal restores one task and its count');
    assert.equal(await page.locator('[data-ignored-category-item]').count(),archivedBefore);
   }
   // One-tap category review reuses the existing saved overlay, and undo
   // restores the previous classification without changing bank transactions.
   const quickRow=page.locator('[data-category-review-form][data-category-kind="transaction"]')
    .filter({has:page.locator('[data-review-quick-category]')}).first();
   if(await quickRow.count()){
    const id=await quickRow.getAttribute('data-category-id');
    const beforeBadge=await page.locator('[data-review-tab-count]').innerText();
    await quickRow.locator('[data-review-select-row]').check();
    await quickRow.locator('[data-review-skip]').click();
    assert.equal(await page.locator('[data-review-bulk-count]').innerText(),'0 selected',
     'Deferring a selected row must not silently include it in a later bulk category change');
    assert.equal(await page.locator('[data-category-review-form][data-category-id="'+id+'"]').count(),0,
     'Skip only defers that row in this session');
    assert.equal(await page.locator('[data-review-tab-count]').innerText(),beforeBadge,
     'Skip does not falsely resolve or recategorize a transaction');
    await page.locator('[data-review-show-skipped]').click();
    const returned=page.locator('[data-category-review-form][data-category-id="'+id+'"]');
    assert.equal(await returned.count(),1,'Skipped task is recoverable immediately');
    await returned.locator('[data-review-quick-category]').first().click();
    await page.locator('[data-review-undo]').waitFor({state:'visible',timeout:30000});
    assert.equal(await returned.count(),0,'A quick category choice saves without an additional Apply');
    await page.locator('[data-review-undo]').click();
    await page.locator('[data-category-review-form][data-category-id="'+id+'"]')
     .waitFor({state:'attached',timeout:30000});
    assert.equal(await page.locator('[data-review-undo]').count(),0);
   }
   // Category checks are independent from the existing one-click editor.
   const reviewSelectionRows=page.locator('.reviews-page [data-review-select-row]'),
    reviewSelectionToolbar=page.locator('[data-review-bulk-toolbar]'),
    reviewSelectAll=reviewSelectionToolbar.locator('[data-review-select-all]');
   if(await reviewSelectionRows.count()){
    assert.equal(await reviewSelectionRows.count(),await page.locator('[data-category-review-form]').count(),
     'Every visible category issue, bank transaction or plan, has one checkbox');
    const visibleCount=await reviewSelectionRows.count();
    await reviewSelectAll.click();
    assert.equal(await reviewSelectionRows.evaluateAll(rows=>rows.filter(x=>x.checked).length),visibleCount,
     'Select all shown checks every visible category issue');
    assert.equal((await reviewSelectionToolbar.locator('[data-review-bulk-count]').innerText()).trim(),
     visibleCount+' selected');
    await reviewSelectAll.click();
    assert.equal(await reviewSelectionRows.evaluateAll(rows=>rows.filter(x=>x.checked).length),0,
     'Select all shown toggles off without categorizing or saving anything');
    await reviewSelectionRows.first().check();
    assert.equal(await reviewSelectionToolbar.locator('[data-review-bulk-category]').isEnabled(),true);
    await reviewSelectionToolbar.locator('[data-review-bulk-category]').selectOption('Shopping');
    assert.equal(await reviewSelectionToolbar.locator('[data-review-bulk-apply]').isEnabled(),true,
     'A selected row and a target category enable the batch Apply action');
    await reviewSelectionToolbar.locator('[data-review-bulk-clear]').click();
    assert.equal(await reviewSelectionRows.first().isChecked(),false);
    assert.equal(await reviewSelectionToolbar.locator('[data-review-bulk-apply]').isEnabled(),false);
   }
   // One selector sorts each review group without altering approvals, review
   // counts, bank records, or the three distinct review sections.
   const reviewSort=page.locator('.reviews-page [data-review-sort]');
   assert.equal(await reviewSort.count(),1,'Things to check has one Sort by control');
   assert.deepEqual(await reviewSort.locator('option').evaluateAll(options=>
    options.map(option=>option.value)),
    ['newest','oldest','amount-desc','amount-asc','merchant']);
   assert.equal(await reviewSort.inputValue(),'newest');
   const reviewGroupData=async selector=>page.locator(selector).evaluateAll(rows=>rows.map(row=>({
    id:row.getAttribute('data-category-id')||
     row.getAttribute('data-overdue-item')||row.getAttribute('data-recommended-repeat'),
    date:row.getAttribute('data-review-order-date')||'',
    amount:Math.abs(Number(row.getAttribute('data-review-order-amount'))||0),
    name:row.querySelector('.category-review-info strong,.review-candidate-main strong,.overdue-review-heading strong')?.textContent||''
   })));
   const visibleGroups=[
    '[data-category-review] [data-category-review-form]',
    '[data-overdue-review] [data-overdue-item]',
    '[data-recommended-repeating] [data-recommended-repeat]'
   ];
   const beforeSort=await Promise.all(visibleGroups.map(reviewGroupData));
   const rowIds=groups=>groups.map(rows=>rows.map(row=>row.id).sort());
   const assertDateOrder=(groups,ascending)=>{
    for(const rows of groups){
     const dates=rows.map(r=>r.date).filter(Boolean);
     assert.deepEqual(dates,[...dates].sort((a,b)=>
      ascending?a.localeCompare(b):b.localeCompare(a)),
      'Review dates must follow the selected direction');
    }
   };
   assertDateOrder(beforeSort,false);
   await reviewSort.selectOption('oldest');
   const oldestGroups=await Promise.all(visibleGroups.map(reviewGroupData));
   assertDateOrder(oldestGroups,true);
   assert.deepEqual(rowIds(oldestGroups),rowIds(beforeSort),
    'Sorting must not add, drop or alter review items');
   await page.locator('[data-review-sort]').selectOption('amount-desc');
   const amountGroups=await Promise.all(visibleGroups.map(reviewGroupData));
   for(const rows of amountGroups)assert.deepEqual(rows.map(r=>r.amount),
    [...rows.map(r=>r.amount)].sort((a,b)=>b-a),
    'Amount high-to-low sorts values within each review group');
   await page.locator('[data-review-sort]').selectOption('merchant');
   const alphabeticalGroups=await Promise.all(visibleGroups.map(reviewGroupData));
   for(const rows of alphabeticalGroups)assert.deepEqual(rows.map(r=>r.name.toLowerCase()),
    [...rows.map(r=>r.name.toLowerCase())].sort((a,b)=>a.localeCompare(b)),
    'Merchant name sorting works within each review group');
   await page.locator('[data-review-sort]').selectOption('newest');
   const restoredGroups=await Promise.all(visibleGroups.map(reviewGroupData));
   assert.deepEqual(rowIds(restoredGroups),rowIds(beforeSort),
    'Returning to newest retains the same review records');
   const countAfterSort=await page.locator('.topbar [data-review-tab-count]').innerText().catch(()=>null);
   assert.ok(countAfterSort===null||Number(countAfterSort)>=0,
    'Sort changes do not break the review count action');

   // Clicking a category review transaction opens the exact bank transaction
   // editor used by Transactions; selecting its Category remains independent.
   const bankReviewRows=page.locator('[data-category-review-form] [data-review-bank-id]');
   if(await bankReviewRows.count()){
    const open=bankReviewRows.first(),owner=open.locator('xpath=..'),
     reviewId=await owner.getAttribute('data-category-id'),
     reviewAccount=await open.getAttribute('data-review-bank-account'),
     beforeReviewCount=await page.locator('[data-category-review-form]').count();
    const bankName=await open.locator('strong').innerText(),
     categoryPicker=owner.locator('[name=category]');
    await open.click();
    assert.equal(await page.locator('[data-transaction-overlay]').count(),1,
     'Review opens the same shared transaction detail surface');
    assert.equal(await page.locator('.transaction-detail h2').innerText(),bankName);
    assert.equal(await page.locator('.transaction-detail [data-actual-transaction-category]').count(),1,
     'Shared bank editor exposes the editable transaction category');
    assert.equal(await page.locator('.transaction-detail [data-transaction-note-form]').count(),1,
     'The personal note editor is available when opened from Things to check');
    const noteKey=await page.locator('.transaction-detail [data-transaction-note-form]')
     .getAttribute('data-transaction-note-form');
    assert.equal(noteKey,'bank:'+JSON.stringify([reviewAccount,reviewId]),
     'Review opens the same account-specific bank record, not another account or a prediction');
    await page.locator('.transaction-detail-close').click();
    assert.equal(await page.locator('[data-transaction-overlay]').count(),0);
    assert.equal(await page.locator('[data-category-review-form]').count(),beforeReviewCount,
     'Opening and closing a review item must not silently resolve it');
    assert.equal(await categoryPicker.inputValue(),'',
     'The one-click Category control still works independently of opening details');
   }
   const planReviewRows=page.locator('[data-category-review-form] [data-review-plan-kind]');
   if(await planReviewRows.count()){
    const plan=planReviewRows.first(),kind=await plan.getAttribute('data-review-plan-kind');
    if(kind==='schedule'){
     await plan.click();
     assert.equal(await page.locator('.transaction-detail [data-schedule-edit-form]').count(),1,
      'A recurring bill category review opens the canonical schedule editor');
     await page.locator('.transaction-detail-close').click();
    }
   }

   const categoryForms=page.locator('[data-category-review-form]');
   const categoryFormsBefore=await categoryForms.count();
   if(categoryFormsBefore)
    await verifyTransactionAnatomy(page,'.category-review-open.ledger-transaction-row','Category Review');
   if(categoryFormsBefore){
    const first=categoryForms.first(),categoryId=await first.getAttribute('data-category-id');
    const reviewPicker=first.locator('[name=category]');
    assert.equal(await first.locator('[type=submit]').count(),0,
     'Category Review no longer requires a separate Confirm button');
    assert.equal(await reviewPicker.inputValue(),'',
     'Every review dropdown starts with Choose a category, including low-confidence existing values');
    assert.ok((await reviewPicker.locator('option').allTextContents()).includes('Other'),
     'Other remains a deliberate catch-all option');
    // Simulate one failed private-preference save in fictional Demo mode.
    // Failure must not dismiss the item or prevent choosing the same value again.
    await page.evaluate(()=>{
     const original=Storage.prototype.setItem;
     window.__ledgerReviewOriginalSet=original;
     Storage.prototype.setItem=function(key,value){
      if(key==='household-planner-sample-settings-v1')
       throw new Error('Fictional save rejected');
      return original.call(this,key,value);
     };
    });
    await reviewPicker.selectOption('Other');
    const reviewError=first.locator('[data-category-review-error]');
    await reviewError.waitFor({state:'visible'});
    assert.match(await reviewError.innerText(),/Fictional save rejected/,
     'On a failed save the category review remains visible with an error');
    assert.equal(await reviewPicker.isEnabled(),true);
    assert.equal(await reviewPicker.inputValue(),'',
     'Failure resets the placeholder to allow retrying the same selection');
    await page.evaluate(()=>{
     Storage.prototype.setItem=window.__ledgerReviewOriginalSet;
     delete window.__ledgerReviewOriginalSet;
    });
    await reviewPicker.selectOption('Other');
    await page.locator('[data-category-review-form][data-category-id="'+categoryId+'"]').waitFor({state:'detached'});
    assert.equal(await page.locator('[data-category-review-form]').count(),categoryFormsBefore-1,
     'One category selection auto-saves and clears the corresponding review issue');
    const afterOther=page.locator('[data-category-review-form]');
    if(await afterOther.count()){
     const second=afterOther.first(),id=await second.getAttribute('data-category-id');
     assert.equal(await second.locator('[name=category]').inputValue(),'');
     await second.locator('[name=category]').selectOption('Shopping');
     await page.locator('[data-category-review-form][data-category-id="'+id+'"]').waitFor({state:'detached'});
     assert.equal(await page.locator('[data-category-review-form][data-category-id="'+id+'"]').count(),0,
      'A specific category also saves on selection with no extra tap');
    }
   }

   // Bulk categorization saves two independent exact items with one Apply.
   // No merchant-level learning may silently alter other posted bank records.
   const remainingReviewRows=page.locator('[data-category-review-form]');
   if(await remainingReviewRows.count()>=2){
    const two=await remainingReviewRows.evaluateAll(rows=>rows.slice(0,2).map(row=>({
     id:row.dataset.categoryId,kind:row.dataset.categoryKind
    })));
    const beforeCount=await remainingReviewRows.count();
    await remainingReviewRows.nth(0).locator('[data-review-select-row]').check();
    await remainingReviewRows.nth(1).locator('[data-review-select-row]').check();
    assert.equal(await page.locator('[data-review-bulk-count]').innerText(),'2 selected');
    await page.locator('[data-review-bulk-category]').selectOption('Shopping');
    await page.locator('[data-review-bulk-apply]').click();
    await page.waitForFunction(expected=>document.querySelectorAll('[data-category-review-form]').length===expected,
     beforeCount-2,{timeout:30000});
    assert.equal(await page.locator('[data-review-bulk-count]').count()?
     await page.locator('[data-review-bulk-count]').innerText():'0 selected','0 selected',
     'Successful bulk save clears the selection');
    const preferences=await page.evaluate(()=>JSON.parse(localStorage.getItem(
     'household-planner-sample-settings-v1')||'{}'));
    for(const item of two){
     if(item.kind==='transaction')
      assert.equal(preferences.categoryOverrides?.[item.id],'Shopping',
       'Bulk transaction classification persists as an explicit row override');
     else{
      const group=item.kind==='schedule'?preferences.futureRecurringRules:
       item.kind==='oneoff'?preferences.futureTransactionAdds:preferences.paymentBills;
      // Demo forecast plans live beneath the saved predictions object.
      const plans=group||preferences[item.kind]||[];
      if(plans.length){
       const record=plans.find(row=>String(row.id)===item.id);
       if(record)assert.equal(record.category,'Shopping');
      }
     }
    }
    assert.equal(await remainingReviewRows.count(),beforeCount-2,
     'One Apply clears exactly the selected category issues');
   }

   const suggestion=page.locator(
    '[data-review-pane="earlier"] [data-review-recommendation],'+
    '[data-review-pane="suggestions"] .recommended-repeating [data-review-recommendation]').first();
   if(await suggestion.count()){
    const section=await suggestion.evaluate(node=>node.closest('[data-review-pane]').dataset.reviewPane);
    await page.locator('[data-review-focus]').selectOption(section);
    await suggestion.click();
    assert.equal(await page.locator('.transaction-detail [data-history-recurring-form]').count(),1,
     'Review suggestions open the same shared editor');
    await page.locator('.transaction-detail-close').click();
   }
   // Persisting an Ignore must decrease the *top badge*, survive a reload,
   // and remain reversible. Earlier estimates and new suggestions share the
   // exact same active count, even after the bank samples change.
   await page.locator('[data-review-focus]').selectOption('all');
   const pendingLegacy=page.locator('.legacy-estimate-list [data-ignore-recommendation]');
   const pendingSuggestion=page.locator('.recommended-repeating [data-ignore-recommendation]');
   const ignoreAction=await pendingLegacy.count()?pendingLegacy.first():pendingSuggestion.first();
   if(await ignoreAction.count()){
    const key=await ignoreAction.getAttribute('data-ignore-recommendation'),
     series=await ignoreAction.getAttribute('data-review-legacy'),
     before=Number(await page.locator('.topbar [data-review-tab-count]').innerText());
    assert.ok(before>0,'An active suggestion is represented by the top badge');
    await ignoreAction.click();
    await page.waitForFunction(expected=>
     Number(document.querySelector('.topbar [data-review-tab-count]')?.textContent||0)===expected,
     before-1,{timeout:30000});
    const decision=await page.evaluate(()=>JSON.parse(localStorage.getItem(
     'household-planner-sample-settings-v1')||'{}').repeatingRecommendationDecisions||{});
    assert.equal(decision[series?'legacy-estimate|'+encodeURIComponent(series):key],'ignored',
     'Ignore is stored using the stable stream identity when available');
    await page.reload({waitUntil:'load'});
    await page.locator('.attention-link[data-view="reviews"]').click();
    await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
    assert.equal(Number(await page.locator('.topbar [data-review-tab-count]').innerText()),before-1,
     'Ignored suggestion remains out of the badge across a browser reload');
    const archive=page.locator(series?'.ignored-legacy-estimates':'.ignored-repeating');
    assert.equal(await archive.count(),1,'Ignored suggestions are retained for Undo');
    await archive.locator('summary').click();
    const restoreButton=archive.locator('[data-unignore-recommendation="'+key+'"]').first();
    assert.equal(await restoreButton.count(),1);
    await restoreButton.click();
    await page.waitForFunction(expected=>
     Number(document.querySelector('.topbar [data-review-tab-count]')?.textContent||0)===expected,
     before,{timeout:30000});
   }
   // Deleting an assigned built-in category should not require reassignment.
   // An existing fictional merchant correction is already Subscriptions.
   await page.locator('.planner-nav-primary [data-view="history"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   await page.locator('.planner-nav-primary [data-view="history"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   await page.locator('.history-category-manager>summary').click();
   assert.equal(await page.locator('[data-history-category-delete="Subscriptions"]').count(),1);
   page.once('dialog',dialog=>dialog.accept());
   await page.locator('[data-history-category-delete="Subscriptions"]').click();
   assert.equal(await page.locator('.history-category-manage-status').innerText(),
    'Deleted Subscriptions. Affected items are Unassigned in Things to check.');
   const deletedPrefs=await page.evaluate(()=>JSON.parse(localStorage.getItem(
    'household-planner-sample-settings-v1')||'{}'));
   assert.ok((deletedPrefs.deletedCategories||[]).includes('Subscriptions'),
    'Built-in category deletion survives reload');
   assert.equal(deletedPrefs.categoryOverrides[
    Object.keys(deletedPrefs.categoryOverrides||{}).find(k=>
     deletedPrefs.categoryOverrides[k]==='Uncategorized')]||'','Uncategorized',
    'Historical corrections are reset to Unassigned without bank source edits');
   await page.locator('.attention-link[data-view="reviews"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   assert.ok(await page.locator('[data-category-review-form]').count()>0,
    'Deleted categories push affected transactions back into Things to check');
   await page.locator('.planner-nav-primary [data-view="history"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   await page.locator('.planner-nav-primary [data-view="activity"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   assert.equal(await page.locator('[data-history-category-filter] option[value="Subscriptions"]').count(),0,
    'Deleted categories must not reappear in History filters');

   // Recategorizing a posted purchase must immediately update Budget from the
   // saved overlay without a browser reload. Budget also explains when its
   // current month/account filter hides the changed historical transaction.
   await chooseMonths(page,['2026-09']);
   const spendRow=page.locator('.history-entry')
    .filter({has:page.locator('.history-actual-row[data-history-kind="expense"]')}).first();
   assert.equal(await spendRow.count(),1,'September contains a posted fictional expense');
   const oldCategory=await spendRow.locator('[data-history-category]').inputValue(),
    targetCategory=oldCategory==='Health'?'Dining':'Health',
    movedCents=Math.round(Number(await spendRow.locator('[data-history-sort-amount]')
     .getAttribute('data-history-sort-amount'))*100);
   await page.locator('.planner-nav-primary [data-view="history"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   const oldTargetCents=Math.round(Number((await page.locator(
    '[data-history-category-row="'+targetCategory+'"] .history-category-actual').innerText())
    .replace(/[^0-9.-]/g,''))*100);
   await page.locator('.planner-nav-primary [data-view="activity"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   const rowAgain=page.locator('.history-entry')
    .filter({has:page.locator('.history-actual-row[data-history-kind="expense"]')}).first();
   const chosenId=await rowAgain.getAttribute('data-history-entry');
   await rowAgain.locator('[data-history-category]').selectOption(targetCategory);
   await page.waitForFunction(([id,category])=>{
    const saved=JSON.parse(localStorage.getItem('household-planner-sample-settings-v1')||'{}');
    return saved.categoryOverrides?.[id]===category;
   },[chosenId,targetCategory]);
   await page.locator('.planner-nav-primary [data-view="history"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   assert.equal(Math.round(Number((await page.locator(
    '[data-history-category-row="'+targetCategory+'"] .history-category-actual').innerText())
    .replace(/[^0-9.-]/g,''))*100),oldTargetCents+movedCents,
    'A just-saved correction updates Budget in place, without refresh');
   assert.match(await page.locator('.history-budget-feedback').last().innerText(),
    /Updated .* Budget for September 2026/,
    'Budget explicitly acknowledges a saved category change');
   await chooseMonths(page,['2026-10']);
   assert.match(await page.locator('.history-budget-feedback').last().innerText(),
    /outside the selected Budget months/,
    'A correct category save explains why an older purchase is not in this month');
   await page.locator('[data-show-saved-budget]').click();
   assert.deepEqual(await selectedMonths(page),['2026-09'],
    'Show that month opens the changed category’s transaction month');
   assert.equal(Math.round(Number((await page.locator(
    '[data-history-category-row="'+targetCategory+'"] .history-category-actual').innerText())
    .replace(/[^0-9.-]/g,''))*100),oldTargetCents+movedCents,
    'Budget reflects the saved correction without forcing a bank refresh');


   // Compare with an actual Upcoming Bills item generated from a completely
   // fictional repeating rule. Keep it isolated to this disposable demo test.
   const visualAccount=await page.locator('.history-budget-filters [name="historyAccount"] option')
    .evaluateAll(nodes=>nodes.find(n=>n.value&&n.value!=='all')?.value||'');
   assert.ok(visualAccount,'A fictional account is available for the visual fixture');
   await page.evaluate(accountId=>{
    const key='household-planner-sample-settings-v1';
    const p=JSON.parse(localStorage.getItem(key)||'{}');
    const bank=window.createHouseholdLedgerDemo().transactions.find(x=>
     x.date==='2026-10-02'&&x.merchant==='Mortgage');
    if(!bank)throw Error('Fictional October mortgage source missing');
    const r={id:'fictional-bill-row-layout',kind:'event',
     accountId,originalAccountId:accountId,
     merchant:'Fictional Internet Bill',originalMerchant:'Fictional Internet Bill',
     scheduleLabel:'Fictional Internet Bill',type:'expense',originalType:'expense',
     amount:85,matchAmount:85,frequency:'monthly',sourceFrequency:'monthly',
     anchorDate:'2026-09-23',sourceAnchorDate:'2026-09-23',
     amountBasis:'fixed',category:'Utility',categoryReviewed:true,
     matchNames:['fictional internet bill'],enabled:true};
    const mortgage={...r,id:'fictional-mortgage-posted',
     merchant:'Mortgage',originalMerchant:'Mortgage',scheduleLabel:'Mortgage',
     amount:2650,matchAmount:2650,anchorDate:'2026-07-02',
     sourceAnchorDate:'2026-07-02',category:'Housing',
     matchNames:['mortgage'],exampleIds:[bank.id]};
    const income={...r,id:'fictional-income-excluded',type:'income',
     originalType:'income',merchant:'Fictional Paycheck',
     originalMerchant:'Fictional Paycheck',scheduleLabel:'Fictional Paycheck',amount:4100,
     frequency:'every-4-weeks',sourceFrequency:'every-4-weeks',
     anchorDate:'2026-10-21',sourceAnchorDate:'2026-10-21'};
    const incomePhaseB={...income,id:'fictional-payroll-phase-b',amount:3900,
     anchorDate:'2026-11-04',sourceAnchorDate:'2026-11-04'};
    const refund={...r,id:'fictional-recurring-refund',type:'refund',originalType:'refund',
     merchant:'Fictional Rebate',originalMerchant:'Fictional Rebate',scheduleLabel:'Fictional Rebate',amount:15,
     anchorDate:'2026-10-27',sourceAnchorDate:'2026-10-27'};
    const transferTarget=window.HouseholdBankFeed.getSnapshot('2026-10-20').accounts.find(a=>
     String(a.id)!==String(accountId)&&
     !['credit','credit card'].includes(String(a.accountType||a.type).toLowerCase()));
    if(!transferTarget)throw Error('Fictional linked cash destination missing');
    const transfer={...r,id:'fictional-transfer-excluded',kind:'movement',type:'transfer',
     originalType:'transfer',cashDirection:'out',fromAccountId:accountId,
     toAccountId:transferTarget.id,merchant:'Fictional Transfer',
     originalMerchant:'Fictional Transfer',scheduleLabel:'Fictional Transfer',amount:700};
    const card=window.HouseholdBankFeed.getSnapshot('2026-10-20').accounts.find(a=>
     String(a.accountType||a.type).toLowerCase()==='credit');
    if(!card)throw Error('Fictional card account missing for calendar coverage');
    const recurringCard={...r,id:'fictional-card-purchase-activity',
     accountId:card.id,originalAccountId:card.id,
     merchant:'Fictional Dairy Delivery',originalMerchant:'Fictional Dairy Delivery',
     scheduleLabel:'Fictional Dairy Delivery',frequency:'weekly',sourceFrequency:'weekly',
     anchorDate:'2026-10-23',sourceAnchorDate:'2026-10-23',
     amount:18,matchAmount:18,category:'Groceries',
     matchNames:['fictional dairy delivery']};
    p.futureRecurringRules=[r,mortgage,income,incomePhaseB,refund,transfer,recurringCard];
    p.recurringForecastMode='approved-only';
    localStorage.setItem(key,JSON.stringify(p));
   },visualAccount);
   await page.reload();
   await page.locator('.planner-nav-primary [data-view="schedules"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   const upcoming=page.locator('.bills-upcoming-row')
    .filter({hasText:'Fictional Internet Bill'}).first();
   const repeating=page.locator('[data-schedule-card="fictional-bill-row-layout"]');
   const repeatingSum=page.locator('[data-bills-repeating-total]');
   assert.equal(await upcoming.count(),1,
    'Fixture appears in Upcoming Bills as a canonical forecast');
   assert.equal(await repeating.count(),1,
    'Fixture appears in Repeating Payments');
   const monthPicker=page.locator('[data-bills-pane="upcoming"] [data-bills-month]');
   assert.equal(await monthPicker.inputValue(),'');
   assert.equal(await page.locator('[data-schedule-visible-count]').innerText(),
    'Showing 7 of 7 recurring rules',
    'Repeating includes expenses, income and transfers without duplicating them');
   assert.equal(await page.locator('.bills-upcoming-row[data-bills-source="actual"]').count(),0,
    'Upcoming shows forecasted cash bills, not already posted bank rows');
   assert.ok(await page.locator('.bills-upcoming-row[data-bills-kind="deposit"]').filter({hasText:'Fictional Paycheck'}).count()>0,
     'Upcoming includes deposits, not a second hidden list');
   assert.ok(await page.locator('.bills-upcoming-row[data-bills-kind="transfer"]').filter({hasText:'Fictional Transfer'}).count()>0,
     'Upcoming includes transfers only once');
   assert.ok(await page.locator('.bills-upcoming-row[data-bills-kind="card-charge"]')
    .filter({hasText:'Fictional Dairy Delivery'}).count()>0,
    'Confirmed repeating purchases on a card appear in Upcoming Bills');
   await page.locator('[data-bills-tab="repeating"]').click();
   await page.locator('[data-bills-pane="repeating"] [data-bills-month]').selectOption('2026-09');
   assert.equal(await repeating.count(),1,
    'Historical month can still show the prior expected recurring Internet bill');
   assert.match(await repeating.innerText(),/Skipped occurrence/,'Historical rule distinguishes the skipped installment');
   assert.equal(await repeating.getAttribute('data-schedule-listed-cents'),'0','Skipped installment contributes no dollars to the recurring month total');
   assert.equal(await repeating.locator('.schedule-row-next').count(),0,
    'Historical month does not turn a repeating rule into a dated transaction row');
   await page.locator('[data-bills-pane="repeating"] [data-bills-month]').selectOption('');
   assert.equal(await repeating.count(),1);
   await page.locator('[data-bills-tab="upcoming"]').click();
   await page.locator('[data-bills-pane="upcoming"] [data-bills-month]').selectOption('2026-11');
   assert.equal(await page.locator('[data-bills-more]').count(),0);
   assert.equal(await upcoming.count(),1,
    'November Upcoming contains the saved recurring bill from its real November occurrence');
   assert.match(await upcoming.locator('.bills-upcoming-date').innerText(),/Nov 23/);
   await page.locator('[data-bills-tab="repeating"]').click();
   assert.equal(await page.locator('[data-bills-pane="repeating"] [data-bills-month]').inputValue(),'2026-11');
   assert.equal(await repeating.count(),1);
   assert.equal(await page.locator('[data-schedule-card="fictional-income-excluded"]').count(),1,
    'Recurring includes income');
   assert.equal(await page.locator('[data-schedule-card="fictional-transfer-excluded"]').count(),1,
    'Recurring includes transfers');
   assert.equal(await repeating.locator('.schedule-row-next').count(),0,
    'Repeating remains an undated rule list even with a month filter');
   await page.locator('[data-schedule-search]').fill('Fictional Internet Bill');
   assert.equal(await repeatingSum.innerText(),'Total shown: Out $85.00',
    'Search sums the visible fictional matching schedule only');
   await page.locator('[data-schedule-category-filter]').selectOption('Other');
   assert.equal(await repeatingSum.innerText(),'Total shown: $0',
    'Category filtering with a search recalculates the sum to zero');
   await page.locator('[data-schedule-category-filter]').selectOption('Utility');
   assert.equal(await repeatingSum.innerText(),'Total shown: Out $85.00',
    'Restoring the matching category restores the filtered sum');
   await page.locator('[data-schedule-search]').fill('');
   await page.locator('[data-schedule-category-filter]').selectOption('');
   const recurringTotals=await repeatingSum.innerText();
   assert.match(recurringTotals,/Out .*In .*Transfers /,'Recurring totals separate cash directions');
   const beforeKind=await page.evaluate(()=>({generation:HouseholdPreparedViewGeneration(),builds:HouseholdPlannerWorkStats().forecastBuilds}));
   await page.locator('[data-schedule-kind-filter]').selectOption('income');
   assert.equal(await page.locator('[data-schedule-card]').count(),2,'Kind filter preserves independent four-week payroll phases');
   await page.locator('[data-schedule-kind-filter]').selectOption('refund');
   assert.equal(await page.locator('[data-schedule-card="fictional-recurring-refund"]').count(),1,'Recurring refund remains manageable');
   await page.locator('[data-schedule-kind-filter]').selectOption('all');
   assert.deepEqual(await page.evaluate(()=>({generation:HouseholdPreparedViewGeneration(),builds:HouseholdPlannerWorkStats().forecastBuilds})),beforeKind,'Kind filter does not rebuild forecast');
   await page.locator('[data-bills-pane="repeating"] [data-bills-month]').selectOption('2026-12');
   assert.equal(await repeating.locator('.schedule-row-next').count(),0,
    'Changing month recalculates amount without adding an upcoming date');
   await page.locator('[data-bills-tab="upcoming"]').click();
   assert.equal(await page.locator('[data-bills-pane="upcoming"] [data-bills-month]').inputValue(),'2026-12');
   assert.match(await upcoming.locator('.bills-upcoming-date').innerText(),/Dec 23/);
   await page.locator('[data-bills-pane="upcoming"] [data-bills-month]').selectOption('');
   // Cash calendar includes foreign-card purchases as clearly separated
   // information, without changing the selected checking balance arithmetic.
   await page.locator('.planner-nav-primary [data-view="summary"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   const mainCardLabel=await page.locator('[data-bank-balance-value]').innerText(),
    beforeScope=await page.evaluate(()=>({
     builds:window.HouseholdPlannerWorkStats().forecastBuilds,
     generation:window.HouseholdPreparedViewGeneration()
    }));
   assert.equal(await page.locator('#summary-account').inputValue(),'all',
    'All accounts remains the selected calendar mode after navigating away and back');
   if(await page.locator('[data-calendar-today]').isEnabled())
    await page.locator('[data-calendar-today]').click();
   await page.locator('[data-calendar-nav="1"]').click();
   const fictionalCardDay=page.locator('[data-calendar-day="2026-11-06"]');
   assert.equal(await fictionalCardDay.count(),1);
   assert.match(await fictionalCardDay.textContent(),/Fictional Dairy Delivery/,
    'All accounts shows projected card purchases on the main checking calendar');
   assert.match(await fictionalCardDay.getAttribute('aria-label'),/predicted transactions/,
    'Compact calendar tiles still expose transaction context to assistive technology');
   await fictionalCardDay.click();
   const outsideRow=page.locator('[data-calendar-outside-activity] .calendar-monthly-row')
    .filter({hasText:'Fictional Dairy Delivery'}).first();
   assert.equal(await outsideRow.count(),1,
    'All accounts shows card purchases without changing main checking');
   assert.match(await outsideRow.innerText(),/Card purchase.*no selected-balance change/s);
   assert.match(await page.locator('[data-calendar-day-card-spending]').innerText(),
    /On other credit cards.*\$18\.00/s,
    'All accounts reports card spending separately from main checking');
   assert.match(await page.locator('[data-calendar-net-change]').innerText(),
    /Main checking change/);
   assert.equal(Number(await page.locator('[data-calendar-net-change]').getAttribute('data-net-cents')),0,
    'Card-only spending cannot debit main checking');
   await page.locator('[data-calendar-monthly] summary').click();
   assert.match(await page.locator('[data-calendar-monthly]').innerText(),/Fictional Dairy Delivery/,
    'All-accounts month drawer retains card purchases');

   // Choosing a checking account now truly filters out other credit cards.
   await page.locator('#summary-account').selectOption(visualAccount);
   assert.equal(await page.locator('#summary-account').inputValue(),visualAccount);
   assert.equal(await page.locator('.calendar-month-title').innerText(),'November 2026',
    'Changing display scope preserves the selected calendar month');
   assert.doesNotMatch(await page.locator('[data-calendar-day="2026-11-06"]').textContent(),
    /Fictional Dairy Delivery/,
    'Checking-only mode excludes a card purchase from the calendar cell');
   await page.locator('[data-calendar-day="2026-11-06"]').click();
   assert.equal(await page.locator('[data-calendar-outside-activity]').count(),0,
    'Checking-only mode has no foreign-account activity section');
   assert.equal(await page.locator('[data-bank-balance-value]').innerText(),mainCardLabel,
    'Main checking balance is identical whether scoped or shown with all accounts');

   // A credit card has its own debt and only its own dated charges.
   const visualCard=await page.evaluate(()=>
    window.HouseholdBankFeed.getSnapshot('2026-10-20').accounts.find(a=>
     String(a.accountType||a.type).toLowerCase()==='credit')?.id||'');
   assert.ok(visualCard,'Fictional card account exists for isolated card view');
   await page.locator('#summary-account').selectOption(visualCard);
   assert.equal(await page.locator('#summary-account').inputValue(),visualCard);
   assert.equal(await page.locator('[data-bank-current-value]').count(),1,
    'Credit-only mode shows card debt, not checking availability');
   assert.match(await page.locator('[data-calendar-day="2026-11-06"]').textContent(),
    /Fictional Dairy Delivery/,
    'Credit-only Calendar shows its own repeating charge');
   await page.locator('[data-calendar-day="2026-11-06"]').click();
   assert.equal(await page.locator('[data-calendar-outside-activity]').count(),0,
    'Credit-only mode does not show checking or unrelated cards');
   assert.ok(await page.locator('[data-calendar-detail] .calendar-monthly-row')
    .filter({hasText:'Fictional Dairy Delivery'}).count()>0,
    'Credit card charges appear in the selected account transaction rows');
   assert.match(await page.locator('[data-calendar-net-change]').innerText(),/Card debt change/);

   // Returning to All accounts restores the joint view, without recomputing
   // the three-year forecast or invalidating prepared navigation destinations.
   await page.locator('#summary-account').selectOption('all');
   assert.match(await page.locator('[data-calendar-day="2026-11-06"]').textContent(),
    /Fictional Dairy Delivery/);
   assert.equal(await page.locator('[data-bank-balance-value]').innerText(),mainCardLabel);
   const afterScope=await page.evaluate(()=>({
    builds:window.HouseholdPlannerWorkStats().forecastBuilds,
    generation:window.HouseholdPreparedViewGeneration()
   }));
   assert.deepEqual(afterScope,beforeScope,
    'Account display filtering cannot invalidate prepared pages or rebuild the forecast');
   // Return to original October before subsequent visual typography checks.
   await page.locator('[data-calendar-today]').click();
   await page.locator('.planner-nav-primary [data-view="schedules"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   await page.locator('[data-bills-tab="upcoming"]').click();
   const design=(row,container,merchant,amount)=>row.evaluate(
    (node,{container,merchant,amount})=>{
     const outer=node.closest(container),css=getComputedStyle(outer),r=node.getBoundingClientRect();
     return {height:r.height,merchant:parseFloat(getComputedStyle(node.querySelector(merchant)).fontSize),
      amount:parseFloat(getComputedStyle(node.querySelector(amount)).fontSize),
      cardBorder:css.borderTopStyle,cardShadow:css.boxShadow,
      overflow:document.documentElement.scrollWidth-innerWidth};
    },{container,merchant,amount});
   const ref=await design(upcoming,'.bills-upcoming',
    '.bills-upcoming-description strong','.bills-upcoming-row>strong');
   await page.locator('[data-bills-tab="repeating"]').click();
   const scheduled=await design(repeating.locator('.schedule-compact-row'),
    '.schedule-card','.schedule-row-title strong','.schedule-row-amount strong');
   assert.ok(ref.height>=60&&scheduled.height>=60&&
    Math.abs(ref.height-scheduled.height)<=30,
    'Repeating matches Upcoming Bills row spacing: '+JSON.stringify({ref,scheduled}));
   assert.ok(Math.abs(ref.merchant-scheduled.merchant)<=1&&
    Math.abs(ref.amount-scheduled.amount)<=1,
    'Repeating text matches Upcoming Bills: '+JSON.stringify({ref,scheduled}));
   assert.equal(scheduled.cardBorder,'none','Repeating has no individual enclosing card');
   assert.equal(scheduled.cardShadow,'none','Repeating has no per-item shadow');
   if(ref.overflow>3||scheduled.overflow>3){
    const offenders=await page.evaluate(()=>[...document.querySelectorAll('body *')]
     .map(el=>({el,rect:el.getBoundingClientRect()}))
     .filter(({rect})=>rect.width>0&&rect.right>innerWidth+3)
     .slice(0,10).map(({el,rect})=>({tag:el.tagName,
      className:String(el.className||'').slice(0,80),
      text:String(el.textContent||'').slice(0,65),
      right:Math.round(rect.right)})));
    assert.fail('No horizontal overflow in Bills: '+
     JSON.stringify({ref,scheduled,offenders}));
   }
   await page.locator('.planner-nav-primary [data-view="activity"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   const posted=await design(page.locator('.history-entry .history-actual-row').first(),
    '.history-entry','.history-actual-description strong','.history-actual-amount');
   // At phone/tablet widths Category and Note intentionally take a separate
   // 44px-tall line instead of squeezing the merchant into an unreadable strip.
   const postedRowAllowance=page.viewportSize().width<950?50:30;
   assert.ok(posted.height>=60&&Math.abs(posted.height-ref.height)<=postedRowAllowance,
    'Activity preserves list rhythm with room for the two-line editor: '+JSON.stringify({ref,posted}));
   assert.ok(Math.abs(ref.merchant-posted.merchant)<=1&&
    Math.abs(ref.amount-posted.amount)<=1,
    'Activity text matches Upcoming Bills: '+JSON.stringify({ref,posted}));
   assert.equal(posted.cardBorder,'none','Activity is a flat, continuous list');
   assert.ok(posted.overflow<=3,'No horizontal overflow in Activity');
   await page.locator('.planner-nav-primary [data-view="schedules"]').click();
   await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
   await page.locator('[data-bills-tab="repeating"]').click();
   await repeating.locator('[data-schedule-edit]').click();
   assert.equal(await page.locator('.transaction-detail [data-schedule-edit-form]').count(),1,
    'Spacious Repeating row keeps existing editor');
   await page.locator('.transaction-detail-close').click();

   // All transaction name and dollar typography must EXACTLY match
   // Upcoming Bills at every responsive width, not merely use similar sizes.
   const transactionFonts=async (rowSelector,nameSelector,valueSelector)=>{
    const row=page.locator(rowSelector).first();
    assert.ok(await row.count()>0,'Expected transaction for font comparison: '+rowSelector);
    return row.evaluate((node,{nameSelector,valueSelector})=>{
     const name=node.querySelector(nameSelector),value=node.querySelector(valueSelector);
     return {name:name?parseFloat(getComputedStyle(name).fontSize):null,
      value:value?parseFloat(getComputedStyle(value).fontSize):null,
      // The visible dollar is rendered in nested glyph spans. A matching
      // outer amount font-size alone does not guarantee visually equal text.
      glyphSizes:value?[...value.querySelectorAll('.ledger-money-sign,.ledger-money-dollar,.ledger-money-digits')]
       .map(el=>parseFloat(getComputedStyle(el).fontSize)):[],
      width:document.documentElement.scrollWidth,viewport:innerWidth};
    },{nameSelector,valueSelector});
   };
   const assertFontsMatch=(label,actual,expected)=>{
    assert.deepEqual([actual.name,actual.value],[expected.name,expected.value],
     label+' must match Upcoming Bills exact computed name/amount font sizes: '+
     JSON.stringify({actual,expected}));
    if(label.startsWith('Repeating ')||label.startsWith('Posted Activity ')){
     assert.equal(actual.glyphSizes.length,3,
      label+' should render sign, dollar and digits as separate real glyphs');
    }
    assert.ok(actual.glyphSizes.every(size=>size===expected.value),
     label+' nested visible amount glyphs must have Upcoming Bills font size: '+
     JSON.stringify({actual,expected}));
    assert.ok(actual.width<=actual.viewport+3,
     label+' must not introduce horizontal overflow: '+JSON.stringify(actual));
   };
   for(const width of (mobile?[320,390]:[768,820,1024,1280])){
    await page.setViewportSize({width,height:mobile?844:900});
    await page.locator('.planner-nav-primary [data-view="schedules"]').click();
    await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
    await page.locator('[data-bills-tab="upcoming"]').click();
    const baseline=await transactionFonts(
     '.bills-upcoming-row','.bills-upcoming-description strong','.bills-upcoming-row>strong');
    assert.deepEqual([baseline.name,baseline.value],width<=390?[13,13]:width<=850?[14,14]:[15,16],
     'Upcoming Bills is the reference for desktop and phone font sizes at '+width);
    await page.locator('[data-bills-tab="repeating"]').click();
    await verifyEditableGutters(page,'repeating',width);
    assertFontsMatch('Repeating '+width,await transactionFonts(
     '.schedule-row-main.ledger-transaction-row',
     '.schedule-row-title strong','.schedule-row-amount strong'),baseline);
    await page.locator('.planner-nav-primary [data-view="activity"]').click();
    await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
    await verifyEditableGutters(page,'activity',width);
    assertFontsMatch('Posted Activity '+width,await transactionFonts(
     '.history-row-open.ledger-transaction-row',
     '.history-actual-description strong','.history-actual-amount'),baseline);
    await page.locator('.planner-nav-primary [data-view="schedules"]').click();
    await page.locator('[data-bills-tab="upcoming"]').click();
    await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
    assert.equal(await page.locator('[data-upcoming-filter]').count(),0);
    await page.locator('.planner-nav-primary [data-view="summary"]').click();
    await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
    await page.locator('[data-calendar-day="2026-10-23"]').click();
    await verifySeparateActionSpacing(page,'.calendar-nav-actions',width);
    await verifySeparateActionSpacing(page,'.calendar-detail-actions',width);
    assertFontsMatch('Calendar prediction '+width,await transactionFonts(
     '.calendar-day-detail .calendar-monthly-row.ledger-transaction-row',
     '.calendar-monthly-name strong','.ledger-transaction-amount'),baseline);
    await page.locator('.attention-link[data-view="reviews"]').click();
    await page.waitForFunction(()=>!document.querySelector('#planner-main .ledger-page-wait'),null,{timeout:30000});
    if(await page.locator('.category-review-open.ledger-transaction-row').count()){
     await verifySeparateActionSpacing(page,'.review-one-tap-choices',width);
     assertFontsMatch('Review categorization '+width,await transactionFonts(
      '.category-review-open.ledger-transaction-row',
      '.ledger-transaction-identity strong','.ledger-transaction-amount'),baseline);
    }
    if(await page.locator('[data-review-pane="suggestions"] .review-row-open.ledger-transaction-row').count()||
     await page.locator('[data-review-pane="earlier"] .review-row-open.ledger-transaction-row').count()){
     const where=await page.locator('[data-review-pane="suggestions"] .review-row-open.ledger-transaction-row').count()?
      'suggestions':'earlier';
     await page.locator('[data-review-focus]').selectOption(where);
     assertFontsMatch('Review recurring '+width,await transactionFonts(
      '[data-review-pane="'+where+'"] .review-row-open.ledger-transaction-row',
      '.review-candidate-main strong','.review-candidate-amount'),baseline);
    }
   }

   assert.deepEqual(errors,[],'No uncaught client errors on '+(mobile?'iPhone WebKit':'desktop Chromium'));
   await context.close();
  }
  console.log('PASS novice Ledger browser interactions in desktop Chromium and iPhone WebKit');
 }finally{
  await chrome?.close();await iphone?.close();server.kill();
 }
})().catch(e=>{console.error(e);process.exitCode=1});

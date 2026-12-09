/* Pure, read-only Full/Lite display helpers. Never modify bank facts. */
(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 root.HouseholdLedgerPresentation=api;
})(typeof globalThis==='object'?globalThis:this,function(){
 'use strict';
 const escapeHTML=v=>String(v??'').replace(/[&<>"']/g,c=>({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
 })[c]);
 const notePreview=v=>String(v??'').replace(/^Possible Amazon:\s*/i,'')
  .replace(/\s+/g,' ').trim();
 const accountName=(a,nicknames={},opts={})=>{
  if(!a)return opts.unavailable||'Account';
  const saved=nicknames?.[String(a.id??a.accountId??'')];
  if(typeof saved==='string'&&saved.trim())return saved.trim().slice(0,140);
  return (String(a.name||a.account||opts.unavailable||'Account').trim()+
   (opts.mask&&a.mask?' ••'+String(a.mask):'')).slice(0,140);
 };
 const budgetTargetCents=(targets,name,months=1)=>{
  const raw=targets&&Object.hasOwn(targets,name)?targets[name]:null;
  return raw===null||raw===undefined||raw===''||
   !Number.isFinite(Number(raw))||Number(raw)<0?null:
    Math.round(Number(raw)*100)*Math.max(1,Number(months)||1);
 };
 const budgetUsedCents=r=>Number(r?.cents??r?.spentCents??0)+
  Number(r?.pendingCents||0)+Number(r?.expectedCents||0);
 const budgetOver=(row,targets,months=1)=>{
  const cap=budgetTargetCents(targets,row.name,months);
  return cap!==null&&budgetUsedCents(row)>cap;
 };
 const budgetFillPercent=(used,cap)=>cap===null||!Number.isFinite(cap)?0:
  cap===0?(used>0?100:0):Math.max(0,Math.min(100,used/cap*100));
 const sortBudgetCategories=(rows,order=[])=>{
  const positions=new Map((Array.isArray(order)?order:[])
   .filter(x=>typeof x==='string').map((x,i)=>[x,i]));
  return rows.filter(r=>!['Income','Transfer'].includes(r.name)).slice().sort((a,b)=>{
   const ai=positions.get(a.name),bi=positions.get(b.name);
   return Number(ai===undefined)-Number(bi===undefined)||
    (ai??0)-(bi??0)||a.name.localeCompare(b.name);
  });
 };
 const budgetTargetsTotal=(targets,months=1)=>{
  const names=Object.keys(targets||{}).filter(name=>
   !['Income','Transfer'].includes(name)&&budgetTargetCents(targets,name)!==null);
  return {budgetSet:names.length>0,totalBudgetCents:names.reduce((sum,name)=>
   sum+budgetTargetCents(targets,name,months),0)};
 };
 // One budget summary for both Full and Lite. Pending is source metadata,
 // not a reason to delay counting an observed expense as spent.
 // One allocation contract for Full and Lite. Exact cent conservation avoids
 // phantom spending when stale Amazon evidence or refund splits are incomplete.
 const budgetParts=(row,postedCents,fallbackCategory='Other')=>{
  const posted=Number(postedCents)||0;
  const fallback=[{category:String(fallbackCategory||'Other'),cents:posted,
   title:'',lineIndex:null}];
  const refund=row?.budgetRefundParts;
  if(posted<0&&Array.isArray(refund)&&refund.length&&
   refund.every(p=>p&&typeof p.category==='string'&&
    Number.isSafeInteger(p.cents))&&
   refund.reduce((n,p)=>n+p.cents,0)===posted)
   return refund.map(p=>({category:p.category,cents:p.cents,
    title:String(p.title||''),lineIndex:null}));
  const manual=row?.purchaseAllocation,lines=manual?.lines||row?.amazonAllocation?.lines;
  if(posted>0&&(manual||!row?.pending)&&Array.isArray(lines)&&lines.length&&
   lines.every(p=>p&&typeof p.category==='string'&&
    Number.isSafeInteger(p.cents)&&p.cents>0)&&
   lines.reduce((n,p)=>n+p.cents,0)===posted)
   return lines.map((p,lineIndex)=>({category:p.category,cents:p.cents,
    title:String(p.title||''),lineIndex}));
  return fallback;
 };
 // Household budget income is a conservative two-paycheck baseline, not
 // calendar-month deposits or a 26-paycheck annual average. Refuse ambiguous
 // schedules rather than silently adding other income streams.
 const monthlyPaycheckIncome=rules=>{
  const candidates=(Array.isArray(rules)?rules:[]).filter(r=>
   r?.kind!=='movement'&&r?.type==='income'&&r.frequency==='every-4-weeks');
  if(candidates.length!==2)return null;
  const phases=candidates.map(r=>Date.parse(String(r.anchorDate||'')+'T12:00:00Z')/86400000);
  const amounts=candidates.map(r=>Math.round(Number(r.amount)*100));
  const delta=Math.abs(phases[0]-phases[1])%28;
  if(!phases.every(Number.isFinite)||Math.abs(delta-14)>3||
   !amounts.every(n=>Number.isSafeInteger(n)&&n>0)||
   !Number.isSafeInteger(amounts[0]+amounts[1]))return null;
  return {paychecksCents:amounts,monthlyCents:amounts[0]+amounts[1]};
 };
 const budgetIncomeWarning=(totals,income,months=1)=>{
  const limit=income?.monthlyCents*Math.max(1,Number(months)||1);
  if(Number.isSafeInteger(limit)&&limit>0&&totals.usedCents>limit)return 'red';
  if(totals.budgetSet&&totals.usedCents>totals.totalBudgetCents)return 'yellow';
  return null;
 };
 const budgetIncomeWarningText=severity=>severity==='red'?
  'Spending + expected expenses exceed estimated income.':
  severity==='yellow'?'Spending + expected expenses exceed your budget.':'';
 const budgetLedgerTotals=(amounts={},targets={},months=1)=>{
  const postedCents=Number(amounts.postedCents||0),
   pendingCents=Number(amounts.pendingCents||0),
   expectedCents=Number(amounts.expectedCents||0),
   usedCents=postedCents+pendingCents+expectedCents,
   {totalBudgetCents,budgetSet}=budgetTargetsTotal(targets,months);
  return {postedCents,pendingCents,expectedCents,usedCents,totalBudgetCents,
   budgetSet,totalBudgetPercent:totalBudgetCents>0?
    Math.max(0,usedCents/totalBudgetCents*100):null};
 };
 // Keep the bank merchant visible when one Amazon payment contains several
 // item-level budget allocations; item titles are context, not merchants.
 const budgetMerchantLabel=(merchant,product='')=>{
  const bank=String(merchant||'Purchase').trim()||'Purchase',
   item=String(product||'').trim();
  return item&&item.toLocaleLowerCase('en-US')!==bank.toLocaleLowerCase('en-US')?
   bank+' · '+item:bank;
 };
 const sourceLabel=source=>source==='expected'?'Expected':
  source==='pending'?'Pending':'Posted';
 const transactionDisplay=r=>({merchant:String(r?.merchant||r?.name||'Purchase'),
  note:notePreview(r?.editableNote??r?.note),source:sourceLabel(r?.source),
  account:String(r?.accountLabel||r?.accountName||'Account unavailable'),
  editable:r?.source!=='expected'&&Boolean(r?.id)});
 return {escapeHTML,notePreview,accountName,budgetTargetCents,budgetUsedCents,
  budgetOver,budgetFillPercent,sortBudgetCategories,budgetTargetsTotal,
  budgetLedgerTotals,monthlyPaycheckIncome,budgetIncomeWarning,budgetIncomeWarningText,
  budgetParts,budgetMerchantLabel,sourceLabel,transactionDisplay};
});

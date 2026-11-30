'use strict';
// Shared Budget uses the same normalized Plaid records, accounting measures,
// monthly targets, Amazon allocations and prepared forecast as full Ledger.
// Budget targets and bank records remain read-only. The guarded editor changes
// only category overrides and household notes for visible posted/pending purchases.
const model=require('../ledger-data.js');
const Accounting=require('../accounting.js');
const T=require('../planner-transactions.js');
const feed=require('./data-source.js');
const {pacificDate}=require('./prepared-forecast.cjs');
const {keyFor}=require('./amazon-pairing.cjs');
function build(state,prepared){
 if(!state.items?.length)return null;
 const asOf=prepared?.asOf||pacificDate(),month=asOf.slice(0,7);
 const {state:ledger}=feed.prepare({connected:true,
  account:state.accounts[0]||null,accounts:state.accounts,
  transactions:Object.values(state.transactions||{}),
  adjustments:state.ledgerAdjustments||{}},asOf);
 const all=model.records(ledger).filter(r=>r.date&&r.date<=asOf);
 const settlements=Accounting.budgetCardSettlementIds(all);
 const monthRows=Accounting.budgetAttributedRows(all,
  all.filter(r=>r.date.slice(0,7)===month));
 const prefs=ledger.predictions||{},targets=prefs.categoryMonthlyBudgets||{};
 const notes=prefs.transactionNotes||{};
 const accountIds=new Set((state.accounts||[]).map(a=>String(a.id))),
  bankMatches=prepared?.bundle?.budgetBillMatches||[],canonical=new Map();
 for(const m of bankMatches){
  if(!canonical.has(String(m.bankId)))canonical.set(String(m.bankId),new Set());
  canonical.get(String(m.bankId)).add(String(m.ruleId));
 }
 const postedBills=all.flatMap(row=>{
  const amount=Number(row.amount);
  if(!accountIds.has(String(row.accountId))||row.pairedTransactionId||
     !(row.type==='expense'||row.type==='transfer'&&row.cashDirection==='out')||
     settlements.has(String(row.id))||row.accountingKind==='card_payment'||
     row.accountingKind==='internal_transfer'&&row.type!=='transfer'||
     !Number.isFinite(amount)||amount<=0)return [];
  const matches=T.historicalScheduleMatches(row,ledger.accounts||[],prefs.futureRecurringRules||[])
   .filter(r=>r.kind!=='movement'&&(r.type==='expense'||r.type==='transfer'&&r.cashDirection==='out')),
   matched=canonical.get(String(row.id)),
   verified=matched?.size===1?(prefs.futureRecurringRules||[]).filter(r=>
    matched.has(String(r.id))&&r.kind!=='movement'&&
    (r.type==='expense'||r.type==='transfer'&&r.cashDirection==='out')&&
    String(r.originalAccountId||r.accountId||r.fromAccountId)===String(row.accountId)):[];
  if(matched?.size>1||verified.length>1||
    verified.length&&matches.some(r=>String(r.id)!==String(verified[0].id)))return [];
  const rule=verified[0]||(matches.length===1?matches[0]:null);
  return rule?[{row,rule,verified:Boolean(verified.length)}]:[];
 });
 const confirmedBills=new Map(postedBills.map(b=>[String(b.row.id),{...b,category:
  model.canonicalCategory(ledger,b.rule.category||b.row.category)||'Other'}]));
 const accountLabel=row=>{
  const account=(ledger.accounts||[]).find(a=>String(a.id)===String(row.accountId));
  const nickname=prefs.accountNicknames?.[String(row.accountId)];
  if(typeof nickname==='string'&&nickname.trim())return nickname.trim().slice(0,140);
  const raw=(state.accounts||[]).find(a=>String(a.id)===String(row.accountId));
  return String(raw?.name||account?.name||row.account||'Account unavailable').concat(raw?.mask?' ••'+raw.mask:'').slice(0,140);
 };
 const editableIdentity=(row,source)=>{
  const raw=state.transactions?.[String(row.id)];
  return raw&&Boolean(raw.pending)===(source==='pending')&&
   String(raw.accountId)===String(row.accountId)?{
   id:String(row.id),accountLabel:accountLabel(row),editableNote:String(notes[keyFor(raw)]||'').slice(0,1000)}:{};
 };
 const categories=model.categories(ledger).filter(c=>!['Income','Transfer','Savings'].includes(c));
 const grouped=new Map();
 const group=name=>{
  const category=model.canonicalCategory(ledger,name)||name||'Other';
  if(!grouped.has(category))grouped.set(category,{name:category,spentCents:0,
   pendingCents:0,expectedCents:0,items:[]});
  return grouped.get(category);
 };
 let spentCents=0,pendingCents=0,expectedCents=0;
 for(const row of monthRows){
  const measure=Accounting.reportingMeasures(row,settlements,confirmedBills.get(String(row.id)));
  const posted=measure.postedSpendingCents,pending=measure.provisionalPendingSpendingCents;
  if(!posted&&!pending)continue;
  spentCents+=posted;pendingCents+=pending;
  const parts=row.amazonAllocation?.lines,
   valid=posted>0&&!row.pending&&Array.isArray(parts)&&parts.length&&
    parts.every(l=>Number.isSafeInteger(l.cents)&&l.cents>0&&typeof l.category==='string')&&
    parts.reduce((n,l)=>n+l.cents,0)===posted;
  const merchant=String(row.merchant||row.name||'Purchase').slice(0,140);
   const refundInfo={refundStatus:row.refundStatus||null,
    refundedAmountCents:row.refundedAmountCents||0};
  if(posted<0&&Array.isArray(row.budgetRefundParts)){
   for(const part of row.budgetRefundParts){
    const category=group(part.category);
    category.spentCents+=part.cents;
    category.items.push({date:row.refundBankDate||row.date,merchant,
     cents:part.cents,source:row.pending?'pending':'posted',...refundInfo,
     ...editableIdentity(row,row.pending?'pending':'posted'),lineIndex:null,
     category:category.name});
   }
  }else if(valid){
   for(let lineIndex=0;lineIndex<parts.length;lineIndex++){
    const line=parts[lineIndex],category=group(line.category);
    category.spentCents+=line.cents;
    category.items.push({date:row.date,merchant:String(line.title||merchant).slice(0,140),
     cents:line.cents,source:'posted',...refundInfo,...editableIdentity(row,'posted'),lineIndex,
     category:category.name});
   }
  }else if(posted){
   const category=group(confirmedBills.get(String(row.id))?.category||row.category||'Other');
   category.spentCents+=posted;
   const source=row.pending?'pending':'posted';
   category.items.push({date:row.refundBankDate||row.date,merchant,cents:posted,source,...refundInfo,
    ...editableIdentity(row,source),lineIndex:null,category:category.name});
  }
  if(pending){
   const category=group(confirmedBills.get(String(row.id))?.category||row.category||'Other');
   category.pendingCents+=pending;
   category.items.push({date:row.date,merchant,cents:pending,source:'pending',...refundInfo,
    ...editableIdentity(row,'pending'),lineIndex:null,category:category.name});
  }
 }
 const projection=prepared?.bundle?.projection,includedForecast=[];
 if(projection){
  const rules=new Map((prefs.futureRecurringRules||[]).filter(r=>r.kind!=='movement')
   .map(r=>[String(r.id),r]));
  const additions=new Map((prefs.futureTransactionAdds||[])
   .map(r=>[String(r.id),r]));
  const seen=new Set();
  for(const event of projection.events||[]){
   if(event.transferGroupId||event.date<asOf||event.date.slice(0,7)!==month)continue;
   // Keep event type fallback identical to Ledger's futureRows() view.
   // Many legitimate projected expenses have no explicit event.type.
   const type=event.type==='transfer'?'transfer':
    event.kind==='card_refund'?'refund':event.kind==='card_purchase'?'expense':
    event.type==='refund'?'refund':event.type==='income'?'income':'expense';
   if(!['expense','refund'].includes(type))continue;
   const id=String(event.id||''),key=String(event.predictionKey||JSON.stringify([id,event.accountId,event.date]));
   if(seen.has(key))continue;seen.add(key);
   // Bank rows matched by the canonical forecast take the place of the
   // forecast amount in Budget, even while provisionally pending.
   if(bankMatches.some(m=>String(m.eventId)===id&&
     monthRows.some(row=>String(row.id)===String(m.bankId))))continue;
   const rule=rules.get(String(event.recurringRuleId));
   if(type==='expense'&&rule&&postedBills.some(p=>
    String(p.rule.id)===String(rule.id)&&T.postedWithinMatchWindow(
     rule,p.row,event.date,event.amount,(rule.exampleIds||[]).map(String).includes(String(p.row.id)))))continue;
   const cents=Accounting.forecastSpendingCents({kind:'event',type,amount:event.amount});
   if(!cents)continue;
   const name=rule?.category||event.category||additions.get(id)?.category||'Other',
    category=['Income','Transfer'].includes(name)?'Other':name;
   const entry=group(category);
   includedForecast.push({id,type,kind:event.kind,date:event.date,
    accountId:event.accountId,recurringRuleId:event.recurringRuleId,amount:event.amount});
   entry.expectedCents+=cents;expectedCents+=cents;
   entry.items.push({date:event.date,
    merchant:String(event.merchant||event.description||rule?.merchant||
      additions.get(id)?.merchant||'Expected expense').slice(0,140),
    cents,source:'expected'});
  }
 }
 // Use the same payment coverage in Lite as Full Ledger. This reserves
 // every due scheduled expense whose canonical forecast is no longer visible
 // but which has not been replaced by a counted bank charge.
 const countedBankIds=new Set(all.filter(row=>{
  const m=Accounting.reportingMeasures(row,settlements,confirmedBills.get(String(row.id)));
  return m.postedSpendingCents>0||m.provisionalPendingSpendingCents>0;
 }).map(row=>String(row.id)));
 const missing=T.budgetObligationGaps({
  asOf,months:new Set([month]),accounts:ledger.accounts||[],
  bankRows:all,countedBankIds,projected:includedForecast,
  predictions:prefs,billMatches:bankMatches
 });
 for(const item of missing){
  const name=['Income','Transfer'].includes(item.name)?'Other':item.name,
   entry=group(name);
  entry.expectedCents+=item.cents;expectedCents+=item.cents;
  entry.items.push({date:item.date,merchant:item.merchant,
   cents:item.cents,source:'expected'});
 }
 for(const name of model.categories(ledger))if(name!=='Uncategorized')group(name);
 for(const [name,value] of Object.entries(targets))
  if(name&&Number.isFinite(Number(value)))group(name);
 const order=new Map((prefs.categoryDisplayOrder||[]).filter(n=>typeof n==='string')
  .map((n,i)=>[n,i]));
 const rows=[...grouped.values()].filter(r=>!['Income','Transfer'].includes(r.name))
  .map(r=>{
   const raw=Object.hasOwn(targets,r.name)?targets[r.name]:null,
    set=raw!==null&&raw!==''&&Number.isFinite(Number(raw))&&Number(raw)>=0,
    targetCents=set?Math.round(Number(raw)*100):null,
    usedCents=r.spentCents+r.pendingCents+r.expectedCents;
   return {...r,targetCents,usedCents,items:r.items.slice().sort((a,b)=>
    b.date.localeCompare(a.date)||a.merchant.localeCompare(b.merchant))};
  }).sort((a,b)=>
   Number(!order.has(a.name))-Number(!order.has(b.name))||
   (order.get(a.name)||0)-(order.get(b.name)||0)||
   a.name.localeCompare(b.name));
 const totalBudgetCents=Object.entries(targets).reduce((sum,[name,v])=>
  !['Income','Transfer'].includes(name)&&v!==null&&v!==''&&
   Number.isFinite(Number(v))&&Number(v)>=0?sum+Math.round(Number(v)*100):sum,0);
 const budgetSet=Object.entries(targets).some(([name,v])=>
  !['Income','Transfer'].includes(name)&&v!==null&&v!==''&&Number.isFinite(Number(v))&&Number(v)>=0);
 return {month,asOf,rows,categories,spentCents,pendingCents,expectedCents,
  usedCents:spentCents+pendingCents+expectedCents,totalBudgetCents,
  budgetSet,expectedIncluded:!!projection};
}

// Edit only currently visible posted/pending purchases, never unlisted IDs,
// account movements, other months, expected forecasts or whole split charges.
// Pending categories/Notes follow the bank's explicit pending_transaction_id
// replacement mapping when the charge posts.
function selection(state,visible,choice){
 if(!choice||typeof choice!=='object'||Array.isArray(choice)||
    Object.keys(choice).sort().join(',')!=='category,id,lineIndex,note'||
    typeof choice.id!=='string'||!choice.id||choice.id.length>200||
    typeof choice.category!=='string'||!visible.categories.includes(choice.category)||
    typeof choice.note!=='string'||choice.note.length>1000||
    !(choice.lineIndex===null||Number.isSafeInteger(choice.lineIndex)&&choice.lineIndex>=0))
  return null;
 const entry=visible.rows.flatMap(r=>r.items||[]).find(e=>
  ['posted','pending'].includes(e.source)&&e.id===choice.id&&
  e.lineIndex===choice.lineIndex);
 const raw=state.transactions?.[choice.id];
 if(!entry||!raw||!entry.id||Boolean(raw.pending)!==(entry.source==='pending')||
    !Number.isSafeInteger(entry.cents)||entry.cents<=0)return null;
 if(entry.source==='pending'&&(choice.lineIndex!==null||
    Math.round(Number(raw.amount)*100)!==entry.cents))return null;
 const split=state.ledgerAdjustments?.amazonAllocations?.[choice.id];
 // Split identities must be validated again against the immutable bank
 // charge, not trusted from an arbitrary browser payload.
 if(choice.lineIndex!==null){
  if(!Array.isArray(split?.lines)||split.amountCents!==Math.round(Number(raw.amount)*100)||
    split.lines.reduce((n,l)=>n+l.cents,0)!==split.amountCents||
    !split.lines[choice.lineIndex]||
    split.lines[choice.lineIndex].cents!==entry.cents)return null;
 }else if(Array.isArray(split?.lines)&&split.lines.length)return null;
 return entry;
}
function change(state,choice,entry){
 const previous=state.ledgerAdjustments||{},id=choice.id;
 const overrides={...(previous.categoryOverrides||{})},
  provenance={...(previous.categoryProvenance||{})},
  allocations={...(previous.amazonAllocations||{})};
 let categoryChanged=entry.category!==choice.category;
 if(categoryChanged&&choice.lineIndex!==null){
  const prior=allocations[id],lines=prior.lines.map((x,i)=>i===choice.lineIndex?
   {...x,category:choice.category}:x);
  allocations[id]={...prior,lines};
  overrides[id]=lines.some(x=>x.category==='Uncategorized')?
   'Uncategorized':lines[0].category;
  provenance[id]={...provenance[id],source:'manual-item',
   category:overrides[id],lines:{...(provenance[id]?.lines||{}),
    [choice.lineIndex]:{source:'manual',category:choice.category}}};
 }else if(categoryChanged){
  overrides[id]=choice.category;
  provenance[id]={source:'manual',category:choice.category};
 }
 const predictions=previous.predictions||{},transactionNotes={...(predictions.transactionNotes||{})},
  noteKey=keyFor(state.transactions[id]),value=choice.note.trim(),
  noteChanged=(transactionNotes[noteKey]||'')!==value;
 if(noteChanged){if(value)transactionNotes[noteKey]=value;else delete transactionNotes[noteKey]}
 return {adjustments:{...previous,categoryOverrides:overrides,
  categoryProvenance:provenance,amazonAllocations:allocations,
  predictions:noteChanged?{...predictions,transactionNotes}:predictions},
  categoryChanged,noteChanged};
}
module.exports={build,selection,change};

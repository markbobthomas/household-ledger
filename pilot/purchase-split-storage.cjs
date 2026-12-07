'use strict';
const A=require('../purchase-allocations.js');
// Pure proposal; callers must validate their session, revision and visibility before atomic persistence.
module.exports=(function storageFactory(A){
 'use strict';
 const own=(map,key)=>map&&Object.hasOwn(map,key)?map[key]:undefined;
 const forbidden=new Set(['Uncategorized','Income','Transfer','Savings']);
 const fail=message=>{throw Error(message)};
 function validCategory(category,categories){return typeof category==='string'&&categories.includes(category)&&!forbidden.has(category)}
 function selection(state,row,id,scope){
  if(typeof id!=='string'||!id||id.length>200||!scope||!['owner','lite'].includes(scope.kind))fail('Invalid purchase selection');
  if(scope.kind==='lite'&&(!Array.isArray(scope.visibleIds)||!scope.visibleIds.includes(id)))fail('Purchase is not editable in Lite');
  const raw=own(state.transactions,id);
  const amount=raw&&typeof raw.amount==='number'&&raw.amount>0?Math.round(raw.amount*100):0;
  if(!raw||String(raw.id)!==id||!row||String(row.id)!==id||
   String(raw.accountId)!==String(row.accountId)||Boolean(raw.pending)!==Boolean(row.pending)||
   Math.round(Number(row.amount)*100)!==amount||!Number.isSafeInteger(amount)||!A.eligible(row)||
   ['card_payment','internal_transfer'].includes(row.accountingKind)||
   !(state.accounts||[]).some(a=>String(a.id)===String(raw.accountId)))fail('Purchase changed or is not eligible');
  return {raw,amount};
 }
 function apply(state,row,choice,categories,scope){
  if(!choice||typeof choice!=='object'||Array.isArray(choice))fail('Invalid split choice');
  const save=choice.action==='save',remove=choice.action==='remove';
  const keys=Object.keys(choice).sort().join(',');
  if(save?keys!=='action,id,split':remove?keys!=='action,category,id':true)fail('Invalid split choice');
  if(!Array.isArray(categories))fail('Category registry unavailable');
  const {raw,amount}=selection(state,row,choice.id,scope);
  const id=choice.id,before=state.ledgerAdjustments||{},manualPurchaseSplits={...(before.manualPurchaseSplits||{})},
   categoryOverrides={...(before.categoryOverrides||{})},categoryProvenance={...(before.categoryProvenance||{})};
  let category;
  if(save){
   const split=choice.split;
   if(!split||Object.keys(split).sort().join(',')!=='amountCents,lines,remainder'||
    !Array.isArray(split.lines)||split.lines.length>categories.length||
    split.lines.some(l=>!l||Object.keys(l).sort().join(',')!=='category,cents'))fail('Invalid split fields');
   const clean=A.prepareSave(split,amount,categories);
   // An explicit account identity is retained to prevent attachment to a different source.
   manualPurchaseSplits[id]={...clean,accountId:String(raw.accountId)};
   category=clean.lines.reduce((largest,line)=>line.cents>largest.cents?line:largest).category;
  }else{
   if(!own(manualPurchaseSplits,id)&&!own(before.amazonAllocations,id))fail('No split to remove');
   if(!validCategory(choice.category,categories))fail('Invalid category');
   // Retain the Amazon import itself as evidence; the explicit single choice
   // suppresses imported budget allocation in the future reporting resolver.
   delete manualPurchaseSplits[id];category=choice.category;
  }
  categoryOverrides[id]=category;
  categoryProvenance[id]={source:'manual',category,allocationMode:save?'split':'single'};
  return {...before,manualPurchaseSplits,categoryOverrides,categoryProvenance};
 }
 function status(adjustments,row,categories){
  const id=String(row?.id||''),split=own(adjustments?.manualPurchaseSplits,id);
  const mode=own(adjustments?.categoryProvenance,id)?.allocationMode;
  if(!split)return {kind:mode==='single'?'single':'none'};
  const amount=Math.round(Number(row.amount)*100);
  if(String(row.accountId)!==split.accountId||row.type!=='expense'||
     !A.validate(split,amount,categories))return {kind:'review',split};
  return {kind:'split',split};
 }
 return {apply,status};
})(A);

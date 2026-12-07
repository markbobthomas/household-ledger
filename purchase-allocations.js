/* Pure purchase allocation model, shared by future browser and server adapters. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HouseholdPurchaseAllocations=api;})(typeof globalThis==='object'?globalThis:this,function allocationFactory(){
 'use strict';
 const forbidden=new Set(['Uncategorized','Income','Transfer','Savings']);
 const validTotal=n=>Number.isSafeInteger(n)&&n>0;
 const namesOf=allowed=>new Set(allowed.filter(n=>typeof n==='string'&&n.trim()&&!forbidden.has(n)));
 function validate(split,total,allowed){
  if(!validTotal(total)||!split||split.amountCents!==total||!Array.isArray(split.lines)||split.lines.length<2)return false;
  const names=namesOf(allowed),seen=new Set();let sum=0,positive=0;
  for(const line of split.lines){
   if(!line||!names.has(line.category)||seen.has(line.category)||!Number.isSafeInteger(line.cents)||line.cents<0||line.cents>total-sum)return false;
   seen.add(line.category);sum+=line.cents;if(line.cents>0)positive++;
  }
  return sum===total&&positive>=2&&seen.has(split.remainder);
 }
 function checkDraft(draft){
  if(!draft||!validTotal(draft.amountCents)||!Array.isArray(draft.lines)||draft.lines.length<2)throw Error('Invalid split');
  const seen=new Set();let sum=0;
  for(const line of draft.lines){
   if(!line||typeof line.category!=='string'||!line.category.trim()||forbidden.has(line.category)||seen.has(line.category)||!Number.isSafeInteger(line.cents)||line.cents<0||line.cents>draft.amountCents-sum)throw Error('Invalid allocation');
   seen.add(line.category);sum+=line.cents;
  }
  if(sum!==draft.amountCents||!seen.has(draft.remainder))throw Error('Unbalanced allocation');
  return draft;
 }
 function start(total,category,other){
  return checkDraft({amountCents:total,remainder:category,lines:[{category,cents:total},{category:other,cents:0}]});
 }
 function adjust(draft,category,cents,wholeDollar=false){
  checkDraft(draft);if(category===draft.remainder)throw Error('Choose another remainder first');
  const line=draft.lines.find(l=>l.category===category),rem=draft.lines.find(l=>l.category===draft.remainder);
  if(!line||!Number.isSafeInteger(cents)||cents<0)throw Error('Invalid amount');
  const available=line.cents+rem.cents;
  if(wholeDollar)cents=Math.min(Math.floor(cents/100)*100,Math.floor(available/100)*100);
  else if(cents>available)throw Error('Amount exceeds available balance');
  return checkDraft({...draft,lines:draft.lines.map(l=>l.category===category?{...l,cents}:l.category===draft.remainder?{...l,cents:available-cents}:l)});
 }
 function changeRemainder(draft,category){return checkDraft({...checkDraft(draft),remainder:category})}
 function add(draft,category){return checkDraft({...checkDraft(draft),lines:[...draft.lines,{category,cents:0}]})}
 function replace(draft,previous,category){
  checkDraft(draft);if(!draft.lines.some(l=>l.category===previous))throw Error('Unknown category');
  return checkDraft({...draft,remainder:draft.remainder===previous?category:draft.remainder,lines:draft.lines.map(l=>l.category===previous?{...l,category}:l)});
 }
 function remove(draft,category){
  checkDraft(draft);if(category===draft.remainder||draft.lines.length<=2)throw Error('Choose another remainder or remove the split');
  const line=draft.lines.find(l=>l.category===category);if(!line)throw Error('Unknown category');
  return checkDraft({...draft,lines:draft.lines.filter(l=>l.category!==category).map(l=>l.category===draft.remainder?{...l,cents:l.cents+line.cents}:l)});
 }
 function parseExact(value){
  if(typeof value!=='string'||!/^\d+(?:\.\d{1,2})?$/.test(value.trim()))return null;
  const [d,c='']=value.trim().split('.'),n=Number(d)*100+Number(c.padEnd(2,'0'));
  return Number.isSafeInteger(n)?n:null;
 }
 function prepareSave(draft,total,allowed){
  checkDraft(draft);if(!validate(draft,total,allowed))throw Error('Choose at least two valid positive allocations matching the bank total');
  const lines=draft.lines.filter(l=>l.cents>0).map(({category,cents})=>({category,cents}));
  const result={amountCents:total,remainder:lines.some(l=>l.category===draft.remainder)?draft.remainder:lines[lines.length-1].category,lines};
  if(!validate(result,total,allowed))throw Error('Invalid split');return result;
 }
 // Deliberately accepts only a reconciled expense. Bank facts are read-only.
 function eligible(row){return !!row&&row.type==='expense'&&!row.refundStatus&&validTotal(Math.round(Number(row.amount)*100))}
 return {validate,start,adjust,changeRemainder,add,replace,remove,parseExact,prepareSave,eligible};
});

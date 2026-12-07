'use strict';
// Pure import proposal: only existing private category overrides and
// account-qualified transaction Note preferences can change. No bank edits.
const {keyFor}=require('./amazon-pairing.cjs');
const Evidence=require('./amazon-evidence.cjs');
function prepare(result,before={},context={}){
 const priorNotes=before.predictions?.transactionNotes||{},
  nextNotes={...priorNotes},
  allocations={...(before.amazonAllocations||{})},
  overrides={...(before.categoryOverrides||{})},
  addedNotes=new Set(),revisedCategories=new Set(),likelyCategories=new Set(),
  noteCategories=new Set(),evidenceChanged=new Set(),
  amazonEvidence={...(before.amazonEvidence||{})},
  provenance={...(before.categoryProvenance||{})};
 const entries=[...(result.matches||[]),...(result.suggestions||[])];
 const mayAutoCategorize=context.automatic!==false;
 // Preserve original full products and candidate alternatives, independently
 // of the existing 160-character Note overlay. Do not replace a verified
 // product pairing with a weaker possible pairing during re-import.
 for(const entry of entries){
  const tx=context.transactions?.[entry.transactionId];
  if(!tx||String(tx.accountId)!==String(entry.accountId)||
     Math.round(Number(tx.amount)*100)!==entry.amountCents)continue;
  const newer=Evidence.fromMatch(entry),old=amazonEvidence[entry.transactionId];
  if(!newer||old?.match==='exact'&&newer.match!=='exact')continue;
  // Never replace a combined payment with a weaker single-order Possible match.
  if(old?.choices?.[0]?.orderIds?.length>1&&newer.match==='possible'&&
     !(newer.choices?.[0]?.orderIds?.length>1))continue;
  const stable=x=>JSON.stringify(x&&{...x,updatedAt:null});
  if(stable(newer)!==stable(old)){
   amazonEvidence[entry.transactionId]=newer;
   evidenceChanged.add(entry.transactionId);
  }
 }
 for(const proposal of entries){
  const key=keyFor({accountId:proposal.accountId,id:proposal.transactionId});
  const current=typeof priorNotes[key]==='string'?priorNotes[key]:'';
  // A payment-first exact settlement/product link may strengthen a previous
  // auto-generated Possible Note. Only upgrade if its intact original value
  // can be reproduced from the prior valid structured evidence; NEVER touch
  // a manual Note, a user-edited Possible Note or another source's confirmation.
  let safeUpgrade=false;
  if(current.trim()&&proposal.confidence==='exact'&&
     proposal.source==='payment-transaction-no-item-prices'&&
     proposal.note?.startsWith('Amazon: ')){
   const prior=before.amazonEvidence?.[proposal.transactionId],tx=context.transactions?.[proposal.transactionId];
   safeUpgrade=!!tx&&prior?.match==='possible'&&Evidence.valid(prior,tx)&&
    current.startsWith('Possible Amazon')&&current===Evidence.note(prior);
  }
  if(current.trim()&&proposal.source==='payment-combined-order-products-not-shipment-verified'){
   const prior=before.amazonEvidence?.[proposal.transactionId],tx=context.transactions?.[proposal.transactionId];
   safeUpgrade=!!tx&&prior?.match==='possible'&&Evidence.valid(prior,tx)&&
    current.startsWith('Possible Amazon')&&current===Evidence.note(prior);
  }
  if(current.trim()&&!safeUpgrade)continue;
  if(!proposal.note||proposal.note.length>160)continue;
  if(current===proposal.note)continue;
  nextNotes[key]=proposal.note;
  addedNotes.add(proposal.transactionId);
 }
 // Recover a cleared Note from intact, account-and-amount-verified structured
 // Amazon evidence, but ONLY during an owner-invoked browser sync. This never
 // changes an existing Note, and earlier uncertain evidence stays Possible.
 const restoredIds=new Set();
 if(context.restoreExistingEvidence===true){
  for(const tx of Object.values(context.transactions||{})){
   const key=keyFor(tx);
   if(String(nextNotes[key]||'').trim())continue;
   const record=before.amazonEvidence?.[tx.id];
   if(!Evidence.valid(record,tx))continue;
   const text=Evidence.note(record);
   if(!/^(?:Amazon: |Possible Amazon(?:: | \())/.test(text)||
      text.length>160)continue;
   nextNotes[key]=text;addedNotes.add(tx.id);restoredIds.add(tx.id);
  }
 }
 for(const proposal of mayAutoCategorize?result.matches||[]:[]){
  if(proposal.notesOnly||['manual','manual-item','amazon-ai-reviewed-item','amazon-ai-reviewed'].includes(
     provenance[proposal.transactionId]?.source))continue;
  const id=proposal.transactionId,prior=allocations[id];
  const changed=!prior||prior.orderId!==proposal.orderId||
   JSON.stringify(prior.lines)!==JSON.stringify(proposal.lines);
  if(!changed)continue;
  const chosen=proposal.categories.find(c=>c!=='Uncategorized')||'Uncategorized';
  overrides[id]=proposal.needsReview?'Uncategorized':chosen;
  provenance[id]={source:'amazon-rule',category:overrides[id]};
  allocations[id]={orderId:proposal.orderId,amountCents:proposal.amountCents,
   lines:proposal.lines};
  revisedCategories.add(id);
 }
 // A product whose amount/date is uniquely close AND whose items all share
 // one recognizable category can fill an empty category. Its Note remains
 // explicitly Possible, and no cent allocations are invented.
 for(const proposal of mayAutoCategorize?result.suggestions||[]:[]){
  if(!proposal.suggestedCategory)continue;
  const id=proposal.transactionId;
  if(allocations[id]||before.manualPurchaseSplits?.[id]||provenance[id]?.allocationMode==='single')continue;
  if(overrides[id]!==undefined&&overrides[id]!=='Uncategorized')continue;
  if(overrides[id]===proposal.suggestedCategory)continue;
  overrides[id]=proposal.suggestedCategory;
  provenance[id]={source:'amazon-rule',category:overrides[id]};
  revisedCategories.add(id);
  likelyCategories.add(id);
 }
 // Independent second pass: classify item names in saved (or newly written)
 // importer Notes. A ZIP amount mismatch must not block a clear product
 // category. Do not overwrite a user category, an imported allocation or a
 // handwritten Note. Uncertain product identity remains labeled Possible.
 const noteAnalysis=mayAutoCategorize&&context.transactions?
  require('./amazon-note-categories.cjs').analyze(context.transactions,{
   ...before,
   predictions:{...(before.predictions||{}),transactionNotes:nextNotes},
   categoryOverrides:overrides,amazonAllocations:allocations,
   amazonEvidence,categoryProvenance:provenance
  },context.categories||[],{
   replaceOther:context.replaceOther===true
  }):{proposals:[],stats:{},review:[],skipped:[]};
 for(const candidate of noteAnalysis.proposals){
  const id=candidate.transactionId;
  // 'Other' may have been chosen manually. Only a separately opted-in
  // saved-Notes action is allowed to replace that explicit choice.
  const replaceOther=context.replaceOther===true&&candidate.replaceOther===true&&
   overrides[id]==='Other';
  if(allocations[id]||before.manualPurchaseSplits?.[id]||provenance[id]?.allocationMode==='single'||(overrides[id]!==undefined&&overrides[id]!=='Uncategorized'&&
   !replaceOther))continue;
  overrides[id]=candidate.category;
  provenance[id]={source:'amazon-rule',category:overrides[id]};
  revisedCategories.add(id);
  noteCategories.add(id);
 }
 const changedIds=new Set([...addedNotes,...revisedCategories]),
  hasNotes=addedNotes.size>0,
  nextPredictions=hasNotes?{...(before.predictions||{}),transactionNotes:nextNotes}:
   before.predictions||{},
  next={...before,categoryOverrides:overrides,amazonAllocations:allocations,
  amazonEvidence,categoryProvenance:provenance,
   predictions:nextPredictions},
  report={
   importedItems:result.importedItems||0,orderGroups:result.orderGroups||0,
   matches:(result.matches||[]).length,ready:new Set([...changedIds,...evidenceChanged]).size,
   evidenceSaved:evidenceChanged.size,
   needsReview:(result.matches||[]).filter(m=>m.needsReview).length,
   alreadyImported:(result.matches||[]).filter(m=>m.alreadyImported).length,
   ambiguousOrders:result.ambiguousOrders,unmatchedOrders:result.unmatchedOrders,
   bankCharges:result.bankCharges||noteAnalysis.stats.amazonCharges||0,
   verifiedBankCharges:result.verifiedBankCharges||0,
   possibleBankCharges:result.possibleBankCharges||0,
   unmatchedBankCharges:result.unmatchedBankCharges||0,
   notesReady:addedNotes.size,restoredNotes:restoredIds.size,
   confidentCategories:[...revisedCategories].filter(id=>overrides[id]!=='Uncategorized').length,
   savedNoteCategories:noteCategories.size,
   savedNoteStats:noteAnalysis.stats,
   otherCategoryReview:noteAnalysis.review||[],
   savedNoteSkipped:noteAnalysis.skipped||[],
   replaceOtherEnabled:context.replaceOther===true,
   likelyCategories:likelyCategories.size,
   exactCategories:[...revisedCategories].filter(id=>!likelyCategories.has(id)&&
    !noteCategories.has(id)&&
    overrides[id]!=='Uncategorized').length,
   examples:(result.matches||[]).slice(0,35).map(m=>({
    date:m.date,amountCents:m.amountCents,orderId:m.orderId,
    categories:m.categories,needsReview:m.needsReview,
    note:m.note,confidence:m.confidence,notesOnly:m.notesOnly
   })),
   suggestions:(result.suggestions||[]).slice(0,35).map(m=>({
    date:m.date,amountCents:m.amountCents,note:m.note,confidence:m.confidence,
    suggestedCategory:m.suggestedCategory||null
   })),
   savedNoteExamples:noteAnalysis.proposals.slice(0,35).map(m=>({
    date:m.date,amountCents:m.amountCents,category:m.category,
    note:m.note,confidence:m.confidence
   })),
   applied:0
  };
 return {next,nextPredictions,hasNotes,restoredIds:[...restoredIds],categoryChanged:revisedCategories.size>0,
  ready:new Set([...changedIds,...evidenceChanged]).size,report};
}
module.exports={prepare};

'use strict';
// One private preparation path for Ledger Lite's review queue and Budget.
// Convert each Plaid record through the same authoritative normalization,
// category migrations, pending-date treatment and refund linking as Full Ledger.
const feed=require('./data-source.js');
const model=require('../ledger-data.js');
const review=require('./category-ai-automation.cjs');
function prepare(state,asOf){
 const accounts=Array.isArray(state.accounts)?state.accounts:[],
  adjustments=state.ledgerAdjustments||{},
  humanConfirmedCategoryIds=Object.keys(adjustments.categoryOverrides||{})
   .filter(id=>review.confirmed(adjustments,id)),
  normalized={...adjustments,humanConfirmedCategoryIds,
   manualSingleCategoryIds:Object.keys(adjustments.categoryProvenance||{}).filter(id=>adjustments.categoryProvenance[id]?.allocationMode==='single')};
 if(accounts.length)return feed.prepare({
  connected:true,account:accounts[0],accounts,
  transactions:Object.values(state.transactions||{}),adjustments:normalized
 },asOf);
 // No linked accounts: preserve previously visible category/plan review tasks.
 // Never present a synthetic bank account to satisfy the normalizer.
 return {state:model.migrate({transactions:[],accounts:[],
  ...Object.fromEntries(['categoryOverrides','predictions','reviews','learning',
   'customCategories','amazonAllocations','manualPurchaseSplits','manualSingleCategoryIds','amazonRefunds','categoryAutomation',
   'humanConfirmedCategoryIds'].filter(k=>normalized[k]!==undefined)
   .map(k=>[k,normalized[k]]))})};
}
module.exports={prepare};

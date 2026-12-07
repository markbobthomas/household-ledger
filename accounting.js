/* Phase A: account-aware household transaction classification and reconciliation.
 * Read-only derived accounting view; Plaid and historical source rows are never mutated.
 * Both halves of a transfer remain independently auditable bank transactions.
 */
(function(root){
'use strict';
const round=n=>Math.round((Number(n)+Number.EPSILON)*100)/100;
const safe=s=>String(s??'').trim();
const key=t=>safe(t.accountId||t.account||'Unknown');
const norm=s=>safe(s).toLowerCase().replace(/\s+/g,' ');
const iso=s=>/^\d{4}-\d{2}-\d{2}$/.test(safe(s))&&!Number.isNaN(Date.parse(s+'T12:00:00Z'));
const days=(a,b)=>Math.abs((Date.parse(a+'T12:00:00Z')-Date.parse(b+'T12:00:00Z'))/86400000);
const accountTypes=new Set(['checking','savings','credit','loan','other','unknown']);
function accountType(input){
 const type=norm(input?.accountType||input?.type),sub=norm(input?.subtype);
 if(type==='depository')return sub==='savings'||sub==='money market'?'savings':'checking';
 if(type==='credit'||type==='credit_card'||type==='credit card'||sub==='credit card')return 'credit';
 if(type==='loan')return 'loan';
 if(accountTypes.has(type))return type;
 return 'unknown';
}
function registerAccounts(state,provided){
 if(!Array.isArray(provided))throw Error('Accounts must be an array');
 const current=Array.isArray(state.accounts)?state.accounts:[];
 const byId=new Map(current.filter(a=>a?.id).map(a=>[String(a.id),{...a}]));
 for(const raw of provided){
  const id=safe(raw?.account_id||raw?.id);
  if(!id||id.length>200)throw Error('Account requires a stable account ID');
  const prev=byId.get(id)||{};
  const explicit=raw.type||raw.subtype||raw.accountType;
  const type=explicit?accountType(raw):(prev.type||'unknown');
  const institution=safe(raw.institution||raw.institutionName||prev.institution);
  const name=safe(raw.name||raw.official_name||prev.name||id);
  const itemId=safe(raw.itemId||raw.item_id||prev.itemId);
  // Preserve only account metadata. Snapshots are separate and dated; no made-up balances.
  byId.set(id,{...prev,id,name,type,institution,itemId,
   ...(raw.mask!==undefined?{mask:safe(raw.mask)}:{}),
   ...(raw.currency||raw.iso_currency_code?{currency:safe(raw.currency||raw.iso_currency_code)}:{})});
 }
 state.accounts=[...byId.values()].sort((a,b)=>a.name.localeCompare(b.name));
 return state.accounts;
}
function accountsFor(state){
 // Accept both normalized private account IDs and raw Plaid account_id
 // records. Without this, legacy read-only audits can silently treat cards
 // and checking accounts as unknown and mislabel a card payment as a
 // depository transfer. Never modify the source account array.
 const byId=new Map((Array.isArray(state?.accounts)?state.accounts:[])
  .filter(a=>a?.id||a?.account_id).map(a=>{
   const id=String(a.id||a.account_id);
   return [id,{...a,id,type:accountType(a)}];
  }));
 for(const t of state?.transactions||[]){
  const id=key(t);
  if(!byId.has(id))byId.set(id,{id,name:safe(t.account||id),type:'unknown',
   institution:'',inferred:true});
 }
 return [...byId.values()].sort((a,b)=>a.name.localeCompare(b.name));
}
const cardPayment=/\b(?:credit card payment|card payment|payment to (?:card|credit)|autopay (?:card|credit)|card autopay|payment thank you|thank you(?: for)? (?:your )?payment|credit card autopay|cardmember payment|cc payment|cc pymt|payment received on card)\b/i;
const cardIssuer=/\b(?:amex|american express|discover card|capital one card|chase (?:visa|freedom|sapphire)|citi(?:bank)? card|bank of america (?:visa|card)|barclays card|synchrony card)\b/i;
const transferText=/\b(?:transfer (?:to|from)|internal transfer|account transfer|xfer (?:to|from)|transfer between|savings transfer|moving money)\b/i;
const refundText=/\b(?:refund|reversal|chargeback|return credit|purchase return|merchant credit|returned purchase|credit adjustment)\b/i;
const payrollText=/\b(?:payroll|salary|wages|paycheck|direct deposit|interest earned|dividend|deposit from employer)\b/i;
/* Strong external income evidence takes priority over a generic Plaid
 * TRANSFER_IN label, but never promotes ordinary account-to-account money. */
function recognizedIncome(t,account){
 const type=account?.type||t.accountType||t.account?.type;
 if(type==='credit'||type==='loan')return false;
 const description=String(t.merchant||t.name||'')+' '+String(t.description||'');
 const pfc=t.personal_finance_category||t.source?.personalFinanceCategory||t.category;
 const primary=String(pfc?.primary||'').toUpperCase(),
  detailed=String(pfc?.detailed||'').toUpperCase();
 const incoming=direction(t)==='in';
 if(!incoming||refundText.test(description)||cardPayment.test(description))return false;
 if(/\b(?:transfer (?:from|to) (?:my |own |the )?(?:checking|savings|account)|internal transfer|account transfer|savings transfer|cash advance)\b/i.test(description))return false;
 return /^INCOME$/.test(primary)||/^INCOME_(?:WAGES|OTHER_INCOME|SOCIAL_SECURITY|RETIREMENT|BENEFITS)/.test(detailed)||
  /\b(?:payroll|salary|wages|paycheck|pay\s*check|direct\s+dep(?:osit)?|employer\s+deposit|social\s+security\s+(?:deposit|benefit)|pension\s+(?:payment|deposit)|interest\s+(?:earned|paid)|dividend\s+(?:payment|deposit))\b/i.test(description);
}
function direction(t){
 const raw=t.source?.plaidAmount;
 if(Number.isFinite(Number(raw))&&raw!==null&&raw!==undefined&&raw!=='')
  return Number(raw)>0?'out':Number(raw)<0?'in':'unknown';
 if(['out','in'].includes(t.cashDirection))return t.cashDirection;
 return t.type==='expense'?'out':t.type==='income'?'in':'unknown';
}
// A settlement has a direction: repayment ENTERS a credit account and
// LEAVES a depository account. Generic "PYMT" in an insurance or app
// merchant's name is not proof of a credit-card repayment.
function cardSettlementEvidence(name,pfc,account,dir){
 const isCard=account?.type==='credit';
 if(isCard?dir!=='in':dir!=='out')return false;
 const code=String(pfc?.detailed||'').toUpperCase();
 const bankIdentified=/(?:^|_)(?:CREDIT_CARD_PAYMENT|CARD_PAYMENT)(?:_|$)/.test(code);
 const explicit=isCard?
   (cardPayment.test(name)||/\b(?:card\s+pymt|card\s+pmt|payment\s+received|payment\s+posted)\b/i.test(name)):
   /\b(?:credit card payment|card payment|payment to (?:card|credit)|autopay (?:card|credit)|card autopay|credit card autopay|cardmember payment|cc payment|cc pymt)\b/i.test(name);
 const issuerNamed=cardIssuer.test(name)&&
   /\b(?:payment|autopay|pymt|pmt|epay)\b/i.test(name);
 // Some card issuers post their settlement as "AUTOMATIC PAYMENT - THANK".
 // This exact issuer-side receipt is stronger than a generic "PAYMENT" word
 // in a merchant charge, and requires a credit entering a card account.
 const issuerReceipt=isCard&&/^\s*automatic payment\s*[-–]?\s*thank(?:\s*you)?\b/i.test(name);
 return bankIdentified||explicit||(isCard&&issuerNamed)||issuerReceipt;
}
function initialKind(t,account){
 const name=String(t.merchant||'')+' '+String(t.description||'');
 const dir=direction(t),isCard=account?.type==='credit',
  pfc=t.personal_finance_category||t.source?.personalFinanceCategory||{},
  primary=String(pfc.primary||'').toUpperCase(),
  detailed=String(pfc.detailed||'').toUpperCase();
 // Card imports may initially label *every incoming card amount* a
 // refund. That provisional type must NEVER override payment evidence:
 // card settlements are linked transfers, excluded from card purchases and
 // used to infer the next bill. Preserve confirmed merchant returns below.
 const payment=cardSettlementEvidence(name,pfc,account,dir);
 if(payment)return 'card_payment';
 // Only bank-direction-confirmed returns count as statement credits. For
 // credit cards, a generic imported type='refund' is not proof: it may be
 // a card payment. Keep explicit refund descriptors/provider codes, and
 // let the unique-merchant match below resolve unlabeled merchant refunds.
 if(dir==='in'&&(refundText.test(name)||
  (!isCard&&t.type==='refund')||
  /(?:^|_)REFUND(?:_|$)|(?:^|_)RETURN(?:_|$)/.test(primary+'_'+detailed)))
  return 'refund';
 // Plaid can code mortgage/loan withdrawals as LOAN_PAYMENTS. They are external
 // bills leaving checking, not transfers between connected household accounts.
 // This also reinterprets existing read-only records imported as "transfer".
 const obligation=root.HouseholdCategorization?.loanBill?.(t);
 if(!isCard&&account?.type!=='loan'&&obligation?.isBill){
  if(dir==='out')return 'loan_payment';
  if(dir==='in')return 'refund'; // A returned loan payment is never earned income.
 }
 if(recognizedIncome(t,account))return 'income';
 // Preserve explicit internal-transfer evidence while distinguishing a
 // generic merchant credit from a card settlement. A bank-coded TRANSFER_IN
 // with no return evidence remains a transfer until matched/reviewed.
 // An outgoing credit-card merchant charge is a purchase even when a bank
 // assigns a generic TRANSFER_OUT personal-finance category. Card settlements
 // reduce card debt (incoming credit); outgoing card transfers need explicit
 // transfer-language evidence, not a provider label alone.
 // A bank-provided TRANSFER_IN label alone is not proof of a household
 // transfer. Cross-account matching runs first; otherwise an exact unique
 // prior purchase may identify an ordinary merchant credit.
 if(transferText.test(name)||(!isCard&&primary==='TRANSFER_OUT'))
  return 'internal_transfer';
 // A generic TRANSFER_IN bank label on a card merchant credit is not
 // proof that it came from another household account. Let a verified
 // funding-account counterpart pair it, or test a same-card merchant refund.
 // Legacy user-authored transfers have explicit intent. A provisional Plaid
 // transfer type alone is NOT evidence that an unidentified credit is a transfer.
 if(t.type==='transfer'&&!isCard&&t.source?.provider!=='plaid')return 'internal_transfer';
 if(isCard&&dir==='in')return 'unclassified_card_credit'; // Reconcile possible payment first.
 if(dir==='in')return 'unclassified_credit'; // Never silently invent earned income.
 if(dir==='out')return 'purchase';
 return 'unclassified';
}
function cleanedRefundMerchant(name){
 const label=norm(name).replace(/^(?:(?:merchant|purchase|return)\s+credit|refund(?:ed)?|reversal|return(?:ed)?|credit(?:\s+from)?|purchase return)\s*[:#-]?\s*/,'')
  .replace(/\s*(?:refund|return|reversal)$/,'').trim();
 // Amazon card debits and credits frequently use different bank statement
 // descriptors (AMZN Mktp, Amazon.com, Amazon Marketplace, etc.). Normalize
 // only recognized retail aliases; preserve distinct non-retail purposes and
 // never use the alias alone to link a refund. The same-card, amount/date,
 // uniqueness and card-settlement safeguards still apply downstream.
 if(/^(?:amzn\s*(?:mktp|mktplace|marketplace)|amzn\.com|amazon(?:\.com)?)(?:[\s*#./-]|$)/.test(label)&&
    !/\b(?:payment|autopay|rewards?|cashback|web services|aws)\b/.test(label))
  return 'amazon-retail';
 return label;
}
// An unlabeled card credit from a frequent merchant is not automatically
// a refund. Multiple-purchase matching needs independent high-confidence
// purchase-category evidence from the bank and sufficient earlier spending.
// Payment, transfer, cashback and adjustment descriptors remain excluded.
const purchaseCategoryCredits=new Set(['SHOPPING','GROCERIES','SERVICES','FAMILY_KIDS',
 'HEALTH_WELLNESS','DINING_DRINKS','ENTERTAINMENT','BILLS_UTILITIES','PETS',
 'TRANSPORTATION','HOUSING','EDUCATION','GIFTS_DONATIONS','TRAVEL']);
function supportedMerchantRefund(t,priorPurchases){
 if(!priorPurchases.length||t.accountType!=='credit'||t.cashDirection!=='in')return false;
 const pfc=t.personal_finance_category||t.source?.personalFinanceCategory||{};
 const primary=String(pfc.primary||'').toUpperCase();
 const confidence=String(pfc.confidence_level||pfc.confidenceLevel||'').toUpperCase();
 if(!purchaseCategoryCredits.has(primary)||!['HIGH','VERY_HIGH'].includes(confidence))return false;
 const label=cleanedRefundMerchant(t.merchant);
 if(label.length<3||/\b(?:payment|autopay|pymt|transfer|cashback|rewards?|adjustment)\b/i
  .test(label+' '+String(t.description||'')))return false;
 const cents=Math.round(Number(t.amount)*100);
 const priorCents=priorPurchases.reduce((sum,p)=>sum+Math.round(Number(p.amount)*100),0);
 return cents>0&&cents<=priorCents;
}

function reconcile(state){
 const registry=accountsFor(state),accountMap=new Map(registry.map(a=>[a.id,a]));
 const output=(state?.transactions||[]).filter(t=>t&&typeof t==='object').map(t=>{
  const accountId=key(t),kind=initialKind(t,accountMap.get(accountId));
  return {...t,accountId,account:t.account||accountMap.get(accountId)?.name||accountId,
   accountType:accountMap.get(accountId)?.type||'unknown',
   accountingKind:kind,cashDirection:direction(t),
   spendingAmount:0,earnedIncomeAmount:0,reconciliationStatus:'not-applicable',
   transferGroupId:null,pairedTransactionId:null,
   classificationConfidence:['unclassified','unclassified_credit','unclassified_card_credit'].includes(kind)?'Needs review':'Rule'};
 });
 // Match conservatively: exact equal amounts, opposite direction, separate accounts,
 // within 5 days, at least one side has unmistakable transfer/payment semantics.
 // If multiple equally plausible counterparts exist, leave them unmatched for review.
 const candidateRows=output.filter(t=>Number(t.amount)>0&&iso(t.date));
 // Limit cross-account pairing to the same five-day window and opposite
 // direction BEFORE comparing amounts. Keep the original (i,j) visit order:
 // stable equal-score matches must retain the existing ambiguity policy.
 const indexedDays=new Map(),dayNumber=t=>Date.parse(t.date+'T12:00:00Z')/86400000;
 for(let j=0;j<candidateRows.length;j++){
  const t=candidateRows[j];
  if(!['in','out'].includes(t.cashDirection))continue;
  const id=dayNumber(t)+'|'+t.cashDirection;
  if(!indexedDays.has(id))indexedDays.set(id,[]);
  indexedDays.get(id).push(j);
 }
 const candidates=[];
 for(let i=0;i<candidateRows.length;i++){
  const a=candidateRows[i];
  if(!['in','out'].includes(a.cashDirection))continue;
  const other=a.cashDirection==='in'?'out':'in',day=dayNumber(a),near=[];
  for(let offset=-5;offset<=5;offset++)
   for(const j of indexedDays.get((day+offset)+'|'+other)||[])
    if(j>i)near.push(j);
  near.sort((x,y)=>x-y);
  for(const j of near){
  const b=candidateRows[j];
  if(a.accountId===b.accountId||a.cashDirection===b.cashDirection||
     !['in','out'].includes(a.cashDirection)||!['in','out'].includes(b.cashDirection)||
     Math.abs(Number(a.amount)-Number(b.amount))>.011||days(a.date,b.date)>5)continue;
  const aTransfer=['card_payment','internal_transfer'].includes(a.accountingKind);
  const bTransfer=['card_payment','internal_transfer'].includes(b.accountingKind);
  if(!aTransfer&&!bTransfer)continue;
  // A clearly identified merchant refund is a card credit, NOT the incoming
  // leg of a checking-to-card settlement, even if a coincidentally equal
  // transfer posted on another account within the matching window.
  if(a.accountingKind==='refund'||b.accountingKind==='refund')continue;
  const aCard=a.accountType==='credit',bCard=b.accountType==='credit',
   cashCardPair=aCard!==bCard;
  // A credit-card purchase and a merchant credit on another credit card
  // cannot prove a balance transfer, even with identical amounts/dates.
  // Card-to-card balance transfers require separate explicit owner review.
  if(aCard&&bCard)continue;
  // No credit-card repayment can have the credit account as its
  // outgoing leg. Do not mispair a merchant charge with a coincidentally
  // equal incoming checking transfer.
  if(cashCardPair){
   const cardSide=aCard?a:b,cashSide=aCard?b:a;
   if(cardSide.cashDirection!=='in'||cashSide.cashDirection!=='out'||
      !['checking','savings'].includes(cashSide.accountType))continue;
   // A generic checking transfer plus an unrelated card credit is not proof
   // of a card repayment, even when amounts and dates happen to coincide.
   if(cardSide.accountingKind!=='card_payment'&&
      cashSide.accountingKind!=='card_payment')continue;
  }else{
   // Depository transfers require an actual OUTGOING internal transfer.
   // An incoming savings transfer and an equal external loan/merchant debit
   // cannot erase a real expense, even if both happened on the same date.
   const outgoing=a.cashDirection==='out'?a:b,incoming=a.cashDirection==='in'?a:b;
   if(!['checking','savings'].includes(outgoing.accountType)||
      !['checking','savings'].includes(incoming.accountType)||
      outgoing.accountingKind!=='internal_transfer'||
      !['internal_transfer','unclassified_credit'].includes(incoming.accountingKind))
    continue;
  }
  const card=cashCardPair;
  const priority=(aTransfer?2:0)+(bTransfer?2:0)+(card?2:0);
  candidates.push({a,b,card,priority,delta:days(a.date,b.date)});
  }
 }
 const assigned=new Set();
 const byRow=new Map();
 for(const c of candidates){
  for(const t of [c.a,c.b]){
   if(!byRow.has(t.id))byRow.set(t.id,[]);
   byRow.get(t.id).push(c);
  }
 }
 // Only uniquely resolvable counterparts are linked. Never guess if two card
 // accounts have indistinguishable same-dollar payment credits.
 for(const c of candidates.sort((a,b)=>b.priority-a.priority||a.delta-b.delta)){
  if(assigned.has(c.a.id)||assigned.has(c.b.id))continue;
  const eligible=t=>{
   const list=(byRow.get(t.id)||[]).filter(x=>!assigned.has(x.a.id)&&!assigned.has(x.b.id));
   const best=Math.max(...list.map(x=>x.priority));
   const tied=list.filter(x=>x.priority===best).sort((x,y)=>x.delta-y.delta);
   return tied.length===1||tied[0]===c&&(tied.length===1||tied[1].delta>c.delta);
  };
  if(!eligible(c.a)||!eligible(c.b))continue;
  assigned.add(c.a.id);assigned.add(c.b.id);
  const group='transfer|'+[String(c.a.id),String(c.b.id)].sort().map(encodeURIComponent).join('|');
  for(const [t,peer] of [[c.a,c.b],[c.b,c.a]]){
   t.accountingKind=c.card?'card_payment':'internal_transfer';
   t.transferGroupId=group;t.pairedTransactionId=peer.id;
   t.reconciliationStatus='matched';t.classificationConfidence='Matched accounts';
  }
 }
 const purchases=output.filter(t=>t.accountingKind==='purchase');
 // Track how much of each uniquely identified source purchase has already
 // been credited. A single real purchase cannot justify more refund dollars
 // than were spent, even when multiple partial credits arrive separately.
 const creditedCents=new Map();
 // A bank credit needs no 'refund' text. Reconcile a unique earlier
 // same-account merchant purchase on cards, checking or savings.
 // Payment/transfer pairing runs first and excludes those entries here.
 for(const t of output.filter(r=>
  ['unclassified_card_credit','unclassified_credit'].includes(r.accountingKind)&&
  r.cashDirection==='in'&&!r.pairedTransactionId&&iso(r.date))
  .sort((a,b)=>a.date.localeCompare(b.date)||
  String(a.id).localeCompare(String(b.id)))){
  const original=cleanedRefundMerchant(t.merchant),creditCents=Math.round(Number(t.amount)*100);
  // Reconcile only earlier purchases on the SAME account and merchant.
  // A positive credit exceeding an original purchase (or its uncredited
  // remainder) is not proof of that merchant's refund.
  const merchantPurchases=original&&creditCents>0?purchases.filter(p=>
   p.accountId===t.accountId&&cleanedRefundMerchant(p.merchant)===original&&
   p.date<=t.date&&days(p.date,t.date)<=120):[];
  const candidates=merchantPurchases.filter(p=>
   Math.round(Number(p.amount)*100)-(creditedCents.get(String(p.id))||0)>=creditCents);
  // Exhausting other purchases does NOT turn a repeated merchant into a
  // single original purchase: partial credits still need independent proof.
  const singlePurchase=merchantPurchases.length===1&&candidates.length===1;
  // Explicitly described returns and uniquely matched card merchant returns
  // remain supported. With multiple same-merchant purchases, also require
  // high-confidence bank category evidence and no card-payment counterpart.
  // An identical posted merchant charge shortly before the credit is
  // independent refund evidence, even for a repeat-purchase merchant. Never
  // choose between two same-dollar source purchases or infer an issuer credit
  // from merchant identity alone.
  const exact=candidates.filter(p=>days(p.date,t.date)<=35&&
   Math.abs(Number(p.amount)-Number(t.amount))<.011);
  const exactMatch=exact.length===1?exact[0]:null;
  const evidenced=merchantPurchases.length>1&&supportedMerchantRefund(t,candidates);
  if(singlePurchase||exactMatch||evidenced){
   t.accountingKind='refund';
   t.classificationConfidence=exactMatch?'Unique same-amount merchant return':
    evidenced?'Bank category and matching merchant purchases':'Matched single merchant purchase';
   // Attribute a credit allowance only when ONE source purchase is known.
   // Multiple-purchase bank-supported returns do not invent allocation.
   const uniqueSource=exactMatch||singlePurchase?exactMatch||candidates[0]:null;
   if(uniqueSource)creditedCents.set(String(uniqueSource.id),
    (creditedCents.get(String(uniqueSource.id))||0)+creditCents);
   const sourcePurchases=exactMatch?[exactMatch]:candidates;
   const categories=[...new Set(sourcePurchases.map(p=>state?.categoryOverrides?.[p.id]||p.category)
    .filter(c=>c&&!['Uncategorized','Transfer','Income','Savings'].includes(c)))];
   const pfc=t.personal_finance_category||t.source?.personalFinanceCategory||{};
   const providerCategory=root.HouseholdCategorization?.pfcCategory?.(pfc);
   if(categories.length===1&&categories[0]!=='Other')
    t.refundSuggestedCategory=categories[0];
   else if(providerCategory)t.refundSuggestedCategory=providerCategory;
   const manual=state?.categoryOverrides?.[t.id];
   const invalid=['Transfer','Income','Savings'].includes(manual||t.category);
   const reviewed=!!manual&&!['Transfer','Income','Savings','Uncategorized'].includes(manual);
   if(invalid||!exactMatch&&merchantPurchases.length>1&&
      (categories.length!==1||categories[0]==='Other')&&!reviewed)
    t.reconciliationStatus='needs-review';
  }
 }
 // Owner decisions are stored apart from immutable Plaid facts. A unique
 // verified linked settlement or proven refund always wins. Unmatched card
 // credits may be marked merchant refunds or card payments, but never income.
 const kindDecisions=state?.reviews?.transactionKinds||{};
 for(const t of output)if(
  ['unclassified_credit','unclassified_card_credit'].includes(t.accountingKind)&&
  !t.pairedTransactionId&&t.cashDirection==='in'){
  const approved=kindDecisions[t.id],isCard=t.accountingKind==='unclassified_card_credit';
  if((isCard?['refund','card_payment','transfer']:['income','refund','transfer']).includes(approved)){
   t.accountingKind=approved==='transfer'?'confirmed_transfer':approved;
   t.reconciliationStatus='confirmed';
   t.classificationConfidence='Owner confirmed';
  }
 }
 for(const t of output){
  if(['card_payment','internal_transfer'].includes(t.accountingKind)){
   if(t.reconciliationStatus!=='matched'&&t.reconciliationStatus!=='confirmed'){
    t.reconciliationStatus=(byRow.get(t.id)||[]).length?'ambiguous':'unmatched';
    t.classificationConfidence=t.reconciliationStatus==='ambiguous'?'Needs review':'Description';
   }
   t.type='transfer';
  }else if(t.accountingKind==='refund'){
   t.type='refund';
   // A verifiable same-account matching purchase is enough to recover a refund's
   // category; otherwise retain the bank category / user override for review.
   if((!t.category||t.category==='Other')&&iso(t.date)){
    const target=cleanedRefundMerchant(t.merchant);
    const possibilities=purchases.filter(p=>p.accountId===t.accountId&&
     cleanedRefundMerchant(p.merchant)===target&&p.date<=t.date&&days(p.date,t.date)<=120);
    possibilities.sort((a,b)=>b.date.localeCompare(a.date));
    const exact=possibilities.filter(p=>days(p.date,t.date)<=35&&
     Math.abs(Number(p.amount)-Number(t.amount))<.011);
    const matched=exact.length===1?exact[0]:possibilities.length===1?possibilities[0]:null;
    if(matched)t.category=state?.categoryOverrides?.[matched.id]||matched.category||'Other';
    else if(possibilities.length>1){t.reconciliationStatus='needs-review';t.classificationConfidence='Multiple possible refund purchases';}
   }
  }else if(t.accountingKind==='unclassified_credit'){
   // Positive checking/savings activity remains visible in the actual cash
   // balance, but is not earned income, a refund, or recurrence evidence.
   t.type='transfer';t.reconciliationStatus='needs-review';
   t.classificationConfidence='Incoming credit — confirm income, refund, or transfer';
  }else if(t.accountingKind==='confirmed_transfer'){
   t.type='transfer'; // Owner-confirmed, non-earning cash movement.
  }else if(t.accountingKind==='unclassified_card_credit'){
   // Still unproven after transfer pairing and merchant matching: surface
   // a positive credit for review, without guessing that it is a refund or
   // decreasing the card statement estimate for a possible payment.
   t.type='transfer';t.reconciliationStatus='needs-review';
   t.classificationConfidence='Card credit — confirm refund versus payment';
  }else if(t.accountingKind==='purchase'||t.accountingKind==='loan_payment')t.type='expense';
  else if(t.accountingKind==='income')t.type='income';
  else {t.type='transfer';t.reconciliationStatus='needs-review'}
  // Pending is a bank-observed transaction, not an additional forecast.
  // The bank status remains available for synchronization and audit only.
  if(t.type==='expense')t.spendingAmount=round(Number(t.amount)||0);
  if(t.type==='refund')t.spendingAmount=round(-Number(t.amount)||0);
  if(t.type==='income')t.earnedIncomeAmount=round(Number(t.amount)||0);
 }
 // Derived visual flags: match refunds to source purchases only with unique
  // same-account merchant evidence. Never edit bank rows or spending totals.
  const originalPurchases=output.filter(t=>t.type==='expense'&&iso(t.date)&&Number(t.amount)>0);
  const assignedCents=new Map();
  const postedCredits=output.filter(t=>t.type==='refund'&&iso(t.date)&&Number(t.amount)>0)
   .sort((a,b)=>a.date.localeCompare(b.date)||String(a.id).localeCompare(String(b.id)));
  for(const credit of postedCredits){
   const cents=Math.round(Number(credit.amount)*100),merchant=cleanedRefundMerchant(credit.merchant);
   if(!merchant||!Number.isSafeInteger(cents)||cents<=0)continue;
   const similar=originalPurchases.filter(t=>t.accountId===credit.accountId&&
    cleanedRefundMerchant(t.merchant)===merchant&&t.date<=credit.date&&days(t.date,credit.date)<=120);
   const eligible=similar.filter(t=>Math.round(Number(t.amount)*100)-
    (assignedCents.get(String(t.id))||0)>=cents);
   const exact=eligible.filter(t=>days(t.date,credit.date)<=35&&
    Math.abs(Math.round(Number(t.amount)*100)-cents)<=1);
   // Never infer a source solely because one of several purchases has funds
   // remaining. Repeated merchants need an independent unique amount match.
   const source=exact.length===1?exact[0]:
    similar.length===1&&eligible.length===1?eligible[0]:null;
   if(!source)continue;
   const sourceId=String(source.id),total=(assignedCents.get(sourceId)||0)+cents;
   assignedCents.set(sourceId,total);
   source.refundedAmountCents=total;
   source.refundStatus=total>=Math.round(Number(source.amount)*100)?
    'refunded':'partially-refunded';
   credit.refundOfTransactionId=sourceId;
  }
  // Bank-observed refunds and purchases reconcile regardless of bank status.
  // Exact account, amount and merchant checks still prevent guessed links.
  for(const t of output)if(t.type==='refund')t.refundStatus='refund-credit';
  // Amazon's completed merchant refund is a separate read-only display
  // claim. It must not fabricate a bank credit, net Budget or alter a card
  // statement. A bank-paired refund status always takes precedence.
  for(const t of originalPurchases){
   const r=state?.amazonRefunds?.[String(t.id)];
   if(!r||r.version!==1||r.source!=='amazon-browser'||
      r.accountId!==t.accountId||
      r.purchaseCents!==Math.round(Number(t.amount)*100)||
      !Number.isSafeInteger(r.amountCents)||r.amountCents<=0||
      r.amountCents>r.purchaseCents||!iso(r.date)||r.date<t.date)continue;
   if(!t.refundStatus){
    t.refundStatus='amazon-credited';
    t.refundedAmountCents=r.amountCents;
   }
  }
  const issues=output.filter(t=>['ambiguous','unmatched','needs-review'].includes(t.reconciliationStatus)).map(t=>({
  id:t.id,accountId:t.accountId,date:t.date,merchant:t.merchant,amount:t.amount,
  status:t.reconciliationStatus,kind:t.accountingKind,
  reason:t.reconciliationStatus==='ambiguous'?'Several plausible transfer counterparts: confirm manually':
   t.reconciliationStatus==='unmatched'?'Transfer counterpart not found: verify account coverage':
   t.accountingKind==='refund'?'Multiple possible source purchases: confirm refund category':
   t.accountingKind==='unclassified_credit'?'Incoming credit: confirm income, refund, or transfer':
   'Accounting classification requires confirmation'
 }));
 return {accounts:registry,transactions:output,issues,summary:{
  spending:round(output.reduce((s,t)=>s+t.spendingAmount,0)),
  income:round(output.reduce((s,t)=>s+t.earnedIncomeAmount,0)),
  refunds:round(output.filter(t=>t.type==='refund').reduce((s,t)=>s+Number(t.amount||0),0)),
  matchedTransfers:output.filter(t=>t.pairedTransactionId).length/2,
  unmatchedTransfers:output.filter(t=>t.type==='transfer'&&t.reconciliationStatus==='unmatched').length,
  needsReview:output.filter(t=>t.reconciliationStatus==='ambiguous'||t.reconciliationStatus==='needs-review').length
 }};
}
// The private Plaid adapter and all statement/report readers share this
// classification boundary. The provider's signed amount and source metadata
// remain immutable; reconciliation later adds paired-transfer evidence.
function classifyPlaidSource({amount,merchant,description,pfc},account,categorization){
 const name=String(merchant||''),bankNarrative=name+' '+String(description||name),
  code=String(pfc?.primary||'').toUpperCase(),lower=bankNarrative.toLowerCase(),
  incoming=Number(amount)<0,card=account?.type==='credit';
 const obligation=categorization?.loanBill?.({merchant:name,personal_finance_category:pfc});
 const payment=cardSettlementEvidence(bankNarrative,pfc,account,incoming?'in':'out');
 const earned=incoming&&!card&&recognizedIncome({
  merchant:name,personal_finance_category:pfc,source:{plaidAmount:amount}
 },account);
 const transfer=!earned&&(/^(?:TRANSFER_IN|TRANSFER_OUT)$/.test(code)||
  lower.includes('transfer to ')||lower.includes('transfer from ')||payment);
 const detailed=String(pfc?.detailed||'').toUpperCase();
 const refund=incoming&&(refundText.test(bankNarrative)||
  /(?:^|_)REFUND(?:_|$)|(?:^|_)RETURN(?:_|$)/.test(code+'_'+detailed)||obligation?.isBill);
 // An unlabeled checking credit is real cash, NOT evidence of earned income.
 // The derived accounting view will reconcile and queue it for Review.
 return {incoming,transfer,type:transfer?'transfer':
  refund||incoming&&card?'refund':incoming?(earned?'income':'transfer'):'expense'};
}

// Budget attribution is independent of the bank's category and posting date:
// a uniquely linked merchant refund reverses its purchase in the purchase's
// original budget month/category. Activity, statements, Plaid records and
// checking/card balances keep their real dates and signed amounts. The full
// as-of history must be supplied so cross-month credits are attributed once.
function manualRefundAttributions(allRows){
 const originals=new Map(allRows.filter(t=>t.type==='expense'&&t.purchaseAllocation).map(t=>[String(t.id),t]));
 const groups=new Map(),result=new Map();
 for(const credit of allRows.filter(t=>t.type==='refund'&&t.refundOfTransactionId)
   .sort((a,b)=>String(a.date).localeCompare(String(b.date))||String(a.id).localeCompare(String(b.id)))){
  const id=String(credit.refundOfTransactionId);
  if(!originals.has(id))continue;
  if(!groups.has(id))groups.set(id,[]);
  groups.get(id).push(credit);
 }
 for(const [id,credits] of groups){
  const original=originals.get(id),parts=original.purchaseAllocation.lines,total=original.purchaseAllocation.amountCents;
  const remaining=new Map(parts.map(l=>[l.category,l.cents]));
  const credited=credits.reduce((n,c)=>n+Math.round(Number(c.amount)*100),0);
  const full=credited===total;
  for(const credit of credits){
   const cents=Math.round(Number(credit.amount)*100),chosen=credit.manualRefundCategory;
   if(!Number.isSafeInteger(cents)||cents<=0)continue;
   let allocation=[];
   if(full){
    // The entire original purchase has been reversed. Allocate across remaining
    // original categories without inventing any extra refund or negative capacity.
    let left=cents;
    const ordered=[...remaining.keys()].sort((a,b)=>Number(b===chosen)-Number(a===chosen));
    for(const category of ordered){
     const use=Math.min(left,remaining.get(category));
     if(use){remaining.set(category,remaining.get(category)-use);allocation.push({category,cents:-use,title:''});left-=use}
    }
    if(left)allocation.push({category:'Uncategorized',cents:-left,title:''});
   }else if(chosen&&remaining.has(chosen)&&remaining.get(chosen)>=cents){
    remaining.set(chosen,remaining.get(chosen)-cents);
    allocation=[{category:chosen,cents:-cents,title:''}];
   }else allocation=[{category:'Uncategorized',cents:-cents,title:''}];
   result.set(String(credit.id),{parts:allocation,needsReview:allocation.some(p=>p.category==='Uncategorized'),
    categories:parts.map(p=>p.category)});
  }
 }
 return result;
}
function budgetAttributedRows(allRows,selectedRows){
 const originals=new Map(allRows.filter(t=>t.type==='expense'&&t.id!==undefined)
  .map(t=>[String(t.id),t]));
 const selected=new Set(selectedRows.map(t=>String(t.id)));
 const result=selectedRows.filter(t=>!(t.type==='refund'&&
  t.refundOfTransactionId&&originals.has(String(t.refundOfTransactionId))));
 const credited=new Map(),manualRefunds=manualRefundAttributions(allRows);
 const credits=allRows.filter(t=>t.type==='refund'&&t.refundOfTransactionId)
  .sort((a,b)=>String(a.date).localeCompare(String(b.date))||
   String(a.id).localeCompare(String(b.id)));
 const splitCents=(original,creditedCents)=>{
  const parts=original.purchaseAllocation?.lines||original.amazonAllocation?.lines,
   total=Math.round(Number(original.amount)*100);
  if(!Array.isArray(parts)||!parts.length||total<=0||
     parts.some(p=>!Number.isSafeInteger(p.cents)||p.cents<=0||
      typeof p.category!=='string')||
     parts.reduce((sum,p)=>sum+p.cents,0)!==total)return null;
  let remainder=creditedCents;
  return parts.map((p,i)=>{
   const cents=i===parts.length-1?remainder:
    Math.round(creditedCents*p.cents/total);
   remainder-=cents;
   return {category:p.category,cents,title:p.title||''};
  });
 };
 for(const credit of credits){
  const original=originals.get(String(credit.refundOfTransactionId));
  if(!original)continue; // Unmatched credits retain current-month Review behavior.
  const value=Math.round(Number(credit.amount)*100),total=Math.round(Number(original.amount)*100);
  const before=credited.get(String(original.id))||0;
  if(!Number.isSafeInteger(value)||value<=0||before+value>total)continue;
  credited.set(String(original.id),before+value);
  if(!selected.has(String(original.id)))continue;
  const beforeParts=splitCents(original,before),afterParts=splitCents(original,before+value);
  const manual=manualRefunds.get(String(credit.id));
  const budgetRefundParts=manual?manual.parts:beforeParts&&afterParts?
   afterParts.map((part,i)=>({...part,cents:beforeParts[i].cents-part.cents})).filter(p=>p.cents):null;
  result.push({...credit,date:original.date,category:original.category||'Other',
   refundBankDate:credit.date,
   ...(budgetRefundParts?{budgetRefundParts}:{}),
   ...(manual?.needsReview?{splitRefundNeedsReview:true}:{})});
 }
 return result;
}

// One signed, integer-cent reporting contract. Reconciliation classifies
// purchases/refunds/transfers first; selectors use these measures rather than
// independently deciding whether an item is spending or earned income.
function cardActivityCents(row){
 if(!row||row.pairedTransactionId||
  ['card_payment','internal_transfer'].includes(row.accountingKind)||
  !['expense','refund'].includes(row.type))return 0;
 const value=Math.round(Math.abs(Number(row.amount))*100);
 if(!Number.isFinite(value))return 0;
 return row.type==='refund'?-value:value;
}
function categorizedOutflowCents(t){
 if(!t||t.pairedTransactionId||t.type!=='transfer'||
    t.cashDirection!=='out'||t.method!=='manual'||
    t.reconciliationStatus==='ambiguous'||
    ['card_payment','unclassified_card_credit'].includes(t.accountingKind)||
    t.accountType==='credit'||t.accountType==='loan'||
    ['Uncategorized','Income','Transfer','Savings'].includes(String(t.category||'')))
  return 0;
 const value=Math.round(Number(t.amount)*100);
 return Number.isFinite(value)&&value>0?value:0;
}
// A uniquely linked, owner-confirmed external bill may arrive from Plaid
// as an unpaired generic transfer. It is spending for Budget reporting only,
// without changing the original bank record or treating all transfers as bills.
function confirmedBillTransferCents(row,settlements,confirmedBill){
 if(!confirmedBill?.verified||!confirmedBill?.rule||!row||row.pairedTransactionId||
    settlements?.has(String(row.id))||row.accountingKind!=='internal_transfer'||
    row.type!=='transfer'||row.cashDirection!=='out'||
    row.accountType==='credit'||row.accountType==='loan')return 0;
 const rule=confirmedBill.rule;
 if(rule.kind==='movement'||!(rule.type==='expense'||
    rule.type==='transfer'&&rule.cashDirection==='out')||
    String(rule.accountId||rule.fromAccountId)!==String(row.accountId))return 0;
 const value=Math.round(Number(row.amount)*100);
 return Number.isSafeInteger(value)&&value>0?value:0;
}
function reportingMeasures(row,settlements,confirmedBill=null){
 const settled=Boolean(row&&settlements?.has(String(row.id))),
  purchaseCents=settled?0:cardActivityCents(row),
  manualOutflowCents=settled?0:categorizedOutflowCents(row),
  linkedBillCents=settled?0:confirmedBillTransferCents(row,settlements,confirmedBill),
  scheduledOutflowCents=!purchaseCents&&!manualOutflowCents?linkedBillCents:0,
  // Kept for older UI consumers; pending now belongs in actual spending.
  provisionalPendingSpendingCents=0;
 let postedIncomeCents=0;
 if(row&&!row.pairedTransactionId&&row.type==='income'&&
    !['card_payment','internal_transfer'].includes(row.accountingKind)){
  const value=Math.round(Math.abs(Number(row.amount))*100);
  if(Number.isSafeInteger(value))postedIncomeCents=value;
 }
 return {purchaseCents,manualOutflowCents,
  postedSpendingCents:purchaseCents+manualOutflowCents+scheduledOutflowCents,
  provisionalPendingSpendingCents,postedIncomeCents};
}
// A card repayment or an internal account transfer never creates a second
// expense in forecast reports; the canonical balance engine owns its legs.
function forecastSpendingCents(event){
 if(event?.kind!=='event'||!['expense','refund'].includes(event.type)||
  event.transferGroupId)return 0;
 const value=Math.round(Number(event.amount)*100);
 return Number.isSafeInteger(value)&&value>0?(event.type==='refund'?-value:value):0;
}

// A generic payment reference is not enough to infer a checking-to-card
// settlement. It must match ONE opposite-side card credit by amount/date.
function budgetCardSettlementIds(rows){
 const ids=new Set(),cardCredits=new Map(),cashDebits=[];
 const cents=t=>Math.round(Number(t.amount)*100),
  day=t=>Date.parse(String(t.date||'')+'T12:00:00Z'),
  matched=t=>Boolean(t.pairedTransactionId),
  isIn=t=>t.cashDirection==='in'&&t.accountType==='credit'&&
   ['card_payment','internal_transfer','unclassified_card_credit'].includes(t.accountingKind),
  isOut=t=>t.cashDirection==='out'&&t.accountType!=='credit'&&
   t.accountType!=='loan'&&['expense','transfer'].includes(t.type),
  paymentHint=t=>{
   const source=String(t.merchant||'')+' '+String(t.description||'') ,
    pfc=t.personal_finance_category||t.source?.personalFinanceCategory||{},
    category=String(pfc.detailed||'').toUpperCase();
   return /\b(?:payment|pmt|pymt|autopay|auto\s?pay|bill\s?pay|paybill|e-?pay)\b/i.test(source)||
    /CREDIT_CARD_PAYMENT|CARD_PAYMENT/.test(category);
  };
 for(const row of rows||[]){
  if(!row||matched(row)||!Number.isFinite(cents(row))||cents(row)<=0||
     !Number.isFinite(day(row)))continue;
  if(isIn(row)){
   if(!cardCredits.has(cents(row)))cardCredits.set(cents(row),[]);
   cardCredits.get(cents(row)).push(row);
  }else if(isOut(row)&&paymentHint(row))cashDebits.push(row);
 }
 const choices=new Map();
 for(const debit of cashDebits){
  const matches=(cardCredits.get(cents(debit))||[]).filter(credit=>
   credit.accountId!==debit.accountId&&Math.abs(day(credit)-day(debit))<=5*86400000);
  if(matches.length===1){
   const credit=matches[0],key=String(credit.id);
   if(!choices.has(key))choices.set(key,[]);
   choices.get(key).push(debit);
  }
 }
 for(const [id,matches] of choices)if(matches.length===1){
  ids.add(String(matches[0].id));ids.add(id);
 }
 return ids;
}
const api={accountType,registerAccounts,accountsFor,reconcile,recognizedIncome,
 classifyPlaidSource,cardActivityCents,categorizedOutflowCents,
 reportingMeasures,forecastSpendingCents,budgetCardSettlementIds,budgetAttributedRows,manualRefundAttributions};
root.HouseholdAccounting=api;
if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof window!=='undefined'?window:globalThis);

'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');

// Execute the actual Review queue with fictional decisions. This directly
// protects the top-bar badge, active filter totals and ignored archives.
const source=fs.readFileSync(path.join(__dirname,'../planner.js'),'utf8');
const start=source.indexOf('function reviewQueue(');
const end=source.indexOf('function updateReviewTabCount(',start);
assert.ok(start>=0&&end>start,'Review queue is present in the planner');
let recommendations=[
 {key:'legacy-ignored',status:'ignored',activeLegacyStreams:['old-1']},
 {key:'legacy-pending',status:'pending',activeLegacyStreams:['old-2']},
 {key:'ordinary-ignored',status:'ignored',activeLegacyStreams:[]},
 {key:'ordinary-pending',status:'pending',activeLegacyStreams:[]},
 {key:'already-scheduled',status:'scheduled',activeLegacyStreams:[]}
];
const preferences={predictions:{
 overdueReviewDismissals:{dismissed:'2026-11-25'},
 futureTransactionEdits:{skipped:{skipped:true}}
}};
const context={
 legacyReviewKey:seriesKey=>'legacy-estimate|'+encodeURIComponent(String(seriesKey)),
 state:()=>preferences,
 reviewCategoryDecisionKey:item=>JSON.stringify([String(item.kind),String(item.id),item.kind==='transaction'?String(item.accountId||''):'']),
 repeatedRecommendations:()=>recommendations,
 model:{categoryReviewQueue:()=>({transactions:[{}],plans:[{}]})}
};
vm.runInNewContext(source.slice(start,end)+'\nthis.getReviewQueue=reviewQueue;',context);
const bundle={
 overduePayments:[
  {key:'dismissed',expectedDate:'2026-11-25'},
  {key:'active',expectedDate:'2026-11-28'},
  {key:'skipped',expectedDate:'2026-11-27'}
 ],
 recurrenceMigration:{approvedOnly:false,legacySeries:[
  {seriesKey:'old-1'},{seriesKey:'old-2'}
 ]}
};
const queue=()=>context.getReviewQueue(bundle,{});
let q=queue();
assert.equal(q.legacyItems.length,2,'Both old estimate records remain accessible');
assert.equal(q.legacyPending.length,1,'Only undecided earlier estimates are actionable');
assert.equal(q.legacyIgnored.length,1,'Ignored earlier estimates remain reversible');
assert.equal(q.ignored.length,1,'Ignored new suggestions remain reversible');
assert.equal(q.ignoredOverdue.length,1,'Dismissed due-date warnings remain reversible');
assert.equal(q.decisionsNeeded,1);
assert.equal(q.pending.length,1);
assert.equal(q.overdue.length,1);
assert.equal(q.categoryCount,2);
assert.equal(q.outstanding,5,'Only actionable legacy, suggestion, overdue and category tasks count');
assert.equal(q.outstanding,
 q.legacyPending.length+q.pending.length+q.overdue.length+q.categoryCount,
 'The header badge and Review sections share the same actionable queue');
recommendations=recommendations.map(r=>r.key==='legacy-ignored'?{...r,status:'pending'}:r);
q=queue();
assert.equal(q.legacyPending.length,2,'Undoing legacy Ignore reopens one decision');
assert.equal(q.outstanding,6,'Legacy Ignore undo increases the badge by exactly one');
recommendations=recommendations.map(r=>r.key==='ordinary-ignored'?{...r,status:'pending'}:r);
q=queue();
assert.equal(q.outstanding,7,'Restoring an ignored suggestion reopens one task');
preferences.predictions.overdueReviewDismissals={};
q=queue();
assert.equal(q.outstanding,8,'Restoring an ignored overdue alert reopens one task');
bundle.recurrenceMigration.approvedOnly=true;
q=queue();
assert.equal(q.legacyItems.length,0,'Saved-predictions-only mode has no legacy action queue');
assert.equal(q.outstanding,6,'Switching modes does not re-count ignored legacy history');

// Category dismissal is a distinct persisted choice, not temporary Skip for now.
// A category-heavy queue with 19 previously dismissed transactions must not
// turn into 19 outstanding tasks after reload or bank-refresh recomputation.
const makeIssue=i=>({kind:'transaction',id:'fictional-'+i,accountId:'demo',category:'Other'});
let backlog=Array.from({length:19},(_,i)=>makeIssue(i));
context.model.categoryReviewQueue=()=>({transactions:backlog,plans:[]});
recommendations=[{key:'ordinary-pending',status:'pending',activeLegacyStreams:[]}];
bundle.recurrenceMigration.approvedOnly=true;
bundle.overduePayments=[{key:'active',expectedDate:'2026-11-28'}];
preferences.predictions.overdueReviewDismissals={};
const catKey=context.reviewCategoryDecisionKey;
preferences.predictions.categoryReviewDismissals=Object.fromEntries(
 backlog.map(item=>[catKey(item),'dismissed']));
q=queue();
assert.equal(q.categoryCount,0,'All 19 saved dismissals are excluded from category backlog');
assert.equal(q.ignoredCategoryIssues.transactions.length,19,
 'Dismissed categories remain accessible in an archive');
assert.equal(q.outstanding,2,'Only one suggestion and one payment remain actionable');
delete preferences.predictions.categoryReviewDismissals[catKey(backlog[4])];
q=queue();
assert.equal(q.categoryCount,1,'Undo one category dismissal restores exactly one task');
assert.equal(q.outstanding,3);
preferences.predictions.categoryReviewDismissals[catKey(backlog[4])]='dismissed';
backlog=[...backlog,{kind:'transaction',id:'fictional-0',accountId:'separate-account',category:'Other'}];
q=queue();
assert.equal(q.categoryCount,1,
 'A same-ID bank transaction on another account is never suppressed by dismissal');
assert.equal(q.outstanding,3);
console.log('PASS ignored suggestions, category dismissals, dismissed alerts and legacy estimates never inflate Things to check; undo restores one task');

// Ignoring the initial overdue reminder must not hide the new skipped alert.
bundle.overduePayments=[{key:'auto-test',expectedDate:'2026-11-18',autoSkipped:true}];
preferences.predictions.overdueReviewDismissals={'auto-test':'2026-11-18'};
assert.equal(queue().overdue.length,1);
preferences.predictions.overdueReviewDismissals['auto-test|auto-skipped']='2026-11-18';
assert.equal(queue().overdue.length,0);
assert.equal(queue().ignoredOverdue.length,1);

'use strict';
const assert=require('node:assert/strict');
const {observe,issue,summary}=require('../pilot/forecast-accuracy.cjs');
const {project}=require('../planner-core.js');
const date='2026-01-01';
const bank={id:'checking',type:'depository',subtype:'checking',current:101,available:100};
const accounts=[{...bank,balanceAsOf:date}];
const projection=project({accounts,connected:true,asOf:date},[],90);
const ready={asOf:date,bundle:{projection}};
let history=observe([],accounts,date);
history=issue(history,ready);
assert.equal(history[0].targets.length,5);
const saved=structuredClone(history[0].targets);
projection.accounts[0].series[7].balance+=300;
assert.equal(issue(history,ready),history);
history=observe(history,[{...bank,available:95}],date);
assert.deepEqual(history[0].targets,saved);
for(const [days,actual] of [[7,80],[14,110],[30,null],[60,0],[90,100]]){
 const target=saved.find(t=>t.days===days);
 history=observe(history,[{...bank,available:actual},{...bank,id:'other',available:9999}],target.date);
}
const metrics=summary(history,bank.id);
assert.deepEqual(metrics.map(m=>m.meanError),[20,-10,null,100,0]);
assert.deepEqual(metrics.map(m=>m.meanAbsoluteError),[20,10,null,100,0]);
assert.deepEqual(metrics.map(m=>m.count),[1,1,0,1,1]);
assert.ok(summary(history,'other').every(m=>m.count===0&&m.issued===0));
assert.equal(observe(history,accounts,'2028-01-01').length,1);
console.log('PASS immutable as-issued horizons, observed-date coverage, balance basis, bias and privacy scope');

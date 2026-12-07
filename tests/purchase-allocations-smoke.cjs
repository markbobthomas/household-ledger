'use strict';
const assert=require('node:assert/strict');
const A=require('../purchase-allocations.js');
function runTests(A,assert){
 const names=['Groceries','Household','Clothing','Other','Dining'],start=A.start(10023,names[0],names[1]);
 let d=A.adjust(start,names[1],3400,true);d=A.add(d,names[2]);d=A.adjust(d,names[2],1823);
 assert.equal(d.lines[0].cents,4800);assert.equal(d.lines[1].cents,3400);
 assert.equal(d.lines[2].cents,1823);assert.equal(A.parseExact('32.47'),3247);
 assert.equal(A.parseExact('0.009'),null);assert.equal(A.parseExact('1e2'),null);
 assert.equal(A.parseExact('2.5'),250);
 assert.equal(A.validate(d,10023,names),true);assert.equal(A.validate(d,10024,names),false);
 assert.equal(A.validate({...d,lines:[...d.lines,{category:names[1],cents:0}]},10023,names),false);
 assert.equal(A.validate({...d,lines:[{category:'Transfer',cents:10000},{category:'Other',cents:23}],remainder:'Transfer'},10023,[...names,'Transfer']),false);
 const switched=A.changeRemainder(d,names[2]);assert.deepEqual(switched.lines,d.lines);
 const renamed=A.replace(switched,names[1],names[4]);assert.equal(renamed.lines[1].cents,3400);
 const removed=A.remove(renamed,names[4]);assert.equal(removed.lines.find(l=>l.category===names[2]).cents,5223);
 assert.throws(()=>A.adjust(d,names[1],10024));assert.throws(()=>A.remove(d,names[0]));assert.throws(()=>A.prepareSave(start,10023,names));
 assert.equal(A.eligible({type:'transfer',amount:100}),false);assert.equal(A.eligible({type:'expense',amount:100,pending:true}),true);
 let seed=3812;const random=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n};
 for(let i=0;i<12000;i++){
  const total=1+random(1000000);
  let s=A.start(total,names[0],names[1]);
  for(const name of names.slice(2))s=A.add(s,name);
  for(let k=0;k<8;k++){
   const index=random(names.length),name=names[index];
   if(name===s.remainder){s=A.changeRemainder(s,names[(index+1)%names.length]);continue}
   const before=JSON.stringify(s),old=s,rem=s.lines.find(x=>x.category===s.remainder),cur=s.lines[index];
   s=A.adjust(s,name,random(cur.cents+rem.cents+1),!!random(2));
   assert.equal(JSON.stringify(old),before);
   assert.equal(s.lines.reduce((a,l)=>a+l.cents,0),total);
   for(const l of old.lines)if(l.category!==name&&l.category!==old.remainder)assert.equal(s.lines.find(x=>x.category===l.category).cents,l.cents);
   assert.ok(s.lines.every(l=>Number.isSafeInteger(l.cents)&&l.cents>=0));
  }
 }
}
runTests(A,assert);
console.log('PASS manual purchase allocation model (12,000 randomized drafts)');

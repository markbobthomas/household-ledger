'use strict';
/* Palette and private-server contract checks; fictional values only. */
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..'),theme=require('../theme-colors.js');
for(const key of theme.keys){
 const choices=theme.palettes[key];
 assert.equal(choices.length,12,key+' must provide 12 named choices');
 assert.equal(new Set(choices.map(c=>c.hex)).size,12,key+' options are distinct');
 assert.ok(choices.some(c=>c.hex===theme.defaults[key]),key+' default must be selectable');
 assert.ok(choices.every(c=>/^[#][a-f0-9]{6}$/.test(c.hex)&&c.name.length>0));
}
// Large visible light/dark and tone differences are intentional, not 12 near
// duplicates. Check pairwise RGB separation and WCAG luminance range.
const channels=hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
const luminance=hex=>channels(hex).map(n=>{
 const v=n/255;return v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4;
}).reduce((sum,c,i)=>sum+c*[0.2126,0.7152,0.0722][i],0);
for(const key of theme.keys){
 const colors=theme.palettes[key].map(choice=>choice.hex),lumas=colors.map(luminance);
 assert.ok(Math.max(...lumas)-Math.min(...lumas)>0.4,key+' should span pale and deep shades');
 const minSeparation=Math.min(...colors.flatMap((color,i)=>colors.slice(i+1).map(other=>{
  const a=channels(color),b=channels(other);
  return Math.hypot(...a.map((channel,j)=>channel-b[j]));
 })));
 assert.ok(minSeparation>18,key+' swatches must be visually varied, not near duplicates');
}
// The prior release had several close shades. Existing household selections
// remain valid, and their exact color is not silently replaced on reload.
const prior={pink:'#d9a2b5',green:'#557d67',accent:'#ad95bf'};
assert.ok(theme.keys.every(key=>!theme.palettes[key].some(x=>x.hex===prior[key])));
assert.equal(theme.valid(prior),true);
assert.deepEqual(theme.normalize(prior),prior);
assert.deepEqual(theme.normalize({green:'#335d4e'}),{...theme.defaults,green:'#335d4e'});
assert.equal(theme.valid(theme.defaults),true);
assert.deepEqual(theme.normalize(undefined),theme.defaults);
assert.deepEqual(theme.normalize({green:'#335d4e'}),{...theme.defaults,green:'#335d4e'});
for(const bad of [null,[],{pink:'#ff0000'},{green:'red'},{accent:'url(javascript:...)'},
 {pink:'#e7afc0',unknown:'#000000'}]){
 assert.equal(theme.valid(bad),false,'Reject arbitrary CSS or unknown palette fields');
 assert.deepEqual(theme.normalize(bad),theme.defaults,'Invalid preferences cannot affect CSS');
}
const planner=fs.readFileSync(path.join(root,'planner.js'),'utf8');
assert.match(planner,/data-ledger-theme-color/);
assert.match(planner,/saveThemeColor\(key,hex\)/);
assert.match(planner,/themeColors:p\.themeColors/);
assert.match(planner,/themeColors:_visualTheme,\s*categoryReviewDismissals:_dismissalOnly,\.\.\.forecastPrefs/);
const server=fs.readFileSync(path.join(root,'pilot/server.cjs'),'utf8');
assert.match(server,/themeColors,categoryReviewDismissals,\.\.\.financial/);
assert.match(server,/theme-colors[.]js'\)\.valid\(colors\)/);
assert.match(server,/renderIcon\(requestPath\.slice\(1\),theme\)/);
assert.match(server,/renderLiteManifest\(theme\)/);
assert.match(server,/renderFullManifest\(theme\)/);
assert.match(server,/'\/manifest[.]webmanifest':'application\/manifest[+]json'/);
assert.match(planner,/config[.]assetVersion\(selected\)/);
assert.match(planner,/manifest[.]webmanifest[?]v=/);
assert.equal(theme.assetVersion({pink:'#f49ccc',green:'#132c22'}),
 'palette-v2-f49ccc-132c22');
assert.match(server,/'Cache-Control':'no-store'/);
assert.match(server,/--ledger-'\+key\+':'\+color/);
const css=fs.readFileSync(path.join(root,'brand-palette.css'),'utf8');
assert.match(css,/--ledger-accent:/);
assert.ok(!/var\(--ledger-accent\)/.test(
 fs.readFileSync(path.join(root,'planner.css'),'utf8')+
 fs.readFileSync(path.join(root,'ledger-interface.css'),'utf8')+
 fs.readFileSync(path.join(root,'pilot/category-share.html'),'utf8')),
 'Third theme color is saved but intentionally not used in the UI');
console.log('PASS 12x3 allowlisted palettes, encrypted-prefs UI and shared server theme path');

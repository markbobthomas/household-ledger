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
assert.match(planner,/themeColors:_visualTheme,\.\.\.forecastPrefs/);
const server=fs.readFileSync(path.join(root,'pilot/server.cjs'),'utf8');
assert.match(server,/themeColors,\.\.\.financial/);
assert.match(server,/theme-colors[.]js'\)\.valid\(colors\)/);
assert.match(server,/renderIcon\(requestPath\.slice\(1\),theme\)/);
assert.match(server,/renderLiteManifest\(theme\)/);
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

'use strict';
/* Fictional, dependency-free palette and install-icon regression. */
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const root=path.resolve(__dirname,'..');
const brand=require('../scripts/brand-icons.cjs');
assert.deepEqual(brand.palette(),{pink:'#ff0a9f',green:'#8bdcab'});
assert.equal(brand.verifyIcons(),true,'All sizes and Lite manifest match the one CSS palette');
const css=fs.readFileSync(path.join(root,'brand-palette.css'),'utf8');
assert.equal((css.match(/--ledger-pink:\s*#[a-fA-F0-9]{6}/g)||[]).length,1);
assert.equal((css.match(/--ledger-green:\s*#[a-fA-F0-9]{6}/g)||[]).length,1);
for(const file of ['index.html','pilot/category-share.html','pilot/login.html',
                   'pilot/ai-review.html','pilot/amazon-import.html','pilot/index.html']){
 const source=fs.readFileSync(path.join(root,file),'utf8');
 assert.match(source,/brand-palette[.]css[?]v=theme-choices-v1/,file+' loads canonical brand CSS');
 assert.doesNotMatch(source,/#f02e8c|#f42584|#ff1493/i,file+' must not hardcode another pink');
}
const fullIndex=fs.readFileSync(path.join(root,'index.html'),'utf8');
const plannerStyle=fs.readFileSync(path.join(root,'planner.css'),'utf8');
const budgetStyle=fs.readFileSync(path.join(root,'ledger-budget.css'),'utf8');
assert.ok(fullIndex.indexOf('planner.css?v=')<fullIndex.indexOf('ledger-budget.css?v=')&&
 fullIndex.indexOf('ledger-budget.css?v=')<fullIndex.indexOf('ledger-interface.css?v='),
 'Budget CSS is loaded after general planner rules and before final interface overrides');
assert.match(budgetStyle,/compact Full Budget parity with Lite/);
assert.doesNotMatch(plannerStyle,/compact Full Budget parity with Lite/,
 'Extracted overrides must not remain duplicated in planner.css');
const styles=fs.readFileSync(path.join(root,'ledger-interface.css'),'utf8');
assert.match(styles,/--budget-over-pink:var\(--ledger-pink\)/);
assert.match(styles,/history-budget-fill\{\s*background:var\(--ledger-budget-under\)!important/);
assert.match(styles,/history-budget-track[.]over [.]history-budget-fill\{\s*background:var\(--ledger-budget-over\)!important/);
assert.match(styles,/history-budget-summary-track>span\{\s*background:var\(--ledger-budget-under\)!important/);
assert.match(styles,/history-budget-summary-track[.]over>span\{\s*background:var\(--ledger-budget-over\)!important/);
assert.ok(styles.includes('[data-history-category-insights] .history-budget-track .history-budget-fill'),
 'The high-specificity legacy category rules must be explicitly overridden');
assert.ok(styles.includes('background:var(--ledger-pink) var(--ledger-icon-url)'),
 'Full Ledger header must use the dynamic theme icon URL');
const lite=fs.readFileSync(path.join(root,'pilot/category-share.html'),'utf8');
assert.match(lite,/--lite-budget-under:var\(--ledger-budget-under\)/);
assert.match(css,/--ledger-budget-under:var\(--ledger-green\)/);
assert.match(lite,/--lite-budget-over:var\(--ledger-budget-over\)/);
assert.match(css,/--ledger-budget-over:var\(--ledger-pink\)/);
for(const name of ['lite.webmanifest','manifest.webmanifest']){
 const staticManifest=JSON.parse(fs.readFileSync(path.join(root,name),'utf8'));
 assert.equal(staticManifest.theme_color,brand.palette().pink);
 assert.ok(staticManifest.icons.every(icon=>icon.src.includes('palette-v2-ff0a9f-8bdcab')));
}
const selected={pink:'#f49ccc',green:'#132c22'};
const customizedFull=JSON.parse(brand.renderFullManifest(selected).toString());
const customizedLite=JSON.parse(brand.renderLiteManifest(selected).toString());
for(const manifest of [customizedFull,customizedLite]){
 assert.equal(manifest.theme_color,selected.pink);
 assert.ok(manifest.icons.every(icon=>icon.src.includes('palette-v2-f49ccc-132c22')));
}
assert.notDeepEqual(brand.renderIcon('ledger-icon.png',selected),
 brand.renderIcon('ledger-icon.png',{pink:'#e7afc0',green:'#406e56'}),
 'Changing saved colors must produce different house icon bytes');
for(const [name,size] of [['ledger-icon.png',180],['ledger-icon-192.png',192],['ledger-icon-512.png',512]]){
 const bytes=brand.renderIcon(name);
 assert.equal(bytes.readUInt32BE(16),size);
 assert.equal(bytes.readUInt32BE(20),size);
 assert.deepEqual(bytes,fs.readFileSync(path.join(root,name)),name+' was generated from shared palette');
}
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'ledger-brand-'));
try{
 fs.mkdirSync(path.join(tmp,'scripts'));fs.mkdirSync(path.join(tmp,'assets'));
 for(const p of ['brand-palette.css','lite.webmanifest',
  'scripts/brand-icons.cjs',
  'assets/house-icon-original-180.png','assets/house-icon-original-192.png',
  'assets/house-icon-original-512.png']){
  fs.copyFileSync(path.join(root,p),path.join(tmp,p));
 }
 const isolated=require(path.join(tmp,'scripts/brand-icons.cjs'));
 const before=isolated.renderIcon('ledger-icon-512.png');
 const cssPath=path.join(tmp,'brand-palette.css');
 let updated=fs.readFileSync(cssPath,'utf8').replace('#ff0a9f','#ff46b8').replace('#8bdcab','#7beeb4');
 fs.writeFileSync(cssPath,updated);
 assert.deepEqual(isolated.palette(),{pink:'#ff46b8',green:'#7beeb4'});
 assert.notDeepEqual(isolated.renderIcon('ledger-icon-512.png'),before,
  'Changing both CSS tokens alone must regenerate different icon bytes');
 assert.match(isolated.renderLiteManifest().toString(),/"theme_color": "#ff46b8"/,
  'Lite Android install manifest gets the CSS pink without a manual second edit');
}finally{fs.rmSync(tmp,{recursive:true,force:true})}
console.log('PASS centralized neon pink/mint green and generated Home Screen artwork');

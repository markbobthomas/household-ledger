'use strict';
// Deliver a ready-to-install ZIP from the exact deployed extension source.
// One codebase, two installation readmes. This never reads customer or bank data.
const fs=require('node:fs/promises');
const path=require('node:path');
const zlib=require('node:zlib');

const EXTENSION=path.resolve(__dirname,'../browser/amazon-ledger');
const SOURCE_FILES=Object.freeze([
 'manifest.json','background.js','popup.html','popup.js',
 'payment-scraper.js','scraper.js','README.md'
]);
const OPTIONS=Object.freeze({
 orion:{
  filename:'Ledger-Amazon-Orion.zip',
  readme:'INSTALL-ORION.txt',
  instructions:[
   'Ledger Amazon Payments Sync - ORION ON IPHONE (EXPERIMENTAL)',
   '',
   'This is an extension installer, not an Amazon order-history export.',
   'Orion iPhone extension APIs and real Amazon extraction are NOT verified.',
   '',
   '1. In Orion, enable Chrome extensions in Settings > Extensions.',
   '2. In iPhone Files > Downloads, tap this ZIP to extract amazon-ledger.',
   '3. Move the WHOLE amazon-ledger folder to On My iPhone > Orion > Extensions.',
   '4. Orion > Extensions > + > Install from File; select the folder or',
   '   manifest.json inside it. Confirm Ledger Amazon Payments Sync is listed.',
   '5. In Orion, sign in to Amazon Your Payments > Transactions and Ledger',
   '   in two separate tabs.',
   '6. From Ledger > Amazon purchases, copy the private Ledger address.',
   '   Open the extension, paste the address and tap Connect Ledger.',
   '7. Keep Amazon Payments visible and tap Sync now. If Amazon opens first,',
   '   let it load, reopen the extension, and tap Sync now again.',
   '8. Read Last sync result: only Notes saved > 0 confirms new Notes.',
   '   Verify a Possible Amazon Note in Ledger > Transactions > Activity.',
   '',
   'Keep automatic checks OFF on iPhone. If Orion stalls, use the manual',
   'Amazon order-history ZIP/CSV importer in Ledger. Do not retry endlessly.',
   'Extension reinstall may reset its saved connection, not bank data.'
  ].join('\n')+'\n'
 },
 chrome:{
  filename:'Ledger-Amazon-Chrome.zip',
  readme:'INSTALL-CHROME.txt',
  instructions:[
   'Ledger Amazon Payments Sync - CHROME / EDGE ON MAC OR WINDOWS',
   '',
   'This is an unpacked Chrome extension, not an Amazon shopping-data ZIP.',
   'Signed-in desktop Chrome scanning has been verified by the Ledger owner.',
   'Notes stay Possible when product identity is uncertain.',
   '',
   '1. Download this ZIP on your computer; extract the amazon-ledger folder.',
   '2. In Chrome open chrome://extensions (in Edge edge://extensions).',
   '3. Turn on Developer mode, then choose Load unpacked.',
   '4. Select the extracted amazon-ledger FOLDER containing manifest.json.',
   '   Do NOT select the ZIP and do NOT select manifest.json on its own.',
   '5. Pin Ledger Amazon Payments Sync from the browser Extensions menu.',
   '6. In that same Chrome/Edge profile, sign in to Amazon Your Payments',
   '   > Transactions and to your private Ledger website in another tab.',
   '7. Open Ledger > Amazon purchases, click Copy this Ledger address,',
   '   open the extension, paste it, and click Connect Ledger.',
   '8. Click Sync now ONCE in desktop Chrome/Edge; approve site access.',
   '   Scans use a dedicated temporary Payments tab and report date coverage.',
   '   Existing tabs are not changed or closed. Partial scans are labeled.',
   '9. Check Last sync result and verify Possible Amazon Notes in Ledger',
   '   > Transactions > Activity. A completed run with 0 Notes saved added none.',
   '',
   'Only after a successful signed-in manual run, you may optionally enable',
   'desktop scheduled checks. They work only while that browser is running.',
   'An unpacked extension update is optional while your version works:',
   'replace the extracted folder and reload Chrome to receive reliability fixes.'
  ].join('\n')+'\n'
 }
});
const crcTable=(()=>{const table=new Uint32Array(256);for(let i=0;i<256;i++){
 let c=i;for(let b=0;b<8;b++)c=c&1?0xedb88320^(c>>>1):c>>>1;
 table[i]=c>>>0;
}return table})();
function crc32(buf){
 let c=0xffffffff;
 for(const b of buf)c=crcTable[(c^b)&255]^(c>>>8);
 return (c^0xffffffff)>>>0;
}
function zip(entries){
 if(!entries.length||entries.length>50)throw Error('Invalid extension file count');
 const locals=[],central=[];let offset=0;
 // Fixed DOS timestamp makes bundles reproducible across requests.
 const dosDate=((2026-1980)<<9)|(11<<5)|29;
 for(const [name,data] of entries){
  if(!/^amazon-ledger\/[A-Za-z0-9._-]+$/.test(name))throw Error('Invalid ZIP entry name');
  const filename=Buffer.from(name,'ascii');
  if(data.length>2*1024*1024)throw Error('Oversized extension file');
  const packed=zlib.deflateRawSync(data,{level:6});
  const crc=crc32(data);
  const local=Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);
  local.writeUInt16LE(8,8);local.writeUInt16LE(dosDate,12);
  local.writeUInt32LE(crc,14);
  local.writeUInt32LE(packed.length,18);local.writeUInt32LE(data.length,22);
  local.writeUInt16LE(filename.length,26);
  const record=Buffer.alloc(46);
  record.writeUInt32LE(0x02014b50,0);record.writeUInt16LE(20,4);
  record.writeUInt16LE(20,6);record.writeUInt16LE(8,10);
  record.writeUInt16LE(dosDate,14);
  record.writeUInt32LE(crc,16);
  record.writeUInt32LE(packed.length,20);record.writeUInt32LE(data.length,24);
  record.writeUInt16LE(filename.length,28);record.writeUInt32LE(offset,42);
  locals.push(local,filename,packed);central.push(record,filename);
  offset+=local.length+filename.length+packed.length;
 }
 const directory=Buffer.concat(central);
 const end=Buffer.alloc(22);
 end.writeUInt32LE(0x06054b50,0);
 end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);
 end.writeUInt32LE(directory.length,12);end.writeUInt32LE(offset,16);
 return Buffer.concat([...locals,directory,end]);
}
async function bundle(kind){
 const spec=OPTIONS[kind];
 if(!spec)throw Error('Unknown extension package');
 const inputs=await Promise.all(SOURCE_FILES.map(async name=>{
  const data=await fs.readFile(path.join(EXTENSION,name));
  return ['amazon-ledger/'+name,data];
 }));
 // One shared source tree is deliberate; only the installation guide differs.
 inputs.push(['amazon-ledger/'+spec.readme,Buffer.from(spec.instructions,'utf8')]);
 const bytes=zip(inputs);
 if(bytes.length>512*1024)throw Error('Unexpected extension archive size');
 return {filename:spec.filename,bytes,files:inputs.length};
}
module.exports={bundle,SOURCE_FILES};

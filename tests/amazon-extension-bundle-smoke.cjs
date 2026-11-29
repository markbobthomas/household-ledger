'use strict';
// Real ZIP verification, not merely checking whether a download link exists.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const zlib=require('node:zlib');
const {bundle,SOURCE_FILES}=require('../pilot/amazon-extension-bundle.cjs');

function unzip(bytes){
 assert.equal(bytes.readUInt32LE(bytes.length-22),0x06054b50,'ZIP must end with EOCD');
 const count=bytes.readUInt16LE(bytes.length-12);
 const centralOffset=bytes.readUInt32LE(bytes.length-6);
 const result=new Map();let off=centralOffset;
 for(let i=0;i<count;i++){
  assert.equal(bytes.readUInt32LE(off),0x02014b50,'Valid central ZIP header');
  const method=bytes.readUInt16LE(off+10);
  const crc=bytes.readUInt32LE(off+16);
  const packedSize=bytes.readUInt32LE(off+20);
  const size=bytes.readUInt32LE(off+24);
  const nameLength=bytes.readUInt16LE(off+28);
  const extra=bytes.readUInt16LE(off+30);
  const comment=bytes.readUInt16LE(off+32);
  const local=bytes.readUInt32LE(off+42);
  const name=bytes.subarray(off+46,off+46+nameLength).toString('utf8');
  assert.match(name,/^amazon-ledger\/[A-Za-z0-9._-]+$/);
  assert(!result.has(name),'No duplicate archive names');
  assert.equal(bytes.readUInt32LE(local),0x04034b50,'Valid local ZIP header');
  const dataOffset=local+30+bytes.readUInt16LE(local+26)+bytes.readUInt16LE(local+28);
  assert.equal(method,8,'Compressed ZIP entries');
  const data=zlib.inflateRawSync(bytes.subarray(dataOffset,dataOffset+packedSize));
  assert.equal(data.length,size,'Original ZIP data length');
  let check=0xffffffff;
  for(const b of data){check^=b;for(let bit=0;bit<8;bit++)
   check=check&1?0xedb88320^(check>>>1):check>>>1}
  assert.equal((check^0xffffffff)>>>0,crc,'CRC32 validates content');
  result.set(name,data);
  off+=46+nameLength+extra+comment;
 }
 assert.equal(result.size,count);
 return result;
}
(async()=>{
 const bundles=[];
 for(const platform of ['orion','chrome']){
  const output=await bundle(platform);
  assert.equal(output.filename,'Ledger-Amazon-'+(platform==='orion'?'Orion':'Chrome')+'.zip');
  assert(output.bytes.length>4000&&output.bytes.length<512*1024,
   'Archive is a reasonably small direct download');
  const entries=unzip(output.bytes);
  assert.equal(entries.size,SOURCE_FILES.length+1);
  for(const name of SOURCE_FILES){
   const expected=await fs.readFile(path.resolve(__dirname,'../browser/amazon-ledger',name));
   assert.deepEqual(entries.get('amazon-ledger/'+name),expected,
    'Archive contains the current live extension source for '+name);
  }
  const meta=JSON.parse(entries.get('amazon-ledger/manifest.json').toString());
  assert.equal(meta.manifest_version,3);
  assert.match(meta.version,/^\d+\.\d+\.\d+$/);
  assert.equal(meta.name,'Ledger Amazon Payments Sync');
  const guide=entries.get('amazon-ledger/INSTALL-'+platform.toUpperCase()+'.txt')?.toString();
  assert(guide,'Browser-specific guide must exist');
  assert.match(guide,/Connect Ledger/);
  assert.match(guide,/Sync now/);
  assert.match(guide,/manifest\.json/);
  if(platform==='orion'){
   assert.match(guide,/Install from File/);
   assert.match(guide,/On My iPhone/);
   assert.match(guide,/automatic checks OFF/);
   assert(!entries.has('amazon-ledger/INSTALL-CHROME.txt'));
  }else{
   assert.match(guide,/chrome:\/\/extensions/);
   assert.match(guide,/Load unpacked/);
   assert.match(guide,/Developer mode/);
   assert.match(guide,/Sync now ONCE/,'Desktop ZIP must not tell user to tap twice');
   assert.doesNotMatch(guide,/first click opens Payments/);
   assert(!entries.has('amazon-ledger/INSTALL-ORION.txt'));
  }
  const same=await bundle(platform);
  assert.deepEqual(output.bytes,same.bytes,'ZIP output is deterministic');
  bundles.push(output);
 }
 assert.deepEqual(unzip(bundles[0].bytes).get('amazon-ledger/background.js'),
  unzip(bundles[1].bytes).get('amazon-ledger/background.js'),
  'Both packages use one shared extension implementation');
 await assert.rejects(bundle('missing'),/Unknown extension package/);
 console.log('PASS Orion/Chrome ZIP: real extraction, CRC, source parity, install guides, deterministic bundles');
})().catch(e=>{console.error(e);process.exitCode=1});

// Clean imported history: drop every coin that ever leaves the standard SOL bonding curve range (29.5..116 SOL virtual)
// (those are other-currency / special curves), then apply our per-coin consistency filter. rec_ext -> rec_ext_clean.
const fs=require('fs'),path=require('path'),zlib=require('zlib'),readline=require('readline');
const IN=path.join(__dirname,'..','pump3','rec_ext'),OUT=path.join(__dirname,'..','pump3','rec_ext_clean');fs.mkdirSync(OUT,{recursive:true});
const files=fs.readdirSync(IN).filter(f=>f.endsWith('.gz')).sort();
const lines=f=>readline.createInterface({input:fs.createReadStream(path.join(IN,f)).pipe(zlib.createGunzip())});
(async()=>{const bad=new Set();let tr=0;
  for(const f of files)for await(const l of lines(f)){const [,,ev]=JSON.parse(l);for(const e of ev)if(e.k=='t'){tr++;if(e.vSol>116e9||e.vSol<29.5e9)bad.add(e.mint)}}
  console.log('files',files.length,'trades',tr,'coins with non-standard curve',bad.size);
  const ACC=require('../pump3/consistency.js')();let kept=0,rej=0,dropCoin=0;
  for(const f of files){const out=zlib.createGzip();out.pipe(fs.createWriteStream(path.join(OUT,f)));
    for await(const l of lines(f)){const [ts,slot,ev]=JSON.parse(l);const k=ev.filter(e=>{if(bad.has(e.mint)){dropCoin++;return false}if(e.k!='t')return true;const ok=ACC(e,ts);ok?kept++:rej++;return ok});if(k.length)out.write(JSON.stringify([ts,slot,k])+'\n')}
    await new Promise(r=>out.end(r))}
  console.log('kept trades',kept,'inconsistent rejected',rej,'events dropped (bad coins)',dropCoin)})();

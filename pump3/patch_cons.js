const fs=require('fs'),P=__dirname;
const edit=(file,pairs)=>{let s=fs.readFileSync(file,'utf8');for(const [a,b,all] of pairs){if(!s.includes(a))throw new Error(file+' anchor missing: '+a.slice(0,60));s=all?s.split(a).join(b):s.replace(a,b)}fs.writeFileSync(file,s)};
edit(P+'/arena3.js',[
  ["const now=()=>Date.now(),","const CONS=require('./consistency.js')();\nconst now=()=>Date.now(),"],
  ["const ev=parse(v.logs);if(ev.length){rec([now(),slot,ev]);onTx(slot,ev)}","const ev=parse(v.logs).filter(e=>{if(e.k!=='t')return true;const ok=CONS(e,now());if(!ok)stats.inconsistent=(stats.inconsistent||0)+1;return ok});if(ev.length){rec([now(),slot,ev]);onTx(slot,ev)}",true],
  ["non-SOL/bad-curve ${stats.rejected||0}","non-SOL/bad-curve ${stats.rejected||0} inconsistent-series ${stats.inconsistent||0}"]]);
edit(P+'/../ml/gradml.js',[
  ["const C=new Map();","const ACC=require('../pump3/consistency.js')();const C=new Map();"],
  ["if(!c||Math.abs(e.vSol-e.realSol-30e9)>1e8)continue;","if(Math.abs(e.vSol-e.realSol-30e9)>1e8||!ACC(e,ts)||!c)continue;"]]);
edit(P+'/latency.js',[
  ["const toks=new Map();","const ACC=require('./consistency.js')();const toks=new Map();"],
  ["if(e.k=='t'){const t=toks.get(e.mint);if(t)","if(e.k=='t'){if(!ACC(e,ts))continue;const t=toks.get(e.mint);if(t)"]]);
console.log('patched arena3, gradml, latency');

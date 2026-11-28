// How much does speed matter? Replay recorded clean pump.fun events: buy EVERY new coin at different delays, exit at fixed horizons / TP-SL. Real costs.
const fs=require('fs'),path=require('path'),cp=require('child_process');
const REC=process.env.REC||path.join(__dirname,'rec'),SOLUSD=+(process.argv[2]||73),SIZE=10/SOLUSD,FEE=0.0125,TX=2*(0.000005+0.0003+0.001),ATA=0;
const ACC=require('./consistency.js')();const toks=new Map();// mint -> {slot0, trades:[[slot,vSol,vTok,buy,sol]], devAfter}
for(const f of fs.readdirSync(REC).filter(f=>f.endsWith('.gz')&&(!process.env.FROM||f>=process.env.FROM)&&(!process.env.TO||f<process.env.TO)).sort()){const out=cp.execSync(`zcat ${path.join(REC,f)} 2>/dev/null || true`,{maxBuffer:2e9}).toString();
  for(const l of out.split('\n')){if(!l)continue;let a;try{a=JSON.parse(l)}catch(e){continue}const [ts,slot,ev]=a;
    for(const e of ev){if(e.k=='c'&&!toks.has(e.mint))toks.set(e.mint,{slot0:slot,ts0:ts,dev:e.user,tr:[]});
      if(e.k=='t'){if(!ACC(e,ts))continue;const t=toks.get(e.mint);if(t)t.tr.push([slot,e.vSol,e.vTok,e.buy,e.sol,ts,e.user])}}}}
const buy=(vS,vT)=>{const L=SIZE*(1-FEE)*1e9;return vT-vS*vT/(vS+L)},sell=(vS,vT,tk)=>(vS-vS*vT/(vT+tk))/1e9*(1-FEE);
const stAt=(t,S)=>{let s=null;for(const x of t.tr){if(x[0]<=S)s=x;else break}return s};
const DELAYS=[['FIRST in launch block (pro sniper)',-1],['last in launch block',0],['+1 block (~0.4s)',1],['+2 blocks (our v3)',2],['+3 blocks',3],['+5 blocks (2s)',5],['+10 blocks (4s)',10],['+25 blocks (10s)',25],['+75 blocks (30s)',75]];
const EXITS=[['hold 10s',25],['hold 30s',75],['hold 60s',150],['hold 3m',450],['hold 10m',1500],['TP+50%/SL-30% (max 3m)','tpsl']];
const res={};let used=0;
for(const [m,t] of toks){if(t.tr.length<3)continue;t.tr.sort((a,b)=>a[0]-b[0]);used++;
  const devBuy=t.tr.find(x=>x[0]==t.slot0&&x[6]==t.dev&&x[3]);
  for(const [dn,d] of DELAYS){let entry,eS;if(d<0){const s=devBuy||{1:30e9,2:1073e12};entry=[s[1],s[2]];eS=t.slot0}else{const s=stAt(t,t.slot0+d);if(!s)continue;entry=[s[1],s[2]];eS=t.slot0+d}
    const tk=buy(entry[0],entry[1]),cost=SIZE+TX/2;
    for(const [xn,h] of EXITS){let v;
      if(h=='tpsl'){const p0=entry[0]/entry[1];v=null;for(const x of t.tr){if(x[0]<=eS)continue;if(x[0]>eS+450)break;const r=(x[1]/x[2])/p0;if(r>=1.5||r<=0.7){const s=stAt(t,x[0]+2);v=sell(s[1],s[2],tk);break}}
        if(v==null){const s=stAt(t,eS+450)||{1:entry[0],2:entry[1]};v=sell(s[1],s[2],tk)}}
      else{const s=stAt(t,eS+h)||{1:entry[0],2:entry[1]};v=sell(s[1],s[2],tk)}
      const r=(v-TX/2-cost)/cost;((res[dn]??={})[xn]??=[]).push(r)}}}
const mean=a=>a.reduce((x,y)=>x+y,0)/a.length,med=a=>{const s=[...a].sort((x,y)=>x-y);return s[s.length>>1]};
const L=[`SPEED TEST on ${used} real pump.fun launches (recorded clean data) | buy EVERY new coin $10 | costs: 1.25% fee x2 + fast-lane tx (prio+Jito tip) | $1000 = 100 coins x $10`,''];
L.push('entry delay'.padEnd(38)+EXITS.map(e=>e[0].padStart(24)).join(''));
for(const [dn] of DELAYS){const r=res[dn];if(!r)continue;L.push(dn.padEnd(38)+EXITS.map(([xn])=>{const a=r[xn]||[];return a.length?`${(mean(a)*100).toFixed(1)}% w${Math.round(a.filter(x=>x>0).length/a.length*100)}% $${(1000*(1+mean(a))).toFixed(0)}`.padStart(24):''.padStart(24)}).join(''))}
L.push('','cells: mean net return per coin | % of coins profitable | what $1000 spread over 100 such snipes becomes');
fs.writeFileSync(path.join(__dirname,'latency'+(process.env.TAG||'')+'.txt'),L.join('\n'));console.log(L.join('\n'));

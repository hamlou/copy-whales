// SHORT THE HYPE: short newly listed Hyperliquid perps N days after listing. Real fees + slippage + real hourly funding. Includes delisted coins.
// node hlshort.js   (data cached in hl/data)
const fs=require('fs'),path=require('path');const H='https://api.hyperliquid.xyz/info',DD=path.join(__dirname,'data');fs.mkdirSync(DD,{recursive:true});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function q(body,cache){const f=cache&&path.join(DD,cache);if(f&&fs.existsSync(f))return JSON.parse(fs.readFileSync(f));
  for(let a=0;a<6;a++){try{const r=await fetch(H,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});if(r.ok){const j=await r.json();if(f)fs.writeFileSync(f,JSON.stringify(j));await sleep(350);return j}if(r.status==429)await sleep(20000)}catch(e){}await sleep(3000)}return null}
const FEE=0.00045,SLIP=0.002,DAY=864e5;
(async()=>{const meta=await q({type:'meta'},'meta.json'),coins=meta.universe.map(u=>({name:u.name,delisted:!!u.isDelisted}));const D={};
  for(const c of coins){const d1=await q({type:'candleSnapshot',req:{coin:c.name,interval:'1d',startTime:0,endTime:Date.now()}},c.name+'_1d.json');if(!d1||!d1.length)continue;
    const list=d1[0].t,h4=await q({type:'candleSnapshot',req:{coin:c.name,interval:'4h',startTime:list,endTime:list+80*DAY}},c.name+'_4h.json');if(!h4||h4.length<30||h4[0].t>list+DAY)continue;// need 4h data from listing
    let fund=[],st=list;for(let p=0;p<6;p++){const f=await q({type:'fundingHistory',coin:c.name,startTime:st,endTime:list+80*DAY},`${c.name}_f${p}.json`);if(!f||!f.length)break;fund.push(...f.map(x=>[x.time,+x.fundingRate]));if(f.length<500)break;st=f.at(-1).time+1}
    D[c.name]={list,delisted:c.delisted,c:h4.map(x=>({t:x.t,o:+x.o,h:+x.h,l:+x.l,c:+x.c})),fund}}
  const names=Object.keys(D);console.error('coins with listing-era data',names.length);
  // one short trade: enter at open of first 4h candle >= list+delay; SL if high >= entry*(1+sl); TP if low <= entry*(1-tp); else close at hold end. side=-1 short, +1 long (mirror control)
  function trade(x,delay,hold,sl,tp,side=-1,startOverride){const t0=startOverride??x.list+delay*DAY,i0=x.c.findIndex(k=>k.t>=t0);if(i0<0)return null;
    const entry=x.c[i0].o,end=t0+hold*DAY;let exit=null,why='time',tEx=end;
    for(let i=i0;i<x.c.length;i++){const k=x.c[i];if(k.t>=end){exit=k.o;tEx=k.t;break}
      const adverse=side<0?k.h>=entry*(1+sl):k.l<=entry*(1-sl);if(sl&&adverse){exit=side<0?Math.max(k.o,entry*(1+sl)):Math.min(k.o,entry*(1-sl));why='stop';tEx=k.t;break}
      if(tp){const fav=side<0?k.l<=entry*(1-tp):k.h>=entry*(1+tp);if(fav){exit=side<0?entry*(1-tp):entry*(1+tp);why='tp';tEx=k.t;break}}}
    if(exit==null){if(x.c.at(-1).t<end-DAY&&!x.delisted)return null;exit=x.c.at(-1).c;why='end'}
    let ret=side*(exit/entry-1)-2*(FEE+SLIP);const fr=x.fund.filter(f=>f[0]>=x.c[i0].t&&f[0]<tEx).reduce((a,f)=>a+f[1],0);ret+= side<0?fr:-fr;// shorts receive positive funding
    return{ret:Math.max(ret,-1),why,t:x.c[i0].t,fund:side<0?fr:-fr}}
  const mean=a=>a.reduce((x,y)=>x+y,0)/a.length,sd=a=>{const m=mean(a);return Math.sqrt(a.reduce((x,y)=>x+(y-m)**2,0)/Math.max(1,a.length-1))};
  const boot=a=>{const r=[];for(let i=0;i<1000;i++){let s=0;for(let j=0;j<a.length;j++)s+=a[Math.floor(Math.random()*a.length)];r.push(s/a.length)}r.sort((x,y)=>x-y);return[r[25],r[975]]};
  const rows=[];
  for(const delay of [1,3,7,14])for(const hold of [7,14,30])for(const sl of [0.3,0.5,1,0])for(const tp of [0,0.5]){
    const T=names.map(n=>trade(D[n],delay,hold,sl,tp,-1)).filter(Boolean);if(T.length<20)continue;const a=T.map(x=>x.ret),[lo,hi]=boot(a);
    const half=[...T].sort((x,y)=>x.t-y.t),h1=half.slice(0,half.length>>1).map(x=>x.ret),h2=half.slice(half.length>>1).map(x=>x.ret);
    const qs=[0,1,2,3].map(k=>{const s=half.slice(Math.floor(k*half.length/4),Math.floor((k+1)*half.length/4)).map(x=>x.ret);return mean(s)});
    rows.push({name:`short d${delay} hold${hold} SL${sl?'+'+sl*100+'%':'none'} TP${tp?'-'+tp*100+'%':'none'}`,n:a.length,m:mean(a),lo,hi,win:a.filter(x=>x>0).length/a.length,worst:Math.min(...a),h1:mean(h1),h2:mean(h2),q:qs,stops:T.filter(x=>x.why=='stop').length,fund:mean(T.map(x=>x.fund))})}
  // controls: same rules as LONG (mirror), and SHORT at a RANDOM day 15-60 after listing (is "after hype" special?)
  const best=[...rows].sort((a,b)=>b.lo-a.lo)[0],bp=best.name.match(/d(\d+) hold(\d+) SL(\S+) TP(\S+)/),bd=+bp[1],bh=+bp[2],bsl=bp[3]=='none'?0:parseFloat(bp[3])/100,btp=bp[4]=='none'?0:Math.abs(parseFloat(bp[4]))/100;
  const ctrl=(label,f)=>{const a=names.map(f).filter(Boolean).map(x=>x.ret);const [lo,hi]=boot(a);return{name:label,n:a.length,m:mean(a),lo,hi,win:a.filter(x=>x>0).length/a.length,worst:Math.min(...a)}};
  const C1=ctrl('CONTROL: same rules but LONG',n=>trade(D[n],bd,bh,bsl,btp,1)),C2=ctrl('CONTROL: same short at RANDOM day 15-60',n=>trade(D[n],bd,bh,bsl,btp,-1,D[n].list+(15+Math.random()*45)*DAY));
  const f=x=>(x*100).toFixed(1).padStart(6),L=[`SHORT THE HYPE — Hyperliquid perps, ${names.length} coins with 4h data from listing day (incl. ${names.filter(n=>D[n].delisted).length} delisted) | 1x, taker ${FEE*100}%+slip ${SLIP*100}% per side, REAL hourly funding`,
    `$1000 = $10 short on each of 100 listings | ${rows.length} rule variants tested (beware: best of many = some luck)`,'',
    'RULE                                     coins   avg/coin   95% CI           win%   worst   1st-half 2nd-half  4 quarters               stops  funding  $1000->'];
  for(const r of [...rows].sort((a,b)=>b.lo-a.lo).slice(0,15))L.push(`${r.name.padEnd(40)} ${String(r.n).padStart(5)}  ${f(r.m)}%  [${f(r.lo)},${f(r.hi)}]   ${(r.win*100).toFixed(0).padStart(3)}%  ${f(r.worst)}%  ${f(r.h1)}%  ${f(r.h2)}%  ${r.q.map(f).join('')}  ${String(r.stops).padStart(4)}  ${f(r.fund)}%  $${(1000*(1+r.m)).toFixed(0)}`);
  L.push('','WORST 5 variants:');for(const r of [...rows].sort((a,b)=>a.m-b.m).slice(0,5))L.push(`${r.name.padEnd(40)} ${String(r.n).padStart(5)}  ${f(r.m)}%  worst ${f(r.worst)}%  $${(1000*(1+r.m)).toFixed(0)}`);
  L.push('',`CONTROLS for best rule (${best.name}):`);for(const c of [C1,C2])L.push(`  ${c.name.padEnd(42)} coins ${c.n}  avg ${f(c.m)}%  CI [${f(c.lo)},${f(c.hi)}]  win ${(c.win*100).toFixed(0)}%  worst ${f(c.worst)}%`);
  fs.writeFileSync(path.join(__dirname,'hlshort.txt'),L.join('\n'));console.log(L.join('\n'))})();

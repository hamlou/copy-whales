// COMBO MINER: search our own "X+Y+Z+K => trade" rules on 8 years of Binance 4h data.
// Discovery 2018-2023, validation 2024, final test 2025-2026. Null check: same search on time-shifted (scrambled) returns.
// node miner.js
const fs=require('fs'),path=require('path');const DATA=path.join(__dirname,'..','data');const COST=0.001;// per side (futures taker+slip)
const SYMS=fs.readdirSync(DATA).filter(f=>f.endsWith('.json')&&!f.includes('_')).map(f=>f.replace('.json',''));
const ema=(a,n)=>{const k=2/(n+1),r=[a[0]];for(let i=1;i<a.length;i++)r[i]=a[i]*k+r[i-1]*(1-k);return r};
const sma=(a,n)=>{const r=[];let s=0;for(let i=0;i<a.length;i++){s+=a[i];if(i>=n)s-=a[i-n];r[i]=i<n-1?NaN:s/n}return r};
function agg4(b){const o=[];for(const x of b){const k=Math.floor(x[0]/144e5),L=o.at(-1);if(L&&L.k==k){L.h=Math.max(L.h,x[2]);L.l=Math.min(L.l,x[3]);L.c=x[4];L.v+=x[5]}else o.push({k,t:k*144e5,o:x[1],h:x[2],l:x[3],c:x[4],v:x[5]})}return o}
const B={};for(const s of SYMS){try{const raw=JSON.parse(fs.readFileSync(path.join(DATA,s+'.json')));if(raw.length>5000)B[s]=agg4(raw)}catch(e){}}
const btc=B.BTC,btcIdx=new Map(btc.map((x,i)=>[x.t,i])),bc=btc.map(x=>x.c),be200=ema(bc,200);
const CN=[];// condition names
function features(b){const n=b.length,c=b.map(x=>x.c),o=b.map(x=>x.o),h=b.map(x=>x.h),l=b.map(x=>x.l),v=b.map(x=>x.v);
  const e20=ema(c,20),e50=ema(c,50),e200=ema(c,200),va=sma(v,20);const tr=b.map((x,i)=>i?Math.max(x.h-x.l,Math.abs(x.h-c[i-1]),Math.abs(x.l-c[i-1])):x.h-x.l),atr=ema(tr,14),ap=atr.map((a,i)=>a/c[i]),ap100=sma(ap,100);
  const rs=[];{let g=0,L=0;for(let i=0;i<n;i++){const d=i?c[i]-c[i-1]:0;g=(g*13+Math.max(d,0))/14;L=(L*13+Math.max(-d,0))/14;rs[i]=L?100-100/(1+g/L):100}}
  const r=(i,k)=>i>=k?c[i]/c[i-k]-1:0,hh=i=>{let m=-1e99;for(let j=Math.max(0,i-20);j<i;j++)m=Math.max(m,h[j]);return m},ll=i=>{let m=1e99;for(let j=Math.max(0,i-20);j<i;j++)m=Math.min(m,l[j]);return m};
  const conds={
    'above EMA50':i=>c[i]>e50[i],'below EMA50':i=>c[i]<e50[i],'above EMA200':i=>c[i]>e200[i],'below EMA200':i=>c[i]<e200[i],
    'EMA50 rising':i=>i>6&&e50[i]>e50[i-6],'EMA50 falling':i=>i>6&&e50[i]<e50[i-6],'RSI<30':i=>rs[i]<30,'RSI>70':i=>rs[i]>70,'RSI 40-60':i=>rs[i]>=40&&rs[i]<=60,
    '4h up >3%':i=>r(i,1)>0.03,'4h down >3%':i=>r(i,1)<-0.03,'1d up >8%':i=>r(i,6)>0.08,'1d down >8%':i=>r(i,6)<-0.08,'1w up >20%':i=>r(i,42)>0.2,'1w down >20%':i=>r(i,42)<-0.2,
    'volume x2':i=>v[i]>2*va[i-1],'volume x0.5':i=>v[i]<0.5*va[i-1],'volatility high':i=>ap[i]>1.5*ap100[i],'volatility low':i=>ap[i]<0.7*ap100[i],
    'new 20-bar high':i=>c[i]>hh(i),'new 20-bar low':i=>c[i]<ll(i),'big green candle':i=>c[i]-o[i]>1.5*atr[i],'big red candle':i=>o[i]-c[i]>1.5*atr[i],
    'long lower wick':i=>Math.min(o[i],c[i])-l[i]>Math.max(2*Math.abs(c[i]-o[i]),0.5*atr[i]),'long upper wick':i=>h[i]-Math.max(o[i],c[i])>Math.max(2*Math.abs(c[i]-o[i]),0.5*atr[i]),
    '3 red in a row':i=>i>2&&c[i]<o[i]&&c[i-1]<o[i-1]&&c[i-2]<o[i-2],'3 green in a row':i=>i>2&&c[i]>o[i]&&c[i-1]>o[i-1]&&c[i-2]>o[i-2],
    'BTC bull (>EMA200)':i=>{const j=btcIdx.get(b[i].t);return j!=null&&bc[j]>be200[j]},'BTC bear (<EMA200)':i=>{const j=btcIdx.get(b[i].t);return j!=null&&bc[j]<be200[j]},
    'BTC 1d up >5%':i=>{const j=btcIdx.get(b[i].t);return j>6&&bc[j]/bc[j-6]-1>0.05},'BTC 1d down >5%':i=>{const j=btcIdx.get(b[i].t);return j>6&&bc[j]/bc[j-6]-1<-0.05},
    'beats BTC by 5% (1d)':i=>{const j=btcIdx.get(b[i].t);return j>6&&i>6&&r(i,6)-(bc[j]/bc[j-6]-1)>0.05},'lags BTC by 5% (1d)':i=>{const j=btcIdx.get(b[i].t);return j>6&&i>6&&r(i,6)-(bc[j]/bc[j-6]-1)<-0.05},
    'weekend':i=>{const d=new Date(b[i].t+144e5).getUTCDay();return d==0||d==6},'US session next':i=>{const hr=new Date(b[i].t+144e5).getUTCHours();return hr>=12&&hr<20},'Asia session next':i=>{const hr=new Date(b[i].t+144e5).getUTCHours();return hr<8},
    'stretched >10% above EMA50':i=>c[i]/e50[i]-1>0.1,'stretched >10% below EMA50':i=>c[i]/e50[i]-1<-0.1,'volume rising 3 bars':i=>i>2&&v[i]>v[i-1]&&v[i-1]>v[i-2],'inside bar':i=>i>0&&h[i]<h[i-1]&&l[i]>l[i-1]};
  if(!CN.length)CN.push(...Object.keys(conds));const M=CN.map(k=>{const a=new Uint8Array(n);for(let i=210;i<n-1;i++)a[i]=conds[k](i)?1:0;return a});return{M,o,t:b.map(x=>x.t)}}
// flatten all coins
const coins=Object.keys(B).filter(s=>B[s].length>400);let N=0;const F=coins.map(s=>{const f=features(B[s]);N+=f.o.length;return{s,...f}});
const K=CN.length,COND=CN.map(()=>new Uint8Array(N)),T=new Float64Array(N),O=new Float64Array(N),COIN=new Int16Array(N);let p=0;
for(let ci=0;ci<F.length;ci++){const f=F[ci];for(let i=0;i<f.o.length;i++){for(let k=0;k<K;k++)COND[k][p]=f.M[k][i];T[p]=f.t[i];O[p]=f.o[i];COIN[p]=ci;p++}}
const fwd=H=>{const R=new Float64Array(N).fill(NaN);for(let i=0;i<N-H-1;i++)if(COIN[i+1+H]==COIN[i])R[i]=O[i+1+H]/O[i+1]-1;return R};
const P1=Date.UTC(2024,0,1),P2=Date.UTC(2025,0,1),per=t=>t<P1?0:t<P2?1:2;
// scramble: circular shift each coin's returns by a random offset (keeps returns' shape, kills any link to conditions)
function scramble(R){const S=new Float64Array(N).fill(NaN);let st=0;while(st<N){let en=st;while(en<N&&COIN[en]==COIN[st])en++;const len=en-st,sh=Math.floor(len*(0.25+Math.random()*0.5));for(let i=0;i<len;i++)S[st+i]=R[st+((i+sh)%len)];st=en}return S}
function evalCombo(idx,R,H){const st=[[0,0,0],[0,0,0],[0,0,0]],ev=[new Map(),new Map(),new Map()];let next=-1;const coinPos=new Float64Array(F.length),coinN=new Int32Array(F.length);
  for(let i=0;i<N;i++){if(i<next&&COIN[i]==COIN[next-1])continue;let ok=1;for(const k of idx)if(!COND[k][i]){ok=0;break}if(!ok)continue;const r=R[i];if(!(r===r))continue;
    const q=per(T[i]);{const x=ev[q].get(T[i])||[0,0];x[0]+=r;x[1]++;ev[q].set(T[i],x)}st[q][0]++;st[q][1]+=r;st[q][2]+=r*r;if(q==0){coinPos[COIN[i]]+=r;coinN[COIN[i]]++}next=i+H+1}
  return{st,ev,coinsPos:[...coinPos].filter((x,j)=>coinN[j]>=5&&x>0).length,coinsN:[...coinN].filter(x=>x>=5).length}}
const tstat=(s,side)=>{const [n,sum,sq]=s;if(n<2)return{n,m:0,t:0};const m=side*sum/n-2*COST,sd=Math.sqrt(Math.max(1e-12,sq/n-(sum/n)**2));return{n,m,t:m/(sd/Math.sqrt(n))}};
let BASE=null;function baseline(R){const b=[[0,0],[0,0],[0,0]];for(let i=0;i<N;i++){const r=R[i];if(r===r){const q=per(T[i]);b[q][0]+=r;b[q][1]++}}return b.map(x=>x[0]/x[1])}
function clus(e,q,side){const a=[...e.ev[q].values()].map(([s,n])=>side*s/n-2*COST);const n=a.length;if(n<2)return{n,m:0,t:0};const m=a.reduce((x,y)=>x+y,0)/n,sd=Math.sqrt(a.reduce((x,y)=>x+(y-m)**2,0)/(n-1));return{n,m,t:m/(sd/Math.sqrt(n))}}
function search(R,H){const out=[];const pairs=[];for(let a=0;a<K;a++){out.push([a]);for(let b=a+1;b<K;b++){out.push([a,b]);for(let c=b+1;c<K;c++)out.push([a,b,c])}}
  const res=[];for(const idx of out){const e=evalCombo(idx,R,H);for(const side of [1,-1]){const d=tstat(e.st[0],side);if(d.n>=150)res.push({idx,side,H,d,e})}}
  res.sort((x,y)=>y.d.t-x.d.t);// beam: extend best 150 triples to 4 conditions
  const beam=res.filter(r=>r.idx.length==3).slice(0,150);for(const b of beam)for(let k=0;k<K;k++){if(b.idx.includes(k))continue;const idx=[...b.idx,k].sort((x,y)=>x-y);const e=evalCombo(idx,R,H);const d=tstat(e.st[0],b.side);if(d.n>=150)res.push({idx,side:b.side,H,d,e})}
  return{res,tests:res.length}}
function survivors(R,H){const {res,tests}=search(R,H);const seen=new Set(),S=[];
  for(const r of res){if(r.d.t<4.5)continue;const key=r.idx.join(',')+r.side;if(seen.has(key))continue;seen.add(key);const v=tstat(r.e.st[1],r.side),te=tstat(r.e.st[2],r.side);
    if(v.n>=20&&v.m>0&&v.t>2&&r.e.coinsPos>=Math.ceil(r.e.coinsN*0.6)){const cd=clus(r.e,0,r.side),cv=clus(r.e,1,r.side),ct=clus(r.e,2,r.side);S.push({...r,v,te,cd,cv,ct,ex:[0,1,2].map(q=>(tstat(r.e.st[q],r.side).m+2*COST)-r.side*BASE[q])})}}return{S,tests,disc:res.filter(r=>r.d.t>=4.5).length}}
const L=[`COMBO MINER — ${coins.length} coins (${coins.join(',')}), 4h bars, ${N} bars, ${K} conditions, combos of 1-4, long & short | cost ${COST*100}%/side`,
  `Discovery 2018-2023 (need t>=4.5, >=150 trades, positive on >=60% of coins) -> Validation 2024 (mean>0, t>2) -> Final test 2025-26 (mean>0)`,''];
for(const H of [3,6,18]){const RR=fwd(H);BASE=baseline(RR);const real=survivors(RR,H),nulls=[0].map(()=>survivors(scramble(RR),H));const strict=real.S.filter(r=>r.cd.t>=3&&r.cv.m>0&&r.cv.t>=1.5&&r.ex[1]>0&&r.ct.n>=5);const fam=[];for(const r of strict.sort((a,b)=>b.cd.t-a.cd.t)){if(fam.some(f=>f.idx.filter(k=>r.idx.includes(k)).length>=Math.min(f.idx.length,r.idx.length)-1))continue;fam.push(r)}const pos=strict.filter(r=>r.ct.m>0).length,avg=strict.length?strict.reduce((a,r)=>a+r.ct.m,0)/strict.length:0,avgEx=strict.length?strict.reduce((a,r)=>a+r.ex[2],0)/strict.length:0;
  L.push(`buy-anything baseline per trade (2018-23 / 2024 / 2025-26): ${BASE.map(x=>(x*100).toFixed(2)+'%').join(' / ')}`);L.push(`=== hold ${H} bars (${H*4}h) | tested ${real.tests} rules | passed discovery: real ${real.disc} vs scrambled ${nulls.map(x=>x.disc).join('/')} | SURVIVED ALL 3 PERIODS: real ${real.S.length} vs scrambled ${nulls.map(x=>x.S.length).join('/')}`);
  L.push(`  CHOSEN USING 2018-2024 ONLY (per-moment t>=3 in 2018-23, positive per-moment in 2024, beats buy-anything in 2024): ${strict.length} rules (${fam.length} distinct families)`,`  >>> PURE FINAL EXAM 2025-26: ${pos}/${strict.length} positive (${strict.length?(pos/strict.length*100).toFixed(0):0}%) | avg per trade ${(avg*100).toFixed(2)}% | avg vs buy-anything ${(avgEx*100).toFixed(2)}%`);for(const r of fam.slice(0,6))L.push(`  ${r.side>0?'LONG ':'SHORT'} if ${r.idx.map(k=>CN[k]).join(' + ')}\n      discovery ${(r.d.m*100).toFixed(2)}%/trade n${r.d.n} t${r.d.t.toFixed(1)} | 2024 ${(r.v.m*100).toFixed(2)}% n${r.v.n} | 2025-26 ${(r.te.m*100).toFixed(2)}% n${r.te.n} t${r.te.t.toFixed(1)} | coins+ ${r.e.coinsPos}/${r.e.coinsN}
      PER MOMENT (clustered): discovery ${r.cd.n} moments t${r.cd.t.toFixed(1)} | 2024 ${r.cv.n} moments ${(r.cv.m*100).toFixed(2)}% | 2025-26 ${r.ct.n} moments ${(r.ct.m*100).toFixed(2)}% t${r.ct.t.toFixed(1)} | beats buy-anything by ${(r.ex[2]*100).toFixed(2)}% in 2025-26 | per $1000 trade in 2025-26: ${r.te.m>=0?'+':''}${(1000*r.te.m).toFixed(1)}`)}
L.push('','HOW TO READ: if "scrambled" finds about as many survivors as "real", the real ones are luck. Real >> scrambled = genuine pattern.');
fs.writeFileSync(path.join(__dirname,'miner.txt'),L.join('\n'));console.log(L.join('\n'));

// PUMP.FUN COMBO MINER: our own "X+Y+Z => buy" rules on recorded clean pump.fun data. Unit = coin. Real trade costs.
// Time split by coin creation: first 50% discover, next 25% validate, last 25% FINAL EXAM (never used to choose). Null = shuffled outcomes.
const fs=require('fs'),path=require('path'),cp=require('child_process');
const REC=process.env.REC||path.join(__dirname,'..','pump3','rec'),ACC=require('../pump3/consistency.js')();
const FEE=0.0125,TXC=2*(0.000005+0.0001+0.0001),SIZE=10/73,TOTAL=1e15;
const C=new Map(),glob=[];// glob: per-minute trade counts
for(const f of fs.readdirSync(REC).filter(f=>f.endsWith('.gz')&&(!process.env.FROM||f>=process.env.FROM)&&(!process.env.TO||f<process.env.TO)).sort()){const out=cp.execSync(`zcat ${path.join(REC,f)} 2>/dev/null || true`,{maxBuffer:4e9}).toString();
  for(const l of out.split('\n')){if(!l)continue;let a;try{a=JSON.parse(l)}catch(e){continue}const [ts,slot,ev]=a;
    for(const e of ev){if(e.k=='c'){if(!C.has(e.mint))C.set(e.mint,{dev:e.user,ts0:ts,slot0:slot,E:[],done:null});continue}
      if(e.k=='done'){const c=C.get(e.mint);if(c&&!c.done)c.done=ts;continue}
      if(e.k!='t'||Math.abs(e.vSol-e.realSol-30e9)>1e8||!ACC(e,ts))continue;const m=Math.floor(ts/6e4);glob[m]=(glob[m]||0)+1;const c=C.get(e.mint);if(c)c.E.push([ts,slot,e.buy,e.sol,e.tk,e.user,e.vSol,e.vTok,e.realSol])}}}
const lastTs=Math.max(...[...C.values()].map(c=>c.E.at(-1)?.[0]||c.ts0));
const gm=Object.values(glob).sort((a,b)=>a-b),gMed=gm[gm.length>>1];
const devHist=new Map();// creator history known BEFORE each coin
const sellOut=(vS,vT,tk)=>(vS-vS*vT/(vT+tk))/1e9*(1-FEE);
function outcome(E,k,mode){const sK=E[k][1];let en=null,j=k;for(;j<E.length;j++){if(E[j][1]<=sK+2)en=E[j];else break}en=en||E[k];const t0=en[0];
  const tok=en[7]-en[6]*en[7]/(en[6]+SIZE*(1-FEE)*1e9),p0=en[6]/en[7];const H=mode==0?6e4:mode==1?3e5:9e5;let last=en;
  for(let i=j;i<E.length;i++){const x=E[i];if(x[0]>t0+H)break;last=x;if(mode==2){const r=(x[6]/x[7])/p0;if(r>=1.5||r<=0.7)break}}
  return(sellOut(last[6],last[7],tok)-TXC-SIZE)/SIZE}
const SNAPS={'age 20s':c=>byAge(c,2e4),'age 60s':c=>byAge(c,6e4),'age 3m':c=>byAge(c,18e4),'age 10m':c=>byAge(c,6e5),'raised 5 SOL':c=>byRaise(c,5),'raised 15 SOL':c=>byRaise(c,15),'raised 30 SOL':c=>byRaise(c,30)};
function byAge(c,ms){let k=-1;for(let i=0;i<c.E.length;i++){if(c.E[i][0]-c.ts0<=ms)k=i;else break}return k}
function byRaise(c,s){for(let i=0;i<c.E.length;i++)if(c.E[i][8]/1e9>=s)return i;return -1}
function feats(c,k,dh){const E=c.E,tK=E[k][0],bal=new Map(),buyers=new Set(),sellers=new Set();let peak=0,bv=0,sv=0,maxBuy=0,bundled=0,devTok0=0,devSold=0,nb=0;
  for(let i=0;i<=k;i++){const [ts,slot,buy,sol,tk,u,vS,vT]=E[i];bal.set(u,(bal.get(u)||0)+(buy?tk:-tk));peak=Math.max(peak,vS/vT);if(buy){nb++;bv+=sol;buyers.add(u);maxBuy=Math.max(maxBuy,sol);if(u==c.dev&&slot==c.slot0)devTok0+=tk;else if(slot==c.slot0)bundled++}else{sv+=sol;sellers.add(u);if(u==c.dev)devSold=1}}
  const v=[...bal.values()].filter(x=>x>0).sort((a,b)=>b-a),top10=v.slice(0,10).reduce((a,b)=>a+b,0)/TOTAL,win=s=>E.slice(0,k+1).filter(x=>x[0]>=tK-s*1e3);
  const w30=win(30),w60=win(60),b30=new Set(w30.filter(x=>x[2]).map(x=>x[5])).size,f60b=w60.filter(x=>x[2]).reduce((a,x)=>a+x[3],0),f60s=w60.filter(x=>!x[2]).reduce((a,x)=>a+x[3],0);
  const age=(tK-c.ts0)/1e3,rs=E[k][8]/1e9,p=E[k][6]/E[k][7],hr=new Date(tK).getUTCHours(),act=glob[Math.floor(tK/6e4)-1]||0;
  return{'holders>=10':v.length>=10,'holders>=30':v.length>=30,'buyers>=20':buyers.size>=20,'buyers>=50':buyers.size>=50,'top10<30%':top10<0.3,'top10>60%':top10>0.6,
    'dev holds >5%':(bal.get(c.dev)||0)/TOTAL>0.05,'dev sold':!!devSold,'no launch bundle':bundled==0,'bundle>=3':bundled>=3,'30s buyers>=5':b30>=5,'30s buyers>=15':b30>=15,
    '60s buys>2x sells':f60b>2*Math.max(f60s,0.01),'60s sells>buys':f60s>f60b,'drawdown>30%':p<peak*0.7,'drawdown>60%':p<peak*0.4,'near peak (<10%)':p>=peak*0.9,
    'raised>=10 SOL':rs>=10,'raised>=30 SOL':rs>=30,'avg buy>0.5 SOL':bv/Math.max(1,nb)>0.5,'max buy>=2 SOL':maxBuy>=2,'big buy last 30s':w30.some(x=>x[2]&&x[3]>=1),
    'fast (>0.2 SOL/s)':rs/Math.max(1,age)>0.2,'trades>=50':k+1>=50,'sellers>=10':sellers.size>=10,'creator made coins before':dh.n>=1,'creator had a hit before':dh.h>=1,
    'US session':hr>=13&&hr<21,'Asia session':hr<8,'pump.fun busy':act>=gMed}}
const mean=a=>a.reduce((x,y)=>x+y,0)/a.length,tst=a=>{if(a.length<3)return 0;const m=mean(a),s=Math.sqrt(a.reduce((x,y)=>x+(y-m)**2,0)/(a.length-1));return s?m/(s/Math.sqrt(a.length)):0};
const coins=[...C.values()].filter(c=>c.E.length>=3).sort((a,b)=>a.ts0-b.ts0);
const L=[`PUMP.FUN COMBO MINER — ${coins.length} coins from recorded clean data (${new Date(coins[0]?.ts0).toISOString().slice(11,16)}-${new Date(lastTs).toISOString().slice(11,16)} UTC) | $10 buy 2 slots after the moment, pump fee 1.25%x2 + tx`,
  'split by time: first 50% coins DISCOVER (t>=3.5, >=30 coins) -> next 25% VALIDATE (mean>0) -> last 25% FINAL EXAM (pure) | null = shuffled outcomes',''];
const EXN=['hold 1m','hold 5m','15m TP+50%/SL-30%'];
for(const [sn,sf] of Object.entries(SNAPS)){const rows=[];const dh=new Map();
  for(const c of coins){const h=dh.get(c.dev)||{n:0,h:0};const k=sf(c);if(k>=0&&c.E[k][0]<lastTs-9e5){rows.push({t:c.ts0,f:feats(c,k,h),y:[0,1,2].map(m=>outcome(c.E,k,m))})}
    dh.set(c.dev,{n:h.n+1,h:h.h+(c.E.some(x=>x[8]/1e9>=30)?1:0)})}
  if(rows.length<60){L.push(`=== ${sn}: only ${rows.length} coins, skipped`);continue}
  const n=rows.length,d1=Math.floor(n*0.5),d2=Math.floor(n*0.75),CN=Object.keys(rows[0].f),K=CN.length,B=CN.map(k=>rows.map(r=>r.f[k]?1:0));
  const run=(Y)=>{const found=[];const combos=[];for(let a=0;a<K;a++){combos.push([a]);for(let b=a+1;b<K;b++){combos.push([a,b]);for(let c=b+1;c<K;c++)combos.push([a,b,c])}}
    for(const idx of combos)for(let m=0;m<3;m++){const D=[],V=[],T=[];for(let i=0;i<n;i++){if(idx.every(k=>B[k][i])){(i<d1?D:i<d2?V:T).push(Y[i][m])}}
      if(D.length<30)continue;const td=tst(D);if(td>=3.5&&mean(D)>0)found.push({idx,m,D,V,T,td})}return{found,tests:combos.length*3}};
  const real=run(rows.map(r=>r.y)),perm=[...rows.map(r=>r.y)].sort(()=>Math.random()-0.5),nul=run(perm);
  const chosen=real.found.filter(r=>r.V.length>=10&&mean(r.V)>0),exam=chosen.filter(r=>r.T.length>=10),pos=exam.filter(r=>mean(r.T)>0).length;
  const base=[0,1,2].map(m=>[rows.slice(0,d1),rows.slice(d1,d2),rows.slice(d2)].map(s=>mean(s.map(r=>r.y[m]))));
  L.push(`=== moment: ${sn} | ${n} coins | ${real.tests} rules tested | passed discovery: real ${real.found.length} vs shuffled ${nul.found.length} | passed validation: ${chosen.length}`);
  L.push(`  buy-every-coin baseline (discover/validate/exam): `+[0,1,2].map(m=>`${EXN[m]} ${base[m].map(x=>(x*100).toFixed(1)+'%').join('/')}`).join(' | '));
  L.push(`  >>> FINAL EXAM: ${pos}/${exam.length} chosen rules positive | avg ${exam.length?(mean(exam.map(r=>mean(r.T)))*100).toFixed(1):'-'}% per coin`);
  for(const r of exam.sort((a,b)=>mean(b.T)-mean(a.T)).slice(0,5))L.push(`  BUY if ${r.idx.map(k=>CN[k]).join(' + ')} | ${EXN[r.m]}\n      discover ${(mean(r.D)*100).toFixed(1)}% (${r.D.length} coins, t${r.td.toFixed(1)}) | validate ${(mean(r.V)*100).toFixed(1)}% (${r.V.length}) | EXAM ${(mean(r.T)*100).toFixed(1)}% (${r.T.length} coins, win ${Math.round(r.T.filter(x=>x>0).length/r.T.length*100)}%) | $1000 over these exam coins -> $${(1000*(1+mean(r.T))).toFixed(0)}`)}
L.push('','Read: trust only if real >> shuffled AND most chosen rules stay positive in the FINAL EXAM with enough coins. Few hours of data = small exam = no verdict.');
fs.writeFileSync(path.join(__dirname,'pumpminer'+(process.env.TAG||'')+'.txt'),L.join('\n'));console.log(L.join('\n'));

// PUMP.FUN EVOLVING RESEARCHER — genetic search for "trigger + conditions + exit" rules, with a persistent library and TRUE forward testing.
// Each run: (1) forward-test library rules on coins created AFTER each rule was found, (2) evolve new rules seeded from the library,
// (3) admit a rule only if it beats the best rule evolved on SHUFFLED outcomes and holds on an internal holdout. Unit = coin. Real costs.
const fs=require('fs'),path=require('path'),cp=require('child_process');
const REC=process.env.REC||path.join(__dirname,'..','pump3','rec'),TAG=process.env.TAG||'',LIB=path.join(__dirname,'evo_library'+TAG+'.json'),OUT=path.join(__dirname,'pumpevo'+TAG+'.txt');const __files=d=>fs.readdirSync(d).filter(f=>f.endsWith('.gz')&&(!process.env.FROM||f>=process.env.FROM)&&(!process.env.TO||f<process.env.TO)).sort();
const ACC=require('../pump3/consistency.js')(),FEE=0.0125,TXC=2*(0.000005+0.0001+0.0001),SIZE=10/73,TOTAL=1e15,NOW=Date.now();
const rnd=a=>a[Math.floor(Math.random()*a.length)];
// ---------- load clean data ----------
const C=new Map(),glob={};
for(const f of __files(REC)){const out=cp.execSync(`zcat ${path.join(REC,f)} 2>/dev/null || true`,{maxBuffer:6e9}).toString();
  for(const l of out.split('\n')){if(!l)continue;let a;try{a=JSON.parse(l)}catch(e){continue}const [ts,slot,ev]=a;
    for(const e of ev){if(e.k=='c'){if(!C.has(e.mint))C.set(e.mint,{mint:e.mint,dev:e.user,ts0:ts,slot0:slot,E:[]});continue}
      if(e.k!='t'||Math.abs(e.vSol-e.realSol-30e9)>1e8||!ACC(e,ts))continue;const m=Math.floor(ts/6e4);glob[m]=(glob[m]||0)+1;const c=C.get(e.mint);if(c)c.E.push([ts,slot,e.buy,e.sol,e.tk,e.user,e.vSol,e.vTok,e.realSol])}}}
const coins=[...C.values()].filter(c=>c.E.length>=3).sort((a,b)=>a.ts0-b.ts0),lastTs=Math.max(...coins.map(c=>c.E.at(-1)[0]));
// ---------- samples: triggers inside each coin's life ----------
const TRIG=['age15s','age60s','age3m','age10m','raised5','raised15','raised30','whale buy>=2SOL','big sell>=1SOL','new high','drawdown30%','dev sells'];
const EXITS=['hold 30s','hold 1m','hold 3m','hold 10m','TP+50/SL-30 (10m)','trail 25% (10m)'];
const sellOut=(vS,vT,tk)=>(vS-vS*vT/(vT+tk))/1e9*(1-FEE);
function outcomes(E,k){const sK=E[k][1];let en=E[k],j=k;for(;j<E.length;j++){if(E[j][1]<=sK+2)en=E[j];else break}const t0=en[0],tok=en[7]-en[6]*en[7]/(en[6]+SIZE*(1-FEE)*1e9),p0=en[6]/en[7];
  const val=x=>(sellOut(x[6],x[7],tok)-TXC-SIZE)/SIZE,res=new Array(6).fill(null);let last=en,pk=p0,done4=false,done5=false;
  for(let i=j;i<E.length;i++){const x=E[i],dt=x[0]-t0,p=x[6]/x[7];if(dt>3e4&&res[0]==null)res[0]=val(last);if(dt>6e4&&res[1]==null)res[1]=val(last);if(dt>18e4&&res[2]==null)res[2]=val(last);
    if(dt>6e5){if(res[3]==null)res[3]=val(last);if(!done4){res[4]=val(last);done4=true}if(!done5){res[5]=val(last);done5=true}break}last=x;
    if(!done4&&(p/p0>=1.5||p/p0<=0.7)){res[4]=val(x);done4=true}pk=Math.max(pk,p);if(!done5&&p/p0>1.1&&p<=pk*0.75){res[5]=val(x);done5=true}}
  for(let q=0;q<6;q++)if(res[q]==null)res[q]=val(last);return res}
const S=[];const dh=new Map();
for(const c of coins){const h=dh.get(c.dev)||{n:0,h:0},E=c.E;if(lastTs-c.ts0<12e5){dh.set(c.dev,{n:h.n+1,h:h.h});continue}// need 20 min of future
  const bal=new Map(),buyers=new Set(),sellers=new Set();let peak=0,bv=0,sv=0,maxBuy=0,bundled=0,devSold=0,nb=0,big=new Set(),fired={},devBuy=0,early=0;const p00=E[0][6]/E[0][7];
  for(let k=0;k<E.length;k++){const [ts,slot,buy,sol,tk,u,vS,vT,rS]=E[k],p=vS/vT,age=(ts-c.ts0)/1e3;bal.set(u,(bal.get(u)||0)+(buy?tk:-tk));const prevPeak=peak;peak=Math.max(peak,p);
    if(buy){nb++;bv+=sol;buyers.add(u);maxBuy=Math.max(maxBuy,sol);if(sol>=1)big.add(u);if(u==c.dev&&slot==c.slot0)devBuy+=sol;else if(slot==c.slot0)bundled++;if(slot<=c.slot0+2&&u!=c.dev)early+=tk}else{sv+=sol;sellers.add(u)}
    const tr=[];if(age>=15&&!fired.a15)tr.push('age15s');if(age>=60&&!fired.a60)tr.push('age60s');if(age>=180&&!fired.a3)tr.push('age3m');if(age>=600&&!fired.a10)tr.push('age10m');
    if(rS/1e9>=5&&!fired.r5)tr.push('raised5');if(rS/1e9>=15&&!fired.r15)tr.push('raised15');if(rS/1e9>=30&&!fired.r30)tr.push('raised30');
    if(buy&&sol>=2&&u!=c.dev&&!fired.wh)tr.push('whale buy>=2SOL');if(!buy&&sol>=1&&!fired.bs)tr.push('big sell>=1SOL');if(p>prevPeak*1.0001&&k>5&&!fired.nh&&age>30)tr.push('new high');
    if(p<peak*0.7&&!fired.dd)tr.push('drawdown30%');if(!buy&&u==c.dev&&!fired.ds){devSold=1;tr.push('dev sells')}
    for(const t of tr){fired[{age15s:'a15',age60s:'a60',age3m:'a3',age10m:'a10',raised5:'r5',raised15:'r15',raised30:'r30','whale buy>=2SOL':'wh','big sell>=1SOL':'bs','new high':'nh','drawdown30%':'dd','dev sells':'ds'}[t]]=1;
      if(k>=E.length-2)continue;const v=[...bal.values()].filter(x=>x>0).sort((a,b)=>b-a),w=sec=>{let b=0,s=0,ub=new Set(),n=0;for(let i=k;i>=0&&E[i][0]>=ts-sec*1e3;i--){n++;if(E[i][2]){b+=E[i][3];ub.add(E[i][5])}else s+=E[i][3]}return{b,s,ub:ub.size,n}};
      const w30=w(30),w60=w(60),pAt=sec=>{for(let i=k;i>=0;i--)if(E[i][0]<=ts-sec*1e3)return E[i][6]/E[i][7];return p00};
      const F={age,raised:rS/1e9,holders:v.length,buyers:buyers.size,sellers:sellers.size,top10:v.slice(0,10).reduce((a,b)=>a+b,0)/TOTAL,top1:(v[0]||0)/TOTAL,devHold:(bal.get(c.dev)||0)/TOTAL,
        devSold,bundled,earlyShare:early/TOTAL,devBuy,b30:w30.ub,n30:w30.n,flow60:w60.b/Math.max(1e-9,w60.b+w60.s),buyVol60:w60.b,sellVol60:w60.s,drawdown:1-p/peak,priceX:p/p00,
        ret30s:p/pAt(30)-1,ret2m:p/pAt(120)-1,maxBuy,avgBuy:bv/Math.max(1,nb),bigBuyers:big.size,sellBuyRatio:sellers.size/Math.max(1,buyers.size),speed:rS/1e9/Math.max(1,age),
        creatorPrev:h.n,creatorHits:h.h,activity:glob[Math.floor(ts/6e4)-1]||0,hourUTC:new Date(ts).getUTCHours()};
      S.push({coin:c.mint,t0:c.ts0,trig:t,F,Y:outcomes(E,k)})}}
  dh.set(c.dev,{n:h.n+1,h:h.h+(E.some(x=>x[8]/1e9>=30)?1:0)})}
const FN=Object.keys(S[0]?.F||{}),Q={};for(const f of FN){const a=S.map(s=>s.F[f]).sort((x,y)=>x-y);Q[f]=[0.1,0.25,0.5,0.75,0.9].map(q=>a[Math.floor(q*(a.length-1))])}
const byTrig={};for(const s of S)(byTrig[s.trig]??=[]).push(s);
// ---------- rule evaluation (one trade per coin per rule) ----------
const mean=a=>a.length?a.reduce((x,y)=>x+y,0)/a.length:0,tstat=a=>{if(a.length<3)return 0;const m=mean(a),s=Math.sqrt(a.reduce((x,y)=>x+(y-m)**2,0)/(a.length-1));return s?m/(s/Math.sqrt(a.length)):0};
const key=r=>r.trig+'|'+r.conds.map(c=>c.f+c.op+(+c.th.toPrecision(3))).sort().join('&')+'|'+r.exit;
function evalRule(r,filt,shuffled){const seen=new Set(),out=[];for(const s of byTrig[r.trig]||[]){if(!filt(s)||seen.has(s.coin))continue;if(r.conds.every(c=>c.op=='>='?s.F[c.f]>=c.th:s.F[c.f]<=c.th)){seen.add(s.coin);out.push(shuffled?shuffled.get(s):s.Y[r.exit])}}return out}
const randCond=()=>{const f=rnd(FN);return{f,op:rnd(['>=','<=']),th:rnd(Q[f])}};
const randRule=()=>({trig:rnd(TRIG),conds:Array.from({length:1+Math.floor(Math.random()*3)},randCond),exit:Math.floor(Math.random()*6)});
function mutate(r){const x={trig:r.trig,conds:r.conds.map(c=>({...c})),exit:r.exit},m=Math.random();
  if(m<0.15)x.trig=rnd(TRIG);else if(m<0.3)x.exit=Math.floor(Math.random()*6);else if(m<0.45&&x.conds.length<4)x.conds.push(randCond());else if(m<0.55&&x.conds.length>1)x.conds.splice(Math.floor(Math.random()*x.conds.length),1);
  else{const c=rnd(x.conds),qs=Q[c.f];if(Math.random()<0.5)c.th=rnd(qs);else if(Math.random()<0.5)c.op=c.op=='>='?'<=':'>=';else Object.assign(c,randCond())}return x}
const cross=(a,b)=>({trig:Math.random()<0.5?a.trig:b.trig,conds:[...a.conds.slice(0,1+Math.floor(Math.random()*a.conds.length)),...b.conds.slice(0,Math.floor(Math.random()*b.conds.length))].slice(0,4),exit:Math.random()<0.5?a.exit:b.exit});
function evolve(filt,shuffled,seeds){const fit=r=>{const a=evalRule(r,filt,shuffled);return a.length<25?-9:tstat(a)-0.15*r.conds.length};
  let pop=[...seeds.map(s=>({trig:s.trig,conds:s.conds,exit:s.exit})),...Array.from({length:400},randRule)].slice(0,400).map(r=>({r,f:fit(r)}));
  for(let g=0;g<40;g++){pop.sort((a,b)=>b.f-a.f);const elite=pop.slice(0,60),kids=[];while(kids.length<340){const a=rnd(elite).r,b=rnd(elite).r;kids.push(mutate(Math.random()<0.4?cross(a,b):a))}
    pop=[...elite,...kids.map(r=>({r,f:fit(r)}))]}pop.sort((a,b)=>b.f-a.f);const uniq=[],ks=new Set();for(const p of pop){const k=key(p.r);if(!ks.has(k)){ks.add(k);uniq.push(p)}}return uniq}
// ---------- 1) forward-test the library ----------
let lib=[];try{lib=JSON.parse(fs.readFileSync(LIB))}catch(e){}
for(const r of lib){const fw=evalRule(r,s=>s.t0>r.foundAt);r.fwdN=fw.length;r.fwdMean=mean(fw);r.fwdT=tstat(fw);
  r.status=r.fwdN>=60&&r.fwdT>=3&&r.fwdMean>=0.02?'TRUSTED':r.fwdN>=20&&(r.fwdMean<0||r.fwdT<-1)?'dead':r.fwdN>=20&&r.fwdMean>0?'promising':'candidate'}
// ---------- 2) evolve: train = first 80% of coins (by time), holdout = last 20% ----------
const cut=coins[Math.floor(coins.length*0.8)]?.ts0||0,train=s=>s.t0<cut,hold=s=>s.t0>=cut;
const shuf=new Map(),allY=S.map(s=>s.Y);for(const s of S){const y=rnd(allY);shuf.set(s,y[0]!==undefined?y:s.Y)}const shMap={get:s=>shuf.get(s)[0]};// null: random outcome vectors, exit 0
const nullBest=evolve(train,{get:s=>shuf.get(s)[Math.floor(Math.random()*6)]},[])[0]?.f??0;
const seeds=lib.filter(r=>r.status!='dead').sort((a,b)=>(b.fwdMean||0)-(a.fwdMean||0)).slice(0,60);
const best=evolve(train,null,seeds);let added=0;
for(const p of best.slice(0,40)){if(p.f<=nullBest||p.f<2)continue;const h=evalRule(p.r,hold);if(h.length<8||mean(h)<=0)continue;const k=key(p.r);if(lib.some(x=>key(x)==k))continue;
  lib.push({...p.r,foundAt:lastTs,trainFit:+p.f.toFixed(2),trainMean:mean(evalRule(p.r,train)),trainN:evalRule(p.r,train).length,holdMean:mean(h),holdN:h.length,status:'candidate',fwdN:0});added++}
lib=lib.filter(r=>r.status!='dead'||r.fwdN<200).slice(-500);fs.writeFileSync(LIB,JSON.stringify(lib,null,1));
// ---------- report ----------
const desc=r=>`${r.trig} + ${r.conds.map(c=>`${c.f}${c.op}${+(+c.th).toPrecision(3)}`).join(' + ')} -> ${EXITS[r.exit]}`;
const cnt=st=>lib.filter(r=>r.status==st).length,f1=x=>(x*100).toFixed(1)+'%';
const L=[`PUMP.FUN EVOLVING RESEARCHER | run ${new Date(NOW).toISOString().slice(0,16)} UTC | ${coins.length} clean coins, ${S.length} trigger samples | $10 trades, real costs`,
  `this run: luck bar (best rule on SHUFFLED outcomes) fitness ${nullBest.toFixed(2)} | new rules admitted ${added} (must beat luck bar, fitness>=2, positive on holdout)`,
  `LIBRARY ${lib.length} rules: TRUSTED ${cnt('TRUSTED')} | promising ${cnt('promising')} | candidate ${cnt('candidate')} | dead ${cnt('dead')}`,
  `status by FUTURE coins only (created after the rule was found): promising = >=20 future coins & avg>0, TRUSTED = >=60 future coins & avg >= +2% & t>=3 (strict, many rules are tested), dead = avg<0`,''];
for(const st of ['TRUSTED','promising','candidate']){const rs=lib.filter(r=>r.status==st).sort((a,b)=>st=='candidate'?b.trainFit-a.trainFit:b.fwdMean-a.fwdMean).slice(0,st=='candidate'?5:8);if(!rs.length)continue;L.push(`== ${st}`);
  for(const r of rs)L.push(`  BUY at ${desc(r)}\n      found ${new Date(r.foundAt).toISOString().slice(5,16)} | train ${f1(r.trainMean)} on ${r.trainN} coins | holdout ${f1(r.holdMean)} on ${r.holdN} | FUTURE ${r.fwdN?f1(r.fwdMean)+' on '+r.fwdN+' coins (t '+r.fwdT.toFixed(1)+') | $1000 -> $'+(1000*(1+r.fwdMean)).toFixed(0):'not yet'}`)}
const base=mean(S.filter(s=>s.trig=='age60s').map(s=>s.Y[1]));L.push('',`baseline: buy every coin at 60s, hold 1m = ${f1(base)} per coin`);
fs.writeFileSync(OUT,L.join('\n'));console.log(L.join('\n'));

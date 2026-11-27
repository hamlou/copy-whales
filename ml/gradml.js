// GRADUATION PREDICTION — many models vs dumb baselines, walk-forward (train on past coins, test on later coins), scored by REAL trade outcome.
// node gradml.js [checkpointSOL=15] [outFile]
const fs=require('fs'),path=require('path'),cp=require('child_process');
const CK=+(process.argv[2]||15),OUT=process.argv[3]||path.join(__dirname,`gradml_${CK}.txt`);
const DIRS=[path.join(__dirname,'..','pump3','rec'),path.join(__dirname,'..','pump3','rec_contaminated')];
const FEE=0.0125,TXC=2*(0.000005+0.0001+0.0001),SOLUSD=73,SIZE=10/SOLUSD,SL=0.4,MAXMIN=60,GRAD_HAIR=0.03,TOTAL=1e15;

// ---------- load events (SOL-curve invariant filter; contaminated files only kept if they pass it) ----------
const ACC=require('../pump3/consistency.js')();const C=new Map();let lastTs=0,files=0;
for(const dir of DIRS){if(!fs.existsSync(dir))continue;for(const f of fs.readdirSync(dir).filter(f=>f.endsWith('.gz')).sort()){files++;
  const out=cp.execSync(`zcat ${path.join(dir,f)} 2>/dev/null || true`,{maxBuffer:4e9}).toString();
  for(const l of out.split('\n')){if(!l)continue;let a;try{a=JSON.parse(l)}catch(e){continue}const [ts,slot,ev]=a;lastTs=Math.max(lastTs,ts);
    for(const e of ev){if(e.k=='c'){if(!C.has(e.mint))C.set(e.mint,{mint:e.mint,dev:e.user,ts0:ts,slot0:slot,ev:[],done:null})}
      else if(e.k=='t'){const c=C.get(e.mint);if(Math.abs(e.vSol-e.realSol-30e9)>1e8||!ACC(e,ts)||!c)continue;c.ev.push([ts,slot,e.buy,e.sol,e.tk,e.user,e.vSol,e.vTok,e.realSol])}
      else if(e.k=='done'){const c=C.get(e.mint);if(c&&!c.done)c.done=ts}}}}}
// creator history (only from what we saw BEFORE each coin)
const devSeen=new Map();

// ---------- build dataset at checkpoint ----------
const rows=[];
const sellOut=(vS,vT,tk)=>(vS-vS*vT/(vT+tk))/1e9*(1-FEE);
for(const c of [...C.values()].sort((a,b)=>a.ts0-b.ts0)){const dh=devSeen.get(c.dev)||{n:0,g:0};
  const E=c.ev.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);if(E.length<5){devSeen.set(c.dev,{n:dh.n+1,g:dh.g+(c.done?1:0)});continue}
  const bal=new Map(),buyers=new Set(),sellers=new Set();let k=-1,peak=0,nb=0,ns=0,bv=0,sv=0,maxBuy=0,bundled=0,devTok0=0,devSold=0;
  for(let i=0;i<E.length;i++){const [ts,slot,buy,sol,tk,u,vS,vT,rS]=E[i];bal.set(u,(bal.get(u)||0)+(buy?tk:-tk));const p=vS/vT;peak=Math.max(peak,p);
    if(buy){nb++;bv+=sol;buyers.add(u);maxBuy=Math.max(maxBuy,sol);if(u==c.dev&&slot==c.slot0)devTok0+=tk;else if(slot==c.slot0)bundled++}else{ns++;sv+=sol;sellers.add(u);if(u==c.dev)devSold=1}
    if(rS/1e9>=CK){k=i;break}}
  devSeen.set(c.dev,{n:dh.n+1,g:dh.g+(c.done?1:0)});if(k<0)continue;
  const [tsK,slotK,,,,,vSK,vTK]=E[k],ageS=(tsK-c.ts0)/1e3;if(lastTs-tsK<MAXMIN*6e4&&!c.done)continue;// unresolved
  const recent=E.slice(0,k+1).filter(x=>x[0]>=tsK-6e4),rb=recent.filter(x=>x[2]),rsv=recent.filter(x=>!x[2]);
  const v=[...bal.values()].filter(x=>x>0).sort((a,b)=>b-a),top10=v.slice(0,10).reduce((a,b)=>a+b,0)/TOTAL,holders=v.length;
  const vol=new Map();for(const x of E.slice(0,k+1))vol.set(x[5],(vol.get(x[5])||0)+x[3]);const vv=[...vol.values()].sort((a,b)=>b-a),top5vol=vv.slice(0,5).reduce((a,b)=>a+b,0)/Math.max(1e-9,bv+sv);
  const f={ageS,trades:k+1,buyers:buyers.size,sellers:sellers.size,holders,top10,devHold:(bal.get(c.dev)||0)/TOTAL,devSold,bundled,
    buyRatio:bv/Math.max(1e-9,bv+sv),r60buyers:new Set(rb.map(x=>x[5])).size,r60flow:rb.reduce((a,x)=>a+x[3],0)/Math.max(1e-9,rb.reduce((a,x)=>a+x[3],0)+rsv.reduce((a,x)=>a+x[3],0)),
    r60n:recent.length,avgBuy:bv/Math.max(1,nb),maxBuy,top5vol,drawdown:1-(vSK/vTK)/peak,devPrev:dh.n,devPrevGrad:dh.g,speed:CK/Math.max(1,ageS)};
  // REAL trade outcome: buy 2 slots after checkpoint (we are last in slot), exit: graduation / SL / 60 min
  let entry=null;for(let i=k;i<E.length;i++){if(E[i][1]<=slotK+2)entry=E[i];else break}entry=entry||E[k];
  const L=SIZE*(1-FEE)*1e9,tok=entry[7]-entry[6]*entry[7]/(entry[6]+L),p0=entry[6]/entry[7];let val=null,why='time';const tEnd=entry[0]+MAXMIN*6e4;let last=entry;
  for(let i=k+1;i<E.length;i++){const x=E[i];if(x[0]<entry[0])continue;if(c.done&&x[0]>=c.done)break;if(x[0]>tEnd)break;last=x;if((x[6]/x[7])/p0<=1-SL){val=sellOut(x[6],x[7],tok);why='sl';break}}
  if(val==null){if(c.done&&c.done<=tEnd){val=sellOut(last[6],last[7],tok)*(1-GRAD_HAIR);why='grad'}else val=sellOut(last[6],last[7],tok)}
  const ret=(val-TXC-SIZE)/SIZE;
  rows.push({mint:c.mint,t:tsK,f,y:c.done?1:0,ret,why})}

// ---------- models ----------
const KEYS=Object.keys(rows[0]?.f||{});
const std=tr=>{const m={},s={};for(const k of KEYS){const a=tr.map(r=>r.f[k]);m[k]=a.reduce((x,y)=>x+y,0)/a.length;s[k]=Math.sqrt(a.reduce((x,y)=>x+(y-m[k])**2,0)/a.length)||1}return r=>KEYS.map(k=>(r.f[k]-m[k])/s[k])};
const sig=z=>1/(1+Math.exp(-z));
function logreg(tr,target){const Z=std(tr),X=tr.map(Z),y=tr.map(target);let w=new Array(KEYS.length).fill(0),b=0;const lr=0.1,l2=0.01;
  for(let it=0;it<300;it++){const g=new Array(KEYS.length).fill(0);let gb=0;for(let i=0;i<X.length;i++){const p=sig(b+X[i].reduce((a,x,j)=>a+x*w[j],0)),e=p-y[i];for(let j=0;j<w.length;j++)g[j]+=e*X[i][j];gb+=e}
    for(let j=0;j<w.length;j++)w[j]-=lr*(g[j]/X.length+l2*w[j]);b-=lr*gb/X.length}return r=>sig(b+Z(r).reduce((a,x,j)=>a+x*w[j],0))}
function tree(tr,target,depth=3,minLeaf=8,feats=KEYS){const node=(D,d)=>{const y=D.map(target),p=y.reduce((a,b)=>a+b,0)/Math.max(1,y.length);if(d==0||D.length<2*minLeaf)return{p};
  let best=null;for(const k of feats){const vals=[...new Set(D.map(r=>r.f[k]))].sort((a,b)=>a-b);const step=Math.max(1,Math.floor(vals.length/12));
    for(let i=step;i<vals.length;i+=step){const th=vals[i],L=D.filter(r=>r.f[k]<th),R=D.filter(r=>r.f[k]>=th);if(L.length<minLeaf||R.length<minLeaf)continue;
      const g=a=>{const m=a.reduce((x,r)=>x+target(r),0)/a.length;return a.reduce((x,r)=>x+(target(r)-m)**2,0)};const sc=g(L)+g(R);if(!best||sc<best.sc)best={k,th,sc,L,R}}}
  if(!best)return{p};return{k:best.k,th:best.th,l:node(best.L,d-1),r:node(best.R,d-1)}};const T=node(tr,depth);const pr=(n,r)=>n.k?pr(r.f[n.k]<n.th?n.l:n.r,r):n.p;return r=>pr(T,r)}
function forest(tr,target,n=30){const ts=[];for(let i=0;i<n;i++){const s=tr.map(()=>tr[Math.floor(Math.random()*tr.length)]),fs=KEYS.filter(()=>Math.random()<0.5);ts.push(tree(s,target,3,6,fs.length?fs:KEYS))}return r=>ts.reduce((a,t)=>a+t(r),0)/ts.length}
function knn(tr,target,k=15){const Z=std(tr),X=tr.map(Z);return r=>{const z=Z(r);return X.map((x,i)=>[x.reduce((a,v,j)=>a+(v-z[j])**2,0),i]).sort((a,b)=>a[0]-b[0]).slice(0,k).reduce((a,[,i])=>a+target(tr[i]),0)/k}}
function nbayes(tr){const c=[0,1].map(y=>{const D=tr.filter(r=>r.y==y);return{p:(D.length+1)/(tr.length+2),m:KEYS.map(k=>D.reduce((a,r)=>a+r.f[k],0)/Math.max(1,D.length)),s:KEYS.map((k,j)=>Math.sqrt(D.reduce((a,r)=>a+(r.f[k]-(D.reduce((x,q)=>x+q.f[k],0)/Math.max(1,D.length)))**2,0)/Math.max(1,D.length))+1e-6)}});
  return r=>{const ll=c.map(q=>Math.log(q.p)+KEYS.reduce((a,k,j)=>a-((r.f[k]-q.m[j])**2)/(2*q.s[j]**2)-Math.log(q.s[j]),0));const m=Math.max(...ll);const e=ll.map(x=>Math.exp(x-m));return e[1]/(e[0]+e[1])}}
const yG=r=>r.y,yR=r=>r.ret>0?1:0,yV=r=>r.ret;
const MODELS={
  'ALWAYS YES (buy every coin)':()=>()=>1,'ALWAYS NO (never buy)':()=>()=>0,'RANDOM 50%':()=>()=>Math.random(),
  'rule: holders>=median & top10<=median':tr=>{const md=k=>{const a=tr.map(r=>r.f[k]).sort((x,y)=>x-y);return a[a.length>>1]};const h=md('holders'),t=md('top10');return r=>r.f.holders>=h&&r.f.top10<=t?1:0},
  'logistic -> graduates?':tr=>logreg(tr,yG),'logistic -> profitable?':tr=>logreg(tr,yR),
  'tree -> graduates?':tr=>tree(tr,yG),'tree -> return':tr=>tree(tr,yV),
  'forest -> graduates?':tr=>forest(tr,yG),'forest -> return':tr=>forest(tr,yV),
  'kNN -> profitable?':tr=>knn(tr,yR),'naive bayes -> graduates?':tr=>nbayes(tr)};

// ---------- walk-forward ----------
const mean=a=>a.length?a.reduce((x,y)=>x+y,0)/a.length:0,sd=a=>{const m=mean(a);return Math.sqrt(a.reduce((x,y)=>x+(y-m)**2,0)/Math.max(1,a.length-1))};
const boot=a=>{if(a.length<2)return[NaN,NaN];const r=[];for(let i=0;i<1000;i++){let s=0;for(let j=0;j<a.length;j++)s+=a[Math.floor(Math.random()*a.length)];r.push(s/a.length)}r.sort((x,y)=>x-y);return[r[25],r[975]]};
rows.sort((a,b)=>a.t-b.t);const K=6,fold=Math.ceil(rows.length/K),res={};
for(const name in MODELS)res[name]={picks:[],grads:0,n:0,folds:[]};
for(let i=2;i<K;i++){const tr=rows.slice(0,i*fold),te=rows.slice(i*fold,(i+1)*fold);if(te.length<3||tr.filter(r=>r.y).length<2)continue;
  for(const [name,mk] of Object.entries(MODELS)){const m=mk(tr);
    // threshold chosen on TRAIN only: the score cut that maximized train mean return with >=8 picks
    const trs=tr.map(r=>[m(r),r.ret]).sort((a,b)=>b[0]-a[0]);let th=0.5;
    if(!name.startsWith('ALWAYS')&&!name.startsWith('rule')&&!name.startsWith('RANDOM')){let best=-1e9;for(let q=8;q<=trs.length;q+=Math.max(1,Math.floor(trs.length/20))){const mr=mean(trs.slice(0,q).map(x=>x[1]));if(mr>best){best=mr;th=trs[q-1][0]}}}
    const picked=te.filter(r=>m(r)>=th&&!(name.startsWith('ALWAYS NO')));const R=res[name];R.n+=te.length;R.picks.push(...picked.map(r=>r.ret));R.grads+=picked.filter(r=>r.y).length;R.folds.push(picked.length?mean(picked.map(r=>r.ret)):null)}}
const base=res['ALWAYS YES (buy every coin)'].picks,rnd=res['RANDOM 50%'].picks;
const L=[`GRADUATION ML — checkpoint = coin reaches ${CK} SOL raised | ${rows.length} resolved coins from ${files} recording files (${rows.filter(r=>r.y).length} graduated = ${(rows.filter(r=>r.y).length/Math.max(1,rows.length)*100).toFixed(1)}%)`,
  `trade: buy $10 2 slots after checkpoint (real costs), sell at graduation(-3%) / -40% / 60 min | walk-forward: ${K} time blocks, train on past blocks, test on the next (threshold picked on TRAIN only)`,
  `$1000 column = $10 on every coin the model picked, scaled to $1000 invested`,'',
  'MODEL                                     picks  of tested  grad-rate  avg/pick   95% CI          $1000->   vs ALWAYS-YES t  folds+ '];
const welch=(a,b)=>a.length>1&&b.length>1?(mean(a)-mean(b))/Math.sqrt(sd(a)**2/a.length+sd(b)**2/b.length):0;
for(const [name,R] of Object.entries(res)){const a=R.picks,[lo,hi]=boot(a),fp=R.folds.filter(x=>x!=null);
  L.push(`${name.padEnd(41)} ${String(a.length).padStart(5)}  ${String(R.n).padStart(8)}   ${a.length?(R.grads/a.length*100).toFixed(0).padStart(5)+'%':'    -'}  ${a.length?(mean(a)*100).toFixed(1).padStart(7)+'%':'      -'}   ${a.length>1?`[${(lo*100).toFixed(1)}, ${(hi*100).toFixed(1)}]`.padEnd(15):''.padEnd(15)} ${a.length?('$'+(1000*(1+mean(a))).toFixed(0)).padStart(7):'  $1000'}   ${a.length>1?welch(a,base).toFixed(2).padStart(6):'     -'}        ${fp.filter(x=>x>0).length}/${fp.length}`)}
L.push('','HOW TO READ: a model is only GOOD if avg/pick > 0, its 95% CI is above 0, it beats ALWAYS-YES (t>2) and wins in most folds. Small data = wide CI = no verdict yet.',
  `features: ${KEYS.join(', ')}`);
fs.writeFileSync(OUT,L.join('\n'));console.log(L.join('\n'));

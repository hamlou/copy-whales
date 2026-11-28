// ARENA v3: realistic execution (slot-based landing, Jito tip, priority fee, base fee, ATA rent, slippage-tolerance fails, landing fails),
// redundant feeds (2 sockets, dedupe), raw event recording (for replay/ML), hourly evolution: winners frozen, losers mutated from family elites.
const fs=require('fs'),path=require('path'),crypto=require('crypto'),zlib=require('zlib');
const D=__dirname,REC=path.join(D,'rec');fs.mkdirSync(REC,{recursive:true});
const PROG='6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P',RPCS=(process.env.RPCS||'wss://api.mainnet-beta.solana.com,wss://api.mainnet-beta.solana.com').split(',');
const disc=n=>crypto.createHash('sha256').update('event:'+n).digest().subarray(0,8).toString('hex');
const TE=disc('TradeEvent'),CE=disc('CreateEvent'),CPE=disc('CompleteEvent');
// ---- REAL COST MODEL (SOL) ----
const PUMP_FEE=0.0125,BASE=0.000005,ATA_RENT=0.00203928,GRAD_HAIRCUT=0.03,LAND_FAIL=0.04;
const LANE={fast:{prio:0.0003,tip:0.001,land:1,tol:0.30},normal:{prio:0.0001,tip:0.0001,land:2,tol:0.15}};
const BANK_USD=100,SIZE_USD=10,MAXOPEN=3,TOTAL_SUPPLY=1e15;
const CONS=require('./consistency.js')();
const now=()=>Date.now(),log=m=>fs.appendFileSync(path.join(D,'events.log'),new Date().toISOString().slice(5,19)+' '+m+'\n');
let SOLUSD=0;async function solpx(){try{const r=await fetch('https://api.binance.com/api/v3/ticker/price?symbol=SOLUSDT');SOLUSD=+(await r.json()).price}catch(e){}}

// ---------- market state ----------
const T=new Map(),W=new Map(),HOT=[],LASTCOPY=new Map();let DEV=new Map();try{DEV=new Map(JSON.parse(fs.readFileSync(path.join(D,'dev.json'))))}catch(e){}
let smart=[],smartRank=new Map(),tip=0,minuteTrades=[],curMinute=0,curCount=0;
const stats={tx:0,dup:0,trades:0,creates:0,completes:0,reconnects:0,blindMs:0,start:now(),failsSlip:0,failsLand:0,fills:0};
function onCreate(mint,name,sym,user,slot){T.set(mint,{mint,name,sym,dev:user,t0:now(),slot0:slot,devBuy:0,devTok0:0,vSol:30e9,vTok:1073e12,realSol:0,p0:30e9/1073e12,price:30e9/1073e12,peak:30e9/1073e12,
  tr:[],buyers:new Set(),hold:new Map(),bundled:0,complete:false,last:now(),nTr:0,smartBuys:[],cc:null,ccT:0});stats.creates++;
  const d=DEV.get(user)??{l:0,g:0,h:0};d.l++;DEV.set(user,d)}
function wallet(u,mint,isBuy,sol,tk){let w=W.get(u);if(!w){w={pnl:0,closed:0,wins:0,pos:{},last:0};W.set(u,w)}w.last=now();const p=w.pos[mint]??={tk:0,cost:0,real:0,ft:now()};
  if(isBuy){p.tk+=tk;p.cost+=sol}else if(p.tk>0){const f=Math.min(1,tk/p.tk),r=sol-p.cost*f;w.pnl+=r;p.real+=r;p.cost-=p.cost*f;p.tk-=Math.min(tk,p.tk);
    if(p.tk<=1e-9*tk+1){w.closed++;if(p.real>0)w.wins++;if(p.real>0&&p.early&&now()-p.ft<3e5)w.dumps=(w.dumps||0)+1;delete w.pos[mint]}}}
function top10supply(t){if(now()-t.ccT<2000)return t.cc;const v=[];for(const x of t.hold.values())if(x>0)v.push(x);v.sort((a,b)=>b-a);t.cc=v.slice(0,10).reduce((a,b)=>a+b,0)/TOTAL_SUPPLY;t.ccT=now();return t.cc}
function risky(t){const d=DEV.get(t.dev);if(d&&d.r>=1)return'rugdev';if(t.bundled>=3)return'bundle';if(t.devTok0&&(t.hold.get(t.dev)||0)/TOTAL_SUPPLY>0.15)return'devbag';let dn=0,ds=0;for(const [u,x] of t.hold)if(x>0){const w=W.get(u);if(w&&(w.dumps||0)>=3){dn++;ds+=x}}if(dn>=3||ds/TOTAL_SUPPLY>0.15)return'dumpers';if(top10supply(t)>0.6)return'top10';return null}
const holders=t=>{let n=0;for(const x of t.hold.values())if(x>0)n++;return n};
function win(t,sec){const c=now()-sec*1e3;let b=0,s=0,bv=0,sv=0,u=new Set(),n=0;for(let i=t.tr.length-1;i>=0;i--){const x=t.tr[i];if(x[0]<c)break;n++;if(x[1]){b++;bv+=x[2];u.add(x[3])}else{s++;sv+=x[2]}}return{b,s,bv,sv,u:u.size,n}}
const session=()=>{const h=new Date().getUTCHours();return h<8?'asia':h<14?'eu':h<21?'us':'late'};
const words=s=>(s||'').toLowerCase().split(/[^a-z0-9]+/).filter(w=>w.length>=3&&!['the','coin','token','sol','pump','inu'].includes(w));
const activityHigh=()=>{if(minuteTrades.length<10)return true;const s=[...minuteTrades].sort((a,b)=>a-b);return curCount*60/Math.max(1,(now()%6e4)/1e3)>=s[s.length>>1]};

// ---------- strategy specs ----------
const EX={A:{tp:1.5,sl:0.3,hold:30},B:{tp:2,sl:0.4,hold:60},C:{tp:3,sl:0.5,hold:180},D:{trail:0.25,sl:0.3,hold:120},E:{tp:1.3,sl:0.2,hold:15},F:{trail:0.15,sl:0.2,hold:300},G:{tp:5,sl:0.5,hold:3600},H:{tp:1.2,sl:0.1,hold:60},
  mirror:{mirror:1,sl:0.5,hold:1800},mirrorSL:{mirror:1,sl:0.3,hold:1800},grad:{grad:1,sl:0.25,hold:3600},Q:{tp:1.3,sl:0.2,hold:900}};
const ALL8='ABCDEFGH'.split(''),each=(o,f)=>Object.entries(o).forEach(([k,v])=>f(k,v));
const FASTFAM=new Set(['sniper','serial_dev','narrative']);
function v2specs(){const S=[],mk=(fam,name,P,X)=>S.push({fam,name,P,X:{...X}});
  each({any:[0,1e9],lt05:[0,0.5],'05to1':[0.5,1],'1to3':[1,3],gt3:[3,1e9]},(dn,r)=>{for(const nb of [0,1])for(const e of ALL8)mk('sniper',`snipe_dev${dn}${nb?'_nobundle':''}_${e}`,{dev:r,noBundle:nb},EX[e])});
  for(const age of [3,10,30,120])for(const b of [5,8,12,20])for(const fl of [0,1.5,3])for(const e of 'ADFH')mk('momentum',`mom_age${age}_b${b}_flow${fl}_${e}`,{age,buyers:b,flow:fl},EX[e]);
  for(const n of [10,20,40])for(const m of [3,5])for(const e of ALL8)mk('volaccel',`vacc${n}_x${m}_${e}`,{n,m},EX[e]);
  for(const K of [3,5,10,20,30])for(const ms of [0.2,1])for(const e of ['mirror','mirrorSL','A','C','D','G'])mk('whale_copy',`copy_top${K}_min${ms}_${e}`,{K,ms},EX[e]);
  for(const need of [2,3])for(const w of [120,600])for(const K of [10,30])for(const e of 'ADG')mk('consensus',`smart${need}of${K}_${w}s_${e}`,{need,win:w,K},EX[e]);
  for(const th of [1,2,5,10,20,50])for(const e of ALL8)mk('bigbuy',`big${th}sol_${e}`,{th},EX[e]);
  for(const th of [2,5,10])for(const e of 'AEFH')mk('dumpbounce',`dump${th}sol_${e}`,{th},EX[e]);
  for(const th of [40,50,60,70,75,80,83])for(const e of ['grad','Q','F'])mk('graduation',`grad${th}_${e}`,{th},EX[e]);
  for(const pk of [2,3,5])for(const dd of [0.4,0.6,0.75])for(const e of 'ADFH')mk('dip',`dip_pk${pk}x_dd${dd*100}_${e}`,{pk,dd},EX[e]);
  for(const hot of [30,60])for(const e of ALL8)mk('narrative',`narr_hot${hot}_${e}`,{hot},EX[e]);
  for(const N of [1,3,5])for(const w of [60,300])for(const e of 'ADF')mk('topvol',`topvol${N}_${w}s_${e}`,{N,w},EX[e]);
  for(const s of ['asia','eu','us'])for(const b of [8,12])for(const e of 'AD')mk('session',`mom_${s}_b${b}_${e}`,{s,buyers:b},EX[e]);
  for(const K of [1,3,5,10])for(const lb of [30,60])for(const e of 'ADF')mk('meta',`meta_top${K}_${lb}m_${e}`,{K,lb},EX[e]);
  return S}
// param spaces for mutation (neighbors in list)
const SPACE={sniper:{dev:[[0,0.5],[0,1],[0.5,1],[0.5,2],[1,3],[2,5],[3,1e9],[0,1e9]],noBundle:[0,1]},momentum:{age:[2,3,5,10,20,30,60,120],buyers:[3,5,8,12,16,20,30],flow:[0,1,1.5,2,3,5]},
  volaccel:{n:[5,10,15,20,30,40],m:[2,3,4,5,8]},whale_copy:{K:[1,3,5,10,20,30],ms:[0.1,0.2,0.5,1,2]},consensus:{need:[2,3,4],win:[60,120,300,600,1200],K:[5,10,20,30]},
  bigbuy:{th:[1,2,3,5,10,20,50]},dumpbounce:{th:[1,2,5,10,20]},graduation:{th:[30,40,50,60,70,75,80,83]},dip:{pk:[1.5,2,3,5,8],dd:[0.3,0.4,0.5,0.6,0.75,0.85]},
  narrative:{hot:[30,60]},topvol:{N:[1,2,3,5],w:[30,60,120,300]},session:{s:['asia','eu','us','late'],buyers:[5,8,12,16]},meta:{K:[1,3,5,10],lb:[30,60]},
  serial_dev:{mode:['grad','hit'],min:[1,2,3]},antirug:{buyers:[5,8,15,30],conc:[0.15,0.2,0.25,0.35],age:[3,5,15,30],nb:[0,1]},holder_growth:{u60:[5,10,20,40],h:[10,20,50],age:[5,15,60]},
  dev_holding:{frac:[0.5,0.9,1],buyers:[5,10,20],age:[5,15,60]},regime_mom:{buyers:[5,8,12],age:[10,30],hi:[0,1]},smart_exit:{need:[2,3],win:[120,600],K:[10,30]},narrative2:{hotMin:[30,60,120],confirm:[3,5,10],age:[30,60],first:[0,1]},grad15:{th:[10,15,20],holders:[15,25,40],top10:[0.25,0.3,0.35]}};
const XSPACE={tp:[0,1.2,1.3,1.5,2,3,5,10],sl:[0.1,0.15,0.2,0.25,0.3,0.4,0.5],trail:[0,0.1,0.15,0.2,0.25,0.3,0.4],hold:[15,30,60,120,300,600,1800,3600]};
const pick=a=>a[Math.floor(Math.random()*a.length)];
function nb(list,v){const s=JSON.stringify(v),i=list.findIndex(x=>JSON.stringify(x)==s);if(i<0||Math.random()<0.15)return pick(list);return list[Math.max(0,Math.min(list.length-1,i+(Math.random()<0.5?-1:1)))]}
function mutate(sp){const P={...sp.P},X={...sp.X},S=SPACE[sp.fam]||{};let ch=0;
  for(const k in S)if(Math.random()<0.35){P[k]=nb(S[k],P[k]??S[k][0]);ch++}for(const k in XSPACE)if(Math.random()<0.3){X[k]=nb(XSPACE[k],X[k]??0);ch++}
  if(!ch){const k=pick(Object.keys(XSPACE));X[k]=nb(XSPACE[k],X[k]??0)}if(!X.tp&&!X.trail&&!X.mirror&&!X.grad)X.tp=1.5;if(!X.sl)X.sl=0.3;if(!X.hold)X.hold=300;return{fam:sp.fam,P,X}}
const freshSpec=fam=>{const P={};for(const [k,v] of Object.entries(SPACE[fam]))P[k]=pick(v);return mutate({fam,P,X:{...EX[pick(ALL8)]}})};

// ---------- bots ----------
const BOTS=[],FAM={};let nextId=0;
function addBot(sp,{name,frozen=false,gen=0,parent=null}={}){const B={id:nextId++,fam:sp.fam,P:sp.P,X:sp.X,name:name||`${sp.fam}_g${gen}_${nextId}`,frozen,gen,parent,lane:FASTFAM.has(sp.fam)?LANE.fast:LANE.normal,
  cash:BANK_USD/SOLUSD,pos:{},pending:{},cool:{},n:0,wins:0,fees:0,dead:false,snap:[],hourStart:BANK_USD/SOLUSD,born:now()};BOTS.push(B);(FAM[B.fam]??=[]).push(B);return B}
function removeBot(B){for(const m in B.pos)forceClose(B,m);BOTS.splice(BOTS.indexOf(B),1);FAM[B.fam].splice(FAM[B.fam].indexOf(B),1)}
const sellQuote=(t,tk)=>{if(!t||!tk)return 0;const out=(t.vSol-t.vSol*t.vTok/(t.vTok+tk))/1e9*(1-PUMP_FEE);return t.complete?out*(1-GRAD_HAIRCUT):out};
const eq=B=>B.cash+Object.entries(B.pos).reduce((a,[m,p])=>a+sellQuote(T.get(m),p.tk)+ATA_RENT,0);
// state of token after all trades with slot<=S (we land LAST in our slot = conservative)
function stateAt(t,S){for(let i=t.tr.length-1;i>=0;i--)if(t.tr[i][4]<=S)return{vSol:t.tr[i][5],vTok:t.tr[i][6]};return{vSol:t.vSol,vTok:t.vTok}}
const QUEUE=[];// pending executions waiting for land slot to be fully observed
let metaSets={};
function want(B,mint,why,extra){if(B.dead||B.pos[mint]||B.pending[mint]||Object.keys(B.pos).length+Object.keys(B.pending).length>=MAXOPEN||(B.cool[mint]&&now()-B.cool[mint]<6e5))return;
  const t=T.get(mint);if(!t||t.complete)return;const rk=risky(t);if(rk&&(B.fam!=='random'||B.P.safe)){(stats.blocked??={})[rk]=(stats.blocked[rk]||0)+1;return}extra={...extra,risk:rk};const size=SIZE_USD/SOLUSD,L=B.lane,need=size+ATA_RENT+2*(BASE+L.prio+L.tip);if(B.cash<need)return;
  B.pending[mint]=1;if(B.fam!='meta'&&B.fam!='random')for(const M of FAM.meta||[])if(metaSets[M.id]?.has(B.id))want(M,mint,'meta');
  QUEUE.push({type:'buy',B,mint,why,extra,sigP:t.price,land:tip+L.land,size})}
function exit(B,mint,why){const p=B.pos[mint];if(!p||p.exiting)return;p.exiting=1;QUEUE.push({type:'sell',B,mint,why,land:tip+B.lane.land})}
function forceClose(B,mint){const p=B.pos[mint],t=T.get(mint);B.cash+=Math.max(0,sellQuote(t,p.tk))+ATA_RENT-BASE-B.lane.prio-B.lane.tip;delete B.pos[mint]}
function processQueue(){for(let i=QUEUE.length-1;i>=0;i--){const q=QUEUE[i];if(tip<q.land+1)continue;QUEUE.splice(i,1);const {B,mint}=q,t=T.get(mint),L=B.lane;
  if(q.type=='buy'){delete B.pending[mint];if(!t||t.complete||!BOTS.includes(B))continue;
    if(Math.random()<LAND_FAIL){B.cash-=BASE+L.prio;B.fees+=BASE+L.prio;stats.failsLand++;continue}
    const s=stateAt(t,q.land),px=s.vSol/s.vTok;
    if(px>q.sigP*(1+L.tol)){B.cash-=BASE+L.prio;B.fees+=BASE+L.prio;stats.failsSlip++;B.cool[mint]=now();continue}
    const lam=q.size*(1-PUMP_FEE)*1e9,out=s.vTok-s.vSol*s.vTok/(s.vSol+lam),cost=q.size+ATA_RENT+BASE+L.prio+L.tip;
    B.cash-=cost;B.fees+=q.size*PUMP_FEE+BASE+L.prio+L.tip;stats.fills++;B.pos[mint]={tk:out,cost:q.size+BASE+L.prio+L.tip,t:now(),entryP:px,peak:px,why:q.why,...q.extra}}
  else{const p=B.pos[mint];if(!p)continue;if(Math.random()<LAND_FAIL){B.cash-=BASE+L.prio;B.fees+=BASE+L.prio;p.exiting=0;exit(B,mint,q.why);continue}
    const s=t?stateAt(t,q.land):null,tt=s?{...t,...s}:null,v=sellQuote(tt,p.tk),txc=BASE+L.prio+L.tip;B.cash+=v-txc+ATA_RENT;B.fees+=v/(1-PUMP_FEE)*PUMP_FEE+txc;
    const pnl=v-txc-p.cost;(B.cp??={})[mint]=(B.cp[mint]||0)+pnl/p.cost;B.n++;if(pnl>0)B.wins++;B.cool[mint]=now();delete B.pos[mint];
    fs.appendFileSync(path.join(D,'trades2.csv'),[new Date().toISOString(),new Date(p.t).toISOString(),mint,B.name,B.fam,B.P.safe?1:0,p.risk||'',(t?.sym||'?').replace(/[,\n]/g,' '),q.why,((pnl/p.cost)*100).toFixed(1),(pnl*SOLUSD).toFixed(3),Math.round((now()-p.t)/1e3)].join(',')+'\n');
    if(eq(B)*SOLUSD<SIZE_USD*0.6&&!Object.keys(B.pos).length)B.dead=true}}}
function checkExit(B,mint){const p=B.pos[mint],t=T.get(mint);if(!p||!t||p.exiting)return;const r=t.price/p.entryP;p.peak=Math.max(p.peak,t.price);const X=B.X;
  if(r<=1-X.sl)return exit(B,mint,'sl');if(X.tp&&r>=X.tp)return exit(B,mint,'tp');if(X.trail&&r>1.1&&t.price<=p.peak*(1-X.trail))return exit(B,mint,'trail');
  if(X.grad&&t.complete)return exit(B,mint,'grad');if(X.sellSol&&t.realSol/1e9>=X.sellSol)return exit(B,mint,'sellSol');if((now()-p.t)/1e3>=X.hold)return exit(B,mint,'time')}

// ---------- signals (v2 logic kept identical for v2 families) ----------
function onTx(slot,evs){const creates=evs.filter(e=>e.k=='c');for(const c of creates)onCreate(c.mint,c.name,c.sym,c.user,slot);
  for(const e of evs){if(e.k=='done'){const t=T.get(e.mint);if(t){t.complete=true;stats.completes++;try{fs.appendFileSync(path.join(D,'grads.jsonl'),JSON.stringify({t:now(),mint:t.mint,sym:t.sym,name:t.name,dev:t.dev,devSold:!!t.devSold,bundled:t.bundled,top10:top10supply(t),holders:holders(t),risk:risky(t),ageMin:(now()-t.t0)/6e4})+'\n')}catch(e){}const d=DEV.get(t.dev);if(d)d.g++;HOT.push({t:now(),w:words(t.name+' '+t.sym),sol:85});
      for(const B of BOTS)if(B.pos[e.mint])exit(B,e.mint,'grad')}continue}
    if(e.k!='t')continue;stats.trades++;curCount++;const t=T.get(e.mint);wallet(e.user,e.mint,e.buy,e.sol,e.tk);if(!t)continue;
    t.vSol=e.vSol;t.vTok=e.vTok;t.realSol=e.realSol;t.price=e.vSol/e.vTok;t.peak=Math.max(t.peak,t.price);t.last=now();t.nTr++;
    t.hold.set(e.user,(t.hold.get(e.user)||0)+(e.buy?e.tk:-e.tk));
    if(e.buy){if(e.user==t.dev&&creates.length){t.devBuy+=e.sol;t.devTok0+=e.tk}else if(slot==t.slot0)t.bundled++;t.buyers.add(e.user);if(smartRank.has(e.user))t.smartBuys.push([now(),e.user])}else if(e.user==t.dev){t.devSold=true;if(t.devTok0&&(t.hold.get(t.dev)||0)<=0.1*t.devTok0&&now()-t.t0<6e5&&t.realSol/1e9<30&&!t.rugMarked){t.rugMarked=1;const d=DEV.get(t.dev);if(d)d.r=(d.r||0)+1}}
    if(e.buy&&now()-t.t0<6e4){const wp=W.get(e.user)?.pos[e.mint];if(wp)wp.early=1}
    if(t.realSol/1e9>=30&&!t.hotMarked){t.hotMarked=1;HOT.push({t:now(),w:words(t.name+' '+t.sym),sol:30});const d=DEV.get(t.dev);if(d)d.h++}
    if(t.realSol/1e9>=60&&t.hotMarked<2){t.hotMarked=2;HOT.push({t:now(),w:words(t.name+' '+t.sym),sol:60})}
    t.tr.push([now(),e.buy,e.sol,e.user,slot,e.vSol,e.vTok]);if(t.tr.length>400)t.tr.splice(0,100);
    for(const B of BOTS)if(B.pos[e.mint]){checkExit(B,e.mint);const p=B.pos[e.mint];if(p&&!e.buy){if(B.X.mirror&&p.whale===e.user)exit(B,e.mint,'mirror');if(B.fam=='smart_exit'&&smartRank.has(e.user)&&t.smartBuys.some(x=>x[1]==e.user))exit(B,e.mint,'smartsell')}}
    signals(t,e)}
  for(const c of creates){const t=T.get(c.mint),d=DEV.get(t.dev),hw=new Set();for(const h of HOT)if(now()-h.t<2*36e5)h.w.forEach(w=>hw.add(w+'|'+h.sol));const tw=words(t.name+' '+t.sym);
    for(const B of FAM.sniper||[]){const P=B.P;if(t.devBuy>=P.dev[0]&&t.devBuy<P.dev[1]&&(!P.noBundle||t.bundled==0))want(B,t.mint,'snipe')}
    for(const B of FAM.serial_dev||[])if(d&&d.l>1&&(B.P.mode=='grad'?d.g:d.h)>=B.P.min)want(B,t.mint,'serialdev');
    {const fresh=[];for(const h of HOT)if(now()-h.t<2*36e5&&h.w.some(w=>tw.includes(w)))fresh.push(now()-h.t);t.narrAge=fresh.length?Math.min(...fresh)/6e4:null;
      t.firstCopy=true;for(const w of tw){const lc=LASTCOPY.get(w);if(lc&&now()-lc<6e5)t.firstCopy=false;LASTCOPY.set(w,now())}}
    for(const B of FAM.narrative||[])if(tw.some(w=>hw.has(w+'|'+B.P.hot)||(B.P.hot==30&&hw.has(w+'|60'))||hw.has(w+'|85')))want(B,t.mint,'narr')}}
function signals(t,e){const age=(now()-t.t0)/6e4,c={},W30=()=>c.w30??=win(t,30),F=k=>FAM[k]||[];
  if(e.buy){for(const B of F('momentum')){const P=B.P;if(age<=P.age){const w=W30();if(w.u>=P.buyers&&w.bv>w.sv&&(!P.flow||w.bv>=P.flow*w.sv)&&!t.devSold)want(B,t.mint,'mom')}}
    const ses=session();for(const B of F('session'))if(B.P.s==ses&&age<=30){const w=W30();if(w.u>=B.P.buyers&&w.bv>1.5*w.sv&&!t.devSold)want(B,t.mint,'ses')}
    const r=smartRank.get(e.user);if(r!=null)for(const B of F('whale_copy'))if(r<B.P.K&&e.sol>=B.P.ms)want(B,t.mint,'copy',{whale:e.user});
    if(t.smartBuys.length>=2)for(const B of [...F('consensus'),...F('smart_exit')]){const P=B.P,u=new Set(t.smartBuys.filter(x=>now()-x[0]<=P.win*1e3&&smartRank.get(x[1])<P.K).map(x=>x[1]));if(u.size>=P.need)want(B,t.mint,'consensus')}
    if(e.user!=t.dev)for(const B of F('bigbuy'))if(e.sol>=B.P.th)want(B,t.mint,'big');
    const rs=t.realSol/1e9;if(rs>=30&&rs<84)for(const B of F('graduation'))if(rs>=B.P.th)want(B,t.mint,'grad');
    if(t.peak>=1.5*t.p0&&!t.devSold)for(const B of F('dip')){const P=B.P;if(t.peak>=P.pk*t.p0&&t.price<=t.peak*(1-P.dd)){const w=W30();if(w.u>=5&&w.bv>w.sv)want(B,t.mint,'dip')}}
    if(age<=30&&!t.devSold)for(const B of F('antirug')){const P=B.P;if(age<=P.age&&t.buyers.size>=P.buyers&&(!P.nb||t.bundled==0)&&top10supply(t)<=P.conc)want(B,t.mint,'antirug')}
    if(age<=60)for(const B of F('holder_growth')){const P=B.P;if(age<=P.age){c.w60??=win(t,60);if(c.w60.u>=P.u60&&c.w60.bv>c.w60.sv&&holders(t)>=P.h)want(B,t.mint,'holders')}}
    if(age<=60&&t.devTok0>0)for(const B of F('dev_holding')){const P=B.P,dh=(t.hold.get(t.dev)||0)/t.devTok0;if(age<=P.age&&dh>=P.frac*0.999){const w=W30();if(w.u>=P.buyers&&w.bv>w.sv)want(B,t.mint,'devhold')}}
    const hi=activityHigh();for(const B of F('regime_mom')){const P=B.P;if(age<=P.age&&(P.hi?hi:!hi)){const w=W30();if(w.u>=P.buyers&&w.bv>1.5*w.sv&&!t.devSold)want(B,t.mint,'regime')}}}
  if(e.buy&&t.narrAge!=null&&!t.devSold){const ageS=age*60;for(const B of F('narrative2')){const P=B.P;if(t.narrAge<=P.hotMin&&ageS<=P.age&&(!P.first||t.firstCopy)&&t.buyers.size>=P.confirm)want(B,t.mint,'narr2')}}
  if(e.buy&&!t.complete){const rs=t.realSol/1e9;for(const B of F('grad15')){const P=B.P;if(rs>=P.th&&rs<P.th+5&&!B.cool[t.mint]&&holders(t)>=P.holders&&top10supply(t)<=P.top10)want(B,t.mint,'grad15')}}
  else if(e.user!=t.dev&&age<120){for(const B of F('dumpbounce'))if(e.sol>=B.P.th&&!t.devSold){const w=W30();if(w.u>=5)setTimeout(()=>want(B,t.mint,'bounce'),3000)}}
  if(age<60){c.a??=win(t,10);if(c.a.n>=5){c.b??=win(t,60);for(const B of F('volaccel'))if(c.a.n>=B.P.n&&c.a.n>=B.P.m*(c.b.n-c.a.n)/5&&c.a.bv>c.a.sv)want(B,t.mint,'vacc')}}
  if(t.nTr>=10)for(const B of F('random'))if(Math.random()<B.P.p)want(B,t.mint,'rnd')}
function topvolTick(){for(const w of [30,60,120,300]){const ranked=[...T.values()].filter(t=>!t.complete&&now()-t.last<w*1e3).map(t=>[t,win(t,w)]).filter(x=>x[1].bv>x[1].sv).sort((a,b)=>b[1].bv-a[1].bv);
  for(const B of FAM.topvol||[])if(B.P.w==w)for(const [t] of ranked.slice(0,B.P.N))want(B,t.mint,'topvol')}}

// ---------- feeds: N redundant sockets, dedupe by signature, slot tip, recording ----------
const seen=new Map();let recStream=null,recHour='';
function rec(arr){const h=new Date().toISOString().slice(0,13);if(h!==recHour){if(recStream)recStream.end();recHour=h;recStream=zlib.createGzip();recStream.pipe(fs.createWriteStream(path.join(REC,h+'.jsonl.gz')))}recStream.write(JSON.stringify(arr)+'\n')}
const rd=(b,o)=>Number(b.readBigUInt64LE(o));
function parse(logs){const ev=[],st=[];for(const l of logs){if(l.startsWith('Program ')&&l.includes(' invoke [')){st.push(l.split(' ')[1]);continue}if(l.startsWith('Program ')&&(l.endsWith(' success')||l.includes(' failed'))){st.pop();continue}if(!l.startsWith('Program data: ')||st[st.length-1]!==PROG){if(l.startsWith('Program data: '))stats.foreign=(stats.foreign||0)+1;continue}const b=Buffer.from(l.slice(14),'base64');if(b.length<16)continue;const d=b.subarray(0,8).toString('hex');
  try{if(d==TE&&b.length>=121&&Math.abs(rd(b,97)-rd(b,113)-30e9)>1e8){stats.rejected=(stats.rejected||0)+1}else if(d==TE&&b.length>=121)ev.push({k:'t',mint:b.subarray(8,40).toString('hex'),sol:rd(b,40)/1e9,tk:rd(b,48),buy:b[56]==1,user:b.subarray(57,89).toString('hex'),vSol:rd(b,97),vTok:rd(b,105),realSol:rd(b,113)});
    else if(d==CE){let o=8;const str=()=>{const n=b.readUInt32LE(o);const s=b.subarray(o+4,o+4+n).toString('utf8');o+=4+n;return s};const name=str(),sym=str();str();
      ev.push({k:'c',name,sym,mint:b.subarray(o,o+32).toString('hex'),user:b.subarray(o+64,o+96).toString('hex')})}
    else if(d==CPE)ev.push({k:'done',mint:b.subarray(40,72).toString('hex')})}catch(e){}}return ev}
const live=new Set();let blindSince=null,LASTMSG=Date.now();
setInterval(()=>{if(Date.now()-LASTMSG>12e4){log(`WATCHDOG: no feed data for ${Math.round((Date.now()-LASTMSG)/1e3)}s -> save + restart`);try{save()}catch(e){}process.exit(1)}},15e3);
function connect(i){const ws=new WebSocket(RPCS[i]);let alive=now();
  ws.onopen=()=>{ws.send(JSON.stringify({jsonrpc:'2.0',id:1,method:'logsSubscribe',params:[{mentions:[PROG]},{commitment:'processed'}]}));ws.send(JSON.stringify({jsonrpc:'2.0',id:2,method:'slotSubscribe'}));
    live.add(i);if(blindSince){stats.blindMs+=now()-blindSince;log(`feed back after ${((now()-blindSince)/1e3).toFixed(1)}s blind`);blindSince=null}};
  ws.onmessage=m=>{alive=now();LASTMSG=now();const j=JSON.parse(m.data);if(j.method=='slotNotification'){const s=j.params.result.slot;if(s>tip){tip=s;processQueue()}return}
    const v=j.params?.result?.value;if(!v||v.err)return;if(seen.has(v.signature)){stats.dup++;return}seen.set(v.signature,now());stats.tx++;
    const slot=j.params.result.context.slot;if(slot>tip)tip=slot;const ev=parse(v.logs).filter(e=>{if(e.k!=='t')return true;const ok=CONS(e,now());if(!ok)stats.inconsistent=(stats.inconsistent||0)+1;return ok});if(ev.length){rec([now(),slot,ev]);onTx(slot,ev)}};
  const hb=setInterval(()=>{if(now()-alive>15e3)ws.close()},5e3);
  ws.onclose=()=>{clearInterval(hb);live.delete(i);stats.reconnects++;if(!live.size){if(!blindSince)blindSince=now();standby()}setTimeout(()=>connect(i),300+Math.random()*700)};ws.onerror=()=>{}}
// Helius free plan = hot standby only (credits): opens when all public sockets are down, closes when one is back. Daily message budget.
let HK=null;try{HK=fs.readFileSync(path.join(D,'.env'),'utf8').match(/HELIUS_KEY=(\S+)/)?.[1]}catch(e){}
const HBUDGET=+(process.env.HELIUS_DAILY||30000);let hws=null,hday='',hmsgs=0;stats.helius={msgs:0,opens:0,today:0};
function standby(){if(!HK||hws)return;const d=new Date().toISOString().slice(0,10);if(d!==hday){hday=d;hmsgs=0}if(hmsgs>=HBUDGET)return;
  hws=new WebSocket('wss://mainnet.helius-rpc.com/?api-key='+HK);stats.helius.opens++;const ws=hws;
  ws.onopen=()=>{ws.send(JSON.stringify({jsonrpc:'2.0',id:1,method:'logsSubscribe',params:[{mentions:[PROG]},{commitment:'processed'}]}));ws.send(JSON.stringify({jsonrpc:'2.0',id:2,method:'slotSubscribe'}));log('helius standby ON')};
  ws.onmessage=m=>{hmsgs++;stats.helius.msgs++;stats.helius.today=hmsgs;if(hmsgs>=HBUDGET||live.size){ws.close();return}const j=JSON.parse(m.data);
    if(j.method=='slotNotification'){const s=j.params.result.slot;if(s>tip){tip=s;processQueue()}return}const v=j.params?.result?.value;if(!v||v.err)return;if(seen.has(v.signature)){stats.dup++;return}seen.set(v.signature,now());stats.tx++;
    const slot=j.params.result.context.slot;if(slot>tip)tip=slot;const ev=parse(v.logs).filter(e=>{if(e.k!=='t')return true;const ok=CONS(e,now());if(!ok)stats.inconsistent=(stats.inconsistent||0)+1;return ok});if(ev.length){rec([now(),slot,ev]);onTx(slot,ev)}};
  ws.onclose=()=>{hws=null;log('helius standby OFF');if(!live.size)setTimeout(standby,2000)};ws.onerror=()=>{}}

// ---------- evolution (hourly): winners frozen, losers replaced by mutants of family elites ----------
function coinStat(B){const v=Object.values(B.cp||{}),n=v.length;if(!n)return{n:0,m:0,t:0};const m=v.reduce((a,b)=>a+b,0)/n,sd=Math.sqrt(v.reduce((a,b)=>a+(b-m)**2,0)/Math.max(1,n-1));return{n,m,t:sd?m/(sd/Math.sqrt(n)):0}}
const pct=(a,q)=>{const s=[...a].sort((x,y)=>x-y);return s.length?s[Math.min(s.length-1,Math.floor(q*s.length))]:0};
const hourRet=B=>(eq(B)/B.hourStart-1)*100;
function evolve(){const rnd=BOTS.filter(B=>B.fam=='random').map(hourRet),luck=pct(rnd,0.95);let frozenNew=0,replaced=0;const out=[];
  for(const [fam,list] of Object.entries(FAM)){if(fam=='random')continue;
    
    const losers=list.filter(B=>B.dead||(coinStat(B).n>=20&&coinStat(B).t<-2));
    const elites=[...list].filter(B=>coinStat(B).n>=10&&!losers.includes(B)).sort((a,b)=>coinStat(b).m-coinStat(a).m).slice(0,Math.max(2,Math.ceil(list.length/4)));if(!elites.length)elites.push(...list.filter(B=>!losers.includes(B)).slice(0,2));if(!elites.length)continue;
    for(const L of losers){out.push([new Date().toISOString(),L.name,fam,hourRet(L).toFixed(1),L.n].join(','));const par=pick(elites);removeBot(L);
      const child=SPACE[fam]&&Math.random()<0.85?mutate(par):(SPACE[fam]?freshSpec(fam):mutate(par));addBot(child,{gen:(par.gen||0)+1,parent:par.name});replaced++}}
  if(out.length)fs.appendFileSync(path.join(D,'graveyard.csv'),out.join('\n')+'\n');
  for(const B of BOTS)B.hourStart=eq(B);log(`EVOLVE (stats-based, no freezing) luck95=${luck.toFixed(1)}% frozen+${frozenNew} replaced ${replaced} total frozen ${BOTS.filter(b=>b.frozen).length}`)}

// ---------- housekeeping + report ----------
function rankSmart(){const c=[];for(const [u,w] of W)if(w.closed>=5&&w.wins/w.closed>=0.55&&w.pnl>=1)c.push([u,w.pnl]);smart=c.sort((a,b)=>b[1]-a[1]).slice(0,30).map(x=>x[0]);smartRank=new Map(smart.map((u,i)=>[u,i]));
  const cut=now()-3*36e5;for(const [u,w] of W)if(w.last<cut)W.delete(u);while(HOT.length&&now()-HOT[0].t>2*36e5)HOT.shift();
  for(const [m,t] of T)if(now()-t.last>20*6e4&&!BOTS.some(B=>B.pos[m]))T.delete(m);for(const [s,t] of seen)if(now()-t>12e4)seen.delete(s);
  const m=Math.floor(now()/6e4);if(m!==curMinute){if(curMinute)minuteTrades.push(curCount);if(minuteTrades.length>60)minuteTrades.shift();curMinute=m;curCount=0}
  try{fs.writeFileSync(path.join(D,'dev.json'),JSON.stringify([...DEV].filter(([k,v])=>v.l>1||v.h||v.g)))}catch(e){}}
function snapTick(){for(const B of BOTS){B.snap.push([now(),eq(B)]);if(B.snap.length>70)B.snap.shift()}
  for(const M of FAM.meta||[]){const lb=M.P.lb*6e4,sc=[];for(const B of BOTS){if(B.fam=='meta'||B.fam=='random'||B.dead)continue;const old=B.snap.find(s=>s[0]>=now()-lb);if(!old||now()-B.snap[0][0]<lb*0.9)continue;sc.push([B.id,eq(B)-old[1]])}
    metaSets[M.id]=new Set(sc.sort((a,b)=>b[1]-a[1]).slice(0,M.P.K).filter(x=>x[1]>0).map(x=>x[0]))}}
function report(){const rows=BOTS.map(B=>{const e=eq(B)*SOLUSD;return{name:B.name,fam:B.fam,frozen:B.frozen,gen:B.gen,ret:(e/BANK_USD-1)*100,hr:hourRet(B),trades:B.n,win:B.n?B.wins/B.n*100:0,fees:B.fees*SOLUSD,open:Object.keys(B.pos).length,dead:B.dead,P:B.P,X:B.X,born:B.born}});
  const rnd=rows.filter(r=>r.fam=='random'),luck=pct(rnd.map(r=>r.ret),0.95),luckMed=pct(rnd.map(r=>r.ret),0.5),fam={};
  for(const r of rows){const f=fam[r.fam]??={n:0,s:0,tr:0,w:0,fees:0,dead:0,fr:0,bl:0};f.n++;f.s+=r.ret;f.tr+=r.trades;f.w+=r.win*r.trades/100;f.fees+=r.fees;f.dead+=r.dead;f.fr+=r.frozen;f.bl+=(r.ret>luck&&r.trades>=5)}
  const hrs=((now()-stats.start)/36e5).toFixed(2),avg=rows.reduce((a,r)=>a+r.ret,0)/rows.length,froz=rows.filter(r=>r.frozen);
  const L=[`PUMP.FUN ARENA v3 (REALISTIC) — ${BOTS.length} bots | ${hrs}h | SOL $${SOLUSD} | feeds live ${live.size}/${RPCS.length} reconnects ${stats.reconnects} blind ${(stats.blindMs/1e3).toFixed(0)}s | helius standby ${hws?'ON':'off'} opens ${stats.helius.opens} msgs today ${stats.helius.today}/${HBUDGET}`,
    `costs: pump fee ${PUMP_FEE*100}% | base ${BASE} + prio ${LANE.fast.prio}/${LANE.normal.prio} + jito tip ${LANE.fast.tip}/${LANE.normal.tip} SOL per tx (fast/normal) | ATA rent locked | land ${LANE.fast.land}/${LANE.normal.land} slots after seen, we fill LAST in slot | slip tol ${LANE.fast.tol*100}/${LANE.normal.tol*100}% | land fail ${LAND_FAIL*100}%`,
    `exec: blocked-by-safety ${JSON.stringify(stats.blocked||{})} | fills ${stats.fills} | REJECTED foreign events ${stats.foreign||0} non-SOL/bad-curve ${stats.rejected||0} inconsistent-series ${stats.inconsistent||0} | fills ${stats.fills} slippage-fails ${stats.failsSlip} land-fails ${stats.failsLand} | feed tx ${stats.tx} dupes ${stats.dup} trades ${stats.trades} tokens ${stats.creates} grads ${stats.completes} | smart ${smart.length} devs ${DEV.size}`,
    `each bot $${BANK_USD} bankroll, $${SIZE_USD}/trade, max ${MAXOPEN} open | LUCK BAND random: median ${luckMed.toFixed(1)}% 95th ${luck.toFixed(1)}%`,
    `$1000 split across ALL bots -> $${(1000*(1+avg/100)).toFixed(0)} | $1000 split across FROZEN winners (${froz.length}) -> $${froz.length?(1000*(1+froz.reduce((a,r)=>a+r.ret,0)/froz.length/100)).toFixed(0):'-'}`,
    '','FAMILY          bots  $1000->   avg%  trades  win%  fees$  frozen beat-luck dead'];
  for(const [k,f] of Object.entries(fam).sort((a,b)=>b[1].s/b[1].n-a[1].s/a[1].n))L.push(`${k.padEnd(15)} ${String(f.n).padStart(4)}  $${(1000*(1+f.s/f.n/100)).toFixed(0).padStart(5)}  ${(f.s/f.n).toFixed(1).padStart(6)}  ${String(f.tr).padStart(6)}  ${(f.tr?f.w/f.tr*100:0).toFixed(0).padStart(4)}  ${f.fees.toFixed(0).padStart(5)}  ${String(f.fr).padStart(5)}  ${String(f.bl).padStart(5)}  ${f.dead}`);
  L.push('','TOP 25 ($1000 in this bot ->)');for(const r of rows.sort((a,b)=>b.ret-a.ret).slice(0,25))L.push(`  ${(r.frozen?'❄ ':'  ')+r.name.padEnd(34)} $${(1000*(1+r.ret/100)).toFixed(0).padStart(6)} tr ${String(r.trades).padStart(4)} win ${r.win.toFixed(0).padStart(3)}% fees $${r.fees.toFixed(2)}${r.ret>luck&&r.trades>=5?' *beats luck':''}${r.fam=='random'?' (RANDOM)':''}`);
  fs.writeFileSync(path.join(D,'arena.txt'),L.join('\n'));fs.writeFileSync(path.join(D,'arena.json'),JSON.stringify({t:now(),hrs:+hrs,avg,luck,stats,rows}))}

// ---------- persistence: survive restarts/crashes ----------
const SF=path.join(D,'state.json');let lastEvolve=now();
function save(){try{const held=new Set();for(const B of BOTS)for(const m in B.pos)held.add(m);
  const s={v:3,saved:now(),nextId,lastEvolve,stats,HOT,minuteTrades,smart,
    bots:BOTS.map(B=>({...B,lane:B.lane===LANE.fast?'fast':'normal',pending:{}})),
    tokens:[...held].filter(m=>T.has(m)).map(m=>{const t=T.get(m);return{...t,buyers:[...t.buyers],hold:[...t.hold]}}),
    wallets:[...W].filter(([u,w])=>w.closed>=2||smartRank.has(u))};
  fs.writeFileSync(SF+'.tmp',JSON.stringify(s));fs.renameSync(SF+'.tmp',SF)}catch(e){log('save err '+e.message)}}
function restore(){if(!fs.existsSync(SF))return false;try{const s=JSON.parse(fs.readFileSync(SF));nextId=s.nextId;lastEvolve=s.lastEvolve;Object.assign(stats,s.stats);
  HOT.push(...s.HOT);minuteTrades=s.minuteTrades||[];smart=s.smart||[];smartRank=new Map(smart.map((u,i)=>[u,i]));
  for(const [u,w] of s.wallets)W.set(u,w);for(const t of s.tokens)T.set(t.mint,{...t,buyers:new Set(t.buyers),hold:new Map(t.hold),last:now()});
  for(const b of s.bots){const B={...b,lane:LANE[b.lane],pending:{}};for(const m in B.pos)B.pos[m].exiting=0;BOTS.push(B);(FAM[B.fam]??=[]).push(B)}
  stats.blindMs+=now()-s.saved;log(`RESTORED ${BOTS.length} bots, ${s.tokens.length} held tokens, ${s.wallets.length} wallets, down ${((now()-s.saved)/1e3).toFixed(0)}s`);return true}catch(e){log('restore failed '+e.message);return false}}

// ---------- boot: v2 winners frozen unchanged, v2 losers mutated, fixed + new families ----------
(async()=>{await solpx();if(!fs.existsSync(path.join(D,'trades2.csv')))fs.writeFileSync(path.join(D,'trades2.csv'),'time,entry,mint,bot,family,safe,risk,token,why,ret%,pnl$,holdSec\n');
  const restored=restore();for(const B of BOTS)B.frozen=false;(FAM.random||[]).forEach((B,i)=>{if(i%2)B.P.safe=1});const RF=path.join(D,'RESET_MONEY');if(restored&&fs.existsSync(RF)){fs.unlinkSync(RF);for(const B of BOTS){B.cash=BANK_USD/SOLUSD;B.pos={};B.pending={};B.cool={};B.n=0;B.wins=0;B.fees=0;B.dead=false;B.snap=[];B.hourStart=B.cash;B.born=now()}T.clear();for(const k of ['tx','dup','trades','creates','completes','reconnects','blindMs','failsSlip','failsLand','fills'])stats[k]=0;stats.start=now();lastEvolve=now();W.clear();smart=[];smartRank=new Map();log('MONEY_RESET: clean data restart, strategies+frozen flags kept')}
  if(!restored){let v2={rows:[],luck95:1e9};try{v2=JSON.parse(fs.readFileSync(path.join(D,'..','pump2','arena.json')))}catch(e){log('no v2 results')}
  const res=new Map(v2.rows.map(r=>[r.name,r])),specs=v2specs(),byFam={};for(const s of specs)(byFam[s.fam]??=[]).push({...s,r:res.get(s.name)});
  let kept=0,mut=0;
  for(const [fam,list] of Object.entries(byFam)){const sorted=[...list].sort((a,b)=>(b.r?.ret??-1e9)-(a.r?.ret??-1e9)),elites=sorted.slice(0,Math.max(2,Math.ceil(list.length/4)));
    for(const s of list){const r=s.r;if(r&&r.ret>v2.luck95&&r.ret>0&&r.trades>=5){addBot(s,{name:s.name,frozen:true});kept++}
      else if(r&&r.ret>0&&r.trades>=5)addBot(s,{name:s.name})
      else{addBot(mutate(pick(elites)),{gen:1,parent:'v2'});mut++}}}
  for(const fam of ['serial_dev','antirug','holder_growth','dev_holding','regime_mom'])for(let i=0;i<24;i++)addBot(freshSpec(fam),{gen:0});
  for(let i=0;i<40;i++){const P={need:pick([2,3,4]),win:pick([60,120,300,600,1200]),K:pick([5,10,20,30])};addBot(mutate({fam:'consensus',P,X:{...EX[pick(ALL8)]}}),{gen:0})}
  for(let i=0;i<16;i++)addBot(freshSpec('smart_exit'),{gen:0});
  for(let r=0;r<100;r++)addBot({fam:'random',P:{p:[0.001,0.003,0.01][r%3]},X:EX[ALL8[r%8]]},{name:`random${r}_${ALL8[r%8]}`});
  /*placeholder*/log(`boot: ${BOTS.length} bots, v2 winners frozen ${kept}, v2 losers mutated ${mut} | `+JSON.stringify(Object.fromEntries(Object.entries(FAM).map(([k,v])=>[k,v.length]))));save()}
  {const NX=[{tp:5,sl:0.5,hold:1800},{tp:10,sl:0.5,hold:1800},{tp:1.3,sl:0.2,hold:30},{tp:3,sl:0.3,hold:120},{tp:2,sl:0.25,hold:300,trail:0.25}],GX=[{sellSol:60,sl:0.3,hold:3600},{sellSol:85,grad:1,sl:0.3,hold:3600},{tp:1.5,sl:0.3,hold:600},{trail:0.25,sl:0.3,hold:1800},{sellSol:40,sl:0.25,hold:1800}];
   for(const [fam,XS] of [['narrative2',NX],['grad15',GX]])if(!(FAM[fam]||[]).length){for(let i=0;i<30;i++){const P={};for(const [k,v] of Object.entries(SPACE[fam]))P[k]=pick(v);addBot({fam,P,X:{...XS[i%XS.length]}},{gen:0})}log(`added enhanced family ${fam}: 30 bots`)}}
  RPCS.forEach((_,i)=>setTimeout(()=>connect(i),i*1500));setInterval(solpx,60e3);setInterval(processQueue,200);
  setInterval(()=>{for(const B of BOTS)for(const m in B.pos)checkExit(B,m)},1000);setInterval(rankSmart,60e3);setInterval(topvolTick,15e3);setInterval(snapTick,60e3);setInterval(report,15e3);
  setInterval(()=>{if(now()-lastEvolve>=36e5){lastEvolve=now();evolve()}},6e4);setInterval(save,6e4);
  for(const sig of ['SIGINT','SIGTERM'])process.on(sig,()=>{save();log('saved on '+sig);process.exit(0)})})();

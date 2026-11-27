// ARENA v2: ~750 paper bots on live pump.fun (Solana public RPC logs). New families: serial-dev, anti-rug, smart consensus, dump-bounce, narrative, top-volume rotation, session-gated, meta (copy hot bots), 100 random controls + luck band.
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const D=__dirname,PROG='6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P',RPC=process.env.RPC||'wss://api.mainnet-beta.solana.com';
const disc=n=>crypto.createHash('sha256').update('event:'+n).digest().subarray(0,8).toString('hex');
const TE=disc('TradeEvent'),CE=disc('CreateEvent'),CPE=disc('CompleteEvent');
const FEE=0.0125,TXC=0.0003,LAT=+(process.env.LAT||400),START_USD=10,SIZE_USD=2,MAXOPEN=3,GRAD_HAIRCUT=0.03;
const now=()=>Date.now(),log=m=>fs.appendFileSync(path.join(D,'events.log'),new Date().toISOString().slice(5,19)+' '+m+'\n');
let SOLUSD=0;async function solpx(){try{const r=await fetch('https://api.binance.com/api/v3/ticker/price?symbol=SOLUSDT');SOLUSD=+(await r.json()).price}catch(e){}}

// ---------- market state ----------
const T=new Map(),W=new Map(),DEV=new Map(),HOT=[];let smart=[],smartRank=new Map(),stats={tx:0,trades:0,creates:0,completes:0,reconnects:0,start:now()};
function onCreate(mint,name,sym,user,slot){T.set(mint,{mint,name,sym,dev:user,t0:now(),slot0:slot,devBuy:0,vSol:30e9,vTok:1073e12,realSol:0,p0:30e9/1073e12,price:30e9/1073e12,peak:30e9/1073e12,
  tr:[],buyers:new Set(),hold:new Map(),bundled:0,complete:false,last:now(),nTr:0,smartBuys:[],conc:null,concT:0});stats.creates++;
  const d=DEV.get(user)??{launches:0,grads:0};d.launches++;DEV.set(user,d)}
function wallet(u,mint,isBuy,sol,tk){let w=W.get(u);if(!w){w={pnl:0,closed:0,wins:0,pos:{},last:0};W.set(u,w)}w.last=now();const p=w.pos[mint]??={tk:0,cost:0,real:0};
  if(isBuy){p.tk+=tk;p.cost+=sol}else if(p.tk>0){const f=Math.min(1,tk/p.tk),r=sol-p.cost*f;w.pnl+=r;p.real+=r;p.cost-=p.cost*f;p.tk-=Math.min(tk,p.tk);
    if(p.tk<=1e-9*tk+1){w.closed++;if(p.real>0)w.wins++;delete w.pos[mint]}}}
function conc(t){if(now()-t.concT<2000)return t.conc;let tot=0;const v=[];for(const [u,x] of t.hold)if(x>0){tot+=x;v.push(x)}v.sort((a,b)=>b-a);t.conc=tot?v.slice(0,10).reduce((a,b)=>a+b,0)/tot:1;t.concT=now();return t.conc}

// ---------- bots ----------
const BOTS=[],FAM={};let id=0;
const mk=(fam,name,P,X)=>{const B={id:id++,fam,name,P,X,cashSol:0,pos:{},cool:{},n:0,wins:0,pnlSol:0,dead:false,snap:[]};BOTS.push(B);(FAM[fam]??=[]).push(B)};
const EX={A:{tp:1.5,sl:0.3,hold:30},B:{tp:2,sl:0.4,hold:60},C:{tp:3,sl:0.5,hold:180},D:{trail:0.25,sl:0.3,hold:120},E:{tp:1.3,sl:0.2,hold:15},F:{trail:0.15,sl:0.2,hold:300},G:{tp:5,sl:0.5,hold:3600},H:{tp:1.2,sl:0.1,hold:60},
  mirror:{mirror:1,sl:0.5,hold:1800},mirrorSL:{mirror:1,sl:0.3,hold:1800},grad:{grad:1,sl:0.25,hold:3600},Q:{tp:1.3,sl:0.2,hold:900}};
const ex=k=>EX[k],each=(o,f)=>Object.entries(o).forEach(([k,v])=>f(k,v)),ALL8='ABCDEFGH'.split('');
each({any:[0,1e9],lt05:[0,0.5],'05to1':[0.5,1],'1to3':[1,3],gt3:[3,1e9]},(dn,r)=>{for(const nb of [0,1])for(const e of ALL8)mk('sniper',`snipe_dev${dn}${nb?'_nobundle':''}_${e}`,{dev:r,noBundle:nb},ex(e))});
for(const g of [1,2])for(const e of ALL8)mk('serial_dev',`serialdev_grads${g}_${e}`,{grads:g},ex(e));
for(const b of [10,20,40])for(const c of [0.3,0.5])for(const age of [5,30])for(const e of 'ADFG')mk('antirug',`antirug_b${b}_top10lt${c*100}_age${age}_${e}`,{buyers:b,conc:c,age},ex(e));
for(const age of [3,10,30,120])for(const b of [5,8,12,20])for(const fl of [0,1.5,3])for(const e of 'ADFH')mk('momentum',`mom_age${age}_b${b}_flow${fl}_${e}`,{age,buyers:b,flow:fl},ex(e));
for(const n of [10,20,40])for(const m of [3,5])for(const e of ALL8)mk('volaccel',`vacc${n}_x${m}_${e}`,{n,m},ex(e));
for(const K of [3,5,10,20,30])for(const ms of [0.2,1])for(const e of ['mirror','mirrorSL','A','C','D','G'])mk('whale_copy',`copy_top${K}_min${ms}_${e}`,{K,ms},ex(e));
for(const need of [2,3])for(const win of [120,600])for(const K of [10,30])for(const e of 'ADG')mk('consensus',`smart${need}of${K}_${win}s_${e}`,{need,win,K},ex(e));
for(const th of [1,2,5,10,20,50])for(const e of ALL8)mk('bigbuy',`big${th}sol_${e}`,{th},ex(e));
for(const th of [2,5,10])for(const e of 'AEFH')mk('dumpbounce',`dump${th}sol_${e}`,{th},ex(e));
for(const th of [40,50,60,70,75,80,83])for(const e of ['grad','Q','F'])mk('graduation',`grad${th}_${e}`,{th},ex(e));
for(const pk of [2,3,5])for(const dd of [0.4,0.6,0.75])for(const e of 'ADFH')mk('dip',`dip_pk${pk}x_dd${dd*100}_${e}`,{pk,dd},ex(e));
for(const hot of [30,60])for(const e of ALL8)mk('narrative',`narr_hot${hot}_${e}`,{hot},ex(e));
for(const N of [1,3,5])for(const w of [60,300])for(const e of 'ADF')mk('topvol',`topvol${N}_${w}s_${e}`,{N,w},ex(e));
for(const s of ['asia','eu','us'])for(const b of [8,12])for(const e of 'AD')mk('session',`mom_${s}_b${b}_${e}`,{s,buyers:b},ex(e));
for(const K of [1,3,5,10])for(const lb of [30,60])for(const e of 'ADF')mk('meta',`meta_top${K}_${lb}m_${e}`,{K,lb},ex(e));
for(let r=0;r<100;r++)mk('random',`random${r}_${ALL8[r%8]}`,{p:[0.001,0.003,0.01][r%3]},ex(ALL8[r%8]));

const sellValue=(t,tk)=>{if(!tk||!t)return 0;const out=(t.vSol-t.vSol*t.vTok/(t.vTok+tk))/1e9*(1-FEE);return t.complete?out*(1-GRAD_HAIRCUT):out};
const eqSol=B=>B.cashSol+Object.entries(B.pos).reduce((a,[m,p])=>a+sellValue(T.get(m),p.tk),0);
let metaSets={};
function want(B,mint,why,extra){if(B.dead||B.pos[mint]||B.pending?.[mint]||Object.keys(B.pos).length>=MAXOPEN||(B.cool[mint]&&now()-B.cool[mint]<6e5))return;
  const size=SIZE_USD/SOLUSD;if(B.cashSol<size+2*TXC)return;(B.pending??={})[mint]=1;
  if(B.fam!='meta'&&B.fam!='random')for(const M of FAM.meta)if(metaSets[M.name]?.has(B.id))want(M,mint,'meta:'+B.name);
  setTimeout(()=>{delete B.pending[mint];const t=T.get(mint);if(!t||t.complete||B.pos[mint])return;const L=(size*(1-FEE))*1e9,out=t.vTok-t.vSol*t.vTok/(t.vSol+L);
    B.cashSol-=size+TXC;B.pos[mint]={tk:out,cost:size+TXC,t:now(),entryP:t.price,peak:t.price,why,...extra}},LAT)}
function exit(B,mint,why){const p=B.pos[mint];if(!p||p.exiting)return;p.exiting=1;setTimeout(()=>{const t=T.get(mint),v=sellValue(t,p.tk);B.cashSol+=Math.max(0,v-TXC);
  const pnl=v-TXC-p.cost;B.pnlSol+=pnl;B.n++;if(pnl>0)B.wins++;B.cool[mint]=now();delete B.pos[mint];
  fs.appendFileSync(path.join(D,'trades.csv'),[new Date().toISOString(),B.name,B.fam,(t?.sym||'?').replace(/[,\n]/g,' '),why,((pnl/p.cost)*100).toFixed(1),(pnl*SOLUSD).toFixed(3),Math.round((now()-p.t)/1e3)].join(',')+'\n');
  if(eqSol(B)*SOLUSD<SIZE_USD*0.5&&!Object.keys(B.pos).length)B.dead=true},LAT)}
function checkExit(B,mint){const p=B.pos[mint],t=T.get(mint);if(!p||!t||p.exiting)return;const r=t.price/p.entryP;p.peak=Math.max(p.peak,t.price);const X=B.X;
  if(r<=1-X.sl)return exit(B,mint,'sl');if(X.tp&&r>=X.tp)return exit(B,mint,'tp');if(X.trail&&r>1.1&&t.price<=p.peak*(1-X.trail))return exit(B,mint,'trail');
  if(X.grad&&t.complete)return exit(B,mint,'grad');if((now()-p.t)/1e3>=X.hold)return exit(B,mint,'time')}
const HOLDERS=new Map();// mint -> bots holding (fast exit checks)
function win(t,sec){const c=now()-sec*1e3;let b=0,s=0,bv=0,sv=0,u=new Set(),n=0;for(let i=t.tr.length-1;i>=0;i--){const x=t.tr[i];if(x[0]<c)break;n++;if(x[1]){b++;bv+=x[2];u.add(x[3])}else{s++;sv+=x[2]}}return{b,s,bv,sv,u:u.size,n}}
const session=()=>{const h=new Date().getUTCHours();return h<8?'asia':h<14?'eu':h<21?'us':'late'};
const words=s=>(s||'').toLowerCase().split(/[^a-z0-9]+/).filter(w=>w.length>=3&&!['the','coin','token','sol','pump','inu'].includes(w));

// ---------- event handling ----------
function onTx(slot,evs){const creates=evs.filter(e=>e.k=='c');for(const c of creates)onCreate(c.mint,c.name,c.sym,c.user,slot);
  for(const e of evs){if(e.k=='done'){const t=T.get(e.mint);if(t){t.complete=true;stats.completes++;const d=DEV.get(t.dev);if(d)d.grads++;HOT.push({t:now(),w:words(t.name+' '+t.sym),sol:85});
      for(const B of BOTS)if(B.pos[e.mint])exit(B,e.mint,'grad')}continue}
    if(e.k!='t')continue;stats.trades++;const t=T.get(e.mint);wallet(e.user,e.mint,e.buy,e.sol,e.tk);if(!t)continue;
    t.vSol=e.vSol;t.vTok=e.vTok;t.realSol=e.realSol;t.price=e.vSol/e.vTok;t.peak=Math.max(t.peak,t.price);t.last=now();t.nTr++;
    t.hold.set(e.user,(t.hold.get(e.user)||0)+(e.buy?e.tk:-e.tk));
    if(e.buy){if(e.user==t.dev&&creates.length)t.devBuy+=e.sol;else if(slot==t.slot0)t.bundled++;t.buyers.add(e.user);if(smartRank.has(e.user))t.smartBuys.push([now(),e.user])}else if(e.user==t.dev)t.devSold=true;
    if(t.realSol/1e9>=30&&!t.hotMarked){t.hotMarked=1;HOT.push({t:now(),w:words(t.name+' '+t.sym),sol:30})}if(t.realSol/1e9>=60&&t.hotMarked<2){t.hotMarked=2;HOT.push({t:now(),w:words(t.name+' '+t.sym),sol:60})}
    t.tr.push([now(),e.buy,e.sol,e.user]);if(t.tr.length>400)t.tr.splice(0,100);
    for(const B of BOTS)if(B.pos[e.mint]){checkExit(B,e.mint);if(B.X.mirror&&!e.buy&&B.pos[e.mint]?.whale===e.user)exit(B,e.mint,'mirror')}
    signals(t,e)}
  for(const c of creates){const t=T.get(c.mint),d=DEV.get(t.dev),hw=new Set();for(const h of HOT)if(now()-h.t<2*36e5)h.w.forEach(w=>hw.add(w+'|'+h.sol));const tw=words(t.name+' '+t.sym);
    for(const B of FAM.sniper){const P=B.P;if(t.devBuy>=P.dev[0]&&t.devBuy<P.dev[1]&&(!P.noBundle||t.bundled==0))want(B,t.mint,'snipe')}
    for(const B of FAM.serial_dev)if(d&&d.grads>=B.P.grads)want(B,t.mint,'serialdev');
    for(const B of FAM.narrative)if(tw.some(w=>hw.has(w+'|'+B.P.hot)||(B.P.hot==30&&hw.has(w+'|60'))||hw.has(w+'|85')))want(B,t.mint,'narr')}}
function signals(t,e){const age=(now()-t.t0)/6e4;const c={};const W30=()=>c.w30??=win(t,30);
  if(e.buy){for(const B of FAM.momentum){const P=B.P;if(age<=P.age){const w=W30();if(w.u>=P.buyers&&w.bv>w.sv&&(!P.flow||w.bv>=P.flow*w.sv)&&!t.devSold)want(B,t.mint,'mom')}}
    const ses=session();for(const B of FAM.session)if(B.P.s==ses&&age<=30){const w=W30();if(w.u>=B.P.buyers&&w.bv>1.5*w.sv&&!t.devSold)want(B,t.mint,'ses')}
    const r=smartRank.get(e.user);if(r!=null)for(const B of FAM.whale_copy)if(r<B.P.K&&e.sol>=B.P.ms)want(B,t.mint,'copy',{whale:e.user});
    if(t.smartBuys.length>=2)for(const B of FAM.consensus){const P=B.P,u=new Set(t.smartBuys.filter(x=>now()-x[0]<=P.win*1e3&&smartRank.get(x[1])<P.K).map(x=>x[1]));if(u.size>=P.need)want(B,t.mint,'consensus')}
    if(e.user!=t.dev)for(const B of FAM.bigbuy)if(e.sol>=B.P.th)want(B,t.mint,'big');
    const rs=t.realSol/1e9;if(rs>=40&&rs<84)for(const B of FAM.graduation)if(rs>=B.P.th)want(B,t.mint,'grad');
    if(t.peak>=2*t.p0&&!t.devSold)for(const B of FAM.dip){const P=B.P;if(t.peak>=P.pk*t.p0&&t.price<=t.peak*(1-P.dd)){const w=W30();if(w.u>=5&&w.bv>w.sv)want(B,t.mint,'dip')}}
    if(age<=60&&t.buyers.size>=10)for(const B of FAM.antirug){const P=B.P;if(age<=P.age&&t.buyers.size>=P.buyers&&!t.devSold&&t.bundled==0&&conc(t)<=P.conc)want(B,t.mint,'antirug')}}
  else if(e.user!=t.dev&&age<120){for(const B of FAM.dumpbounce)if(e.sol>=B.P.th&&!t.devSold){const w=W30();if(w.u>=5)setTimeout(()=>want(B,t.mint,'bounce'),3000)}}
  if(age<60){c.a??=win(t,10);if(c.a.n>=10){c.b??=win(t,60);for(const B of FAM.volaccel)if(c.a.n>=B.P.n&&c.a.n>=B.P.m*(c.b.n-c.a.n)/5&&c.a.bv>c.a.sv)want(B,t.mint,'vacc')}}
  if(t.nTr>=10)for(const B of FAM.random)if(Math.random()<B.P.p)want(B,t.mint,'rnd')}
function topvolTick(){for(const w of [60,300]){const ranked=[...T.values()].filter(t=>!t.complete&&now()-t.last<w*1e3).map(t=>[t,win(t,w)]).filter(x=>x[1].bv>x[1].sv).sort((a,b)=>b[1].bv-a[1].bv);
  for(const B of FAM.topvol)if(B.P.w==w)for(const [t] of ranked.slice(0,B.P.N))want(B,t.mint,'topvol')}}

// ---------- decoding ----------
const rd=(b,o)=>Number(b.readBigUInt64LE(o));
function parse(logs){const ev=[],st=[];for(const l of logs){if(l.startsWith('Program ')&&l.includes(' invoke [')){st.push(l.split(' ')[1]);continue}if(l.startsWith('Program ')&&(l.endsWith(' success')||l.includes(' failed'))){st.pop();continue}if(!l.startsWith('Program data: ')||st[st.length-1]!==PROG)continue;const b=Buffer.from(l.slice(14),'base64');if(b.length<16)continue;const d=b.subarray(0,8).toString('hex');
  try{if(d==TE&&b.length>=121&&Math.abs(rd(b,97)-rd(b,113)-30e9)>1e8){}else if(d==TE&&b.length>=121)ev.push({k:'t',mint:b.subarray(8,40).toString('hex'),sol:rd(b,40)/1e9,tk:rd(b,48),buy:b[56]==1,user:b.subarray(57,89).toString('hex'),vSol:rd(b,97),vTok:rd(b,105),realSol:rd(b,113)});
    else if(d==CE){let o=8;const str=()=>{const n=b.readUInt32LE(o);const s=b.subarray(o+4,o+4+n).toString('utf8');o+=4+n;return s};const name=str(),sym=str();str();
      ev.push({k:'c',name,sym,mint:b.subarray(o,o+32).toString('hex'),user:b.subarray(o+64,o+96).toString('hex')})}
    else if(d==CPE)ev.push({k:'done',mint:b.subarray(40,72).toString('hex')})}catch(e){}}return ev}
function connect(){const ws=new WebSocket(RPC);let alive=now();
  ws.onopen=()=>{ws.send(JSON.stringify({jsonrpc:'2.0',id:1,method:'logsSubscribe',params:[{mentions:[PROG]},{commitment:'processed'}]}));log('connected')};
  ws.onmessage=m=>{alive=now();const j=JSON.parse(m.data);const v=j.params?.result?.value;if(!v||v.err)return;stats.tx++;const ev=parse(v.logs);if(ev.length)onTx(j.params.result.context.slot,ev)};
  const hb=setInterval(()=>{if(now()-alive>30e3){log('stale, reconnect');ws.close()}},10e3);
  ws.onclose=()=>{clearInterval(hb);stats.reconnects++;setTimeout(connect,2000)};ws.onerror=e=>log('ws err '+(e.message||''))}

// ---------- housekeeping, meta, reports ----------
function rankSmart(){const c=[];for(const [u,w] of W)if(w.closed>=5&&w.wins/w.closed>=0.55&&w.pnl>=1)c.push([u,w.pnl]);smart=c.sort((a,b)=>b[1]-a[1]).slice(0,30).map(x=>x[0]);smartRank=new Map(smart.map((u,i)=>[u,i]));
  const cut=now()-3*36e5;for(const [u,w] of W)if(w.last<cut)W.delete(u);while(HOT.length&&now()-HOT[0].t>2*36e5)HOT.shift();
  for(const [m,t] of T)if(now()-t.last>20*6e4&&!BOTS.some(B=>B.pos[m]))T.delete(m)}
function snapTick(){for(const B of BOTS){B.snap.push([now(),eqSol(B)]);if(B.snap.length>130)B.snap.shift()}
  for(const M of FAM.meta){const lb=M.P.lb*6e4,sc=[];for(const B of BOTS){if(B.fam=='meta'||B.fam=='random'||B.dead)continue;const old=B.snap.find(s=>s[0]>=now()-lb);if(!old||now()-B.snap[0][0]<lb*0.9)continue;sc.push([B.id,eqSol(B)-old[1]])}
    metaSets[M.name]=new Set(sc.sort((a,b)=>b[1]-a[1]).slice(0,M.P.K).filter(x=>x[1]>0).map(x=>x[0]))}}
const pct=(a,q)=>{const s=[...a].sort((x,y)=>x-y);return s[Math.min(s.length-1,Math.floor(q*s.length))]};
function report(){const fam={};const rows=BOTS.map(B=>{const e=eqSol(B)*SOLUSD,r=(e/START_USD-1)*100;const f=fam[B.fam]??={n:0,eq:0,trades:0,wins:0,dead:0,best:-1e9};f.n++;f.eq+=e;f.trades+=B.n;f.wins+=B.wins;f.dead+=B.dead;f.best=Math.max(f.best,r);
  return{name:B.name,fam:B.fam,ret:r,trades:B.n,win:B.n?B.wins/B.n*100:0,open:Object.keys(B.pos).length,dead:B.dead}}).sort((a,b)=>b.ret-a.ret);
  const rnd=rows.filter(r=>r.fam=='random').map(r=>r.ret),luck95=pct(rnd,0.95),luckMed=pct(rnd,0.5),avg=rows.reduce((a,r)=>a+r.ret,0)/rows.length;
  const hrs=((now()-stats.start)/36e5).toFixed(2),L=[`PUMP.FUN ARENA v2 (decoder FIXED 2026-11-27) — ${BOTS.length} paper bots | running ${hrs}h | SOL $${SOLUSD} | latency ${LAT}ms | fee ${FEE*100}% + ${TXC} SOL/tx | each bot $${START_USD}, $${SIZE_USD}/trade`,
    `feed: tx ${stats.tx} trades ${stats.trades} new tokens ${stats.creates} graduated ${stats.completes} reconnects ${stats.reconnects} | tokens ${T.size} wallets ${W.size} smart ${smart.length} hot-words ${HOT.length}`,
    `LUCK BAND (100 random bots): median ${luckMed?.toFixed(1)}%  95th pct ${luck95?.toFixed(1)}%  -> a bot must beat ${luck95?.toFixed(1)}% to count as skill`,
    `$1000 split across ALL bots -> $${(1000*(1+avg/100)).toFixed(0)}`,'','FAMILY         bots  $1000 in family ->  avg%   best%   trades  win%  dead  beat-luck'];
  for(const [k,f] of Object.entries(fam).sort((a,b)=>b[1].eq/b[1].n-a[1].eq/a[1].n)){const r=(f.eq/(f.n*START_USD)-1)*100,bl=rows.filter(x=>x.fam==k&&x.ret>luck95&&x.trades>=5).length;
    L.push(`${k.padEnd(14)} ${String(f.n).padStart(4)}  $${(1000*(1+r/100)).toFixed(0).padStart(6)}        ${r.toFixed(1).padStart(6)}  ${f.best.toFixed(0).padStart(6)}  ${String(f.trades).padStart(6)}  ${(f.trades?f.wins/f.trades*100:0).toFixed(0).padStart(4)}  ${String(f.dead).padStart(4)}  ${bl}`)}
  L.push('','TOP 20 BOTS ($1000 in this bot ->)');for(const r of rows.slice(0,20))L.push(`  ${r.name.padEnd(36)} $${(1000*(1+r.ret/100)).toFixed(0).padStart(6)}  trades ${String(r.trades).padStart(4)} win ${r.win.toFixed(0).padStart(3)}%  open ${r.open}${r.ret>luck95&&r.trades>=5?'  *beats luck':''}${r.fam=='random'?'  (RANDOM)':''}`);
  fs.writeFileSync(path.join(D,'arena.txt'),L.join('\n'));fs.writeFileSync(path.join(D,'arena.json'),JSON.stringify({t:now(),hrs:+hrs,avg,luck95,luckMed,fam,rows}))}
(async()=>{await solpx();for(const B of BOTS)B.cashSol=START_USD/SOLUSD;if(!fs.existsSync(path.join(D,'trades.csv')))fs.writeFileSync(path.join(D,'trades.csv'),'time,bot,family,token,why,ret%,pnl$,holdSec\n');
  log('bots '+BOTS.length+' '+JSON.stringify(Object.fromEntries(Object.entries(FAM).map(([k,v])=>[k,v.length]))));
  connect();setInterval(solpx,60e3);setInterval(()=>{for(const B of BOTS)for(const m in B.pos)checkExit(B,m)},1000);setInterval(rankSmart,60e3);setInterval(topvolTick,15e3);setInterval(snapTick,60e3);setInterval(report,15e3);
  setInterval(()=>{try{const j=JSON.parse(fs.readFileSync(path.join(D,'arena.json')));fs.appendFileSync(path.join(D,'hourly.csv'),new Date().toISOString()+','+j.avg.toFixed(2)+','+j.luck95.toFixed(2)+','+j.rows.slice(0,10).map(r=>r.name+':'+r.ret.toFixed(1)).join(' ')+'\n')}catch(e){}},36e5)})();

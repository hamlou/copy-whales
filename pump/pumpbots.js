// 100 paper bots on live pump.fun trades (decoded from Solana public RPC logs). Event-driven, simulated latency, real bonding-curve math, fees, tx costs.
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const D=__dirname,PROG='6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P',RPC=process.env.RPC||'wss://api.mainnet-beta.solana.com';
const disc=n=>crypto.createHash('sha256').update('event:'+n).digest().subarray(0,8).toString('hex');
const TE=disc('TradeEvent'),CE=disc('CreateEvent'),CPE=disc('CompleteEvent');
const FEE=0.0125,TXC=0.0003,LAT=+(process.env.LAT||400),START_USD=10,SIZE_USD=2,MAXOPEN=3,GRAD_HAIRCUT=0.03;
const A58='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const b58=h=>{let x=BigInt('0x'+h),s='';while(x>0n){s=A58[Number(x%58n)]+s;x/=58n}return s};
const now=()=>Date.now(),log=m=>fs.appendFileSync(path.join(D,'events.log'),new Date().toISOString().slice(5,19)+' '+m+'\n');
let SOLUSD=0;async function solpx(){try{const r=await fetch('https://api.binance.com/api/v3/ticker/price?symbol=SOLUSDT');SOLUSD=+(await r.json()).price}catch(e){}}

// ---------- market state ----------
const T=new Map(),W=new Map();let smart=[],stats={tx:0,trades:0,creates:0,completes:0,reconnects:0,start:now()};
function tok(m){return T.get(m)}
function onCreate(mint,name,sym,user,slot){T.set(mint,{mint,name,sym,dev:user,t0:now(),slot0:slot,devBuy:0,vSol:30e9,vTok:1073e12,realSol:0,p0:30e9/1073e12,price:30e9/1073e12,peak:30e9/1073e12,
  tr:[],buyers:new Set(),bundled:0,complete:false,last:now(),nTr:0});stats.creates++}
function wallet(u,mint,isBuy,sol,tk){let w=W.get(u);if(!w){w={pnl:0,closed:0,wins:0,pos:{},last:0};W.set(u,w)}w.last=now();const p=w.pos[mint]??={tk:0,cost:0,real:0};
  if(isBuy){p.tk+=tk;p.cost+=sol}else if(p.tk>0){const f=Math.min(1,tk/p.tk),r=sol-p.cost*f;w.pnl+=r;p.real+=r;p.cost-=p.cost*f;p.tk-=Math.min(tk,p.tk);
    if(p.tk<=1e-9*tk+1){w.closed++;if(p.real>0)w.wins++;delete w.pos[mint]}}}

// ---------- bots ----------
const BOTS=[];let id=0;const mk=(fam,name,P,X)=>BOTS.push({id:id++,fam,name,P,X,cashSol:0,pos:{},cool:{},n:0,wins:0,pnlSol:0,dead:false});
const EX={A:{tp:1.5,sl:0.3,hold:30},B:{tp:2,sl:0.4,hold:60},C:{tp:3,sl:0.5,hold:180},D:{trail:0.25,sl:0.3,hold:120},E:{tp:1.3,sl:0.2,hold:15}};
for(const [dn,r] of Object.entries({any:[0,1e9],small:[0,1],mid:[1,3],big:[3,1e9]}))for(const [en,x] of Object.entries(EX))mk('sniper',`snipe_dev${dn}_${en}`,{dev:r,noBundle:dn!='any'},x);
const MX={X:{tp:1.5,sl:0.25,hold:120},Y:{trail:0.3,sl:0.3,hold:600}};
for(const age of [3,10,30,120])for(const b of [5,12])for(const [en,x] of Object.entries(MX))mk('momentum',`mom_age${age}_b${b}_${en}`,{age,buyers:b},x);
for(const age of [10,30])for(const [en,x] of Object.entries(MX))for(const b of [8])mk('momentum',`flow_age${age}_b${b}_${en}`,{age,buyers:b,flow:2},x);
const WX={mirror:{mirror:1,sl:0.5,hold:1800},tp15:{tp:1.5,sl:0.3,hold:600},tp3:{tp:3,sl:0.5,hold:1800},trail:{trail:0.3,sl:0.3,hold:1800},mirrorSL:{mirror:1,sl:0.3,hold:1800}};
for(const K of [3,10,30])for(const [en,x] of Object.entries(WX))mk('whale_copy',`copy_top${K}_${en}`,{K},x);
for(const th of [2,5,10,20,50])for(const [en,x] of Object.entries({S:{tp:1.5,sl:0.3,hold:300},L:{trail:0.3,sl:0.3,hold:900}}))mk('bigbuy',`big${th}sol_${en}`,{th},x);
for(const th of [45,60,70,78,82])for(const [en,x] of Object.entries({G:{grad:1,sl:0.25,hold:3600},Q:{tp:1.3,sl:0.2,hold:900}}))mk('graduation',`grad${th}_${en}`,{th},x);
for(const pk of [2,4])for(const dd of [0.4,0.6])for(const [en,x] of Object.entries({S:{tp:1.4,sl:0.25,hold:300},L:{trail:0.25,sl:0.3,hold:900}}))mk('dip',`dip_pk${pk}x_dd${dd*100}_${en}`,{pk,dd},x);
for(const [en,x] of Object.entries({S:{tp:1.4,sl:0.25,hold:300},L:{trail:0.25,sl:0.3,hold:900}}))mk('dip',`dip_pk3x_dd75_${en}`,{pk:3,dd:0.75},x);
for(const n of [10,20,40])mk('volaccel',`vacc${n}_S`,{n},{tp:1.5,sl:0.25,hold:180});for(const n of [10,20])mk('volaccel',`vacc${n}_L`,{n},{trail:0.3,sl:0.3,hold:600});
for(let r=0;r<10;r++)mk('random',`random_${Object.keys(EX)[r%5]}_${r}`,{p:0.002},EX[Object.keys(EX)[r%5]]);

const sellValue=(t,tk)=>{if(!tk)return 0;const out=(t.vSol-t.vSol*t.vTok/(t.vTok+tk))/1e9*(1-FEE);return t.complete?out*(1-GRAD_HAIRCUT):out};
const eqSol=B=>B.cashSol+Object.entries(B.pos).reduce((a,[m,p])=>a+sellValue(T.get(m)||{vSol:0,vTok:1},p.tk),0);
function want(B,mint,why,extra){if(B.dead||B.pos[mint]||B.pending?.[mint]||Object.keys(B.pos).length>=MAXOPEN||(B.cool[mint]&&now()-B.cool[mint]<6e5))return;
  const size=SIZE_USD/SOLUSD;if(B.cashSol<size+2*TXC)return;(B.pending??={})[mint]=1;
  setTimeout(()=>{delete B.pending[mint];const t=T.get(mint);if(!t||t.complete||B.pos[mint])return;const L=(size*(1-FEE))*1e9,out=t.vTok-t.vSol*t.vTok/(t.vSol+L);
    B.cashSol-=size+TXC;B.pos[mint]={tk:out,cost:size+TXC,t:now(),entryP:t.price,peak:t.price,why,...extra}},LAT)}
function exit(B,mint,why){const p=B.pos[mint];if(!p||p.exiting)return;p.exiting=1;setTimeout(()=>{const t=T.get(mint);const v=t?sellValue(t,p.tk):0;B.cashSol+=Math.max(0,v-TXC);
  const pnl=v-TXC-p.cost;B.pnlSol+=pnl;B.n++;if(pnl>0)B.wins++;B.cool[mint]=now();delete B.pos[mint];
  fs.appendFileSync(path.join(D,'trades.csv'),[new Date().toISOString(),B.name,B.fam,t?.sym||'?',why,((pnl/p.cost)*100).toFixed(1),(pnl*SOLUSD).toFixed(3),Math.round((now()-p.t)/1e3)].join(',')+'\n');
  if(eqSol(B)*SOLUSD<SIZE_USD*0.5&&!Object.keys(B.pos).length)B.dead=true},LAT)}
function checkExit(B,mint){const p=B.pos[mint],t=T.get(mint);if(!p||!t||p.exiting)return;const r=t.price/p.entryP;p.peak=Math.max(p.peak,t.price);const X=B.X;
  if(r<=1-X.sl)return exit(B,mint,'sl');if(X.tp&&r>=X.tp)return exit(B,mint,'tp');if(X.trail&&r>1.1&&t.price<=p.peak*(1-X.trail))return exit(B,mint,'trail');
  if(X.grad&&t.complete)return exit(B,mint,'grad');if((now()-p.t)/1e3>=X.hold)return exit(B,mint,'time')}

// ---------- signals ----------
function onTx(slot,evs){const creates=evs.filter(e=>e.k=='c');for(const c of creates)onCreate(c.mint,c.name,c.sym,c.user,slot);
  for(const e of evs){if(e.k=='done'){const t=T.get(e.mint);if(t){t.complete=true;stats.completes++;for(const B of BOTS)if(B.pos[e.mint])exit(B,e.mint,'grad')}continue}
    if(e.k!='t')continue;stats.trades++;const t=T.get(e.mint);wallet(e.user,e.mint,e.buy,e.sol,e.tk);if(!t)continue;
    t.vSol=e.vSol;t.vTok=e.vTok;t.realSol=e.realSol;t.price=e.vSol/e.vTok;t.peak=Math.max(t.peak,t.price);t.last=now();t.nTr++;
    if(e.buy){if(e.user==t.dev&&creates.length)t.devBuy+=e.sol;else if(slot==t.slot0)t.bundled++;t.buyers.add(e.user)}else if(e.user==t.dev)t.devSold=true;
    t.tr.push([now(),e.buy,e.sol,e.user]);if(t.tr.length>300)t.tr.splice(0,100);
    for(const B of BOTS){if(B.pos[e.mint]){checkExit(B,e.mint);if(B.X.mirror&&!e.buy&&B.pos[e.mint]?.whale===e.user)exit(B,e.mint,'mirror')}}
    signals(t,e)}
  for(const c of creates){const t=T.get(c.mint);for(const B of BOTS)if(B.fam=='sniper'){const P=B.P;if(t.devBuy>=P.dev[0]&&t.devBuy<P.dev[1]&&(!P.noBundle||t.bundled==0))want(B,t.mint,'snipe')}}}
function win(t,sec){const c=now()-sec*1e3;let b=0,s=0,bv=0,sv=0,u=new Set(),n=0;for(let i=t.tr.length-1;i>=0;i--){const x=t.tr[i];if(x[0]<c)break;n++;if(x[1]){b++;bv+=x[2];u.add(x[3])}else{s++;sv+=x[2]}}return{b,s,bv,sv,u:u.size,n}}
function signals(t,e){const age=(now()-t.t0)/6e4;let w30=null,smartSet=null;
  for(const B of BOTS){if(B.dead||B.pos[t.mint])continue;const P=B.P;
    switch(B.fam){
      case'momentum':if(age<=P.age&&e.buy){w30??=win(t,30);if(w30.u>=P.buyers&&w30.bv>w30.sv&&(!P.flow||w30.bv>=P.flow*w30.sv)&&!t.devSold)want(B,t.mint,'mom')}break;
      case'whale_copy':if(e.buy&&e.sol>=0.2&&smart.length){smartSet??=new Map(smart.map((u,i)=>[u,i]));const r=smartSet.get(e.user);if(r!=null&&r<P.K)want(B,t.mint,'copy',{whale:e.user})}break;
      case'bigbuy':if(e.buy&&e.sol>=P.th&&e.user!=t.dev)want(B,t.mint,'big');break;
      case'graduation':if(e.buy&&t.realSol/1e9>=P.th&&t.realSol/1e9<84)want(B,t.mint,'grad');break;
      case'dip':if(e.buy&&t.peak>=P.pk*t.p0&&t.price<=t.peak*(1-P.dd)&&!t.devSold){w30??=win(t,30);if(w30.u>=5&&w30.bv>w30.sv)want(B,t.mint,'dip')}break;
      case'volaccel':if(age<60){const a=win(t,10),b=win(t,60);if(a.n>=P.n&&a.n>=3*(b.n-a.n)/5&&a.bv>a.sv)want(B,t.mint,'vacc')}break;
      case'random':if(t.nTr>=10&&Math.random()<P.p)want(B,t.mint,'rnd');break}}}

// ---------- decoding ----------
const rd=(b,o)=>Number(b.readBigUInt64LE(o));
function parse(logs){const ev=[];for(const l of logs){if(!l.startsWith('Program data: '))continue;const b=Buffer.from(l.slice(14),'base64');if(b.length<16)continue;const d=b.subarray(0,8).toString('hex');
  try{if(d==TE&&b.length>=121)ev.push({k:'t',mint:b.subarray(8,40).toString('hex'),sol:rd(b,40)/1e9,tk:rd(b,48),buy:b[56]==1,user:b.subarray(57,89).toString('hex'),vSol:rd(b,97),vTok:rd(b,105),realSol:rd(b,113)});
    else if(d==CE){let o=8;const str=()=>{const n=b.readUInt32LE(o);const s=b.subarray(o+4,o+4+n).toString('utf8');o+=4+n;return s};const name=str(),sym=str();str();
      ev.push({k:'c',name,sym,mint:b.subarray(o,o+32).toString('hex'),user:b.subarray(o+64,o+96).toString('hex')})}
    else if(d==CPE)ev.push({k:'done',mint:b.subarray(40,72).toString('hex')})}catch(e){}}return ev}
function connect(){const ws=new WebSocket(RPC);let alive=now();
  ws.onopen=()=>{ws.send(JSON.stringify({jsonrpc:'2.0',id:1,method:'logsSubscribe',params:[{mentions:[PROG]},{commitment:'processed'}]}));log('connected '+RPC)};
  ws.onmessage=m=>{alive=now();const j=JSON.parse(m.data);const v=j.params?.result?.value;if(!v||v.err)return;stats.tx++;const ev=parse(v.logs);if(ev.length)onTx(j.params.result.context.slot,ev)};
  const hb=setInterval(()=>{if(now()-alive>30e3){log('stale, reconnect');ws.close()}},10e3);
  ws.onclose=()=>{clearInterval(hb);stats.reconnects++;setTimeout(connect,2000)};ws.onerror=e=>log('ws err '+(e.message||''))}

// ---------- housekeeping + reports ----------
function rankSmart(){const c=[];for(const [u,w] of W)if(w.closed>=5&&w.wins/w.closed>=0.55&&w.pnl>=1)c.push([u,w.pnl]);smart=c.sort((a,b)=>b[1]-a[1]).slice(0,30).map(x=>x[0]);
  const cut=now()-3*36e5;for(const [u,w] of W)if(w.last<cut)W.delete(u);
  for(const [m,t] of T)if(now()-t.last>20*6e4&&!BOTS.some(B=>B.pos[m]))T.delete(m)}
function report(){const fam={};let tot=0;const rows=BOTS.map(B=>{const e=eqSol(B)*SOLUSD;tot+=e;const f=fam[B.fam]??={n:0,eq:0,trades:0,wins:0,dead:0};f.n++;f.eq+=e;f.trades+=B.n;f.wins+=B.wins;f.dead+=B.dead;
  return{name:B.name,fam:B.fam,eq:e,trades:B.n,win:B.n?B.wins/B.n*100:0,open:Object.keys(B.pos).length,dead:B.dead}}).sort((a,b)=>b.eq-a.eq);
  const hrs=((now()-stats.start)/36e5).toFixed(2),L=[`PUMP.FUN 100-BOT ARENA (paper) | running ${hrs}h | SOL $${SOLUSD} | latency ${LAT}ms | fee ${FEE*100}% + ${TXC} SOL/tx | $${START_USD}/bot, $${SIZE_USD}/trade`,
    `feed: tx ${stats.tx} trades ${stats.trades} new tokens ${stats.creates} graduated ${stats.completes} reconnects ${stats.reconnects} | tracked tokens ${T.size} wallets ${W.size} smart wallets ${smart.length}`,
    '',`TOTAL $1000 -> $${tot.toFixed(2)} (${((tot/1000-1)*100).toFixed(2)}%)`,'','FAMILY          bots  equity     ret%    trades  win%  dead'];
  for(const [k,f] of Object.entries(fam).sort((a,b)=>b[1].eq/b[1].n-a[1].eq/a[1].n))L.push(`${k.padEnd(15)} ${String(f.n).padStart(4)}  $${f.eq.toFixed(2).padStart(8)}  ${((f.eq/(f.n*START_USD)-1)*100).toFixed(1).padStart(6)}  ${String(f.trades).padStart(6)}  ${(f.trades?f.wins/f.trades*100:0).toFixed(0).padStart(4)}  ${f.dead}`);
  L.push('','TOP 15 BOTS');for(const r of rows.slice(0,15))L.push(`  ${r.name.padEnd(28)} $${r.eq.toFixed(2).padStart(6)}  trades ${String(r.trades).padStart(4)} win ${r.win.toFixed(0).padStart(3)}%  open ${r.open}`);
  L.push('','BOTTOM 5');for(const r of rows.slice(-5))L.push(`  ${r.name.padEnd(28)} $${r.eq.toFixed(2).padStart(6)}  trades ${String(r.trades).padStart(4)} win ${r.win.toFixed(0).padStart(3)}%${r.dead?' DEAD':''}`);
  fs.writeFileSync(path.join(D,'arena.txt'),L.join('\n'));fs.writeFileSync(path.join(D,'arena.json'),JSON.stringify({t:now(),hrs:+hrs,total:tot,fam,rows}))}
(async()=>{await solpx();for(const B of BOTS)B.cashSol=START_USD/SOLUSD;if(!fs.existsSync(path.join(D,'trades.csv')))fs.writeFileSync(path.join(D,'trades.csv'),'time,bot,family,token,why,ret%,pnl$,holdSec\n');
  connect();setInterval(solpx,60e3);setInterval(()=>{for(const B of BOTS)for(const m in B.pos)checkExit(B,m)},1000);setInterval(rankSmart,60e3);setInterval(report,15e3);
  setInterval(()=>{const j=JSON.parse(fs.readFileSync(path.join(D,'arena.json')));fs.appendFileSync(path.join(D,'hourly.csv'),new Date().toISOString()+','+j.total.toFixed(2)+','+Object.entries(j.fam).map(([k,f])=>k+':'+f.eq.toFixed(2)).join(' ')+'\n')},36e5)})();

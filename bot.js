const fs=require('fs'),path=require('path');
const D=__dirname,ST=path.join(D,'state.json');
const COINS=['DOGE','SHIB','PEPE','WIF','BONK','FLOKI','BOME','TRUMP','PENGU','PNUT','NEIRO'];
const IV=process.env.IV||"5m",BPD={"5m":288,"15m":96,"1h":24}[IV];
const FEE=0.001,SLIP=0.0005,SIZE=0.2,START=100,WARM=60;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const iso=t=>new Date(t).toISOString().slice(0,16).replace('T',' ');

async function klines(s,limit=1000,end){
  const u=`https://api.binance.com/api/v3/klines?symbol=${s}USDT&interval=${IV}&limit=${limit}`+(end?`&endTime=${end}`:'');
  for(let k=0;k<6;k++){try{const r=await fetch(u);if(r.ok)return(await r.json()).map(x=>({t:x[0],o:+x[1],h:+x[2],l:+x[3],c:+x[4],v:+x[5],ct:x[6]}))}catch(e){}await sleep(3000)}
  throw Error('fetch fail '+s);
}

const ema=(a,n)=>{const k=2/(n+1),r=[a[0]];for(let i=1;i<a.length;i++)r[i]=a[i]*k+r[i-1]*(1-k);return r};
const sma=(a,n)=>a.map((_,i)=>i<n-1?NaN:a.slice(i-n+1,i+1).reduce((x,y)=>x+y,0)/n);
const sd=(a,n,m)=>a.map((_,i)=>i<n-1?NaN:Math.sqrt(a.slice(i-n+1,i+1).reduce((x,y)=>x+(y-m[i])**2,0)/n));
const rma=(a,n)=>{const r=[];let s=0;for(let i=0;i<a.length;i++){if(i<n){s+=a[i];r[i]=i==n-1?s/n:NaN}else r[i]=(r[i-1]*(n-1)+a[i])/n}return r};
function rsi(c,n=14){const up=[0],dn=[0];for(let i=1;i<c.length;i++){const d=c[i]-c[i-1];up.push(Math.max(d,0));dn.push(Math.max(-d,0))}const u=rma(up,n),w=rma(dn,n);return u.map((x,i)=>w[i]==0?100:100-100/(1+x/w[i]))}
function ind(b){
  const c=b.map(x=>x.c),h=b.map(x=>x.h),l=b.map(x=>x.l),o=b.map(x=>x.o),v=b.map(x=>x.v);
  const tr=b.map((x,i)=>i?Math.max(x.h-x.l,Math.abs(x.h-b[i-1].c),Math.abs(x.l-b[i-1].c)):x.h-x.l);
  const bbm=sma(c,20),bsd=sd(c,20,bbm);
  return{c,h,l,o,v,e9:ema(c,9),e21:ema(c,21),e50:ema(c,50),rsi:rsi(c),atr:rma(tr,14),bbm,bbl:bbm.map((m,i)=>m-2.5*bsd[i]),
    hh:h.map((_,i)=>i<19?NaN:Math.max(...h.slice(i-19,i+1))),vavg:sma(v,20)};
}

const STRATS={
  trend:{entry:(I,i)=>I.e9[i]>I.e21[i]&&I.e9[i-1]<=I.e21[i-1]&&I.c[i]>I.e50[i]&&I.e50[i]>I.e50[i-6],exit:(I,i)=>I.e9[i]<I.e21[i],stop:2.5,trail:2.5},
  breakout:{entry:(I,i)=>I.c[i]>I.hh[i-1]&&I.v[i]>1.5*I.vavg[i-1]&&I.rsi[i]<80,exit:()=>false,stop:2,trail:3,maxBars:72},
  meanrev:{entry:(I,i)=>I.rsi[i]<25&&I.c[i]<I.bbl[i],exit:(I,i)=>I.c[i]>=I.bbm[i],stop:3,maxBars:36},
};

const newPort=()=>({cash:START,pos:{},last:{},trades:[],peak:START,mdd:0});
const eqOf=p=>{let e=p.cash;for(const k in p.pos)e+=p.pos[k].qty*(p.last[k]??p.pos[k].entry);return e};
function buy(p,coin,px,stop,t,amt){amt=amt??Math.min(p.cash,eqOf(p)*SIZE);if(amt<1)return;const f=px*(1+SLIP);p.cash-=amt;p.pos[coin]={qty:amt*(1-FEE)/f,entry:f,cost:amt,stop,t,bars:0}}
function sell(p,coin,px,t,why){const s=p.pos[coin],f=px*(1-SLIP),got=s.qty*f*(1-FEE);p.cash+=got;p.trades.push({coin,tIn:s.t,tOut:t,entry:s.entry,exit:f,pnl:got-s.cost,ret:(got-s.cost)/s.cost,why});delete p.pos[coin]}
function step(p,sn,coin,I,i,t){
  const S=STRATS[sn],c=I.c[i],s=p.pos[coin];p.last[coin]=c;
  if(s){s.bars++;
    if(I.l[i]<=s.stop)sell(p,coin,Math.min(I.o[i],s.stop),t,'stop');
    else if(S.exit(I,i)||(S.maxBars&&s.bars>=S.maxBars))sell(p,coin,c,t,'exit');
    else if(S.trail)s.stop=Math.max(s.stop,c-S.trail*I.atr[i]);
  }else if(i>WARM&&S.entry(I,i))buy(p,coin,c,c-S.stop*I.atr[i],t);
}
const mark=p=>{const e=eqOf(p);p.peak=Math.max(p.peak,e);p.mdd=Math.max(p.mdd,(p.peak-e)/p.peak)};

function stats(p){const T=p.trades,w=T.filter(x=>x.pnl>0),gw=w.reduce((a,x)=>a+x.pnl,0),gl=-T.filter(x=>x.pnl<=0).reduce((a,x)=>a+x.pnl,0);
  return{equity:+eqOf(p).toFixed(2),ret:+((eqOf(p)/START-1)*100).toFixed(2),mdd:+(p.mdd*100).toFixed(2),trades:T.length,win:T.length?+(w.length/T.length*100).toFixed(1):0,pf:gl?+(gw/gl).toFixed(2):(gw?99:0),open:Object.keys(p.pos)}}
function perCoin(p){const r={};for(const x of p.trades)r[x.coin]=(r[x.coin]||0)+x.pnl;return Object.fromEntries(Object.entries(r).map(([k,v])=>[k,+v.toFixed(2)]))}

async function backtest(days=30){
  const n=days*BPD,data={};
  for(const s of COINS){let b=[],end;while(b.length<n){const k=await klines(s,1000,end);if(!k.length)break;b=k.concat(b);end=k[0].t-1;await sleep(150)}data[s]=b.slice(-n).filter(x=>x.ct<Date.now());}
  const I=Object.fromEntries(COINS.map(s=>[s,ind(data[s])]));
  const idx=Object.fromEntries(COINS.map(s=>[s,new Map(data[s].map((x,i)=>[x.t,i]))]));
  const times=[...new Set(COINS.flatMap(s=>data[s].map(x=>x.t)))].sort((a,b)=>a-b);
  const P=Object.fromEntries(Object.keys(STRATS).map(k=>[k,newPort()])),H=newPort();
  for(const s of COINS){const i0=idx[s].get(times[WARM]);if(i0!=null)buy(H,s,I[s].c[i0],0,times[WARM],START/COINS.length)}
  for(const t of times.slice(WARM)){for(const s of COINS){const i=idx[s].get(t);if(i==null)continue;H.last[s]=I[s].c[i];for(const k in P)step(P[k],k,s,I[s],i,t)}for(const k in P)mark(P[k]);mark(H)}
  const out={period:`${iso(times[WARM])} -> ${iso(times.at(-1))} UTC (${days}d, ${IV} bars)`,hold_benchmark:stats(H)};
  for(const k in P)out[k]={...stats(P[k]),perCoin:perCoin(P[k])};
  fs.writeFileSync(path.join(D,'backtest.json'),JSON.stringify(out,null,1));console.log(JSON.stringify(out,null,1));
}

function report(S){
  const L=[`MEMEBOT PAPER TRADING | start ${iso(S.start)} UTC | now ${iso(Date.now())} UTC | last bar ${iso(S.lastBar||S.start)}`,`Each strategy: own $${START} virtual. Fee ${FEE*100}%+slip ${SLIP*100}% per side. Coins: ${COINS.join(',')}`,''];
  for(const k of [...Object.keys(STRATS),'hold']){const p=S.ports[k],st=stats(p);
    L.push(`${k.padEnd(9)} $${st.equity.toFixed(2).padStart(7)}  ${(st.ret>=0?'+':'')+st.ret}%  maxDD ${st.mdd}%  trades ${st.trades}  win ${st.win}%  PF ${st.pf}  open[${st.open.join(',')}]`)}
  L.push('','Last 15 trades:');
  const all=Object.entries(S.ports).flatMap(([k,p])=>p.trades.map(x=>({k,...x}))).sort((a,b)=>b.tOut-a.tOut).slice(0,15);
  for(const x of all)L.push(`${iso(x.tOut)} ${x.k.padEnd(9)} ${x.coin.padEnd(6)} ${x.why.padEnd(5)} ${(x.ret*100).toFixed(2)}%  $${x.pnl.toFixed(2)}`);
  fs.writeFileSync(path.join(D,'summary.txt'),L.join('\n'));
}

async function live(){
  let S=fs.existsSync(ST)?JSON.parse(fs.readFileSync(ST)):null;
  if(!S){S={start:Date.now(),lastT:{},ports:Object.fromEntries(Object.keys(STRATS).map(k=>[k,newPort()]))};S.ports.hold=newPort();
    for(const s of COINS){const b=(await klines(s,3)).filter(x=>x.ct<Date.now());S.lastT[s]=b.at(-1).t;buy(S.ports.hold,s,b.at(-1).c,0,b.at(-1).t,START/COINS.length);S.ports.hold.last[s]=b.at(-1).c}
    fs.writeFileSync(ST,JSON.stringify(S));}
  const eqf=path.join(D,'equity.csv');if(!fs.existsSync(eqf))fs.writeFileSync(eqf,'time,'+[...Object.keys(STRATS),'hold'].join(',')+'\n');
  report(S);console.log('live started',iso(Date.now()));
  while(true){
    const now=Date.now(),next=Math.ceil(now/300000)*300000+8000;await sleep(next-now);
    try{let any=false;
      for(const s of COINS){const b=(await klines(s,300)).filter(x=>x.ct<Date.now()),I=ind(b);
        for(let i=0;i<b.length;i++){if(b[i].t<=S.lastT[s])continue;S.ports.hold.last[s]=b[i].c;for(const k in STRATS)step(S.ports[k],k,s,I,i,b[i].t);S.lastT[s]=b[i].t;S.lastBar=b[i].t;any=true}
        await sleep(100)}
      if(any){for(const k in S.ports)mark(S.ports[k]);fs.writeFileSync(ST,JSON.stringify(S));
        fs.appendFileSync(eqf,iso(S.lastBar)+','+Object.keys(S.ports).map(k=>eqOf(S.ports[k]).toFixed(2)).join(',')+'\n');report(S)}
    }catch(e){fs.appendFileSync(path.join(D,'errors.log'),iso(Date.now())+' '+e.message+'\n')}
  }
}

(process.argv[2]==='backtest'?backtest(+process.argv[3]||30):live()).catch(e=>{console.error(e);process.exit(1)});

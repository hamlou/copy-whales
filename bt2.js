// v2 engine: long+short, regime filter (EMA200 + BTC), ATR risk sizing, walk-forward halves. Modes: backtest <set> <iv> <days> | live <set> <iv>
const fs=require('fs'),path=require('path');
const [,,MODE='backtest',SET='meme',IV='1h',DAYS='365']=process.argv;
const SETS={meme:['DOGE','SHIB','PEPE','WIF','BONK','FLOKI','BOME','TRUMP','PENGU','PNUT','NEIRO'],btc:['BTC']};
const COINS=SETS[SET],MS={'5m':3e5,'15m':9e5,'1h':36e5,'4h':144e5}[IV];
const FEE=0.001,SLIP=0.0005,FUND8H=0.0001,RISK=0.01,CAP=SET=='btc'?1:0.25,START=100,WARM=210;
const sleep=ms=>new Promise(r=>setTimeout(r,ms)),iso=t=>new Date(t).toISOString().slice(0,16).replace('T',' ');
async function kl(s,limit=1000,end){const u=`https://api.binance.com/api/v3/klines?symbol=${s}USDT&interval=${IV}&limit=${limit}`+(end?`&endTime=${end}`:'');
  for(let k=0;k<6;k++){try{const r=await fetch(u);if(r.ok)return(await r.json()).map(x=>({t:x[0],o:+x[1],h:+x[2],l:+x[3],c:+x[4],v:+x[5],ct:x[6]})).filter(x=>x.ct<Date.now())}catch(e){}await sleep(3000)}throw Error('fetch '+s)}
const ema=(a,n)=>{const k=2/(n+1),r=[a[0]];for(let i=1;i<a.length;i++)r[i]=a[i]*k+r[i-1]*(1-k);return r};
const sma=(a,n)=>{const r=[];let s=0;for(let i=0;i<a.length;i++){s+=a[i];if(i>=n)s-=a[i-n];r[i]=i<n-1?NaN:s/n}return r};
const rma=(a,n)=>{const r=[];for(let i=0;i<a.length;i++)r[i]=i<n-1?NaN:i==n-1?a.slice(0,n).reduce((x,y)=>x+y)/n:(r[i-1]*(n-1)+a[i])/n;return r};
function ind(b){const c=b.map(x=>x.c),h=b.map(x=>x.h),l=b.map(x=>x.l),v=b.map(x=>x.v),o=b.map(x=>x.o);
  const tr=b.map((x,i)=>i?Math.max(x.h-x.l,Math.abs(x.h-b[i-1].c),Math.abs(x.l-b[i-1].c)):x.h-x.l);
  const up=c.map((x,i)=>i?Math.max(x-c[i-1],0):0),dn=c.map((x,i)=>i?Math.max(c[i-1]-x,0):0),ru=rma(up,14),rd=rma(dn,14);
  const m=sma(c,20),sd=c.map((_,i)=>i<19?NaN:Math.sqrt(c.slice(i-19,i+1).reduce((a,y)=>a+(y-m[i])**2,0)/20));
  return{t:b.map(x=>x.t),c,h,l,o,v,e9:ema(c,9),e21:ema(c,21),e50:ema(c,50),e200:ema(c,200),atr:rma(tr,14),rsi:ru.map((x,i)=>rd[i]==0?100:100-100/(1+x/rd[i])),
    bbm:m,bbl:m.map((x,i)=>x-2.5*sd[i]),bbu:m.map((x,i)=>x+2.5*sd[i]),hh:h.map((_,i)=>i<20?NaN:Math.max(...h.slice(i-20,i))),ll:l.map((_,i)=>i<20?NaN:Math.min(...l.slice(i-20,i))),va:sma(v,20)}}

// side: 1 long, -1 short. reg = market regime (1 up, -1 down) from BTC EMA200
const X=(I,i,a,b)=>I[a][i]>I[b][i]&&I[a][i-1]<=I[b][i-1];
const S={
  // v1 (original, long only, no filters, 20% fixed size)
  v1_trend:{v1:1,sig:(I,i)=>X(I,i,'e9','e21')&&I.c[i]>I.e50[i]?1:0,exit:(I,i,s)=>I.e9[i]<I.e21[i],stop:2.5,trail:2.5},
  v1_breakout:{v1:1,sig:(I,i)=>I.c[i]>I.hh[i]&&I.v[i]>1.5*I.va[i-1]&&I.rsi[i]<80?1:0,exit:()=>0,stop:2,trail:3,max:72},
  v1_meanrev:{v1:1,sig:(I,i)=>I.rsi[i]<25&&I.c[i]<I.bbl[i]?1:0,exit:(I,i)=>I.c[i]>=I.bbm[i],stop:3,max:36},
  // v2: regime filter + shorts + risk sizing
  trendLS:{sig:(I,i,reg)=>X(I,i,'e9','e21')&&I.c[i]>I.e200[i]&&reg>0?1:X(I,i,'e21','e9')&&I.c[i]<I.e200[i]&&reg<0?-1:0,exit:(I,i,s)=>s.side>0?I.e9[i]<I.e21[i]:I.e9[i]>I.e21[i],stop:2.5,trail:3},
  breakLS:{sig:(I,i,reg)=>I.c[i]>I.hh[i]&&I.v[i]>1.5*I.va[i-1]&&I.c[i]>I.e200[i]&&reg>0?1:I.c[i]<I.ll[i]&&I.v[i]>1.5*I.va[i-1]&&I.c[i]<I.e200[i]&&reg<0?-1:0,exit:()=>0,stop:2,trail:3,max:96},
  meanrevF:{sig:(I,i,reg)=>I.rsi[i]<25&&I.c[i]<I.bbl[i]&&I.c[i]>I.e200[i]?1:I.rsi[i]>75&&I.c[i]>I.bbu[i]&&I.c[i]<I.e200[i]&&reg<0?-1:0,exit:(I,i,s)=>s.side>0?I.c[i]>=I.bbm[i]:I.c[i]<=I.bbm[i],stop:3,max:36},
};
const port=()=>({cash:START,pos:{},last:{},tr:[],peak:START,mdd:0});
const val=(s,p)=>s.margin+s.side*s.qty*(p-s.entry);
const eq=P=>P.cash+Object.entries(P.pos).reduce((a,[k,s])=>a+val(s,P.last[k]??s.entry),0);
function open(P,k,coin,I,i,side,v1){const c=I.c[i],E=eq(P),f=c*(1+side*SLIP),stopD=S[k].stop*I.atr[i];
  let n=v1?E*0.2:Math.min(E*RISK/(stopD/c),E*CAP);n=Math.min(n,P.cash);if(n<1)return;
  P.cash-=n;P.pos[coin]={side,qty:n*(1-FEE)/f,entry:f,margin:n*(1-FEE),cost:n,stop:c-side*stopD,t:I.t[i],bars:0}}
function close(P,coin,px,t,why){const s=P.pos[coin],f=px*(1-s.side*SLIP),got=Math.max(0,val(s,f))*(1-FEE);P.cash+=got;
  P.tr.push({coin,side:s.side,pnl:got-s.cost,t,why});delete P.pos[coin]}
function step(P,k,coin,I,i,reg){const D=S[k],s=P.pos[coin],c=I.c[i];P.last[coin]=c;
  if(s){s.bars++;if(s.side<0)s.margin-=s.qty*c*FUND8H*MS/288e5;
    const hit=s.side>0?I.l[i]<=s.stop:I.h[i]>=s.stop;
    if(hit)close(P,coin,s.side>0?Math.min(I.o[i],s.stop):Math.max(I.o[i],s.stop),I.t[i],'stop');
    else if(D.exit(I,i,s)||(D.max&&s.bars>=D.max))close(P,coin,c,I.t[i],'exit');
    else if(D.trail)s.stop=s.side>0?Math.max(s.stop,c-D.trail*I.atr[i]):Math.min(s.stop,c+D.trail*I.atr[i]);
  }else if(i>WARM){const sd=D.sig(I,i,reg);if(sd)open(P,k,coin,I,i,sd,D.v1)}}
const mark=P=>{const e=eq(P);P.peak=Math.max(P.peak,e);P.mdd=Math.max(P.mdd,(P.peak-e)/P.peak);return e};
function stats(P,mid){const T=P.tr,w=T.filter(x=>x.pnl>0),gw=w.reduce((a,x)=>a+x.pnl,0),gl=-T.filter(x=>x.pnl<=0).reduce((a,x)=>a+x.pnl,0),e=eq(P);
  return{ret:+((e/START-1)*100).toFixed(1),h1:mid?+((mid/START-1)*100).toFixed(1):null,h2:mid?+((e/mid-1)*100).toFixed(1):null,mdd:+(P.mdd*100).toFixed(1),trades:T.length,shorts:T.filter(x=>x.side<0).length,win:T.length?+(w.length/T.length*100).toFixed(0):0,pf:gl?+(gw/gl).toFixed(2):0}}

async function load(sym,n){let b=[],end;while(b.length<n){const k=await kl(sym,1000,end);if(!k.length)break;b=k.concat(b);end=k[0].t-1;await sleep(120)}return b.slice(-n)}
function regime(btc){const I=ind(btc),m=new Map();I.t.forEach((t,i)=>m.set(t,I.c[i]>I.e200[i]?1:-1));return m}

async function backtest(){const n=Math.round(+DAYS*864e5/MS)+WARM,data={};
  for(const s of new Set([...COINS,'BTC']))data[s]=await load(s,n);
  const R=regime(data.BTC),I=Object.fromEntries(COINS.map(s=>[s,ind(data[s])])),ix=Object.fromEntries(COINS.map(s=>[s,new Map(I[s].t.map((t,i)=>[t,i]))]));
  const times=[...new Set(COINS.flatMap(s=>I[s].t))].sort((a,b)=>a-b).slice(WARM),P=Object.fromEntries(Object.keys(S).map(k=>[k,port()])),H=port(),mid={};
  for(const s of COINS){const i=ix[s].get(times[0]);if(i!=null){const c=I[s].c[i]*(1+SLIP),n=START/COINS.length;H.cash-=n;H.pos[s]={side:1,qty:n*(1-FEE)/c,entry:c,margin:n*(1-FEE),cost:n}}}
  times.forEach((t,j)=>{for(const s of COINS){const i=ix[s].get(t);if(i==null)continue;H.last[s]=I[s].c[i];for(const k in P)step(P[k],k,s,I[s],i,R.get(t)??1)}
    for(const k in P){const e=mark(P[k]);if(j==times.length>>1)mid[k]=e}const e=mark(H);if(j==times.length>>1)mid.hold=e});
  const out={set:SET,iv:IV,period:`${iso(times[0])} -> ${iso(times.at(-1))} UTC`,note:'h1/h2 = first/second half return (out-of-sample check)',hold:stats(H,mid.hold)};
  for(const k in P)out[k]=stats(P[k],mid[k]);
  fs.writeFileSync(path.join(__dirname,`bt2_${SET}_${IV}.json`),JSON.stringify(out,null,1));console.log(JSON.stringify(out));}

async function live(){const D=path.join(__dirname,`live2-${SET}-${IV}`);fs.mkdirSync(D,{recursive:true});const F=path.join(D,'state.json');
  let st=fs.existsSync(F)?JSON.parse(fs.readFileSync(F)):{start:Date.now(),lastT:{},ports:Object.fromEntries(Object.keys(S).filter(k=>!S[k].v1).map(k=>[k,port()]))};
  while(true){try{const btc=await kl('BTC',300),R=regime(btc);
    for(const s of COINS){const b=s=='BTC'?btc:await kl(s,300),I=ind(b);if(!st.lastT[s])st.lastT[s]=b.at(-1).t;
      for(let i=0;i<b.length;i++)if(b[i].t>st.lastT[s]){for(const k in st.ports)step(st.ports[k],k,s,I,i,R.get(b[i].t)??1);st.lastT[s]=b[i].t}await sleep(100)}
    for(const k in st.ports)mark(st.ports[k]);fs.writeFileSync(F,JSON.stringify(st));
    fs.writeFileSync(path.join(D,'summary.txt'),`V2 LIVE ${SET} ${IV} | start ${iso(st.start)} | now ${iso(Date.now())} UTC\n`+Object.entries(st.ports).map(([k,P])=>`${k.padEnd(9)} $${eq(P).toFixed(2)} ${JSON.stringify(stats(P))} open[${Object.entries(P.pos).map(([c,s])=>(s.side>0?'L:':'S:')+c)}]`).join('\n'));
  }catch(e){fs.appendFileSync(path.join(D,'errors.log'),iso(Date.now())+' '+e.message+'\n')}
  const now=Date.now();await sleep(Math.ceil(now/3e5)*3e5+8e3-now)}}
(MODE=='live'?live():backtest()).catch(e=>{console.error(e);process.exit(1)});

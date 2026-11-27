// LIVE PAPER: our own mined Binance rules (passed the pure 2025-26 exam, hold 24h), plus HEDGED versions (long coin + short BTC same size).
const fs=require('fs'),path=require('path');const D=__dirname,SF=path.join(D,'minerlive_state.json'),OUT=path.join(D,'minerlive.txt');
const COINS=['BTC','ETH','SOL','BNB','XRP','DOGE','SHIB','PEPE','FLOKI','BONK','WIF','BOME','PENGU','TRUMP','NEIRO','PNUT'],COST=0.001,HOLD=6*144e5,SIZE=20;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function kl(s){for(let a=0;a<4;a++){try{const r=await fetch(`https://api.binance.com/api/v3/klines?symbol=${s}USDT&interval=4h&limit=300`);if(r.ok)return(await r.json()).map(x=>({t:x[0],o:+x[1],h:+x[2],l:+x[3],c:+x[4],v:+x[5],ct:x[6]})).filter(x=>x.ct<Date.now())}catch(e){}await sleep(2000)}return null}
const ema=(a,n)=>{const k=2/(n+1),r=[a[0]];for(let i=1;i<a.length;i++)r[i]=a[i]*k+r[i-1]*(1-k);return r};
function ind(b){const c=b.map(x=>x.c),e50=ema(c,50),e200=ema(c,200);const rs=[];let g=0,L=0;for(let i=0;i<c.length;i++){const d=i?c[i]-c[i-1]:0;g=(g*13+Math.max(d,0))/14;L=(L*13+Math.max(-d,0))/14;rs[i]=L?100-100/(1+g/L):100}
  const i=c.length-1,hh=Math.max(...b.slice(i-20,i).map(x=>x.h));return{c:c[i],up4h:c[i]/c[i-1]-1,above50:c[i]>e50[i],above200:c[i]>e200[i],e50rising:e50[i]>e50[i-6],rsi:rs[i],newHigh:c[i]>hh,stretch:c[i]/e50[i]-1,t:b[i].t}}
const RULES={
  'R1 above EMA50 + RSI>70 + 4h up>3% + BTC bull':(x,btc)=>x.above50&&x.rsi>70&&x.up4h>0.03&&btc.above200,
  'R2 RSI>70 + new 20-bar high + BTC bull + >10% above EMA50':(x,btc)=>x.rsi>70&&x.newHigh&&btc.above200&&x.stretch>0.1,
  'R3 above EMA200 + EMA50 rising + RSI>70 + BTC bull':(x,btc)=>x.above200&&x.e50rising&&x.rsi>70&&btc.above200};
let S=fs.existsSync(SF)?JSON.parse(fs.readFileSync(SF)):{start:Date.now(),lastBar:0,books:{}};
for(const r in RULES)for(const h of ['','HEDGED '])S.books[h+r]??={cash:100,pos:[],closed:[]};
async function tick(){const data={};for(const s of COINS){data[s]=await kl(s);await sleep(150)}if(!data.BTC)return;const X={};for(const s of COINS)if(data[s]&&data[s].length>210)X[s]=ind(data[s]);const btc=X.BTC,now=Date.now();
  // close positions after 24h
  for(const [name,bk] of Object.entries(S.books)){bk.pos=bk.pos.filter(p=>{if(now-p.t<HOLD)return true;const px=X[p.s]?.c,bpx=btc.c;if(!px)return true;let r=px/p.px-1-2*COST;if(p.hedged)r-=(bpx/p.bpx-1)+2*COST;bk.cash+=SIZE*(1+r);bk.closed.push({s:p.s,r,t:now});return false})}
  if(btc.t>S.lastBar){S.lastBar=btc.t;// new 4h bar closed -> check rules
    for(const [rn,f] of Object.entries(RULES))for(const s of COINS){if(s=='BTC'||!X[s]||!f(X[s],btc))continue;for(const h of ['','HEDGED ']){const bk=S.books[h+rn];if(bk.pos.some(p=>p.s==s)||bk.cash<SIZE)continue;bk.cash-=SIZE;bk.pos.push({s,px:X[s].c,bpx:btc.c,t:now,hedged:!!h})}}}
  const L=[`OWN MINED RULES — LIVE PAPER (Binance 4h, hold 24h) | start ${new Date(S.start).toISOString().slice(0,16)} | now ${new Date(now).toISOString().slice(0,16)} UTC | $100 per book, $${SIZE}/trade, 0.1%/side`,`BTC now: ${btc.above200?'BULL (rules can fire)':'BEAR -> rules wait (they need BTC above EMA200)'}`,''];
  for(const [n,bk] of Object.entries(S.books)){const open=bk.pos.reduce((a,p)=>{const px=X[p.s]?.c||p.px;let r=px/p.px-1;if(p.hedged)r-=btc.c/p.bpx-1;return a+SIZE*(1+r)},0),eq=bk.cash+open,w=bk.closed.filter(x=>x.r>0).length;
    L.push(`${n.padEnd(66)} $${eq.toFixed(2)}  closed ${bk.closed.length} win ${bk.closed.length?Math.round(w/bk.closed.length*100):0}%  open ${bk.pos.map(p=>p.s).join(',')||'-'}`)}
  fs.writeFileSync(SF,JSON.stringify(S));fs.writeFileSync(OUT,L.join('\n'))}
(async()=>{while(true){try{await tick()}catch(e){fs.appendFileSync(path.join(D,'minerlive_err.log'),e.stack+'\n')}const n=Date.now();await sleep(Math.min(15*6e4,Math.ceil(n/144e5)*144e5+9e4-n))}})();

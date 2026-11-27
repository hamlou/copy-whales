// LIVE PAPER funding-gap arbitrage: every hour read CURRENT funding on Binance, Bybit, Hyperliquid; hold the 5 biggest spreads delta-neutral.
// Earn the hourly-normalised spread; pay 4 taker legs + slippage on open and close. $1000 paper.
const fs=require('fs'),path=require('path');const D=__dirname,SF=path.join(D,'fundlive_state.json'),OUT=path.join(D,'fundlive.txt');
const TAKER={bn:0.0005,by:0.00055,hl:0.00045},SLIP=0.0005,K=5,ENTER=0.00002,EXIT=0.000005;// per-hour spreads (0.002%/h ~ 0.05%/day)
const g=async(u,o)=>{try{const r=await fetch(u,{...o,signal:AbortSignal.timeout(10000)});return r.ok?await r.json():null}catch(e){return null}};
let S=fs.existsSync(SF)?JSON.parse(fs.readFileSync(SF)):{start:Date.now(),eq:1000,held:{},income:0,costs:0,hours:0,log:[]};
async function rates(){const R={};
  const bn=await g('https://fapi.binance.com/fapi/v1/premiumIndex'),bi=await g('https://fapi.binance.com/fapi/v1/fundingInfo');const iv={};for(const x of bi||[])iv[x.symbol]=x.fundingIntervalHours;
  for(const x of bn||[])if(x.symbol.endsWith('USDT')){const c=x.symbol.slice(0,-4);(R[c]??={}).bn=+x.lastFundingRate/(iv[x.symbol]||8)}
  const by=await g('https://api.bybit.com/v5/market/tickers?category=linear');const byi=await g('https://api.bybit.com/v5/market/instruments-info?category=linear&limit=1000');const biv={};for(const x of byi?.result?.list||[])biv[x.symbol]=(+x.fundingInterval||480)/60;
  for(const x of by?.result?.list||[])if(x.symbol.endsWith('USDT')&&x.fundingRate!==''){const c=x.symbol.slice(0,-4);(R[c]??={}).by=+x.fundingRate/(biv[x.symbol]||8)}
  const hl=await g('https://api.hyperliquid.xyz/info',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({type:'metaAndAssetCtxs'})});
  if(hl)hl[0].universe.forEach((u,i)=>{if(!u.isDelisted&&hl[1][i])(R[u.name]??={}).hl=+hl[1][i].funding});return R}
async function tick(){const R=await rates(),cand=[];for(const [c,r] of Object.entries(R)){const ex=Object.keys(r);for(let i=0;i<ex.length;i++)for(let j=i+1;j<ex.length;j++){const a=ex[i],b=ex[j],s=r[a]-r[b];cand.push({id:c+'|'+a+'|'+b,c,a,b,s,abs:Math.abs(s)})}}
  cand.sort((x,y)=>y.abs-x.abs);const by=new Map(cand.map(x=>[x.id,x])),per=S.eq/K;
  // hourly income on held pairs (using current rates)
  if(S.lastT&&Date.now()-S.lastT>=55*6e4){let inc=0;for(const h of Object.values(S.held)){const x=by.get(h.id);if(x)inc+=per*h.sign*x.s}S.eq+=inc;S.income+=inc;S.hours++;S.lastT=Date.now()}if(!S.lastT)S.lastT=Date.now();
  for(const [id,h] of Object.entries(S.held)){const x=by.get(id);if(!x||x.abs<EXIT||Math.sign(x.s)!=h.sign){const c=per*(TAKER[h.a]+TAKER[h.b]+2*SLIP);S.eq-=c;S.costs+=c;delete S.held[id];S.log.push(`${new Date().toISOString().slice(5,16)} close ${id}`)}}
  for(const x of cand){if(Object.keys(S.held).length>=K)break;if(x.abs>0.001){S.skipped=(S.skipped||0)+1;continue}if(S.held[x.id]||x.abs<ENTER||Object.values(S.held).some(h=>h.c==x.c))continue;const c=per*(TAKER[x.a]+TAKER[x.b]+2*SLIP);S.eq-=c;S.costs+=c;S.held[x.id]={...x,sign:Math.sign(x.s),t:Date.now()};S.log.push(`${new Date().toISOString().slice(5,16)} open ${x.id} spread ${(x.s*100*24).toFixed(3)}%/day`)}
  S.log=S.log.slice(-15);const days=(Date.now()-S.start)/864e5;
  const L=[`FUNDING GAP — LIVE PAPER | start ${new Date(S.start).toISOString().slice(0,16)} | ${days.toFixed(2)} days | Binance+Bybit+Hyperliquid perps, delta-neutral`,
    `$1000 -> $${S.eq.toFixed(2)} | funding earned $${S.income.toFixed(2)} | trading costs $${S.costs.toFixed(2)} | hours accrued ${S.hours}`,'','HELD (short the high-funding side, long the low-funding side):'];
  for(const h of Object.values(S.held)){const x=by.get(h.id);L.push(`  ${h.c.padEnd(10)} short ${h.sign>0?h.a:h.b} / long ${h.sign>0?h.b:h.a}  spread now ${x?(Math.abs(x.s)*100*24).toFixed(3):'?'}%/day (${x?(Math.abs(x.s)*100*24*365).toFixed(0):'?'}%/yr)`)}
  L.push('','(spreads above 2.4%/day are SKIPPED: usually delisting/squeeze danger)','biggest spreads right now:');for(const x of cand.slice(0,8))L.push(`  ${x.c.padEnd(10)} ${x.a}-${x.b}  ${(x.abs*100*24).toFixed(3)}%/day`);L.push('','recent actions:',...S.log);
  fs.writeFileSync(SF,JSON.stringify(S));fs.writeFileSync(OUT,L.join('\n'))}
(async()=>{while(true){try{await tick()}catch(e){fs.appendFileSync(path.join(D,'fundlive_err.log'),e.stack+'\n')}await new Promise(r=>setTimeout(r,6e4*60))}})();

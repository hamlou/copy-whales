// LIVE PRICE-GAP SCANNER: same coin on 7 exchanges every 10 s. Logs gaps that beat taker fees on both sides, and how long they last.
// "Inventory arbitrage": you hold USDT + coin on both exchanges, buy on the cheap one and sell on the expensive one at the same time (no transfer per trade).
const fs=require('fs'),path=require('path');const D=__dirname,OUT=path.join(D,'gapscan.txt'),LOG=path.join(D,'gaps.csv');
const FEE={binance:0.001,bybit:0.001,okx:0.001,gate:0.002,mexc:0.0005,kucoin:0.001,bitget:0.001};
const g=async u=>{try{const r=await fetch(u,{signal:AbortSignal.timeout(8000)});return r.ok?await r.json():null}catch(e){return null}};
const SRC={
  binance:async()=>(await g('https://api.binance.com/api/v3/ticker/bookTicker'))?.filter(x=>x.symbol.endsWith('USDT')).map(x=>[x.symbol.slice(0,-4),+x.bidPrice,+x.askPrice,+x.bidQty*+x.bidPrice,+x.askQty*+x.askPrice]),
  bybit:async()=>(await g('https://api.bybit.com/v5/market/tickers?category=spot'))?.result?.list.filter(x=>x.symbol.endsWith('USDT')).map(x=>[x.symbol.slice(0,-4),+x.bid1Price,+x.ask1Price,+x.bid1Size*+x.bid1Price,+x.ask1Size*+x.ask1Price]),
  okx:async()=>(await g('https://www.okx.com/api/v5/market/tickers?instType=SPOT'))?.data.filter(x=>x.instId.endsWith('-USDT')).map(x=>[x.instId.slice(0,-5),+x.bidPx,+x.askPx,+x.bidSz*+x.bidPx,+x.askSz*+x.askPx]),
  gate:async()=>(await g('https://api.gateio.ws/api/v4/spot/tickers'))?.filter(x=>x.currency_pair.endsWith('_USDT')).map(x=>[x.currency_pair.slice(0,-5),+x.highest_bid,+x.lowest_ask,+(x.highest_size||0)*+x.highest_bid,+(x.lowest_size||0)*+x.lowest_ask]),
  mexc:async()=>(await g('https://api.mexc.com/api/v3/ticker/bookTicker'))?.filter(x=>x.symbol.endsWith('USDT')).map(x=>[x.symbol.slice(0,-4),+x.bidPrice,+x.askPrice,+x.bidQty*+x.bidPrice,+x.askQty*+x.askPrice]),
  kucoin:async()=>(await g('https://api.kucoin.com/api/v1/market/allTickers'))?.data?.ticker.filter(x=>x.symbol.endsWith('-USDT')).map(x=>[x.symbol.slice(0,-5),+x.buy,+x.sell,NaN,NaN]),
  bitget:async()=>(await g('https://api.bitget.com/api/v2/spot/market/tickers'))?.data.filter(x=>x.symbol.endsWith('USDT')).map(x=>[x.symbol.slice(0,-4),+x.bidPr,+x.askPr,+x.bidSz*+x.bidPr,+x.askSz*+x.askPr])};
// withdrawal/deposit status (public where available) to flag "fake" gaps
let WD={};async function wdStatus(){const gc=await g('https://api.gateio.ws/api/v4/spot/currencies');if(gc)for(const c of gc)WD['gate:'+c.currency]=!(c.withdraw_disabled||c.deposit_disabled||c.delisted);}
const open=new Map(),stats=new Map();let ticks=0,start=Date.now();if(!fs.existsSync(LOG))fs.writeFileSync(LOG,'time,coin,buyOn,sellOn,netGap%,sizeUSD,durationSec\n');
async function tick(){ticks++;const P={};await Promise.all(Object.entries(SRC).map(async([ex,f])=>{const r=await f();if(r)for(const [c,b,a,bq,aq] of r){if(!(b>0&&a>0&&a>=b))continue;(P[c]??={})[ex]={b,a,bq,aq}}}));
  const now=Date.now(),seen=new Set();
  for(const [c,ex] of Object.entries(P)){const E=Object.entries(ex);if(E.length<2)continue;
    for(const [eb,qb] of E)for(const [es,qs] of E){if(eb==es)continue;const net=qs.b/qb.a-1-FEE[eb]-FEE[es];if(net<=0.002||net>0.2)continue;// >20% = probably a different token with same ticker
      if(WD['gate:'+c]===false&&(eb=='gate'||es=='gate'))continue;const id=c+'|'+eb+'|'+es;seen.add(id);const size=(isFinite(qb.aq)&&isFinite(qs.bq))?Math.min(qb.aq,qs.bq):0;
      const o=open.get(id);if(o){o.max=Math.max(o.max,net);o.last=now;o.size=Math.max(o.size,size)}else open.set(id,{c,eb,es,t0:now,last:now,max:net,size})}}
  for(const [id,o] of open)if(!seen.has(id)){const dur=(o.last-o.t0)/1e3+10;fs.appendFileSync(LOG,[new Date(o.t0).toISOString(),o.c,o.eb,o.es,(o.max*100).toFixed(2),isFinite(o.size)?o.size.toFixed(0):'?',dur.toFixed(0)].join(',')+'\n');
    const s=stats.get(o.c+'|'+o.eb+'|'+o.es)||{n:0,sum:0,dur:0,size:0,c:o.c,eb:o.eb,es:o.es};s.n++;s.sum+=o.max;s.dur+=dur;s.size+=isFinite(o.size)?Math.min(o.size,1e6):0;stats.set(o.c+'|'+o.eb+'|'+o.es,s);open.delete(id)}
  if(ticks%6==0){const hrs=(now-start)/36e5,rows=[...stats.values()].filter(s=>s.n>=2).sort((a,b)=>b.n*b.sum/b.n*Math.min(1000,b.size/b.n)-a.n*a.sum/a.n*Math.min(1000,a.size/a.n));
    const L=[`LIVE PRICE-GAP SCANNER | running ${hrs.toFixed(2)}h | ${Object.keys(SRC).length} exchanges, ${Object.keys(P).length} coins | gap counted if NET of both taker fees > 0.2% (and < 20%)`,
      `open gaps right now: ${open.size} | closed gaps logged: ${[...stats.values()].reduce((a,s)=>a+s.n,0)} | see gaps.csv`,'',
      'coin       buy on   sell on   times  avg net gap  avg lasts  avg top-of-book $  $ per day if you catch each once with min($1000, book)'];
    for(const s of rows.slice(0,20)){const avg=s.sum/s.n,sz=Math.min(1000,s.size/s.n);L.push(`${s.c.padEnd(10)} ${s.eb.padEnd(8)} ${s.es.padEnd(8)} ${String(s.n).padStart(6)}   ${(avg*100).toFixed(2).padStart(7)}%   ${(s.dur/s.n).toFixed(0).padStart(6)}s   ${(s.size/s.n).toFixed(0).padStart(10)}   $${(s.n/hrs*24*avg*sz).toFixed(2)}`)}
    L.push('','WARNING: gaps can be fake (withdrawals frozen on one exchange, different token with same ticker, stale quotes). Top-of-book $ = how much you can trade at that price.');
    fs.writeFileSync(OUT,L.join('\n'))}}
(async()=>{await wdStatus();setInterval(wdStatus,36e5);while(true){const t=Date.now();await tick();await new Promise(r=>setTimeout(r,Math.max(1000,10000-(Date.now()-t))))}})();

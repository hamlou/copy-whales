// CEX <-> DEX ARBITRAGE LISTENER: Binance spot+perp prices PUSHED over websocket; when Binance moves away from the last Solana DEX price,
// immediately pull a REAL executable Jupiter quote (what Phantom would get). Logs gaps net of all costs, with depth ($500 and $2000).
const fs=require('fs'),path=require('path');const D=__dirname,OUT=path.join(D,'cexdex.txt'),LOG=path.join(D,'cexdex.csv');
const USDC='EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',JUP='https://lite-api.jup.ag',BN_FEE=0.001,PERP_FEE=0.0005,SOL_TX_USD=0.02,MIN_GAP=0.0015;
const sleep=ms=>new Promise(r=>setTimeout(r,ms)),g=async(u,o)=>{try{const r=await fetch(u,{...o,signal:AbortSignal.timeout(8000)});return r.ok?await r.json():null}catch(e){return null}};
const T={};// sym -> {mint,dec,bn:{b,a},perp:{b,a},last:{t,mid,buy,sell},stats}
let jupCalls=0,jupFail=0,start=Date.now();
const KNOWN={"SOL":"So11111111111111111111111111111111111111112","JUP":"JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN","BONK":"DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263","WIF":"EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm","JTO":"jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL","RAY":"4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R","TRUMP":"6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN","PENGU":"2zMMhcVQEXDtdE6vsFS7S7D5oUodfJHE8vd1gnBouauv","W":"85VBFQZC9TZkfaptBWjvUw7YbZjy52A6mjtPGjstQAmQ","POPCAT":"7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr","BOME":"ukHH6c7mMyiWCf1b9pnWe25TSpkDDt3H5pQZgZ74J82","PNUT":"2qEHjDLDLbuBgRYvsxhc5D6uDWAivNFZGan56P1tpump","GOAT":"CzLSujWBLFsSjncfkh59rUFqvafWcY5tzedWJSuypump","MOODENG":"ED5nyyWEzpPPiWimP8vYm7sD7TD3LAt3Q3gRTWHzPJBY","ORCA":"orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE","HNT":"hntyVP6YFm1Hg25TN9WGLqM12b8TQmcknKrdu1oxWux","PYTH":"HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3","RENDER":"rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof"};
async function discover(){const sp=await g('https://api.binance.com/api/v3/ticker/24hr'),fp=await g('https://fapi.binance.com/fapi/v1/ticker/24hr');
  const vol={};for(const x of sp||[])if(x.symbol.endsWith('USDT'))vol[x.symbol.slice(0,-4)]={spot:+x.quoteVolume};for(const x of fp||[])if(x.symbol.endsWith('USDT')){const b=x.symbol.slice(0,-4).replace(/^1000+/,'');(vol[b]??={}).perp=+x.quoteVolume;vol[b].perpSym=x.symbol}
  const cands=Object.entries(vol).filter(([b,v])=>!['USDC','FDUSD','TUSD','USDP','BTC','ETH','BNB','XRP','DOGE','TRX','ADA','LTC','BCH'].includes(b)).sort((a,b)=>((b[1].spot||0)+(b[1].perp||0))-((a[1].spot||0)+(a[1].perp||0))).slice(0,220);
  for(const [b,mint] of Object.entries(KNOWN)){const v=vol[b];if(!v)continue;const info=(await g(`${JUP}/tokens/v2/search?query=${mint}`))?.[0];await sleep(1100);T[b]={mint,dec:info?.decimals??(b=='SOL'?9:6),liq:info?.liquidity,spot:!!v.spot,perpSym:v.perpSym,mult:/^1000/.test(v.perpSym||'')?+v.perpSym.match(/^(1000+)/)[1]:1,bn:null,perp:null,last:null,s:{q:0,pos:0,gt3:0,max:-1,sum:0,depthOK:0}}}
  for(const [b,v] of cands){if(Object.keys(T).length>=45)break;if(T[b])continue;const r=await g(`${JUP}/tokens/v2/search?query=${b}`);await sleep(1100);if(!r?.length)continue;
    const m=r.filter(t=>(t.symbol||'').replace(/^\$/,'').toUpperCase()==b.toUpperCase()&&(t.isVerified||t.tags?.includes('verified'))).sort((x,y)=>(y.liquidity||0)-(x.liquidity||0))[0];
    if(!m||(m.liquidity!=null&&m.liquidity<200e3))continue;T[b]={mint:m.id,dec:m.decimals,liq:m.liquidity,spot:!!v.spot,perpSym:v.perpSym,mult:/^1000/.test(v.perpSym||'')?+v.perpSym.match(/^(1000+)/)[1]:1,bn:null,perp:null,last:null,s:{q:0,pos:0,gt3:0,max:-1,sum:0,depthOK:0}}}
  fs.writeFileSync(path.join(D,'cexdex_tokens.json'),JSON.stringify(Object.fromEntries(Object.entries(T).map(([k,v])=>[k,{mint:v.mint,liq:v.liq,spot:v.spot,perp:v.perpSym}])),null,1))}
function listen(){const spot=Object.keys(T).filter(k=>T[k].spot).map(k=>k.toLowerCase()+'usdt@bookTicker'),perp=Object.values(T).filter(v=>v.perpSym).map(v=>v.perpSym.toLowerCase()+'@bookTicker');
  const open=(url,kind)=>{const ws=new WebSocket(url);ws.onmessage=e=>{const d=JSON.parse(e.data).data;if(!d)return;
      const sym=kind=='spot'?d.s.slice(0,-4):Object.keys(T).find(k=>T[k].perpSym==d.s);const t=T[sym];if(!t)return;const m=kind=='perp'?t.mult:1;t[kind=='spot'?'bn':'perp']={b:+d.b/m,a:+d.a/m,t:Date.now()};
      const mid=(t.bn||t.perp);const md=(mid.b+mid.a)/2;if(t.last&&Math.abs(md/t.last.mid-1)>0.003)queue(sym,true)};ws.onclose=()=>setTimeout(()=>open(url,kind),2000);ws.onerror=()=>{}};
  if(spot.length)open('wss://stream.binance.com:9443/stream?streams='+spot.join('/'),'spot');if(perp.length)open('wss://fstream.binance.com/stream?streams='+perp.join('/'),'perp')}
const Q=[],inQ=new Set();function queue(s,urgent){if(inQ.has(s))return;inQ.add(s);urgent?Q.unshift(s):Q.push(s)}
async function quote(inMint,outMint,amt){jupCalls++;const r=await g(`${JUP}/swap/v1/quote?inputMint=${inMint}&outputMint=${outMint}&amount=${Math.floor(amt)}&slippageBps=50&restrictIntermediateTokens=true`);if(!r?.outAmount){jupFail++;return null}return +r.outAmount}
async function check(sym){const t=T[sym],ref=t.bn||t.perp;if(!ref||t.bad)return;const mid=(ref.b+ref.a)/2;
  const run=async usd=>{const tokOut=await quote(USDC,t.mint,usd*1e6);await sleep(1100);const tokIn=Math.floor(usd/mid*10**t.dec);const usdOut=await quote(t.mint,USDC,tokIn);await sleep(1100);
    if(!tokOut||!usdOut)return null;const dexBuy=usd/(tokOut/10**t.dec),dexSell=(usdOut/1e6)/(tokIn/10**t.dec);const o=[];if(Math.abs(dexBuy/mid-1)>0.1){t.bad=true;return null}
    if(t.bn){o.push({dir:'buy DEX -> sell Binance spot',net:t.bn.b/dexBuy-1-BN_FEE-SOL_TX_USD/usd});o.push({dir:'buy Binance spot -> sell DEX',net:dexSell/t.bn.a-1-BN_FEE-SOL_TX_USD/usd})}
    if(t.perp){o.push({dir:'buy DEX + short Binance perp',net:t.perp.b/dexBuy-1-PERP_FEE-SOL_TX_USD/usd});o.push({dir:'sell DEX + long Binance perp',net:dexSell/t.perp.a-1-PERP_FEE-SOL_TX_USD/usd})}
    return{dexBuy,dexSell,o}};
  const r=await run(500);if(!r)return;t.last={t:Date.now(),mid,buy:r.dexBuy,sell:r.dexSell};const best=r.o.sort((a,b)=>b.net-a.net)[0],s=t.s;s.q++;s.sum+=best.net;s.max=Math.max(s.max,best.net);if(best.net>0)s.pos++;
  if(best.net>MIN_GAP){let deep=null;if(best.net>0.003){const r2=await run(2000);deep=r2?r2.o.find(x=>x.dir==best.dir)?.net:null;if(deep>0.0015)s.depthOK++}if(best.net>0.003)s.gt3++;
    fs.appendFileSync(LOG,[new Date().toISOString(),sym,best.dir,(best.net*100).toFixed(3),deep==null?'':(deep*100).toFixed(3),((Date.now()-ref.t)/1e3).toFixed(1)].join(',')+'\n')}}
function report(){const hrs=(Date.now()-start)/36e5,rows=Object.entries(T).filter(([,t])=>t.s.q).sort((a,b)=>b[1].s.gt3-a[1].s.gt3||b[1].s.max-a[1].s.max);
  const L=[`CEX<->DEX ARBITRAGE LISTENER | ${hrs.toFixed(2)}h | ${Object.keys(T).length} Solana tokens also on Binance | Binance prices pushed live, Jupiter quote pulled on every >0.3% move (and refresh) | jupiter calls ${jupCalls} failed ${jupFail}`,
    `net gap = after Binance fee ${BN_FEE*100}% (perp ${PERP_FEE*100}%), Jupiter route fees + price impact (inside the quote), Solana tx ~$${SOL_TX_USD} | size $500, depth re-checked at $2000 when gap >0.3%`,'',
    'token     quotes  gap>0 %   avg best net   max net   times >0.3%   still >0.15% at $2000'];
  for(const [k,t] of rows)L.push(`${k.padEnd(9)} ${String(t.s.q).padStart(6)}   ${(t.s.pos/t.s.q*100).toFixed(0).padStart(4)}%     ${(t.s.sum/t.s.q*100).toFixed(2).padStart(7)}%  ${(t.s.max*100).toFixed(2).padStart(7)}%   ${String(t.s.gt3).padStart(8)}       ${t.s.depthOK}`);
  L.push('','Real trading needs money on BOTH sides (USDC in Phantom + USDT on Binance) and rebalancing; gaps >0.3% that survive at $2000 are the only interesting ones. Pro market makers compete here.');
  fs.writeFileSync(OUT,L.join('\n'))}
(async()=>{if(!fs.existsSync(LOG))fs.writeFileSync(LOG,'time,token,direction,netGap%_500,netGap%_2000,binanceQuoteAgeSec\n');await discover();listen();setInterval(report,6e4);
  setInterval(()=>{for(const s of Object.keys(T))if(!T[s].last||Date.now()-T[s].last.t>9e4)queue(s,false)},5e3);
  while(true){const s=Q.shift();if(s){inQ.delete(s);try{await check(s)}catch(e){}}else await sleep(300)}})();

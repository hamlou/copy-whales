// CROSS-EXCHANGE FUNDING GAP backtest (delta-neutral): short the perp where funding is HIGH, long the same coin's perp where it is LOW.
// Real funding history (1 year) from Binance, Bybit, Hyperliquid. Costs: 4 taker legs per open+close + slippage. No direction bet.
const fs=require('fs'),path=require('path');const DD=path.join(__dirname,'data');fs.mkdirSync(DD,{recursive:true});
const sleep=ms=>new Promise(r=>setTimeout(r,ms)),DAY=864e5,START=Date.now()-365*DAY;
async function J(u,opt,cache){const f=cache&&path.join(DD,cache);if(f&&fs.existsSync(f))return JSON.parse(fs.readFileSync(f));for(let a=0;a<5;a++){try{const r=await fetch(u,opt);if(r.ok){const j=await r.json();if(f)fs.writeFileSync(f,JSON.stringify(j));await sleep(250);return j}if(r.status==429)await sleep(15000)}catch(e){}await sleep(2000)}return null}
const TAKER={bn:0.0005,by:0.00055,hl:0.00045},SLIP=0.0005;
(async()=>{
  const bi=await J('https://fapi.binance.com/fapi/v1/exchangeInfo'),bt=await J('https://fapi.binance.com/fapi/v1/ticker/24hr');
  const by=await J('https://api.bybit.com/v5/market/instruments-info?category=linear&limit=1000'),hl=await J('https://api.hyperliquid.xyz/info',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({type:'meta'})});
  const bnSet=new Set(bi.symbols.filter(s=>s.contractType=='PERPETUAL'&&s.quoteAsset=='USDT'&&s.status=='TRADING').map(s=>s.baseAsset)),bySet=new Set(by.result.list.filter(s=>s.quoteCoin=='USDT'&&s.status=='Trading').map(s=>s.baseCoin)),hlSet=new Set(hl.universe.filter(u=>!u.isDelisted).map(u=>u.name));
  const vol=Object.fromEntries(bt.map(t=>[t.symbol.replace(/USDT$/,''),+t.quoteVolume]));
  const coins=[...bnSet].filter(c=>bySet.has(c)&&hlSet.has(c)).sort((a,b)=>(vol[b]||0)-(vol[a]||0)).slice(0,80);console.error('common coins',coins.length);
  const F={};// coin -> ex -> Map(dayKey -> sum funding that day)
  for(const c of coins){F[c]={bn:new Map(),by:new Map(),hl:new Map()};const add=(ex,t,r)=>{const d=Math.floor(t/DAY);F[c][ex].set(d,(F[c][ex].get(d)||0)+r)};
    let st=START;for(let p=0;p<4;p++){const r=await J(`https://fapi.binance.com/fapi/v1/fundingRate?symbol=${c}USDT&startTime=${st}&limit=1000`,null,`bn_${c}_${p}.json`);if(!r?.length)break;r.forEach(x=>add('bn',x.fundingTime,+x.fundingRate));if(r.length<1000)break;st=r.at(-1).fundingTime+1}
    let en=Date.now();for(let p=0;p<12;p++){const r=await J(`https://api.bybit.com/v5/market/funding/history?category=linear&symbol=${c}USDT&endTime=${en}&limit=200`,null,`by_${c}_${p}.json`);const L=r?.result?.list||[];if(!L.length)break;L.forEach(x=>add('by',+x.fundingRateTimestamp,+x.fundingRate));const mn=Math.min(...L.map(x=>+x.fundingRateTimestamp));if(mn<START||L.length<200)break;en=mn-1}
    st=START;for(let p=0;p<20;p++){const r=await J('https://api.hyperliquid.xyz/info',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({type:'fundingHistory',coin:c,startTime:st})},`hl_${c}_${p}.json`);if(!r?.length)break;r.forEach(x=>add('hl',x.time,+x.fundingRate));if(r.length<500)break;st=r.at(-1).time+1}}
  const PAIRS=[['bn','by'],['bn','hl'],['by','hl']],d0=Math.floor(START/DAY)+3,d1=Math.floor(Date.now()/DAY)-1;
  // strategy: each day rank (coin, exchange-pair) by trailing LOOK-day funding spread; hold top K while spread stays above EXIT; real next-day funding diff is earned.
  function sim({K=5,LOOK=3,ENTER=0.0005,EXIT=0.0001,CAP=1}){let eq=1,pk=1,dd=0,switches=0;const held=new Map(),daily=[],yr={};
    for(let d=d0;d<=d1;d++){const cand=[];for(const c of coins)for(const [a,b] of PAIRS){let s=0,ok=true;for(let k=1;k<=LOOK;k++){const fa=F[c][a].get(d-k),fb=F[c][b].get(d-k);if(fa==null||fb==null){ok=false;break}s+=fa-fb}
        if(!ok)continue;s/=LOOK;cand.push({id:c+'|'+a+'|'+b,c,a,b,s,abs:Math.abs(s)})}
      cand.sort((x,y)=>y.abs-x.abs);const byId=new Map(cand.map(x=>[x.id,x]));
      for(const [id,h] of held){const x=byId.get(id);if(!x||x.abs<EXIT||Math.sign(x.s)!=h.sign){held.delete(id);eq-=eq/K*CAP*(TAKER[h.a]+TAKER[h.b]+2*SLIP);switches++}}
      for(const x of cand){if(held.size>=K)break;if(held.has(x.id)||x.abs<ENTER)continue;held.set(x.id,{...x,sign:Math.sign(x.s)});eq-=eq/K*CAP*(TAKER[x.a]+TAKER[x.b]+2*SLIP);switches++}
      let pnl=0;for(const h of held.values()){const fa=F[h.c][h.a].get(d)||0,fb=F[h.c][h.b].get(d)||0;pnl+=(eq/K*CAP)*h.sign*(fa-fb)}// short high-funding leg receives funding
      eq+=pnl;pk=Math.max(pk,eq);dd=Math.max(dd,1-eq/pk);daily.push(pnl);const y=new Date(d*DAY).toISOString().slice(0,7);yr[y]=(yr[y]||0)+pnl}
    const days=d1-d0+1,m=daily.reduce((a,b)=>a+b,0)/days,sd=Math.sqrt(daily.reduce((a,b)=>a+(b-m)**2,0)/days);
    return{apy:(eq**(365/days)-1)*100,usd:1000*eq,mdd:dd*100,switches,sharpe:sd?m/sd*Math.sqrt(365):0,months:yr}}
  const L=[`CROSS-EXCHANGE FUNDING GAP — ${coins.length} coins on Binance+Bybit+Hyperliquid perps, last 365 days, delta-neutral (long low-funding perp, short high-funding perp)`,
    `costs: taker bn ${TAKER.bn*100}% by ${TAKER.by*100}% hl ${TAKER.hl*100}% + slip ${SLIP*100}% per leg, on open and close | CAP=notional per $ capital (1 = e.g. 2x on each side with half the money each side)`,'',
    'variant                                    APY     $1000->   max drawdown  switches  sharpe'];
  const V={'base top5 look3d enter0.05%/d':{},'top3':{K:3},'top10':{K:10},'look 7d':{LOOK:7},'look 1d':{LOOK:1},'enter 0.1%/d':{ENTER:0.001},'enter 0.02%/d':{ENTER:0.0002},'CAP 2 (more leverage)':{CAP:2}};
  let base;for(const [n,cfg] of Object.entries(V)){const r=sim(cfg);if(!base)base=r;L.push(`${n.padEnd(42)} ${r.apy.toFixed(1).padStart(6)}%  $${r.usd.toFixed(0).padStart(6)}  ${r.mdd.toFixed(2).padStart(8)}%   ${String(r.switches).padStart(6)}  ${r.sharpe.toFixed(2)}`)}
  L.push('','monthly funding income of base variant (% of capital):',Object.entries(base.months).map(([k,v])=>`${k}:${(v*100).toFixed(2)}`).join('  '));
  L.push('','RISKS not in the numbers: price gap between exchanges when opening/closing, one leg liquidated in a big move (keep leverage low), exchange risk, funding flips. Needs accounts on 2 exchanges.');
  fs.writeFileSync(path.join(__dirname,'fundgap.txt'),L.join('\n'));console.log(L.join('\n'))})();

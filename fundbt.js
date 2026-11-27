// Funding-rate carry backtest: long spot + short perp (delta neutral) on Binance, rotate into highest funding. Real historical funding.
const fs=require('fs'),path=require('path'),F='https://fapi.binance.com',D=path.join(__dirname,'data','fund');fs.mkdirSync(D,{recursive:true});
const sleep=ms=>new Promise(r=>setTimeout(r,ms)),DAY=864e5,START=Date.now()-365*DAY;
async function j(u){for(let a=0;a<6;a++){try{const r=await fetch(u);if(r.ok)return await r.json();if(r.status==429||r.status==418)await sleep(60e3)}catch(e){}await sleep(3000)}return null}
async function fetchAll(){const fx=await j(F+'/fapi/v1/exchangeInfo'),sp=await j('https://api.binance.com/api/v3/exchangeInfo');
  const spot=new Set(sp.symbols.filter(s=>s.status=='TRADING'&&s.quoteAsset=='USDT').map(s=>s.symbol));
  const syms=fx.symbols.filter(s=>s.contractType=='PERPETUAL'&&s.quoteAsset=='USDT'&&spot.has(s.symbol)).map(s=>s.symbol);console.error('perps with spot',syms.length);
  for(const s of syms){const f=path.join(D,s+'.json');if(fs.existsSync(f))continue;let out=[],st=START;
    while(true){const r=await j(`${F}/fapi/v1/fundingRate?symbol=${s}&startTime=${st}&limit=1000`);if(!r||!r.length)break;out.push(...r.map(x=>[x.fundingTime,+x.fundingRate,+x.markPrice||0]));if(r.length<1000)break;st=r.at(-1).fundingTime+1;await sleep(700)}
    fs.writeFileSync(f,JSON.stringify(out));await sleep(700)}
  return syms}
function sim(syms,{K=5,LOOK=3,MINAPY=0.15,SWITCH=0.10,COST=0.0045,CAPEFF=0.75,LEV=1}={}){
  // COST = full round trip (spot buy+sell 0.1% each, perp open+close 0.05% each, + slippage both legs). CAPEFF: perp margin needs capital (3x -> 75% of capital in hedged notional)
  const R={};for(const s of syms){const a=JSON.parse(fs.readFileSync(path.join(D,s+'.json')));if(a.length)R[s]=a}
  const ev=[];for(const s in R)for(const [t,r] of R[s])ev.push([t,s,r]);ev.sort((a,b)=>a[0]-b[0]);
  const hist={},held={};let eq=1,pk=1,dd=0,trades=0,paid=0,earned=0;const monthly={},daily=[];let lastRebal=0;
  const apy=s=>{const h=hist[s];if(!h||h.length<3)return -1;const cut=h.at(-1)[0]-LOOK*DAY,w=h.filter(x=>x[0]>cut);if(w.length<2)return -1;const iv=(w.at(-1)[0]-w[0][0])/(w.length-1)||8*36e5;return w.reduce((a,x)=>a+x[1],0)/w.length*(365*DAY/iv)};
  for(const [t,s,r] of ev){(hist[s]??=[]).push([t,r]);
    if(held[s]!=null){const inc=r*held[s];eq+=inc;r>0?earned+=inc:paid-=inc;const m=new Date(t).toISOString().slice(0,7);monthly[m]=(monthly[m]??0)+inc}
    if(t-lastRebal>=8*36e5){lastRebal=t;
      const ranked=Object.keys(hist).map(x=>[x,apy(x)]).filter(x=>x[1]>=MINAPY).sort((a,b)=>b[1]-a[1]);
      const want=ranked.slice(0,K).map(x=>x[0]);
      for(const h of Object.keys(held)){const a=apy(h),best=ranked.find(x=>!held[x[0]]);if(a<MINAPY*0.5||(best&&best[1]>a+SWITCH&&!want.includes(h))){eq-=held[h]*COST/2;delete held[h];trades++}}
      for(const w of want){if(Object.keys(held).length>=K)break;if(held[w]!=null)continue;const notional=eq/K*CAPEFF*LEV;held[w]=notional;eq-=notional*COST/2;trades++}
      for(const h in held)held[h]=eq/K*CAPEFF*LEV;
      pk=Math.max(pk,eq);dd=Math.max(dd,1-eq/pk);daily.push(eq)}}
  const days=(ev.at(-1)[0]-ev[0][0])/DAY;
  return{days:Math.round(days),ret:+((eq-1)*100).toFixed(1),apy:+((eq**(365/days)-1)*100).toFixed(1),mdd:+(dd*100).toFixed(2),entriesExits:trades,earnedPct:+(earned*100).toFixed(1),paidPct:+(paid*100).toFixed(1),
    monthly:Object.fromEntries(Object.entries(monthly).map(([k,v])=>[k,+(v*100).toFixed(2)])),
    '1000usd':Math.round(1000*eq)}}
(async()=>{const syms=process.argv[2]=='sim'?fs.readdirSync(D).map(f=>f.replace('.json','')):await fetchAll();const out={};
  for(const [name,cfg] of Object.entries({base_top5:{},top3:{K:3},top10:{K:10},strict_30apy:{MINAPY:0.3},loose_5apy:{MINAPY:0.05},look7d:{LOOK:7},look1d:{LOOK:1},high_cost:{COST:0.008}}))
    {out[name]=sim(syms,cfg);console.error(name,JSON.stringify({...out[name],monthly:undefined}))}
  fs.writeFileSync(path.join(__dirname,'fundbt.json'),JSON.stringify(out,null,1));console.log('done')})();

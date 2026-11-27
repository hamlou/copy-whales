const fs=require('fs'),F=__dirname+'/postgrad.js';let s=fs.readFileSync(F,'utf8');
const R=(a,b)=>{if(!s.includes(a))throw new Error('anchor missing: '+a.slice(0,60));s=s.replace(a,b)};
R("for(const dir of ['rec','rec_contaminated'])","for(const dir of ['rec'])");
R("if(!t.checked){t.checked=true;t.dex=p.dexId}","if(!t.checked){t.checked=true;t.dex=p.dexId;t.valid=p.dexId=='pumpswap'&&(p.liquidity?.usd||0)>=5000;if(!t.valid)log(`not a real graduation (dex ${p.dexId}, liq $${Math.round(p.liquidity?.usd||0)}): ${t.mint58}`)}");
R("for(const t of TK.values()){const S=t.series;if(!S.length)continue;","for(const t of TK.values()){const S=t.series;if(!S.length||!t.valid)continue;");
R("tracked ${tracked.length} graduated coins","tracked ${tracked.length} graduated coins (${tracked.filter(t=>t.valid).length} verified real PumpSwap pools)");
fs.writeFileSync(F,s);console.log('patched');

// Live paper bot for research winners. Same code as backtest (research.js), gate learned from all past closed trades.
const fs=require('fs'),path=require('path'),R=require('./research.js');
const BOOKS=[
  {name:'majors_donch4h_regime',syms:['BTC','ETH','SOL','BNB','XRP','DOGE'],strat:'donch4h_L',gate:'regime'},
  {name:'majors_ema4h_LS_regime',syms:['BTC','ETH','SOL','BNB','XRP','DOGE'],strat:'ema4h_LS',gate:'regime'},
  {name:'majors_break1h_regime_time_LOWFEE',syms:['BTC','ETH','SOL','BNB','XRP','DOGE'],strat:'break1h_L',gate:'regime_time',cost:0.0004},
  {name:'memes_ema4h_LS_regime_time',syms:['DOGE','SHIB','PEPE','FLOKI','BONK','WIF','BOME','PENGU','TRUMP','NEIRO','PNUT'],strat:'ema4h_LS',gate:'regime_time'},
];
const F=path.join(__dirname,'champion_state.json'),START=100,sleep=ms=>new Promise(r=>setTimeout(r,ms)),iso=t=>new Date(t).toISOString().slice(0,16).replace('T',' ');
let S=fs.existsSync(F)?JSON.parse(fs.readFileSync(F)):{start:Date.now(),books:{}};
async function tick(){const L=[`CHAMPION PAPER | start ${iso(S.start)} | now ${iso(Date.now())} UTC | $${START} per book, 1/N per coin, 0.15%/side`];
  for(const bk of BOOKS){const st=S.books[bk.name]??={closed:[],pos:{},eq:START};const B={},ctx={},T=[];const open={};
    for(const s of bk.syms){B[s]=await R.load(s);ctx[s]=R.context(B[s]);const t=R.STRATS[bk.strat](s,B[s]);T.push(...t);open[s]=t.open}
    const stats={};for(const x of T)for(const k of R.GATES[bk.gate](ctx[x.sym][x.iE])){(stats[k]??={n:0,s:0});stats[k].n++;stats[k].s+=x.ret+2*(R.COST-(bk.cost??R.COST))}
    const ok=c=>R.GATES[bk.gate](c).every(k=>stats[k]&&stats[k].n>=30&&stats[k].s/stats[k].n>0);
    for(const s of bk.syms){const b=B[s],px=b.at(-1).c,o=open[s],p=st.pos[s];
      if(p&&(!o||b[o.iE].t!==p.sigT||o.side!==p.side)){const r=p.side*(px/p.px-1)-2*(bk.cost??R.COST);st.eq*=1+r/bk.syms.length;st.closed.push({s,side:p.side,r,tE:p.t,tX:Date.now(),sigT:p.sigT});delete st.pos[s]}
      if(o&&!st.pos[s]&&b[o.iE].t>=S.start-4*36e5&&!st.closed.some(x=>x.s==s&&x.sigT==b[o.iE].t)){
        const allow=ok(ctx[s][o.iE]);if(allow)st.pos[s]={side:o.side,px,t:Date.now(),sigT:b[o.iE].t,ctx:ctx[s][o.iE]};else (st.skipped??=[]).push({s,t:b[o.iE].t,ctx:ctx[s][o.iE]})}
      if(st.pos[s])st.pos[s].last=px}
    st.skipped=(st.skipped||[]).filter((x,i,a)=>a.findIndex(y=>y.s==x.s&&y.t==x.t)==i).slice(-50);
    const unreal=Object.values(st.pos).reduce((a,p)=>a+p.side*(p.last/p.px-1)/bk.syms.length,0),w=st.closed.filter(x=>x.r>0).length;
    L.push('',`${bk.name}: $${(st.eq*(1+unreal)).toFixed(2)} (${((st.eq*(1+unreal)/START-1)*100).toFixed(2)}%) closed ${st.closed.length} win ${st.closed.length?Math.round(w/st.closed.length*100):0}% | gate blocked ${st.skipped.length}`,
      '  open: '+(Object.entries(st.pos).map(([s,p])=>`${p.side>0?'L':'S'}:${s} ${(p.side*(p.last/p.px-1)*100).toFixed(1)}%`).join('  ')||'none'),
      '  regime now: '+bk.syms.map(s=>s+'='+ctx[s].at(-1).reg).join(' '))}
  fs.writeFileSync(F,JSON.stringify(S));fs.writeFileSync(path.join(__dirname,'champion_summary.txt'),L.join('\n'))}
(async()=>{while(true){try{await tick()}catch(e){fs.appendFileSync(path.join(__dirname,'champion_err.log'),iso(Date.now())+' '+e.stack+'\n')}
  const n=Date.now();await sleep(Math.ceil(n/36e5)*36e5+90e3-n)}})();

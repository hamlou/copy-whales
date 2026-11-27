// Per-coin curve consistency filter. A real trade must move vSol by ~its own SOL amount from the previous REAL state.
// Series 0 starts at the coin's first event (creation / dev buy). Events that fit another series are fake (other programs, other curves).
// If series 0 gets no matches for 60 s while another series keeps matching (we probably missed events), we resync to it.
module.exports=function makeFilter(){const S=new Map();
  return function accept(e,ts){const exp=(e.buy?e.sol:-e.sol)*1e9;let s=S.get(e.mint);
    if(!s){S.set(e.mint,{v:[e.vSol],c:[1],last0:ts});return true}
    const fits=v=>Math.abs(e.vSol-(v+exp))<=0.02*Math.abs(exp)+0.02e9;
    if(fits(s.v[0])){s.v[0]=e.vSol;s.c[0]++;s.last0=ts;return true}
    for(let i=1;i<s.v.length;i++)if(fits(s.v[i])){s.v[i]=e.vSol;s.c[i]++;
      if(ts-s.last0>6e4&&s.c[i]>=5){s.v=[s.v[i]];s.c=[1];s.last0=ts;return true}return false}
    if(s.v.length<4){s.v.push(e.vSol);s.c.push(1)}else{s.v[3]=e.vSol;s.c[3]=1}return false};}

// Cart pricing check (no stacking): 3,000 random carts with
// sale prices, BOGO, bundles, the "buy N, save X%" rule and discount codes.
// For each cart a brute force finds the cheapest total where every item gets
// at most ONE discount, and confirms that
//  - priceCart is never cheaper than that (nothing stacks),
//  - it matches it (the customer gets the best deal) in nearly every cart,
//  - savings never exceed the cart or go negative.
// Run: node tests/unit/bundle-pricing.cjs
const path = require("path"), fs = require("fs"), os = require("os");
const repo = path.resolve(__dirname, "../..");
const ts = require(path.join(repo, "node_modules/typescript"));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bp-"));
for (const f of ["pricing", "bundles"]) {
  const src = fs.readFileSync(path.join(repo, "lib", `${f}.ts`), "utf8");
  fs.writeFileSync(path.join(dir, `${f}.js`), ts.transpileModule(src, { compilerOptions: { module: 1, target: 7 } }).outputText.replace('"./pricing"', '"./pricing.js"'));
}
const { priceCart } = require(path.join(dir, "bundles.js"));
const P = ["a","b","c","d","e"].map((id,i)=>({id, price:`$${10+i*7}`, ...(i==2?{salePrice:"$15"}:{}), ...(i==3?{promo:{type:"bogo",percent:50}}:{}), ...(i==4?{promo:{type:"percent",percent:20}}:{})}));
const reg = (id) => parseFloat(P.find((p) => p.id === id).price.slice(1));
const sale = (id) => { const p = P.find((x) => x.id === id); if (p.salePrice) return parseFloat(p.salePrice.slice(1)); if (p.promo && p.promo.type === "percent") return reg(id) * (1 - p.promo.percent / 100); return reg(id); };
const r2 = (n) => Math.round(n * 100) / 100;
// Cheapest a line of q units can be on its own: sale price, or BOGO on the regular price.
const ownCost = (id, q) => { const p = P.find((x) => x.id === id); let c = sale(id) * q; if (p.promo && p.promo.type === "bogo" && q >= 2) c = Math.min(c, reg(id) * q - Math.min(100, r2(Math.floor(q / 2) * reg(id) * p.promo.percent / 100))); return c; };
let rnd=1; const R=()=>{rnd=(rnd*1103515245+12345)%2147483648; return rnd/2147483648;};
let bad=0, n=0, exact=0;
for (let t=0;t<3000;t++){
  const bundles=[]; const nb=Math.floor(R()*4);
  for(let k=0;k<nb;k++){ const ids=P.filter(()=>R()<0.5).map(p=>({productId:p.id,qty:1+Math.floor(R()*2)})); if(ids.length<2) continue;
    bundles.push({id:"b"+k,name:"B"+k,items:ids,type:R()<0.5?"percent":"price",value:R()<0.5?Math.ceil(R()*50):Math.ceil(R()*60),active:true,createdAt:k,updatedAt:k}); }
  const lines=P.filter(()=>R()<0.8).map(p=>({product:p,quantity:1+Math.floor(R()*4)}));
  if (!lines.length) continue;
  const rule={enabled:R()<0.5,minItems:3,percent:10};
  const cr=R(); const code = cr<0.35 ? null : cr<0.7 ? {type:"percentage",value:[10,15,25,40][Math.floor(R()*4)],cap:R()<0.3?30:100} : {type:"fixed",value:[5,20,60][Math.floor(R()*3)]};
  const r=priceCart(lines,bundles,rule,undefined,code); n++;
  const sub=lines.reduce((s,l)=>s+sale(l.product.id)*l.quantity,0);
  const total=r2(r.subtotal-r.discount-r.codeSavings);
  // Brute force: every bundle plan, then the code or the rule (or neither) on every subset of the remaining lines.
  let best=Infinity;
  const have={}; lines.forEach(l=>have[l.product.id]=(have[l.product.id]||0)+l.quantity);
  const setCost=(b)=>b.items.reduce((s,i)=>s+reg(i.productId)*i.qty,0);
  const setOff=(b)=>b.type==="percent"?r2(setCost(b)*b.value/100):Math.max(0,r2(setCost(b)-b.value));
  const finish=(left,bundleCost)=>{
    const ids=Object.keys(left).filter(id=>left[id]>0);
    const cnt=ids.reduce((s,id)=>s+left[id],0);
    const offers=[null];
    if (rule.enabled && cnt>=rule.minItems) offers.push({pct:10,cap:100});
    if (code) offers.push(code.type==="percentage"?{pct:code.value,cap:code.cap}:{fixed:code.value});
    for (const o of offers) for (let m=0;m<(1<<ids.length);m++){
      if(!o && m) break;
      let c=bundleCost, cap=0, inS=0;
      ids.forEach((id,j)=>{ if(m&(1<<j)){ c+=reg(id)*left[id]; cap+=o.fixed!==undefined?reg(id)*left[id]:r2(reg(id)*left[id]*o.pct/100); inS+=reg(id)*left[id]; } else c+=ownCost(id,left[id]); });
      if (o) c-=Math.min(cap, o.fixed!==undefined?o.fixed:o.cap);
      best=Math.min(best,r2(c));
    }
  };
  const rec=(k,left,cost)=>{ if(k===bundles.length){finish(left,cost);return;} const b=bundles[k]; const m=Math.min(...b.items.map(i=>Math.floor((left[i.productId]||0)/i.qty)));
    for(let s=0;s<=m;s++){const L={...left}; b.items.forEach(i=>L[i.productId]-=i.qty*s);
      // A percent bundle saves at most $100 per order; a set-price bundle isn't capped.
      rec(k+1,L,cost+setCost(b)*s-(b.type==="percent"?Math.min(100,setOff(b)*s):setOff(b)*s)); } };
  rec(0,have,0);
  const off=r.discount+r.codeSavings;
  if (total < best-0.011 || off>sub+1e-9 || off<-1e-9 || r.codeSavings<0) { bad++; if(bad<6) console.log("STACKED/BAD",total,best,JSON.stringify(code),JSON.stringify(bundles),JSON.stringify(lines.map(l=>[l.product.id,l.quantity]))); }
  else if (Math.abs(total-best)<=0.011) exact++;
  if (r.codeSavings>0 && r.ruleSavings>0) { bad++; console.log("CODE AND RULE BOTH", JSON.stringify(r)); }
}
// The bundle choice and a capped offer use a quick plan, not a full search, so a
// rare cart can miss the very best split by a little. Nearly all must be exact.
const share = exact / n;
if (share < 0.99) { bad++; console.log(`only ${(share*100).toFixed(1)}% of carts got the very best total`); }
console.log(`${n - bad}/${n} passed (${(share*100).toFixed(1)}% exactly best)`); process.exit(bad ? 1 : 0);

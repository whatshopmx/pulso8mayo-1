const fs=require("fs"),path=require("path");
const roots=["app/dashboard/labor","components/labor"];
const re=/[a-z-]*:?(?:bg|text|border|ring|divide|from|to|via|fill|stroke|outline|shadow|decoration|placeholder)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/g;
let files=[];
function walk(d){for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);if(e.isDirectory())walk(p);else if(/\.(tsx|ts)$/.test(e.name))files.push(p);}}
roots.forEach(walk);
let total=0;const rows=[];
for(const f of files){const s=fs.readFileSync(f,"utf8");const m=s.match(re)||[];if(m.length){total+=m.length;rows.push([f,m.length]);}}
rows.sort((a,b)=>b[1]-a[1]);
console.log("TOTAL:",total,"FILES:",rows.length,"SCANNED:",files.length);
for(const [f,n] of rows)console.log(String(n).padStart(4),f);

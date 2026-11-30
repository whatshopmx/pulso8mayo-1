const fs = require("fs");
const path = require("path");

const roots = ["app/dashboard/labor", "components/labor"];
const files = [];
function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(tsx|ts)$/.test(e.name)) files.push(p);
  }
}
roots.forEach(walk);

const checks = {
  rawPalette:
    /(?:^|[\s"'`:])(?:bg|text|border|ring|divide|from|to|via|fill|stroke|decoration|placeholder|shadow)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}(?:\/\d+)?/g,
  yellow600: /(?:bg|text|border)-yellow-600/g,
  statusBadge: /statusBadgeClasses/g,
  hoverOnly: /opacity-0\s+group-hover|group-hover[^\s"']*:opacity-100/g,
  ariaPressed: /aria-(?:pressed|current|selected)/g,
  useBranch: /useBranch\s*\(/g,
  branchScopeControl: /BranchScopeControl/g,
  iconOnlyNoLabel: /size="icon"/g,
  smallTargets: /\b(?:h-6 w-6|h-7 w-7|h-8 w-8|size-6|size-7|size-8|h-7|h-8)\b/g,
  shadow: /\bshadow-(?:sm|md|lg|xl)\b/g,
  gradients: /\b(?:bg-gradient|from-\w+-\d|to-\w+-\d|via-\w+-\d)\b/g,
  emptyString: /return null/g,
  tableRows: /<TableRow/g,
};

const report = {};
for (const key of Object.keys(checks)) report[key] = [];
for (const f of files) {
  const src = fs.readFileSync(f, "utf8");
  for (const [key, re] of Object.entries(checks)) {
    const m = src.match(re);
    if (m) report[key].push([f, m.length]);
  }
}

for (const [key, rows] of Object.entries(report)) {
  const total = rows.reduce((a, b) => a + b[1], 0);
  console.log(`\n### ${key}: ${total} en ${rows.length} archivos`);
  rows.sort((a, b) => b[1] - a[1]);
  for (const [f, n] of rows.slice(0, 15)) console.log(String(n).padStart(4), f);
}

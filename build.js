// Bundles index.html + engine.js + app.js into one self-contained file: tells.html (and stamps the build date).
// Run: node build.js     (no Node? run build.ps1 in PowerShell: it does exactly the same)
const fs = require('fs');
const date = new Date().toISOString().slice(0, 10);
let html = fs.readFileSync('index.html', 'utf8');
for (const f of ['engine.js', 'app.js']) {
  let code = fs.readFileSync(f, 'utf8');
  if (f === 'app.js') code = code.replace("'__BUILD_DATE__'", `'${date}'`);
  html = html.replace(`<script src="${f}"></script>`, () => `<script>\n${code}\n</script>`);
}
fs.writeFileSync('tells.html', html);
console.log('wrote tells.html (' + html.length + ' bytes, built ' + date + ')');

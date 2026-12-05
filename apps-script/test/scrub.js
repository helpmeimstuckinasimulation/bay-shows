// Run by capture.sh on freshly saved pages, before they are committed. The repo is
// public and GitHub push protection rejects third-party tokens embedded in pages
// (DICE pages carry a Mapbox token), so:
//   - DICE pages are cut down to the __NEXT_DATA__ script, the only part
//     parseDiceVenueHtml reads (also shrinks ~400 KB pages a lot);
//   - token-shaped strings (Mapbox pk./sk., JWTs, Google API keys) are redacted.
'use strict';
const fs = require('fs');
for (const file of process.argv.slice(2)) {
  let html = fs.readFileSync(file, 'utf8');
  if (/(^|\/)dice-[^/]*\.html$/.test(file)) {
    const m = html.match(/<script\s+id="__NEXT_DATA__"[^>]*>[\s\S]*?<\/script>/);
    if (m) html = '<!doctype html><html><body>\n' + m[0] + '\n</body></html>\n';
  }
  html = html
    .replace(/\b(pk|sk|tk)\.eyJ[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+/g, '$1.REDACTED')
    .replace(/\beyJ[A-Za-z0-9_\-]{10,}\.eyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]+/g, 'JWT.REDACTED')
    .replace(/\bAIza[0-9A-Za-z_\-]{35}\b/g, 'AIza.REDACTED');
  fs.writeFileSync(file, html);
}

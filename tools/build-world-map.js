// one-off: writes assets/world-map.json for the Admin Activity map
const topo = require('world-atlas/countries-110m.json');
const { feature } = require('topojson-client');
const d3 = require('d3-geo');
const iso = require('i18n-iso-countries');
const { countries } = require('countries-list');
const fs = require('fs');
const fc = feature(topo, topo.objects.countries);
fc.features = fc.features.filter(f => f.properties.name !== 'Antarctica');
const W = 960, H = 470;
const proj = d3.geoNaturalEarth1().fitSize([W, H], fc);
const path = d3.geoPath(proj).digits(1);
const paths = {}; let miss = [];
for (const f of fc.features) {
  let code = iso.numericToAlpha2(f.id);
  if (!code) { code = { 'Kosovo': 'XK', 'N. Cyprus': 'CY', 'Somaliland': 'SO' }[f.properties.name]; }
  if (!code) { miss.push(f.properties.name); continue; }
  paths[code] = (paths[code] || '') + path(f);
}
const names = {}, dial = {};
for (const [c, v] of Object.entries(countries)) {
  names[c] = v.name;
  for (const p of v.phone) { const k = String(p); if (!dial[k] || c === 'US' || c === 'GB' || c === 'RU') dial[k] = c; }
}
names.TW = 'Taiwan'; names.KR = 'South Korea'; names.HK = 'Hong Kong';
// places too small for the 110m outline get a dot
const small = { HK: [114.17, 22.32], SG: [103.82, 1.35], MO: [113.54, 22.2], BH: [50.56, 26.07], MT: [14.45, 35.9], LU: [6.13, 49.61], MU: [57.55, -20.35], MV: [73.5, 4.17], AD: [1.52, 42.51], LI: [9.55, 47.16], MC: [7.42, 43.74] };
const dots = {};
for (const [c, ll] of Object.entries(small)) if (!paths[c]) dots[c] = proj(ll).map(v => Math.round(v * 10) / 10);
fs.writeFileSync(process.argv[2], JSON.stringify({ w: W, h: H, paths, dots, names, dial }));
console.log('missing', miss, 'bytes', fs.statSync(process.argv[2]).size, 'dial1', dial['1'], dial['7'], dial['44'], dial['852']);

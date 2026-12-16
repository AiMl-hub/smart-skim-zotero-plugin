// Score sentences with a given core.js. Usage: node score.cjs <core.js> <in.json> <out.json>
// in.json: [{text, section, selfNames?}] ; out.json: [{scores}]
const fs = require("fs");
const [coreFile, inFile, outFile] = process.argv.slice(2);
const Core = require(coreFile);
const rows = JSON.parse(fs.readFileSync(inFile, "utf8"));
const out = rows.map((r) => Core.scoreSentence(r.text, r.section || "abstract", r.selfNames || [], r.pos));
fs.writeFileSync(outFile, JSON.stringify(out));

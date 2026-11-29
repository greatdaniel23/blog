import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildPrompt } from '../public/marketing-lab/prompt.js';
const modules=JSON.parse(fs.readFileSync(new URL('../public/marketing-lab/modules.json',import.meta.url),'utf8'));
assert.equal(modules.length,9);
for(const m of modules){
 const values=Object.fromEntries(m.fields.map((_,i)=>['field'+i,`Unique answer ${m.id} ${i}`]));
 const prompt=buildPrompt(m,{business:'Test & <script>',description:'A villa',goal:'Booking',language:'en'},values);
 assert.ok(prompt.includes('Test & <script>')); assert.ok(prompt.includes('English'));
 for(const [i,f] of m.fields.entries())assert.ok(prompt.includes(`${f[0]}: Unique answer ${m.id} ${i}`));
 assert.ok(prompt.includes('BELUM ADA DATA'));assert.ok(!prompt.includes('undefined'));
 assert.ok(prompt.includes(m.output));assert.ok(prompt.includes('Jangan mengarang'));
 const pdf=fs.readFileSync(new URL(`../public/marketing-lab/pdf/${m.id}.pdf`,import.meta.url));assert.equal(pdf.subarray(0,4).toString(),'%PDF');
}
console.log('PASS: 9 framework prompts, missing-data handling, language, input preservation, PDF signatures.');

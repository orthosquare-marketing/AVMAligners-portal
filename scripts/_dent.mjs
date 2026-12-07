import pw from '/opt/npm-tools/node_modules/playwright/index.js';
const { chromium } = pw;
const OUT='/tmp/claude-0/-home-claude/f95c7782-9d26-5f48-b689-283f20e391b9/scratchpad/shots';
const b = await chromium.launch();
const p = await b.newPage({ viewport:{width:1280,height:1000} });
await p.goto('http://localhost:4100');
await p.fill('input[type=email]','dentist@example.com');
await p.fill('input[type=password]','CorrectHorse99');
await p.click('button[type=submit]'); await p.waitForTimeout(1400);
await p.click('nav button:has-text("Cases and records"), aside button:has-text("Cases and records")');
await p.waitForTimeout(900);
// Open a case the dentist raised and look for the upload control.
const open = await p.$('button:has-text("Open")');
if (open) { await open.click(); await p.waitForTimeout(1300); }
await p.screenshot({ path:`${OUT}/dentist-case-open.png`, fullPage:true });
const fileInputs = await p.$$('input[type=file]');
console.log('file inputs on the open case:', fileInputs.length);
const addBtns = await p.$$eval('button', els=>els.map(e=>e.textContent.trim()).filter(x=>/upload|add|choose|record/i.test(x)));
console.log('upload-ish controls:', JSON.stringify(addBtns));
await b.close();

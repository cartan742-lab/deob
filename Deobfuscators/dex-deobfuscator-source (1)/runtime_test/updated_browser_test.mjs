import { chromium } from 'playwright';
const browser=await chromium.launch({headless:true});
const page=await browser.newPage();
const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
await page.goto('http://127.0.0.1:8000',{waitUntil:'load'});
for(const file of ['/home/user/uploads/updated/MHU1eVW4.luau','/home/user/uploads/updated/q8rL1dfk.luau']){
  await page.setInputFiles('#file',file);
  await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Loaded'));
  await page.click('#run');
  await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Static recovery complete'),null,{timeout:30000});
  const out=await page.locator('#output').textContent();
  if(out!=='print("hi")')throw new Error('bad final '+JSON.stringify(out));
  const hash=await page.locator('#s-hash').textContent();
  if(hash!=='336f365e3407c76220fd9683cb075331635d4b6cfab8a8421f48df0f80c73a13')throw new Error('bad hash '+hash);
  await page.click('[data-tab="diagnostics"]');
  const diag=await page.locator('#output').textContent();
  if(!diag.includes('Compact nested loader: declared source hash 1765818551 verified; recovered 11 bytes.'))throw new Error('missing compact diagnostic');
  await page.click('#anti');
  await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Anti-tamper extraction complete'),null,{timeout:30000});
  const anti=await page.locator('#output').textContent();
  if(!anti.includes('__dexInstallRestrictedLoader'))throw new Error('anti missing restricted loader');
  await page.click('[data-tab="final"]');
  if((await page.locator('#output').textContent())!=='print("hi")')throw new Error('anti changed source-only output');
  console.log(file,'UI ok; anti bytes',anti.length);
}
console.log('errors',errors);
await browser.close();

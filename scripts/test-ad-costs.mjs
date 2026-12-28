// Run with PLAYWRIGHT_ROOT pointing at an installation of Playwright if it isn't installed here.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { build } from 'esbuild';
const { chromium } = createRequire(resolve(process.env.PLAYWRIGHT_ROOT || '.', 'package.json'))('playwright');
// Supply the panel hook with local data, keeping the page, selectors and comparison real.
const panels = {
  name:'fixture-panels',
  setup(plugin) {
    plugin.onLoad({filter:/panelAnalytics\/usePanelStats\.ts$/}, () => ({contents: `
      export function usePanelStats(panel, range, enabled, query) {
        if (panel!=='outcomes') return {data:null,loading:false,error:null};
        window.query = query;
        const groups = [{key:'state',label:'State'},{key:'campaign',label:'Campaign'}];
        if (window.byAd) groups.push({key:'content',label:'Ad tag'});
        return {loading:false,error:null,data:{
          groups, group_by:query.group_by, group_label:'Source', options:{campaigns:[{value:'launch',orders:30}]},
          rows:[{key:'photo',placed:30,delivered:24,returned:6,open:0,resolved:30}],
          totals:{}, hidden:{groups:0,placed:0},knobs:query,
        }};
      }` }));
  }
};
const js = await build({
  plugins: [panels], define: {'import.meta.env': '{}'},
  stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import { createRoot } from 'react-dom/client';
    import AdCosts from './src/pages/analytics/AdCosts';
    import DeliveryOutcomes from './src/pages/analytics/DeliveryOutcomes';
    const root = createRoot(document.body.appendChild(document.createElement('main')));
    window.demo = (key, byAd = true) => root.render(<AdCosts key={key} byAd={byAd} rows={[
      {key:'(no ad tag)', delivered:40, returned:0, open:0},
      {key:'(no campaign)', delivered:40, returned:0, open:0},
      {key:'photo', delivered:24, returned:6, open:3},
      {key:'video', delivered:24, returned:0, open:0},
      {key:'all returned', delivered:0, returned:4, open:0},
    ]}/>);
    window.report = (byAd) => {
      window.byAd = byAd;
      root.render(<DeliveryOutcomes key={String(byAd)} />);
    };
    window.demo('today');
  ` }, platform: 'browser', bundle: true, write: false, jsx: 'automatic',
});
const mac = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browser = await chromium.launch({executablePath: process.env.CHROME_PATH || (existsSync(mac) ? mac : undefined)});
try {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: {width:375,height:800} });
  const errors = [];
  page.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
  await page.route('**/*', r => r.request().url()==='https://fixture.invalid/' ?
    r.fulfill({contentType:'text/html', body:'<body></body>'}) : r.abort());
  await page.goto('https://fixture.invalid/');
  page.setDefaultTimeout(4000);
  await page.addScriptTag({content: js.outputFiles[0].text});
  const a = page.getByRole('group',{name:'Ad A'}), b = page.getByRole('group',{name:'Ad B'});
  await a.waitFor();
  assert.equal(await a.locator('option').count(),4);
  assert(await a.locator('input').isDisabled());
  for (const [box,key] of [[a,'photo'],[b,'video']]) {
    await box.locator('select').selectOption(key);
    await box.locator('input').fill('3000');
  }
  const read = async box => box.locator('dd').allTextContents();
  assert.deepEqual(await read(a),['₹100.00','₹125.00']);
  assert.deepEqual(await read(b),['₹125.00','₹125.00']);
  assert.match(await a.innerText(), /30 delivered including 6 returned/);
  for (const invalid of ['-1','1.234','NaN','1e4']) {
    await a.locator('input').fill(invalid);
    assert(await a.getByRole('alert').isVisible());
    assert.deepEqual(await read(a),['—','—']);
  }
  await a.locator('input').fill('0');
  assert.deepEqual(await read(a),['₹0.00','₹0.00']);
  await a.locator('select').selectOption('all returned');
  assert.equal(await a.locator('input').inputValue(),'');
  await a.locator('input').fill('12.48');
  assert.deepEqual(await read(a),['₹3.12','—']);
  await page.evaluate(()=>window.demo('yesterday',false));
  assert(await page.getByRole('group',{name:'Campaign A'}).locator('input').isDisabled());
  assert.equal(await page.locator('input').last().inputValue(),'');
  for (const byAd of [true,false]) {
    await page.evaluate(flag=>window.report(flag),byAd);
    await page.getByRole('button',{name:'Compare ad costs'}).click();
    const first=page.getByRole('group',{name:byAd?'Ad A':'Campaign A'});
    await first.waitFor();
    const query = await page.evaluate(()=>window.query);
    assert.equal(query.group_by,byAd?'content':'campaign');
    assert.equal(query.min_resolved,0);
    await first.locator('select').selectOption('photo');
    await first.locator('input').fill('3000');
    assert.deepEqual(await read(first),['₹100.00','₹125.00']);
    await page.getByLabel('Group by',{exact:true}).selectOption('state');
    await first.waitFor({state:'detached'});
  }
  assert.deepEqual(errors, []);
  console.log('PASS full Delivery & RTO page requests ad tags, falls back to campaigns and hides comparison on other views');
  console.log('PASS ad and campaign costs, accepted returns counted once, open orders excluded, missing tags, zero/invalid spend, scope resets');
} finally { await browser.close(); }

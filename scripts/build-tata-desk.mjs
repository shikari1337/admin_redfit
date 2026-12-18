// From admin_redfit: node scripts/build-tata-desk.mjs /path/to/Tata-1mg.html
import { build } from 'esbuild';
import { readFile,writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const target = process.argv[2];
if (!target?.endsWith('.html')) throw Error('Supply an output .html file');
const result = await build({
  entryPoints:['scripts/tata-file-desk.tsx'], bundle:true, platform:'browser', minify:true,
  define:{'process.env.NODE_ENV':'"production"'}, write:false, target:'es2020', charset:'utf8',
  legalComments:'none', jsx:'automatic', tsconfig:'tsconfig.json',
});
const js = result.outputFiles[0].text.replace(/<\/script/gi,'<\\/script');
const hash = createHash('sha256').update(js).digest('base64');
const licenses = await Promise.all(['react','react-dom','scheduler','fflate'].map(async name =>
  name + '\n' + await readFile('node_modules/'+name+'/LICENSE','utf8')));
const html = [
'<!doctype html><html lang="en"><head><meta charset="utf-8">',
'<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'sha256-'+hash+'\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">',
'<meta name="viewport" content="width=device-width,initial-scale=1">',
'<title>Tata 1mg files · Growcord Books</title><style>',
'*{box-sizing:border-box}body{margin:0;background:#f4f6f5;color:#162d2c;font:15px/1.55 system-ui,sans-serif}main{max-width:980px;margin:auto;padding:34px 24px}header,.row{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap}header b{font-size:17px;color:#076453}header span,small,footer,p{color:#526965}header span,small,footer{font-size:13px}h1{margin:26px 0 16px;font-size:clamp(30px,5vw,43px);letter-spacing:-.045em}h2{margin:0;font-size:21px;letter-spacing:-.02em}p{max-width:78ch;margin:10px 0 20px}button,input,select{font:inherit}button{font-weight:600;cursor:pointer;padding:10px 16px;border:1px solid transparent;border-radius:8px;background:#086755;color:white}button:hover{filter:brightness(.93)}button:disabled{opacity:.5;cursor:default}button.secondary,nav button{background:#fff;color:#055b4a;border:1px solid #c5d6d1}nav{display:flex;gap:8px;margin-bottom:14px}nav [aria-pressed=true]{color:white;background:#124e45;border-color:#124e45}section{padding:clamp(16px,4vw,30px);background:white;border:1px solid #dce4e1;border-radius:14px;box-shadow:0 4px 18px #0b402509}fieldset{min-width:0;border:0;margin:0;padding:0}label{display:block;font-weight:600;margin:0 0 12px}input,select{display:block;background:#fff;margin-top:6px;border:1px solid #c7d5cf;border-radius:7px;width:100%;padding:9px;color:#253b37;font-size:14px}input[type=file]{font-weight:400;background:#f8faf9;border-style:dashed;padding:14px}::file-selector-button{font:inherit;font-weight:600;background:#e1f0eb;color:#175449;margin-right:12px;border:0;padding:8px 12px;border-radius:5px}.stats,.pair{display:grid;gap:14px;grid-template-columns:repeat(3,minmax(0,1fr));margin:22px 0}.pair{grid-template-columns:repeat(2,minmax(0,1fr))}.stats div,.source{background:#f3f7f5;border-radius:9px;padding:16px}.stats strong{display:block;color:#115e4e;font-size:23px;font-variant-numeric:tabular-nums}.scroll{max-height:335px;overflow:auto;margin-bottom:18px}table{width:100%;border-collapse:collapse;font-size:14px;font-variant-numeric:tabular-nums}th,td{text-align:left;padding:10px 12px;border-bottom:1px solid #e1e8e4;white-space:nowrap}th{background:#eaf1ee;position:sticky;top:0}td:last-child,th:last-child{text-align:right}[role=alert]{color:#8d3019;background:#fff2e8;padding:14px;border-radius:7px}[role=status]{color:#12614c}footer{padding:18px 2px}@media(max-width:640px){main{padding:18px 12px}.pair,.stats{grid-template-columns:1fr;gap:8px}button{font-size:14px;padding:10px}.stats div{padding:10px 14px}.stats strong{font-size:20px}}',
'</style></head><body><div id="app"></div><script>'+js+'</script></body></html>',
'<!--\n'+licenses.join('\n\n').replaceAll('--','- -')+'\n-->'
].join('\n');
await writeFile(target,html);

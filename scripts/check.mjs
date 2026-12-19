import {existsSync,readFileSync,readdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {posix as path} from 'node:path';

let count=0;
for (const dir of ['src','scripts','test']) {
  for (const file of readdirSync(dir).filter(f=>f.endsWith('.mjs')).sort()) {
    const result=spawnSync(process.execPath,['--check',dir+'/'+file],{stdio:'inherit'});
    if (result.status!==0) process.exit(result.status || 1);
    count++;
  }
}
console.log('Syntax OK ('+count+' modules)');

// Keep these checks usable in a ZIP checkout, without Git or network access.
const docs=['README.md','CONTRIBUTING.md','DESIGN.md','PRIVACY.md','SECURITY.md',
  'STATUS.md','docs/SETUP.md','docs/SCREENS.md'];
function checkLinks(file,translation) {
  const body=readFileSync(file,'utf8');
  const links=new Set();
  for (const [,url] of body.matchAll(/\]\(([^)]+)\)/g)) {
    if (/^(?:[a-z]+:|#)/i.test(url)) continue;
    const target=path.join(path.dirname(file),url.split('#')[0]);
    if (target.startsWith('../') || !existsSync(target)) throw Error('Broken link in '+file+' to '+url);
    links.add(target);
  }
  if (!links.has(translation)) throw Error('Missing translation link in '+file+' to '+translation);
}
for (const file of docs) {
  const translated=file==='README.md'?'README.ja.md':'docs/ja/'+path.basename(file);
  checkLinks(file,translated);
  checkLinks(translated,file);
}
console.log('Local links OK ('+docs.length+' English / Japanese pairs)');

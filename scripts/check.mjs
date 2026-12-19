import {readdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';

let count=0;
for (const dir of ['src','scripts','test']) {
  for (const file of readdirSync(dir).filter(f=>f.endsWith('.mjs')).sort()) {
    const result=spawnSync(process.execPath,['--check',dir+'/'+file],{stdio:'inherit'});
    if (result.status!==0) process.exit(result.status || 1);
    count++;
  }
}
console.log('Syntax OK ('+count+' modules)');

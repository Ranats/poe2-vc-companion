import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {mkdtemp,unlink,rmdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

const exec=promisify(execFile);
const source=fileURLToPath(new URL('./GameWindow.cs',import.meta.url));
export function gameWindow(owner) {
  const {SystemRoot,TEMP,TMP}=process.env;
  const options={windowsHide:true,env:{SystemRoot,TEMP,TMP},maxBuffer:3000000};
  let compiled;
  async function compile() {
    const dir=await mkdtemp(join(tmpdir(),'Lutia-'));
    const exe=join(dir,'GameWindow.exe');
    try {
      await exec(join(SystemRoot,'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
        ['/nologo','/optimize+','/r:System.Drawing.dll','/out:'+exe,source],{...options,timeout:12000});
      return exe;
    } catch (e) {
      await rmdir(dir).catch(()=>{});
      throw e;
    }
  }
  async function run(args,signal) {
    signal?.throwIfAborted();
    const exe=await (compiled??=compile().catch(e=>{compiled=null;throw e;}));
    signal?.throwIfAborted();
    return (await exec(exe,args,{...options,signal,timeout:3000})).stdout;
  }
  return {
    owner,
    async probe(signal) {
      const key=await run([],signal);
      if (!/^\d+-\d+-\d+$/.test(key)) throw Error('PoE2 window unavailable');
      return key;
    },
    async image(key,small,signal) {
      return 'data:image/jpeg;base64,'+await run([key,small?'small':'full'],signal);
    },
    async close() {
      const exe=await compiled?.catch(()=>null);
      if (exe) {
        await unlink(exe).catch(()=>{});
        await rmdir(join(exe,'..')).catch(()=>{});
      }
    }
  };
}

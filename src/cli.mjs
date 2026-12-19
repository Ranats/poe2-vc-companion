import {parseArgs} from 'node:util';

// These options affect only local tools. Never accept a token or API key
// as a command-line argument or echo an unexpected argument to the terminal.
export function cliOptions({args=process.argv.slice(2),diagnostics=false}={}) {
  let values;
  try {
    ({values}=parseArgs({args,options:{
      lang:{type:'string',default:'en'},
      ...(diagnostics ? {strict:{type:'boolean'},'check-obs':{type:'boolean'},verbose:{type:'boolean'}} : {})
    }}));
  } catch {}
  if (!['en','ja'].includes(values?.lang)) {
    throw Error('Options / オプション  --lang=en | --lang=ja'+(diagnostics?'  [--strict] [--check-obs] [--verbose]':''));
  }
  const ja=values.lang==='ja';
  return {ja,txt:(en,jp)=>ja?jp:en,strict:Boolean(values.strict),checkObs:Boolean(values['check-obs']),
    verbose:Boolean(values.verbose)};
}

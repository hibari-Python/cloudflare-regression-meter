#!/usr/bin/env node
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {capture,compare,checkBudget} from '../src/compare.js';
const help=`Usage:
  cf-regression capture <scenarios.mjs> [--out snapshot.json]
  cf-regression compare <before.json> <after.json> [--allow-percent N] [--json]
  cf-regression budget <snapshot.json> <limits.json> [--json]

Exit codes: 0 success, 1 regression or incomplete measurement, 2 invalid input or execution error.`;
const read=async p=>JSON.parse(await readFile(p,'utf8'));
function options(args,allowed){
 const positional=[],flags={};
 for(let i=0;i<args.length;i++){
  const arg=args[i];
  if(!arg.startsWith('--')){positional.push(arg);continue;}
  if(!Object.hasOwn(allowed,arg)||Object.hasOwn(flags,arg))throw Error('Unknown or repeated option: '+arg);
  if(allowed[arg]){if(i+1===args.length||args[i+1].startsWith('--'))throw Error('Missing option value: '+arg);flags[arg]=args[++i];}
  else flags[arg]=true;
 }
 return {positional,flags};
}
function report(result,json){
 if(json)console.log(JSON.stringify(result,null,2));
 else {
   for(const row of result.rows){
     const values='before' in row?row.before+' -> '+row.after+' ('+(row.delta>0?'+':'')+row.delta+')':row.actual+' / '+row.max;
     console.log((row.pass?'PASS':'FAIL')+' '+row.scenario+' / '+row.metric+': '+values);
   }
   for(const issue of result.issues)console.log('FAIL '+issue);
   console.log(result.pass?'PASS: usage within limits':'FAIL: regression or incomplete measurement');
 }
 if(!result.pass)process.exitCode=1;
}
try{
 const [command,...args]=process.argv.slice(2);
 if(!command||command==='--help'||command==='help')console.log(help);
 else if(command==='--version')console.log(JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8')).version);
 else if(command==='capture'){
   const {positional,flags}=options(args,{'--out':true});
   if(positional.length!==1)throw Error('capture requires one scenario module');
   const mod=await import(pathToFileURL(resolve(positional[0])).href);
   const snapshot=await capture(mod.scenarios);
   const data=JSON.stringify(snapshot,null,2)+'\n';
   if(flags['--out']){await writeFile(flags['--out'],data,'utf8');console.error('Saved '+flags['--out']);}
   else process.stdout.write(data);
 }else if(command==='compare'||command==='budget'){
   const {positional,flags}=options(args,command==='compare'?{'--allow-percent':true,'--json':false}:{'--json':false});
   if(positional.length!==2)throw Error(command+' requires two JSON files');
   const [a,b]=await Promise.all(positional.map(read));
   report(command==='compare'?compare(a,b,{allowPercent:flags['--allow-percent']===undefined?0:Number(flags['--allow-percent'])}):checkBudget(a,b),flags['--json']);
 }else throw Error('Unknown command: '+command);
}catch(e){console.error('cf-regression: '+(e?.message??String(e)));process.exitCode=2;}

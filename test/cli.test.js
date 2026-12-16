import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
const cli=new URL('../bin/cli.js',import.meta.url).pathname;
const run=(...args)=>spawnSync(process.execPath,[cli,...args],{encoding:'utf8'});
test('CLI captures, compares, checks budgets and returns meaningful status codes',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'cf-meter-'));
  try{
    const a=join(dir,'a.json'),b=join(dir,'b.json'),limits=join(dir,'limits.json');
    const demo=new URL('../examples/scenarios.mjs',import.meta.url).pathname;
    const first=run('capture',demo,'--out',a);assert.equal(first.status,0,first.stderr);
    const snapshot=JSON.parse(await readFile(a,'utf8'));
    assert.equal(snapshot.scenarios.catalog.metrics['kv.reads'],5);
    assert.equal(run('compare',a,a).status,0);
    snapshot.scenarios.catalog.metrics['kv.reads']=6;
    await writeFile(b,JSON.stringify(snapshot));
    const diff=run('compare',a,b,'--json');assert.equal(diff.status,1);assert.equal(JSON.parse(diff.stdout).pass,false);
    await writeFile(limits,JSON.stringify({catalog:{'kv.reads':5}}));
    assert.equal(run('budget',b,limits).status,1);
    assert.equal(run('budget',a,limits).status,0);
    assert.equal(run('compare',a,b,'--allow-percent','NaN').status,2);
    assert.equal(run('unknown').status,2);
    assert.equal(run('capture',join(dir,'missing.mjs')).status,2);
  }finally{await rm(dir,{recursive:true,force:true});}
});

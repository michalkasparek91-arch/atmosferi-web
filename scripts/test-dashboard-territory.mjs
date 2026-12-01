import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {territoryCache} from './lib/territory-cache.mjs';

test('saved country maps survive a panel restart and are cached separately', async t=>{
  const dir=await mkdtemp(join(tmpdir(),'territory-test-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const at=Date.now();
  for(const country of ['AT','DE']){
    await writeFile(join(dir,'territory-v1-'+country+'.json'),JSON.stringify({country,at,categories:[]}));
  }
  for(const read of [territoryCache(dir),territoryCache(dir)]){
    for(const country of ['AT','DE','AT']){
      const saved=await read(country);
      assert.equal(saved.at,at);
      assert.equal(JSON.parse(saved.body).country,country);
    }
    await assert.rejects(read('invalid'));
  }
});


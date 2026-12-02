import {Worker} from 'node:worker_threads';
import {readFile,writeFile,rename} from 'node:fs/promises';
import {join} from 'node:path';

export function territoryCache(directory) {
  const values=new Map(),pending=new Map(),retryAfter=new Map(),queue=[];
  const ttl=15*60000;
  let active=0;
  const path=country=>join(directory,'territory-v2-'+country+'.json');
  function runNext() {
    if(active>=2 || !queue.length)return;
    const {country,resolve,reject}=queue.shift();
    active++;
    const worker=new Worker(new URL('../zrobee-territory-worker.mjs',import.meta.url),{workerData:{country}});
    worker.once('message',async data=>{
      const body=JSON.stringify(data);
      const snapshot={at:data.at,body};
      values.set(country,snapshot);
      resolve(snapshot);
      const tmp=path(country)+'.'+process.pid+'.tmp';
      try{await writeFile(tmp,body);await rename(tmp,path(country));}catch{/* The in-memory map remains usable. */}
    });
    worker.once('error',reject);
    worker.once('exit',code=>{
      if(code)reject(Error('Výpočet mapy se přerušil.'));
      active--;runNext();
    });
  }
  function refresh(country) {
    if(!pending.has(country)){
      const job=new Promise((resolve,reject)=>queue.push({country,resolve,reject}))
        .catch(error=>{retryAfter.set(country,Date.now()+15000);throw error;})
        .finally(()=>pending.delete(country));
      pending.set(country,job);
      runNext();
    }
    return pending.get(country);
  }
  return async country=>{
    if(!/^[A-Z]{2}$/.test(country))throw Error('Neplatná země.');
    let last=values.get(country);
    if(!last){
      try{
        const body=await readFile(path(country),'utf8'),data=JSON.parse(body);
        if(data.country===country && Array.isArray(data.categories) && Number.isFinite(data.at)){
          last=values.get(country) || {at:data.at,body};values.set(country,last);
        }
      }catch{/* First visit. */}
    }
    if(!last)return refresh(country);
    if(Date.now()-last.at>ttl && !(retryAfter.get(country)>Date.now()))void refresh(country).catch(()=>{});
    return last;
  };
}


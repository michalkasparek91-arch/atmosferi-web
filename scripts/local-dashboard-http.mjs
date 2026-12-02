import {territoryCache} from './lib/territory-cache.mjs';
import {createServer,request} from 'node:http';
import {readFile,writeFile,rename} from 'node:fs/promises';
import {join} from 'node:path';
import {Worker,parentPort,workerData} from 'node:worker_threads';

// Keep the public socket and assets responsive even during a blocking SQLite write in the collector.
const {port,assets}=workerData;
const host='127.0.0.1:'+port;
const territory=territoryCache(workerData.workDir);
const mapBounds=JSON.parse(await readFile(new URL('./country-bounds.json',import.meta.url),'utf8')).bounds;
let backend,preview,pendingPreview,projectWebBusy;
// Keep a warm SQLite reader for the larger overview. Only one calculation per revision is in flight.
let statsWorker,statsId=0;
const statsCalls=new Map();
function readAtmosferi(){
  if(!statsWorker){
    const worker=new Worker(new URL('./lib/read-worker.mjs',import.meta.url));
    statsWorker=worker;
    worker.on('message',({id,result,error})=>{
      const call=statsCalls.get(id);if(!call)return;
      statsCalls.delete(id);error?call.reject(Error(error)):call.resolve(result);
    });
    const close=error=>{
      if(worker!==statsWorker)return;
      statsWorker=null;for(const call of statsCalls.values())call.reject(error);statsCalls.clear();
    };
    worker.on('error',close);worker.on('exit',()=>close(Error('Čtení statistik bylo přerušeno.')));
  }
  return new Promise((resolve,reject)=>{
    const id=++statsId;statsCalls.set(id,{resolve,reject});
    statsWorker.postMessage({id,op:'atmosferiSnapshot',args:{projectWebBusy}});
  });
}
function readLocalOverview(project){
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('./zrobee-initial-view.mjs',import.meta.url),{workerData:{project,projectWebBusy,workDir:workerData.workDir}});
    worker.once('message',resolve);worker.once('error',reject);
    worker.once('exit',()=>reject(Error('Čtení přehledu skončilo bez výsledku.')));
  });
}
function initialZrobee(){
  if(preview && Date.now()-preview.at<15000)return Promise.resolve(preview);
  if(pendingPreview)return pendingPreview;
  pendingPreview=readLocalOverview('Zrobee').then(body=>{preview={body,at:Date.now()};return preview;}).finally(()=>{pendingPreview=null;});
  return pendingPreview;
}
async function firstOverview(project) {
  if(project!=='Zrobee')return overview(project);
  if(!backend)return initialZrobee();
  let timer;
  try {
    return await Promise.race([overview(project).catch(()=>initialZrobee()),new Promise((resolve,reject)=>{
      timer=setTimeout(()=>initialZrobee().then(resolve,reject),1200);
    })]);
  }finally{clearTimeout(timer);}
}
const snapshots=new Map(), refreshing=new Map();
let revision=0;
const persistent=new Set(['Atmosferi','Zrobee']);
const savedAt=new Map();
const file=project=>join(workerData.workDir,(project==='Zrobee'?'overview-v2-':'overview-')+project+'.json');
async function remembered(project) {
  if(revision || snapshots.has(project) || !persistent.has(project))return snapshots.get(project);
  const version=revision;
  try{
    const body=await readFile(file(project),'utf8'),state=JSON.parse(body);
    if(version===revision && state.project===project && state.view && state.projects?.[project] && Number.isFinite(state.at) && !snapshots.has(project))
      snapshots.set(project,{body,at:0});
  }catch{/* First visit or an incompatible previous snapshot. */}
  return snapshots.get(project);
}
async function remember(project,snapshot) {
  if(!persistent.has(project) || Date.now()-(savedAt.get(project)||0)<60000)return;
  savedAt.set(project,Date.now());
  const path=file(project),tmp=path+'.'+process.pid+'.tmp';
  try{await writeFile(tmp,snapshot.body);await rename(tmp,path);}catch{/* Memory remains available. */}
}
parentPort.on('message',message=>{if(message.port)backend=message.port;if('projectWebBusy' in message)projectWebBusy=message.projectWebBusy;});

function json(res,status,body) {
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'}).end(JSON.stringify(body));
}

function overview(project) {
  const active=refreshing.get(project);
  if (active) return active;
  const version=revision;
  const promise=(async()=>{
    const body=project==='Atmosferi'?await readAtmosferi():await new Promise((resolve,reject)=>{
      const upstream=request({hostname:'127.0.0.1',port:backend,path:'/api/platform?project='+encodeURIComponent(project),
        headers:{Host:host},signal:AbortSignal.timeout(60000)},reply=>{
        if(reply.statusCode!==200){reply.resume();reject(Error('Přehled zatím není dostupný.'));return;}
        let text='';reply.setEncoding('utf8');reply.on('data',chunk=>{text+=chunk;});
        reply.on('error',reject);reply.on('end',()=>resolve(text));
      });
      upstream.on('error',reject);upstream.end();
    });
    const snapshot={body,at:Date.now()};
    if (revision===version && JSON.parse(body).project===project){
      snapshots.set(project,snapshot);
      void remember(project,snapshot);
    }
    return snapshot;
  })().finally(()=>{if(refreshing.get(project)===promise)refreshing.delete(project);});
  refreshing.set(project,promise);
  return promise;
}

function forward(req,res) {
  const mutation=req.method!=='GET' && req.method!=='HEAD';
  const upstream=request({hostname:'127.0.0.1',port:backend,path:req.url,method:req.method,headers:req.headers},reply=>{
    if (mutation && reply.statusCode<400) {
      revision++;
      snapshots.clear();
      refreshing.clear();
    }
    res.writeHead(reply.statusCode,reply.headers);
    reply.on('error',()=>res.destroy());
    reply.pipe(res);
  });
  upstream.on('error',()=>{
    if(!res.headersSent)json(res,503,{error:'Sběrač právě obnovuje spojení.'});
    else res.destroy();
  });
  res.on('close',()=>upstream.destroy());
  req.pipe(upstream);
}

const server=createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Content-Security-Policy',"default-src 'self'; base-uri 'none'; frame-ancestors 'none'");
  if(req.headers.host!==host)return json(res,403,{error:'Panel je dostupný jen na tomto PC.'});
  try {
    const url=new URL(req.url,'http://'+host);
    if(req.method==='GET'){
      const asset=Object.hasOwn(assets,url.pathname)?assets[url.pathname]:null;
      if(asset || url.pathname==='/fonts/norms.woff2'){
        const file=asset?'./local-agency-dashboard/'+asset[0]:'../admin/public/fonts/TTNormsProVariable.woff2';
        const bytes=await readFile(new URL(file,import.meta.url));
        res.writeHead(200,{'Content-Type':asset?.[1]||'font/woff2'}).end(bytes);return;
      }
      if(url.pathname==='/api/zrobee/territory'){
        const country=url.searchParams.get('country');
        if(!Object.hasOwn(mapBounds,country) || country==='US')return json(res,400,{error:'Neplatná země.'});
        const {body,at}=await territory(country);
        const tag='"'+country+'-'+at+'"';
        res.setHeader('ETag',tag);
        if(req.headers['if-none-match']===tag){res.writeHead(304).end();return;}
        res.writeHead(200,{'Content-Type':'application/json; charset=utf-8'}).end(body);return;
      }
      if(url.pathname==='/api/health')return json(res,200,{panel:true,collectorReady:Boolean(backend)});
    }
    if(req.method==='GET' && url.pathname==='/api/platform'){
      const project=url.searchParams.get('project')||'Atmosferi';
      if(!/^[a-z0-9-]{1,60}$/i.test(project))return json(res,400,{error:'Neplatný projekt.'});
      const cached=url.searchParams.has('fresh') && backend?null:await remembered(project);
      if(!backend && !cached && project!=='Zrobee')return json(res,503,{error:'Spouští se sběrač.'});
      if(backend && cached && Date.now()-cached.at>(project==='Atmosferi'?30000:5000))void overview(project).catch(()=>{});
      const snapshot=cached || await (url.searchParams.has('fresh') && backend?overview(project):firstOverview(project));
      res.setHeader('Content-Type','application/json; charset=utf-8');
      res.end(snapshot.body);return;
    }
    if(!backend)return json(res,503,{error:'Spouští se sběrač.'});
    forward(req,res);
  }catch{if(!res.headersSent)json(res,503,{error:'Přehled se nepodařilo načíst. Panel zkusí spojení znovu.'});}
});
server.listen(port,'127.0.0.1',()=>parentPort.postMessage('listening'));


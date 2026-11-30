import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const edge=fs.readFileSync("supabase/functions/atmosferi-submit-inquiry/index.ts","utf8");
const browser=fs.readFileSync("assets/inquiry.js","utf8");
const start=fs.readFileSync("start.html","utf8");
const site=fs.readFileSync("assets/site.js","utf8");
const sql=fs.readFileSync("supabase/migrations/20261130183000_atmosferi_brief_idempotent_submissions.sql","utf8");
assert(sql.includes("submission_id uuid")&&sql.includes("CREATE UNIQUE INDEX IF NOT EXISTS"));
assert(sql.includes("WHERE submission_id IS NOT NULL"));
assert(edge.indexOf("const replay = await replayResponse()")<edge.indexOf("const hourAgo"),"Duplicates must bypass regular rate limits");
assert(edge.includes('error?.code === "23505"'),"Concurrent duplicates must be handled");
assert(edge.includes("previous.summary !== message"),"Changing form content must not impersonate a retry");
assert(start.includes("submission_id: submissionId || undefined"));
assert(site.includes("submission_id: submissionId || undefined"));
assert(!browser.includes("localStorage")&&!browser.includes("sessionStorage"),"No cross-visit tracking");
const window={crypto:{randomUUID:()=> "123e4567-e89b-42d3-a456-426614174000"}};
vm.runInNewContext(browser,{window,document:{documentElement:{lang:"cs"}}},{timeout:1000});
assert.equal(window.AtmosferiInquiry.requestId(),"123e4567-e89b-42d3-a456-426614174000");

// Execute actual Edge Function logic with in-memory DB and email mocks; no production test leads.
const source=edge.replace(/^import .*?;\n/,"")
  .replace("(value: unknown)","(value)")
  .replace("} as Record<string, string>","}")
  .replace("(v: unknown, max: number)","(v, max)")
  .replace("(v: string)","(v)")
  .replace("(origin: string, status: number, data: unknown)","(origin, status, data)")
  .replace("(ip: string)","(ip)")
  .replace("let body: Record<string, unknown>;","let body;")
  .replace("body.details as Record<string, unknown>","body.details");
let handle,emails=0,rows=[],next=0;
const database={from(table){
  assert.equal(table,"project_briefs");
  return {
    select(){
      return {
        eq(key,value){return {
          maybeSingle:async()=>({data:rows.find(row=>row[key]===value)||null,error:null}),
          gte:async()=>({count:0,error:null})
        };},
        contains(){return {gte:async()=>({count:0,error:null})};}
      };
    },
    insert(record){return {select(){return {single:async()=>{
      if(record.submission_id&&rows.some(r=>r.submission_id===record.submission_id))
        return {data:null,error:{code:"23505"}};
      const saved={...record,id:"record-"+(++next)};
      rows.push(saved);return {data:{id:saved.id},error:null};
    }}}};},
    update(changes){return {eq:async(key,value)=>{
      const row=rows.find(r=>r[key]===value);
      Object.assign(row,changes);
      return {error:null};
    }};}
  };
}};
const deno={env:{get:key=>({
  SUPABASE_URL:"https://local.example",SUPABASE_SERVICE_ROLE_KEY:"test-secret",BREVO_API_KEY:"test-key"
})[key]},serve:callback=>{handle=callback;}};
class TestResponse {
 constructor(body,options){this.body=body;this.status=options.status;}
 async json(){return JSON.parse(this.body||"{}");}
}
vm.runInNewContext(source,{
 Deno:deno,createClient:()=>database,Response:TestResponse,
 TextEncoder:class{encode(){return new Uint8Array([0]);}},
 crypto:{subtle:{digest:async()=>new Uint8Array(32).buffer}},
 Uint8Array,AbortSignal:{timeout:()=>undefined},
 fetch:async()=>{emails++;return {ok:true,status:201};},console:{error(){}}
},{timeout:1000});
assert.equal(typeof handle,"function","Real Edge Function handler must execute");
const payload={source:"brief-builder",mode:"viz",name:"Test",
 email:"example@example.org",message:"Request for architectural visualisation",
 project_type:"Visualisation",started_at:0,details:{needs:["Visualisation"]}};
const id="123e4567-e89b-42d3-a456-426614174000";
async function request(body){
 const headers={get:key=>key==="origin"?"https://www.atmosferi.com":
   key==="x-real-ip"?"192.0.2.1":null};
 const response=await handle({method:"POST",headers,json:async()=>body});
 return {status:response.status,...await response.json()};
}
let r=await request({...payload,submission_id:id});
assert.equal(r.status,200);assert.equal(rows.length,1);assert.equal(emails,1);
const record=r.reference;
r=await request({...payload,submission_id:id});
assert.equal(r.status,200);assert.equal(r.reference,record);assert.equal(r.replayed,true);
assert.equal(rows.length,1);assert.equal(emails,1);
r=await request({...payload,submission_id:id,message:"Another project brief"});
assert.equal(r.status,409);assert.equal(rows.length,1);
r=await request({...payload,submission_id:"invalid"});
assert.equal(r.status,400);
r=await request({...payload,submission_id:"123e4567-e89b-42d3-a456-426614174001"});
assert.equal(r.status,200);assert.equal(rows.length,2);assert.equal(emails,2);
r=await request({...payload});
assert.equal(r.status,200);assert.equal(rows.length,3);assert.equal(emails,3,"Old clients must still work");
rows[0].status="notification_failed";
r=await request({...payload,submission_id:id});
assert.equal(r.status,503);assert.equal(r.saved,true);
assert.equal(rows.length,3);assert.equal(emails,3,"Replays must not email twice");
console.log("Enquiry retry idempotency: seven server cases passed.");

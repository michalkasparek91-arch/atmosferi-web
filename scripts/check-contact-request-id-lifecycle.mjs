import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const start=fs.readFileSync("start.html","utf8");
const contact=fs.readFileSync("contact.html","utf8");
const site=fs.readFileSync("assets/site.js","utf8");
// Check the loaded, cache-versioned scripts rather than freezing their v= tag.
// The actual retry behavior is exercised below with the real contact handler.
const hasScript = (html, name) =>
  new RegExp('<script\\b[^>]*\\bsrc="assets/' + name.replace('.', '\\.') +
    '\\?v=[^"]+"[^>]*><\\/script>').test(html);
assert(hasScript(start,'inquiry.js'),'Start form must load the versioned transport');
assert(hasScript(contact,'inquiry.js'),'Contact form must load the versioned transport');
assert(hasScript(contact,'site.js'),'Contact form must load the versioned site logic');
const begin=site.indexOf("function initForm() {");
const end=site.indexOf("  /* ---- Site switcher",begin);
assert(begin>=0&&end>begin);
const handlerCode=site.slice(begin,end);
assert(handlerCode.includes("submissionId = typeof AtmosferiInquiry.requestId"),"Contact must rotate ID after success");

async function scenario(retryOnce) {
  const submitted=[];let submit, reset=0, keys=0;
  const status={textContent:"",className:""};
  const button={disabled:false,innerHTML:"Send",textContent:"Send"};
  const email={value:"test@example.org",focus() {}};
  const message={value:"Initial request for an architecture website.",focus() {}};
  const form={
    querySelector(selector){
      return ({
        ".form-status":status,"#c-email":email,'[type="submit"]':button,
        "#c-message":message,'[name="project_type"]':{value:"Studio portfolio"},
        '#c-name':{value:"Visitor"},'[name="website"]':{value:""}
      })[selector]||null;
    },
    querySelectorAll:()=>[],
    addEventListener(type,fn){if(type==="submit")submit=fn;},
    reset(){reset++;}
  };
  const doc={documentElement:{lang:"cs"},getElementById:id=>id==="contact-form"?form:null};
  const inquiry={
    requestId:()=>["123e4567-e89b-42d3-a456-426614174000",
      "123e4567-e89b-42d3-a456-426614174001",
      "123e4567-e89b-42d3-a456-426614174002"][keys++],
    t:key=>key,
    send:async body=>{
      submitted.push(body);
      if(retryOnce&&submitted.length===1)
        throw Object.assign(new Error("network"),{kind:"error"});
      return {ok:true};
    }
  };
  vm.runInNewContext(handlerCode+"\ninitForm();",{
    document:doc,location:{search:"",pathname:"/contact.html"},
    URLSearchParams,AtmosferiInquiry:inquiry,
    contactEnquirySource:()=>"websites-contact",referralCode:()=>null,Date
  },{timeout:1000});
  assert.equal(typeof submit,"function");
  await submit({preventDefault() {}});
  await submit({preventDefault() {}});
  assert.equal(submitted.length,2);
  if(retryOnce){
    assert.equal(submitted[0].submission_id,submitted[1].submission_id,
      "A network retry must reuse the same request ID");
    assert.equal(reset,1,"Only successful submission resets the form");
  } else {
    assert.notEqual(submitted[0].submission_id,submitted[1].submission_id,
      "Two separately successful enquiries must never share an ID");
    assert.equal(reset,2);
  }
  assert.equal(keys,retryOnce?2:3,
    "Generate new ID only after success, not after uncertain failure");
}
await scenario(false);
await scenario(true);
console.log("Contact idempotency lifecycle: fresh message and retry scenarios passed.");

import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

// This test runs the real inline /start.html handler and the actual legacy
// contact handler without sending any requests to production.
const start = fs.readFileSync("start.html", "utf8");
const site = fs.readFileSync("assets/site.js", "utf8");
const css = fs.readFileSync("assets/site.css", "utf8");
const startInline = start.match(/<script>\s*(\(function \(\) \{[\s\S]*?\}\)\(\);)\s*<\/script>/);
assert(startInline, "Shared brief handler not found");
const begin = site.indexOf("function initForm() {");
const end = site.indexOf("  /* ---- Site switcher", begin);
assert(begin >= 0 && end > begin, "Legacy form handler not found");
const legacyFormCode = site.slice(begin, end);

async function startScenario(kind) {
  let onSubmit, submits = 0;
  const status = {textContent:"",className:""};
  const button = {disabled:false};
  const classes = new Set();
  const choice = {
    getAttribute:key=>key==="data-value"?"Website":key==="aria-pressed"?"true":null,
    setAttribute() {}
  };
  const form = {
    querySelectorAll: selector => selector === ".s-chips" ?
      [{getAttribute:()=> "true", addEventListener() {}}] :
      selector === '[data-group="need"] [aria-pressed="true"]' ? [choice] : [],
    querySelector: selector => selector === '[type="submit"]' ? button :
      selector === ".s-done" ? {focus() {}} : null,
    addEventListener: (event,fn) => {if(event==="submit") onSubmit=fn;},
    elements: { email:{focus() {}},message:{focus() {}} },
    classList: {
      add: key=>classes.add(key),
      contains:key=>classes.has(key)
    }
  };
  class FakeFormData {
    get(key) {
      return {name:"Visitor",email:"sample@example.org",
        message:"Architectural website development for a studio portfolio",
        website:""}[key] || "";
    }
  }
  const doc = { referrer:"", documentElement:{lang:"cs"}, getElementById(id) {
    return id==="brief"?form:id==="briefStatus"?status:{href:""};
  }};
  const transport = {
    t:key=>key,
    send:async()=> {
      submits++;
      if(kind==="saved") throw Object.assign(new Error("notification_unavailable"),{kind:"saved"});
      if(kind==="error") throw Object.assign(new Error("network_error"),{kind:"error"});
      return {ok:true};
    }
  };
  vm.runInNewContext(startInline[1],{
    document:doc,location:{search:"",pathname:"/start.html",origin:"https://www.atmosferi.com"},
    URLSearchParams,FormData:FakeFormData,AtmosferiInquiry:transport,Date,Array
  },{timeout:1000});
  assert.equal(typeof onSubmit,"function");
  await onSubmit({preventDefault() {}});
  const first = {buttonDisabled:button.disabled,text:status.textContent,classes:status.className,
    done:classes.has("is-done")};
  await onSubmit({preventDefault() {}});
  return {first,submits};
}

async function contactScenario(kind) {
  let onSubmit, submits = 0, resetCount = 0;
  const status = {textContent:"",className:""};
  const button = {disabled:false,innerHTML:"Send",textContent:"Send"};
  const email = {value:"sample@example.org",focus() {}};
  const message = {value:"Please prepare architectural visualisations for our project.",focus() {}};
  const form = {
    querySelector:selector => ({
      ".form-status":status,"#c-email":email,'[type="submit"]':button,
      "#c-message":message,'[name="project_type"]':{value:"Studio portfolio"},
      '#c-name':{value:"Visitor"},'[name="website"]':{value:""}
    })[selector] || null,
    querySelectorAll:()=>[],
    addEventListener:(event,fn)=>{if(event==="submit")onSubmit=fn;},
    reset(){resetCount++;}
  };
  const doc = {documentElement:{lang:"cs"},getElementById:id=>id==="contact-form"?form:null};
  const inquiry = {
    t:key=>key,
    send:async()=> {
      submits++;
      if(kind==="saved") throw Object.assign(new Error("notification_unavailable"),{kind:"saved"});
      if(kind==="error") throw Object.assign(new Error("network_error"),{kind:"error"});
      return {ok:true};
    }
  };
  vm.runInNewContext(legacyFormCode+"\ninitForm();",{
    document:doc,location:{search:"",pathname:"/contact.html"},
    URLSearchParams,AtmosferiInquiry:inquiry,
    contactEnquirySource:()=>"websites-contact",referralCode:()=>null,Date
  },{timeout:1000});
  assert.equal(typeof onSubmit,"function");
  await onSubmit({preventDefault() {}});
  const first = {buttonDisabled:button.disabled,text:status.textContent,
    classes:status.className,resetCount};
  await onSubmit({preventDefault() {}});
  return {first,submits};
}

for (const runner of [startScenario,contactScenario]) {
  const saved=await runner("saved");
  assert.equal(saved.submits,1,"Server-confirmed saved enquiry must never be resubmitted");
  assert.equal(saved.first.text,"saved","Display the dedicated saved-without-notification message");
  assert(saved.first.classes.includes("is-saved"),"Stored-but-unnotified is a warning, not a generic error");
  assert.equal(saved.first.buttonDisabled,true,"Lock duplicate submit on confirmed storage");
  const error=await runner("error");
  assert.equal(error.submits,2,"Unknown failures must remain retryable");
  assert.equal(error.first.buttonDisabled,false);
  const success=await runner("success");
  assert.equal(success.submits,2,"Other successful submissions preserve old handler semantics");
  if(runner===startScenario)assert.equal(success.first.done,true,"Successful form must show confirmation");
  else assert.equal(success.first.resetCount,1,"Legacy success must reset form");
}
assert(start.includes(".s-status.is-saved { color: #956011; }"));
assert(css.includes(".form-status.is-saved { color: #956011; }"));
assert(site.includes("if (busy || alreadySaved) return;"));
assert(start.includes("if (busy || alreadySaved) return;"));
console.log("Enquiry saved-without-notification regression passed for both forms.");

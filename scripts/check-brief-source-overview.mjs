import assert from "node:assert/strict";
import fs from "node:fs";
import { briefOverview, briefRoute, briefService, briefDiscovery } from "../admin/src/lib/briefOverview.mjs";
const lead=(sales_stage,extra={})=>({
  created_at:"2026-11-28T12:00:00Z",sales_stage,mode:"web",
  guide_origin:null,pricing_package:null,language:"cs",won_amount_eur:null,...extra
});
const data=[
  lead("new"),
  lead("proposal",{guide_origin:"guide_digital"}),
  lead("won",{pricing_package:"portfolio",won_amount_eur:2400.5,language:"en"}),
  lead("won",{mode:"viz",guide_origin:"guides_hub",pricing_package:"launch",won_amount_eur:0,language:"de"}),
  lead("lost",{pricing_package:"launch",language:"nb"}),
  lead("won",{pricing_package:"practice",language:"fr"}),
  lead("test",{guide_origin:"guide_article",won_amount_eur:900000})
];
const stats=briefOverview(data,"all",Date.parse("2026-11-30T12:00:00Z"));
assert.equal(stats.submissions,6);
assert.deepEqual(stats.route.map(r=>[r.key,r.submissions,r.proposals,r.won]),[
  ["guide",2,1,1],["pricing",3,0,2],["unassigned",1,0,0]
]);
assert.deepEqual(stats.service.map(r=>r.submissions),[5,1,0,0]);
for(const [needs,expected] of [
  [["Website"],"web"],
  [["Visualisation"],"viz"],
  [["Film or 360° tour"],"viz"],
  [["Website","Visualisation"],"mixed"],
  [["Website","Film or 360° tour"],"mixed"],
  [["Not sure yet"],"other"],
  [[], "other"],
  [["Untrusted arbitrary option"],"other"]
]) {
  const b={mode:"web",source:"brief-builder",selected_needs:needs};
  assert.equal(briefService(b),expected,"Select actual service not transport fallback for "+needs);
}
assert.equal(briefService({mode:"viz",source:"brief-builder",selected_needs:null}),"viz",
  "Legacy briefs without selections must retain original mode");
assert.equal(briefService({mode:"web",source:"websites-contact",selected_needs:null}),"web",
  "Legacy website enquiries retain website category");
const mixed=lead("new",{source:"brief-builder",selected_needs:["Website","Visualisation"]});
const unspecified=lead("new",{source:"brief-builder",selected_needs:["Not sure yet"]});
const updated=briefOverview([...data,mixed,unspecified],"all",Date.parse("2026-11-30T12:00:00Z"));
assert.deepEqual(updated.service.map(r=>r.submissions),[5,1,1,1],
  "Mixed and unspecified leads must each have their own reporting group");
assert.equal(stats.route[1].wonCents,240050);
assert.equal(stats.route[0].valuedWins,1,"Zero is a known value");
assert.equal(stats.route[1].valuedWins,1,"Missing amount must not appear as revenue");
assert.equal(briefRoute({pricing_package:"untrusted",guide_origin:"https://example.test"}),"unassigned");
assert.equal(briefOverview(data,"30",Date.parse("2027-01-30T12:00:00Z")).submissions,0);
assert.equal(briefOverview(data,"90",Date.parse("2026-12-01T12:00:00Z")).submissions,6);
assert.equal(briefOverview([...data,lead("new",{created_at:"invalid"})],"30",Date.parse("2026-11-30T12:00:00Z")).submissions,6);
const page=fs.readFileSync("admin/src/pages/admin/AdminBriefs.tsx","utf8");
const component=fs.readFileSync("admin/src/components/admin/BriefSourceOverview.tsx","utf8");
assert(page.includes("<BriefSourceOverview briefs={briefs} />"));
assert(page.includes("quoted_amount_eur,won_amount_eur,selected_needs"),"Read saved selections from owner-only view");
assert(page.includes("serviceLabels[briefService(brief)]"),"Admin display must match report classifier");
const form=fs.readFileSync("start.html","utf8");
const match=form.match(/function publicInquiryMode\(needs\) \{[\s\S]*?\n    \}/);
assert(match,"Live frontend classifier must be present");
const sendMode=new Function(match[0]+"; return publicInquiryMode;")();
for(const [needs,expected] of [
  [["Website"],"web"],
  [["Visualisation"],"viz"],
  [["Film or 360° tour"],"viz"],
  [["Not sure yet"],"web"],
  [[], "web"],
  [["Website","Visualisation"],"web"]
]) assert.equal(sendMode(needs),expected,"Keep backend compatibility without misrouting visuals");
const sql=fs.readFileSync("supabase/migrations/20261130162500_atmosferi_brief_selected_needs.sql","utf8");
assert(sql.includes('security_invoker = true'),"Do not bypass private-row permissions");
assert(sql.includes("jsonb_typeof(details->'needs') = 'array'"),"Read only valid needs arrays");
assert(sql.includes("GRANT SELECT ON public.atmosferi_brief_pipeline TO authenticated"));
assert(component.includes('aria-pressed={period===key}'));
assert(component.includes("Není důkazem organické návštěvy"));
assert(!component.includes("localStorage")&&!component.includes("sendBeacon"));
console.log("First-party source grouping: passed.");

// Self-reported discovery stays separate from internal guide/pricing route.
const discovered=briefOverview([lead("new",{discovery_source:"chatgpt",guide_origin:"guide_digital"}),lead("won",{discovery_source:"perplexity",won_amount_eur:500}),lead("new",{discovery_source:"untrusted.example"}),lead("new"),lead("test",{discovery_source:"gemini"})],"all");
assert.equal(discovered.discovery.find(r=>r.key==="chatgpt").submissions,1);
assert.equal(discovered.discovery.find(r=>r.key==="perplexity").wonCents,50000);
assert.equal(discovered.discovery.find(r=>r.key==="unknown").submissions,2);
assert.equal(discovered.discovery.find(r=>r.key==="gemini").submissions,0);
assert.equal(discovered.route.find(r=>r.key==="guide").submissions,1);
assert.equal(briefDiscovery({discovery_source:"constructor"}),"unknown");
const select=form.match(/<select name="discovery_source">([\s\S]*?)<\/select>/);
assert(select&&select[1].startsWith('<option value="">Prefer not to say</option>'));
assert(!select[0].includes("required")&&!select[0].includes("selected"));
const discoveryFn=form.match(/function discoverySource\(value\) \{[\s\S]*?\n    \}/);
const classify=new Function(discoveryFn[0]+"; return discoverySource;")();
for(const k of ["chatgpt","gemini","perplexity","claude","copilot","other_ai","search","recommendation","social","other"])assert.equal(classify(k),k);
for(const k of ["",null,"https://example.test","constructor"])assert.equal(classify(k),undefined);
assert(form.includes('discovery_source: discoverySource(data.get("discovery_source"))'));
assert(page.includes("selected_needs,discovery_source"));
assert(component.includes("vlastní odpověď")&&component.includes("není měřením návštěvnosti"));
const sourceSql=fs.readFileSync("supabase/migrations/20261201105740_atmosferi_brief_self_reported_discovery.sql","utf8");
assert(sourceSql.includes("security_invoker = true")&&sourceSql.includes("ELSE NULL END AS discovery_source"));
console.log("Optional self-reported AI discovery and enquiry grouping: passed.");

import assert from "node:assert/strict";
import fs from "node:fs";
import { briefOverview, briefRoute } from "../admin/src/lib/briefOverview.mjs";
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
assert.deepEqual(stats.service.map(r=>r.submissions),[5,1,0]);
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
assert(component.includes('aria-pressed={period===key}'));
assert(component.includes("Není důkazem organické návštěvy"));
assert(!component.includes("localStorage")&&!component.includes("sendBeacon"));
console.log("First-party source grouping: passed.");

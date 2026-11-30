import assert from 'node:assert/strict';
import fs from 'node:fs';
const app=fs.readFileSync('admin/src/App.tsx','utf8');
const layout=fs.readFileSync('admin/src/layouts/AdminLayout.tsx','utf8');
const dash=fs.readFileSync('admin/src/pages/admin/AdminDashboard.tsx','utf8');
const page=fs.readFileSync('admin/src/pages/admin/AdminBriefs.tsx','utf8');
const sql=fs.readFileSync('supabase/migrations/20261130114000_atmosferi_brief_sales_pipeline.sql','utf8');
assert(app.includes('<Route path="/poptavky" element={<AdminBriefs />} />'));
assert(layout.includes('label: "Poptávky", href: "/poptavky"'));
assert(dash.includes("navigate('/poptavky')"));
assert(page.includes('.from("atmosferi_brief_pipeline")'));
assert(page.includes('.from("project_briefs")'));
assert(page.includes('sales_notes')&&page.includes('sales_stage'));
const financials=fs.readFileSync('admin/src/components/admin/BriefFinancials.tsx','utf8');
assert(page.includes('BriefFinancialSummary briefs={briefs}'), 'Pipelines show correct business outcomes');
assert(page.includes('onSave={values => mutation.mutate'), 'Save through existing owner-only update');
assert(page.includes('quoted_amount_eur,won_amount_eur'), 'Read both money fields from private view');
assert(page.includes('won_amount_eur"'), 'Mutation permits won amount');
assert(financials.includes('sales_stage === "proposal"') && financials.includes('sales_stage === "won"'),
  'Money metrics only include eligible stages');
assert(financials.includes('knownProposals.length ?') && financials.includes('knownWins.length ?'),
  'Unknown value must show Nezadáno instead of invented zero');
const parserStart=financials.indexOf('export const parseEuroAmount = (raw: string)');
const parserBodyStart=financials.indexOf('=> {',parserStart)+4;
const parserBodyEnd=financials.indexOf(String.fromCharCode(10)+'};',parserBodyStart);
assert(parserStart>=0 && parserBodyStart>3 && parserBodyEnd>parserBodyStart,'Amount parser source not found');
const parseMoney=new Function('raw',financials.slice(parserBodyStart,parserBodyEnd));
for (const [input,expected] of [['2400',2400],['2 400,50',2400.5],['0',0],['',null],['-30','invalid'],['12.345','invalid'],['1e6','invalid'],['1000000001','invalid']]) {
  assert.equal(parseMoney(input),expected,'Amount parser regression for '+input);
}
const sqlMoney=fs.readFileSync('supabase/migrations/20261130163000_atmosferi_brief_financial_outcomes.sql','utf8');
assert(sqlMoney.includes('numeric(12,2)') && sqlMoney.includes('security_invoker = true'));
assert(sqlMoney.includes('GRANT UPDATE (quoted_amount_eur, won_amount_eur)'));
assert(sqlMoney.includes('BETWEEN 0 AND 1000000000'));
assert(page.includes('isDue = (brief: Brief, today: string)') && page.includes('isUnreviewed = (brief: Brief)'));
assert(page.includes('next_action_on: e.target.value || null'));
assert(page.includes('.select("id").single()'), 'Update needs read-back confirmation');
assert(page.includes('filter === "due"') && page.includes('filter === "unreviewed"'));
const followup=fs.readFileSync('supabase/migrations/20261130133000_atmosferi_brief_next_action.sql','utf8');
assert(followup.includes('ADD COLUMN IF NOT EXISTS next_action_on date'));
assert(followup.includes('security_invoker = true'));
assert(followup.includes('GRANT UPDATE (next_action_on)'));

assert(!page.includes('ip_hash') || page.includes('excludes IP hashes'));
assert(page.includes('limit(300)'));
assert(sql.includes('security_invoker = true'));
assert(sql.includes('FOR SELECT TO authenticated')&&sql.includes('FOR UPDATE TO authenticated')&&sql.includes('WITH CHECK'));
assert(sql.includes('GRANT UPDATE (sales_stage,sales_notes,sales_updated_at)'));
console.log('Atmosferi private brief pipeline QA passed.');

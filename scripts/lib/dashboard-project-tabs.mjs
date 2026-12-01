import {listProjects,projectCountries} from './custom-projects.mjs';
import {readProjectSetting} from './de-agency-plan.mjs';
import {markets} from './business-lead-markets.mjs';

export const projectOption=code=>({code,name:markets[code]?.[1]||code});
export function projectPhase(db,p,projectWebBusy){
  if(!p.on)return 'paused';
  const loading=Object.values(readProjectSetting(db,'project_catalog_'+p.slug)||{}).some(v=>v?.status==='loading');
  const searching=db.prepare(`select 1 from scraper_profiles s join scraper_tasks t on t.profile=s.id where s.enabled=1 and t.done=0 and json_extract(s.config,'$.project')=? limit 1`).get(p.slug);
  return loading||searching||projectWebBusy===p.slug?'working':'idle';
}
export function addProjectTabs(db,state,projectWebBusy){
  for(const p of listProjects(db))state.projects[p.slug]={name:p.name,custom:true,on:p.on,countries:p.countries,phase:projectPhase(db,p,projectWebBusy),available:projectCountries.map(projectOption)};
  return state;
}

// Read-only validation: public EASA catalogue + existing configured country lists.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import vm from 'node:vm';
import {parseEasaBulletins} from '../apps/worker/src/official-status-adapters.js';
import {normalizeStatusFeedItems} from '../apps/worker/src/status-feed-runner.js';
import {toPublicStatusSignal,evaluateCountryStatuses,createCountryStatusClassifier} from '../apps/shared/status-signal-policy.js';
const now=Date.now(),source={id:'easa-czib',name:'EASA Conflict Zone Information Bulletins'};
const response=await fetch('https://www.easa.europa.eu/en/domains/air-operations/czibs?cz_status=2518',{signal:AbortSignal.timeout(15000),redirect:'error'});
if(!response.ok)throw Error('EASA temporarily unavailable');
const html=await response.text(),raw=parseEasaBulletins(html,source,now),normalized=normalizeStatusFeedItems(raw).items;
const items=normalized.map(row=>toPublicStatusSignal(row,now)).filter(Boolean);
const assessments=evaluateCountryStatuses(items,undefined,now);
const code=await readFile(new URL('../dev/assets/js/essential.js',import.meta.url),'utf8');
const declaration=code.match(/const REGION_COUNTRY_HINTS = \{[\s\S]*?\n\};/)?.[0];if(!declaration)throw Error('Region configuration unavailable');
const regions=vm.runInNewContext(declaration+';REGION_COUNTRY_HINTS'),all=[...new Set(Object.values(regions).flat())],classify=createCountryStatusClassifier();
const regionalEvaluations=Object.entries(regions).map(([id,countries])=>{
  const configured=id==='global'?all:countries,rows=evaluateCountryStatuses(items,configured,now,classify),statuses={};
  for(const row of rows)statuses[row.status]=(statuses[row.status]||0)+1;
  return {region:id,configuredCountries:configured.length,evaluationCount:rows.length,statuses,insufficientCountries:[...new Set(rows.filter(r=>r.status==='limited_data').map(r=>r.country))]};
});
const report={checkedAt:new Date(now).toISOString(),httpStatus:response.status,rawBulletins:raw.length,retained:normalized.length,publicSignals:items.length,
  classifications:assessments.filter(e=>e.status!=='limited_data').map(e=>({country:e.country,domain:e.domain,status:e.status})),regionalEvaluations};
await mkdir(new URL('../.generated/',import.meta.url),{recursive:true});await writeFile(new URL('../.generated/country-status-live-verification.json',import.meta.url),JSON.stringify(report,null,2));
console.log(JSON.stringify({httpStatus:response.status,rawBulletins:raw.length,retained:normalized.length,publicSignals:items.length,classifications:report.classifications,regions:regionalEvaluations.map(({insufficientCountries,...r})=>r)},null,2));

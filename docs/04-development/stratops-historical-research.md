# Historical research and source recovery

Theater Intelligence and Operational Reports can show annual research observations from 2015–2024. The browser reads a cached API snapshot when the research section is opened. The worker collects only when the one-shot research command is run. Source data never enter the incident, live map, alert, or replay tables. These indicators provide historical context and have no effect on escalation scores.

| Integration | Measures and bounds | Access and reuse |
| --- | --- | --- |
| World Bank Indicators API, WDI source 2 | UCDP battle-related death estimates, undernourishment, firms experiencing outages, electricity access, civil carrier departures, real GDP per capita. The shared research catalogue lists the 26 selected economies. | Free and no API key. Used series were checked for CC BY 4.0 on their indicator pages. Original producers are credited in the interface. [API access](https://datahelpdesk.worldbank.org/knowledgebase/articles/889392-about-the-indicators-api), [battle-related deaths](https://data.worldbank.org/indicator/VC.BTL.DETH), [undernourishment](https://data.worldbank.org/indicator/SN.ITK.DEFC.ZS), [outages](https://data.worldbank.org/indicator/IC.ELC.OUTG.ZS), [electricity](https://data.worldbank.org/indicator/EG.ELC.ACCS.ZS), [departures](https://data.worldbank.org/indicator/IS.AIR.DPRT), [GDP](https://data.worldbank.org/indicator/NY.GDP.PCAP.KD). |
| UNHCR Refugee Population Statistics Database | Global end-of-year stock of refugees under UNHCR’s mandate. The collector omits origin, asylum and demographic breakdowns. | Open population endpoint. CC BY 4.0 with required UNHCR credit and supplemental terms. The adapter retains the refugee measure and omits IDMC and UNRWA series. [API](https://api.unhcr.org/docs/refugee-statistics.html), [dataset terms](https://www.unhcr.org/terms-use-datasets). |
| NOAA/NSIDC Sea Ice Index v4 | September Northern Hemisphere extent over the historical window, from passive microwave satellite observations. Values are in million square kilometres. | The published data page requires citation. The adapter uses the index’s aggregate monthly CSV. [Dataset and citation](https://nsidc.org/data/g02135/versions/4), [data policy](https://nsidc.org/data/data-policies). |

The civil aviation series has no aircraft-type breakdown. Enterprise Surveys measure interruptions experienced by firms in survey years. The chart preserves survey gaps. The sea ice series supplies an environmental record without imagery or asset positions. Unknown values display as **No data**, while explicit zeros remain zero. The country view compares two economies on the same indicator and scale.

## Existing source recovery

The managed registry still gates news reuse, endpoint validation and article paths. UN News and ReliefWeb retain their licensing and application-name gates. For the separately licensed research series, published data terms provide reuse authorization without per-source approval.

- A missing token in the existing UCDP event adapter previously triggered a predictably unauthorized request. The worker now stops at configuration diagnostics. The historical adapter reads the separately licensed annual WDI series through its public endpoint. The existing event feed still requires the provider-issued token. [UCDP data and citations](https://ucdp.uu.se/Downloads/), [token and quotas](https://ucdp.uu.se/apidocs/).
- The Sources dashboard had treated an explicit article source ID as proof of shared publisher attribution, even where only one feed used it. The count stays attributed to that feed unless it is explicitly shared or multiple registry entries use the same source ID.
- Explicit rights holds, absent credentials, failed requests, cooldowns, missing worker telemetry and healthy feeds with no retained stories are distinct outcomes. Diagnostics from past source audits are dated observations. The current environment does not establish which deployed feeds now yield more records.

SIPRI military spending and arms transfers have commercial reuse restrictions, including on the corresponding WDI pages. Those series are excluded. [SIPRI terms](https://www.sipri.org/about/terms-and-conditions), [WDI military spending terms](https://data.worldbank.org/indicator/MS.MIL.XPND.GD.ZS), [WDI arms-import terms](https://data.worldbank.org/indicator/MS.MIL.MPRT.KD).

## Deployment requirements

1. Apply [the additive SQL migration](supabase-research-snapshots.sql) through the approved migration process. It adds service-role-only snapshot storage and an atomic refresh claim. Existing data require no backfill.
2. Release the reviewed backend and StratOps app from the same approved revision. Run the existing release preflight with `scripts/release-stratops.ps1 -Backend -App -ExpectedCommit <approved-sha> -DryRun`. The API, worker and operational frontend need the change.
3. On the existing worker host, with the approved Supabase service-role configuration loaded, run `npm run research:once --prefix apps/worker` from the released repository root. Use the existing production worker environment selection. The command exits nonzero if a provider or storage operation fails. Successful snapshots are refreshed at most every 30 days, with a 24-hour retry floor.
4. Check Historical research in Sources, Theater Intelligence and Operational Reports. Confirm collection timestamps, counts, attribution and missing observations before reporting production availability.

## Changed files

| Area | Files |
| --- | --- |
| Shared catalogue | `apps/shared/stratops-research.js` |
| Worker | `apps/worker/package.json`, `apps/worker/src/index.js`, `apps/worker/src/collect-research.js`, `apps/worker/src/research-once.js` |
| API and Sources | `apps/api/src/research-snapshots.js`, `apps/api/src/routes.events.js`, `apps/api/src/audience-source-summary.js`, `apps/api/src/audience-admin/admin.js`, `apps/api/src/audience-admin/index.html` |
| Operational interface | `dev/assets/js/essential.js`, `dev/assets/js/supabase.js`, `dev/assets/js/warzone-research-view.js`, `dev/assets/css/warzone-components.css`, `dev/partials/component-templates.html`, `dev/partials/widgets.html`, `dev/partials/popups.html` |
| Verification | `apps/worker/test/historical-research.test.js`, `apps/api/test/audience-source-summary.test.js` |
| Database and release | `docs/04-development/supabase-research-snapshots.sql` and this document |

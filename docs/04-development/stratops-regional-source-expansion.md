# Regional news source rollout

The supplied `StratOps_Regional_Source_Candidates.csv` contains 55 entries. The seven `validate_for_context` rows received the priority checks. The workstation proxy rejected the bounded direct requests before they reached the publishers. The research browser could open publisher documentation but did not expose any of the seven raw feeds. XML parsing and publication freshness therefore remain unverified for every new feed. A publisher page with recent headlines does not establish RSS availability. No new source is scheduled by default.

## Priority candidates

| Region | Candidate | Decision |
| --- | --- | --- |
| Latin America | MercoPress | Configured inactive. The publisher permits site updates with a link to the original story. Verify raw RSS and the article path before activation. [Publisher RSS page](https://en.mercopress.com/feeds) |
| Africa | AllAfrica Business and Economy | Configured inactive. Headlines only, with credit and original links. The parser requires a byline. If the RDF omits credit or carries conflicting rights notices, keep the feed inactive. [Publisher RSS terms](https://allafrica.com/misc/tools/rss.html) |
| West Africa | AllAfrica French | Held. The supplied RDF could not be verified, and the existing English relevance and tactical guard does not establish safe French filtering. [Publisher RSS terms](https://allafrica.com/misc/tools/rss.html) |
| Southeast Asia | ANTARA English | Configured inactive. The publisher documents the feed and its use in complementing other sites. Only attributed headlines and original links are eligible. [Publisher RSS documentation](https://en.antaranews.com/rss/) |
| Africa | Africanews English | Held. The RSS and embed page establishes availability as a published service, but the reuse scope for storing headlines in this dashboard remains unresolved. [Publisher feed and widgets](https://www.africanews.com/page/widgets/) |
| South America | Agência Brasil latest | Held. The agency distinguishes editorial reproduction from commercial uses and flags partner material for separate review. The raw feed also remains unverified. [Publisher reuse policy](https://agenciabrasil.ebc.com.br/sobre) |
| North America | Global Affairs Canada | Held. The department generally requires written permission for commercial redistribution unless otherwise specified. No applicable permission for this feed was verified. [Department terms](https://international.canada.ca/en/global-affairs/privacy) |

No restoration met the XML, freshness and permission bar in this environment. Existing administrative disables stay in effect. Al Jazeera stays in its existing family, and the exact general/conflict RSS match continues to share a download through the existing cache. The two Pravda URLs and seven Global Voices country alternatives stay out of the schedule because the supplied CSV identifies existing publisher families and there is no measured incremental coverage. The seven optional alternatives, including the more narrowly scoped MercoPress and ANTARA feeds, were left inactive for the same reason. Duplicate configurations removed in this pass **zero**. New duplicate schedulers added **zero**.

The remaining CSV inventory stays held as supplied. Permission holds cover Premium Times, Sudan Tribune, Dabanga, Kathmandu Post, The Times of Central Asia, OC Media, Yonhap, Focus Taiwan, The Japan Times, CNA, RNZ, Jamaica Gleaner, Havana Times, CTV and Hellenic Shipping News. Unresolved endpoints cover Daily Mirror Sri Lanka, Eurasianet, The Conversation Australia, Global News and Open Newswire. The seven requested Telegram channels, Khor Fakkan, OSINT613 and WarStrikes remain outside collection. Khor Fakkan lacks a valid channel URL. The WarStrikes RSS URL was not retrievable and the published API requires a key and entitlements. The broader publisher list does not authorize speculative endpoints or establish commercial reuse rights. [WarStrikes API documentation](https://warstrikes.com/docs/)

Four existing UN News feeds are now on hold pending confirmation of a signed online reuse licence. ReliefWeb's existing application approval and configuration gates still apply. [UN Delegates Handbook](https://documents.un.org/api/symbol/access?l=en&s=ST%2FCS%2F74%2FRev.1&t=pdf#page=54) · [ReliefWeb API documentation](https://apidoc.reliefweb.int/index.html)

## Before and after

Counts below are checked-in conflict registry definitions. They are not live worker health, effective feature flags, or measures of retained geographic coverage.

| Registry scope | Configured before | Configured after | Default enabled before | Default enabled after |
| --- | ---: | ---: | ---: | ---: |
| All conflict definitions | 174 | 177 | 108 | 104 |
| RSS only | 164 | 167 | 106 | 102 |
| Latin America candidate scope | 0 | 1 | 0 | 0 |
| Africa | 6 | 7 | 4 | 3 |
| Southeast Asia candidate scope | 0 | 1 | 0 | 0 |
| Global | 87 | 87 | 58 | 57 |
| Asia-Pacific | 1 | 1 | 1 | 0 |
| Americas | 3 | 3 | 3 | 2 |

The supplied historical comparison gives 3,443 fetched and 174 accepted after deduplication, a difference of 3,269. The underlying cycle breakdown was not supplied. The difference cannot be assigned to duplicates, syndication or any other reason from those two totals. The Sources tab now reports prospective measured reasons separately, including within-feed and cross-feed URL duplicates, forwarded Telegram copies, missing dates, expiry, relevance, invalid entries, failed sources and source parse failures. Unclassified differences stay visible. Syndicated reporting under distinct URLs is not measured as URL duplication. Existing incident correlation is unchanged. Publication windows count stored or feed evidence as labelled, and shared attribution is excluded from regional retained totals where overlap prevents reliable allocation.

## Operations and deployment

The worker reads the existing state table once per scheduled conflict cycle. Region interleaving keeps earlier collection slots available to different scopes without changing frequency or concurrency. Context RSS uses bounded bodies, conditional validators when supplied, and the existing minimum one-hour interval per source. No article pages or media are fetched by the probe. Manual tests are limited to one at a time, one start per minute, with a 15-minute per-source result cache. Enabling all three staged sources could add up to three context RSS requests per hour and qualifying entries to the existing storage workload. There are no new providers, credentials, subscriptions or infrastructure.

Apply the RPC migration on the approved production database **only after release approval**. It uses the existing `worker_state` and Audience Administration audit tables.

```powershell
psql -v ON_ERROR_STOP=1 -f .\docs\04-development\stratops-conflict-source-controls.sql
$releaseCommit = (git rev-parse HEAD).Trim()
.\scripts\release-stratops.ps1 -Backend -ExpectedCommit $releaseCommit -DryRun
.\scripts\release-stratops.ps1 -Backend -ExpectedCommit $releaseCommit -Execute
```

The API and worker must use the same database. Keep the existing `STRATOPS_ADMIN_WORKER_PORT` and `STRATOPS_LOCAL_HEALTH_DIAGNOSTICS=true` configuration for the loopback-only diagnostics. After the first scheduled conflict cycle, the existing Sources tab can manage approved conflict news sources. General, status, credential-gated and held sources are status-only. Test a staged public RSS feed in Sources and review its reported date, 72-hour count and eligible count. Enabling a staged feed requires a successful test with recent eligible entries in the preceding 24 hours. Changes apply on the next scheduled cycle. A feed that is accessible but empty remains visible as such. Run the accompanying SQL fixture only against a disposable database.

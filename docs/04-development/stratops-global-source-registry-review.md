# Global source registry review

The [supplied registry](stratops-global-source-registry.json) contains 150 candidate entries. This review used that list, the existing general, conflict and status definitions, and targeted endpoint and publisher checks. The original catalogue remains intact. Publisher aliases and existing disabled adapter definitions count as overlaps. A website or RSS directory alone does not become a collection endpoint.

| Candidate region | Listed | Added and enabled | Existing overlap | Endpoint unavailable | Excluded | Unverified |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| South Asia | 24 | 0 | 4 | 0 | 1 | 19 |
| East Asia & Pacific | 22 | 0 | 3 | 0 | 0 | 19 |
| Central Asia | 10 | 0 | 1 | 0 | 0 | 9 |
| Middle East & Gulf | 10 | 0 | 3 | 0 | 0 | 7 |
| Levant & Eastern Mediterranean | 10 | 0 | 1 | 0 | 0 | 9 |
| Ukraine & Eastern Europe | 9 | 0 | 4 | 0 | 1 | 4 |
| Europe | 10 | 0 | 4 | 0 | 0 | 6 |
| Africa | 15 | 0 | 0 | 0 | 0 | 15 |
| North America | 8 | 0 | 3 | 0 | 0 | 5 |
| Central America & Caribbean | 8 | 0 | 0 | 0 | 0 | 8 |
| South America | 9 | 0 | 0 | 1 | 0 | 8 |
| Oceania | 8 | 0 | 0 | 0 | 0 | 8 |
| Global humanitarian | 4 | 1 | 1 | 0 | 1 | 1 |
| Telegram | 3 | 0 | 0 | 0 | 3 | 0 |
| **Total** | **150** | **1** | **24** | **1** | **6** | **118** |

Each candidate appears once in the totals. The absence of a new regional general-news feed reflects unresolved endpoint, reuse or geographic suitability checks.

- **Existing overlap** covers candidate IDs 1, 6, 8, 15, 25, 35, 45, 56, 57, 59, 66, 67, 77, 78, 79, 81, 86, 87, 88, 91, 111, 112, 115 and 145. Dawn, BBC and Deutsche Welle returned feed XML. The supplied Daily Star URL redirected and its existing definition stays disabled. BBC matched the same feed path across HTTP and HTTPS. ReliefWeb already has a conflict adapter and a separate disasters feed. Its conflict adapter needs a publisher-approved application name and rights review of contributed material. [ReliefWeb API requirements](https://apidoc.reliefweb.int/index.html)
- **Excluded** are The Hindu (10), Civil Georgia (84), UNHCR (146), and all three Telegram entries (148–150). The Hindu feed returned XML, but its terms did not establish permission for this republication. Civil Georgia and UNHCR publish restrictive reuse terms. The Telegram candidates lack verified rights and reliable filtering for tactical or precise operational reports. [The Hindu terms](https://www.thehindu.com/termsofuse/), [Civil Georgia terms](https://civil.ge/terms-and-conditions), [UNHCR terms](https://www.unhcr.org/contact-us/terms-and-conditions-use/)
- **Endpoint unavailable** covers Agência Brasil (129) for the tested human-rights RSS URL, which returned HTTP 404. This finding covers that URL only. The publisher's more recent reuse guidance also distinguishes its own articles from partner material and calls for separate commercial permission. [Publisher RSS directory](https://agenciabrasil.ebc.com.br/feed/), [Publisher reuse guidance](https://acessoainformacao.ebc.com.br/participacao-social/ouvidoria/relatorios/relatorios-da-ouvidoria/2023-04.pdf#page=38)
- **Unverified** covers the other 118 entries, including IFRC. The submitted catalogue commonly supplies a homepage without a feed. South Asia, Central Asia, Africa and Central America/Caribbean remain the priority for regional admission when a publisher endpoint and applicable permission can both be verified.

## Active source

UN News (144) is one global humanitarian RSS source through the existing conflict RSS adapter. The endpoint returned HTTP 200 and parsed 30 entries. The sampled feed had no entries inside the 72-hour window, so the probe validates access and format but provides no evidence of new regional coverage. The official feed's story link format redirects on the publisher domain to the canonical public story. The integration preserves the publisher's original publication timestamp and named attribution and links back to that canonical story. Site guidance invites attributed reuse. The adapter retains a qualifying headline and article link, and omits article bodies, excerpts and multimedia. [UN News reuse guidance](https://news.un.org/en/content/navigate-news), [UN-produced news and RSS](https://www.un.org/de/delegate/page/un-news-outlets)

The source uses the current conflict cycle with one attempt per hour of worker uptime, no retries and at most eight qualifying records per response. It uses the existing source backoff, URL deduplication and database batching. It does not schedule extra jobs or fetch article pages. The adapter rejects tactical language and coordinates in both the headline and the supplied narrative and accepts only direct UN story links after normalization. Stored context has no map point, cannot become an incident, and does not supply cross-publisher corroboration via near-duplicate headlines. No existing source interval, retention policy or membership check changes.

No additional paid APIs, services or schema changes are required. The maximum added publisher traffic in steady state is 24 attempts per day from the existing single worker. Production resource impact and sustained coverage remain unmeasured. Roll out the reviewed source changes through the normal Git pull and affected-service restart workflow. Both `warzone-worker` and `warzone-api` need the change for ingestion and named attribution respectively. No frontend publication is needed for this change.

## Public-news expansion

Six feeds join the existing hourly context collection. Endpoint evidence came from publisher directories and existing RSS readers because the workstation proxy blocked direct XML checks. These results verify the published feed addresses and independent reader availability, with direct EC2 fetch and coverage measurements still pending.

| Enabled feed | Scope | Endpoint and reuse evidence |
| --- | --- | --- |
| UN News Asia-Pacific | South and Southeast Asia, the wider Asia-Pacific and Oceania | [Reader check](https://feeder.co/discover/ffc94cf9d0/news-un-org-en) and [UN News reuse guidance](https://news.un.org/en/content/navigate-news) |
| UN News Africa | Africa | [Reader check](https://feeder.co/discover/c8932e6e4a/news-un-org-en) and [UN News reuse guidance](https://news.un.org/en/content/navigate-news) |
| UN News Americas | Americas, including South America | [Reader check](https://feeder.co/discover/fc4791c524/news-un-org-en) and [UN News reuse guidance](https://news.un.org/en/content/navigate-news) |
| Global Voices | Global English reporting | [Reader check](https://feeder.co/discover/598520d533/globalvoices-org) and [attribution policy](https://globalvoices.org/about/global-voices-attribution-policy/) |
| Global Voices Central Asia & Caucasus | Central Asia and Caucasus | [Regional feed check](https://atlasflux.saynete.com/atlas_des_flux_rss_ang_territory_central_asia.htm) and [publisher directory](https://globalvoices.org/feeds/) |
| New Zealand Government (Beehive) | New Zealand and Pacific public information | [Publisher endpoint](https://www.beehive.govt.nz/feeds), [independent feed use](https://www.nzecon.co.nz/sources) and [Crown reuse terms](https://www.beehive.govt.nz/copyright) |

New feeds collect original titles, source publication times, canonical publisher links and available public bylines. Global Voices requires an author credit for every accepted item. Excerpts and media are omitted. Items outside the 72-hour window and feeds' tactical text are rejected. A feed's regional scope describes collection coverage and does not assign an article's country. Context items are excluded from incident promotion and geographic repair. Overlapping editions share a stable publisher ID and deduplicate by canonical URL without counting as corroboration.

The six feeds have a steady-state ceiling of 144 additional attempts per 24 hours in the existing worker process. They make no article-page requests or immediate retries. Existing provider backoff, source cooldowns and batch writes still apply.

ReliefWeb's reports API remains disabled by default and now also requires `RELIEFWEB_APPROVED_APPNAME` before access. The separate disasters RSS definition is disabled pending approval. The Daily Star redirect, Agência Brasil's 404 and SAnews remain unresolved feed or reuse checks. VOA's South and Central Asia feed needs an item-level rights check for third-party material. The Conversation's republication requirements, including its audience counter, do not fit this metadata-only integration. The Canadian directories remain outside this regional expansion. [ReliefWeb](https://apidoc.reliefweb.int/index.html) · [SAnews feed and reuse](https://www.sanews.gov.za/content/sa-news) · [VOA usage guidance](https://www.usagm.gov/work-with-us/content-requests/voa/) · [The Conversation guidelines](https://theconversation.com/uk/republishing-guidelines)

The existing general-feed definitions for Reuters and AP (nonresolving feed hosts), ISW and Janes (404), and Iran International (HTML in place of RSS) remain disabled. The targeted review did not establish a working publisher-approved replacement for those records.

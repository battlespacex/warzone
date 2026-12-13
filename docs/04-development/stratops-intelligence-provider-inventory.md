# StratOps intelligence provider inventory

This snapshot covers the two configured intelligence registries. `On` means the registry enables the entry; deployment feature flags, credentials, source-registry restrictions, and provider cooldown can still prevent a fetch. `Stored` is the number of relevant conflict rows with that primary source ID and a publication time in the 72 hours ending 2026-12-13 18:23:48 UTC. Contributions lost to deduplication or stored only in the general pipeline are excluded. A dash means that this measurement does not cover the lane. A zero does not establish endpoint failure or lack of relevant reporting.

One general collection cycle runs on the existing five-minute cron. General RSS uses three concurrent workers and a 30-item processing cap per feed. GDELT shares one serial queue, rotating first claim and shared cooldown. The nine configured DOC requests run on that same cron, with up to 50–75 results per query and five seconds between request starts. Registry poll suggestions in the table are configuration metadata for these scheduled general cycles; they do not create individual general or GDELT polling loops. Tracking and status adapters with dedicated schedules still use their existing loops. The conflict cycle defaults to 15 minutes with an existing one-minute minimum override. Static registry-on totals are 98/119 conflict records and 87/94 general records. Some independently scheduled status, tracking, or siren adapters appear in the same general registry.

## Access and evidence

| Adapter | Access and limits | Geography and language | Availability and permitted use |
| --- | --- | --- | --- |
| Conflict/general RSS | Existing configured public RSS or Atom; no generic login. Provider-specific terms apply; default conflict retries in the table are in addition to the initial request. | Coverage and likely language depend on the actual feed. Global labels indicate intended scope, not verified geographic breadth. Existing scoring relies mainly on English feed text. | A nonzero stored figure is evidence of a retained contribution in the sampled window. It does not certify the current endpoint, uptime, or redistribution rights. No new feeds or body republication were approved. |
| Live HTML | Existing public Middle East Eye adaptation; bounded site retry and download settings. | Middle East, English editorial coverage. | Recorded live rows show prior use. Site availability and permissions must be checked at the time of use. |
| Telegram | Existing public channel or authorized session, according to the adapter. No bypass. | Channel-specific, with linguistic and source attribution bias. | Channel access and redistribution rights vary. A stored row establishes prior contribution only. |
| GDELT DOC | Existing free keyless endpoint; no paid GDELT Cloud APIs. | Translated search index across 65 supported languages. A result's original headline may still require language-aware classification. Index time and publisher geography are unsuitable as incident evidence. | Published service behavior describes a five-second throttle; eligibility and uptime are runtime observations. Index access does not grant article redistribution rights. [GDELT DOC documentation](https://blog.gdeltproject.org/gdelt-doc-2-0-api-debuts/) |
| ReliefWeb | Optional worker path, default off, with a previously approved appname required by the provider. | Humanitarian scope. Coverage reflects humanitarian publication networks, with delays between original publication and indexing. | No new access or startup flag verified. Content is governed by ReliefWeb and original publisher terms. [ReliefWeb API documentation](https://apidoc.reliefweb.int/) |
| UCDP / ACLED / News APIs | Dataset and endpoint terms apply. UCDP and ACLED public-facing data endpoints can require authorized tokens. The optional conflict registry lists adapters which are not connected to the active conflict collector. | Coded events and publication/indexing delays differ from news feeds. | Credential validity and terms for commercial redistribution were not verified. |
| Reddit / X | Existing adapter contracts and configured approval gates. X requires the existing explicitly authorized token and quota. | English-biased by its configured Reddit communities; X depends on configured queries. | No new authenticated calls were made. Presence in the registry does not establish use. |
| Official status / notices / cyber, remote sensing, and tracking | Existing adapters and credentials; several are serviced on separate schedules. | Provider-area or global depending on purpose. | Not compared against raw conflict contributions. Current feed status cannot substitute for conflict-collection health. |

## Conflict registry

| Source ID | Adapter | Host | Configured geography | Category | Registry | Retry attempts | Stored |
| --- | --- | --- | --- | --- | --- | ---: | ---: |
| crisisgroup-global | rss | www.crisisgroup.org | global | conflict-analysis | On | 0 | 0 |
| war-on-the-rocks | rss | warontherocks.com | global | conflict-analysis | On | 0 | 1 |
| twz-feed | rss | www.twz.com | global | defense-tech | On | 0 | 4 |
| breaking-defense-feed | rss | breakingdefense.com | global | defense-tech | On | 0 | 4 |
| defence-blog-feed | rss | defence-blog.com | global | defense-tech | On | 0 | 11 |
| overt-defense-feed | rss | www.overtdefense.com | global | defense-news | On | 0 | 0 |
| defense-advancement-feed | rss | www.defenseadvancement.com | global | defense-tech | On | 0 | 0 |
| army-technology-feed | rss | www.army-technology.com | global | land | On | 0 | 1 |
| airforce-technology-feed | rss | www.airforce-technology.com | global | air | On | 0 | 0 |
| naval-technology-feed | rss | www.naval-technology.com | global | naval | On | 0 | 0 |
| defense-news-home | rss | www.defensenews.com | global | defense-news | On | 0 | 4 |
| defense-news-global | rss | www.defensenews.com | global | defense-news | On | 0 | 0 |
| defense-news-industry | rss | www.defensenews.com | global | defense-tech | On | 0 | 0 |
| defense-news-air | rss | www.defensenews.com | global | air | On | 0 | 0 |
| defense-news-land | rss | www.defensenews.com | global | land | On | 0 | 0 |
| defense-news-naval | rss | www.defensenews.com | global | naval | On | 0 | 0 |
| defense-news-space | rss | www.defensenews.com | global | space | On | 0 | 0 |
| defense-news-unmanned | rss | www.defensenews.com | global | defense-tech | On | 0 | 0 |
| defense-news-pentagon | rss | www.defensenews.com | global | official-military | On | 0 | 0 |
| defense-news-congress | rss | www.defensenews.com | global | defense-policy | On | 0 | 0 |
| naval-news-feed | rss | www.navalnews.com | global | naval | On | 0 | 3 |
| usni-news-feed | rss | news.usni.org | global | naval | On | 0 | 2 |
| army-recognition-land | rss | armyrecognition.com | global | land | Off | 0 | 0 |
| army-recognition-naval | rss | armyrecognition.com | global | naval | Off | 0 | 0 |
| army-recognition-aerospace | rss | armyrecognition.com | global | air | Off | 0 | 0 |
| the-diplomat-asia-defense | rss | thediplomat.com | asia-indo-pacific | regional-defense | On | 0 | 0 |
| livefist-defense | rss | www.livefistdefence.com | india | regional-defense | On | 0 | 0 |
| idrw-feed | rss | idrw.org | india | regional-defense | On | 0 | 11 |
| indian-defense-news | rss | www.indiandefensenews.in | india | regional-defense | On | 0 | 6 |
| quwa-feed | rss | quwa.org | pakistan-middle-east | regional-defense | On | 0 | 1 |
| china-arms-feed | rss | www.china-arms.com | china | regional-defense | On | 0 | 0 |
| china-defense-blog | rss | china-defense.blogspot.com | china | regional-defense | On | 0 | 0 |
| uk-defense-journal | rss | ukdefencejournal.org.uk | uk-europe | regional-defense | On | 0 | 3 |
| air-space-forces-feed | rss | www.airandspaceforces.com | global | air-space | On | 0 | 2 |
| bbc-world | rss | feeds.bbci.co.uk | global | global-news | On | 0 | 0 |
| bbc-middle-east | rss | feeds.bbci.co.uk | middle-east | regional-conflict | On | 0 | 0 |
| bbc-europe | rss | feeds.bbci.co.uk | europe | regional-conflict | On | 0 | 0 |
| bbc-asia | rss | feeds.bbci.co.uk | asia-indo-pacific | regional-conflict | On | 0 | 0 |
| al-jazeera-all | rss | www.aljazeera.com | global | global-news | On | 0 | 5 |
| france24-en | rss | www.france24.com | global | global-news | On | 1 | 2 |
| france24-live-news | rss | www.france24.com | global | global-news | On | 1 | 11 |
| france24-middle-east | rss | www.france24.com | middle-east | regional-conflict | On | 1 | 1 |
| france24-africa | rss | www.france24.com | africa | regional-conflict | On | 1 | 1 |
| france24-americas | rss | www.france24.com | americas | regional-conflict | On | 1 | 0 |
| france24-asia-pacific | rss | www.france24.com | asia-indo-pacific | regional-conflict | On | 1 | 0 |
| nyt-world | rss | rss.nytimes.com | global | global-news | On | 1 | 0 |
| nyt-us | rss | rss.nytimes.com | us-global | global-news | On | 1 | 0 |
| nyt-africa | rss | rss.nytimes.com | africa | regional-conflict | On | 1 | 0 |
| nyt-americas | rss | rss.nytimes.com | americas | regional-conflict | On | 1 | 0 |
| nyt-asia-pacific | rss | rss.nytimes.com | asia-indo-pacific | regional-conflict | On | 1 | 0 |
| nyt-middle-east | rss | rss.nytimes.com | middle-east | regional-conflict | On | 1 | 0 |
| guardian-world | rss | www.theguardian.com | global | global-news | On | 0 | 6 |
| npr-world | rss | feeds.npr.org | global | global-news | On | 0 | 1 |
| dw-world | rss | rss.dw.com | global | global-news | On | 0 | 0 |
| long-war-journal | rss | www.longwarjournal.org | global | conflict-analysis | On | 0 | 0 |
| bellingcat | rss | www.bellingcat.com | global | osint | On | 0 | 0 |
| oryx | rss | www.oryxspioenkop.com | global | osint | On | 0 | 0 |
| modern-war-institute | rss | mwi.westpoint.edu | global | conflict-analysis | On | 0 | 0 |
| csis-feed | rss | www.csis.org | global | strategic-analysis | On | 0 | 0 |
| atlantic-council-feed | rss | www.atlanticcouncil.org | global | strategic-analysis | On | 0 | 0 |
| fdd-feed | rss | www.fdd.org | global | strategic-analysis | On | 0 | 1 |
| political-geography-now | rss | www.polgeonow.com | global | conflict-analysis | On | 0 | 0 |
| defense-daily | rss | www.defensedaily.com | global | defense-news | On | 0 | 1 |
| global-security-review | rss | globalsecurityreview.com | global | defense-news | On | 0 | 0 |
| defensescoop | rss | defensescoop.com | global | defense-tech | On | 0 | 0 |
| c4isrnet | rss | www.c4isrnet.com | global | defense-tech | On | 0 | 0 |
| task-and-purpose | rss | taskandpurpose.com | us-global | military-news | On | 0 | 1 |
| shephard-media-news | rss | www.shephardmedia.com | global | defense-news | On | 0 | 1 |
| aviation-defense-market-reports | rss | aviationanddefensemarketreports.com | global | air | On | 0 | 0 |
| the-aviationist | rss | theaviationist.com | global | air | On | 0 | 2 |
| militaryleak | rss | militaryleak.com | global | defense-news | On | 0 | 0 |
| military-times-news | rss | www.militarytimes.com | us-global | military-news | On | 0 | 2 |
| edr-magazine | rss | www.edrmagazine.eu | europe | defense-news | On | 0 | 1 |
| euro-sd | rss | euro-sd.com | europe | defense-news | On | 0 | 0 |
| the-record-cyber | rss | therecord.media | global | cyber | On | 0 | 1 |
| bleepingcomputer | rss | www.bleepingcomputer.com | global | cyber | On | 0 | 1 |
| krebs-on-security | rss | krebsonsecurity.com | global | cyber | On | 0 | 0 |
| cisa-advisories | rss | www.cisa.gov | us-global | cyber | On | 0 | 0 |
| times-of-israel | rss | www.timesofisrael.com | israel-palestine-middle-east | regional-conflict | On | 0 | 0 |
| jerusalem-post | rss | www.jpost.com | israel-palestine-middle-east | regional-conflict | On | 0 | 0 |
| middle-east-eye | rss | www.middleeasteye.net | middle-east | regional-conflict | On | 1 | 35 |
| kyiv-independent | rss | kyivindependent.com | ukraine | regional-conflict | On | 0 | 9 |
| ukrainska-pravda-en | rss | www.pravda.com.ua | ukraine | regional-conflict | On | 0 | 17 |
| moscow-times | rss | www.themoscowtimes.com | russia | regional-conflict | On | 0 | 2 |
| balkan-insight | rss | balkaninsight.com | balkans-europe | regional-conflict | On | 0 | 0 |
| scmp-world | rss | www.scmp.com | china-indo-pacific | regional-conflict | On | 0 | 8 |
| military-africa | rss | www.military.africa | africa | regional-defense | On | 0 | 1 |
| us-defense-gov-news | rss | www.defense.gov | us-global | official-military | On | 0 | 1 |
| uk-mod-news | rss | www.gov.uk | uk-europe-global | official-military | On | 0 | 0 |
| navy-mil-top-stories | rss | www.navy.mil | us-global | official-naval | On | 0 | 0 |
| af-mil-news | rss | www.af.mil | us-global | official-air | On | 0 | 0 |
| us-war-dept-news | rss | www.war.gov | us-global | official-military | On | 0 | 0 |
| faa-cleared-for-takeoff | rss | www.faa.gov | us-global | airspace | On | 0 | 0 |
| space-systems-command | rss | www.ssc.spaceforce.mil | us-global | space | Off | 0 | 0 |
| dsca-news | rss | www.dsca.mil | global | arms-sales | On | 0 | 0 |
| dsca-featured-news | rss | www.dsca.mil | global | defense-policy | On | 0 | 0 |
| defense-one-all | rss | www.defenseone.com | global | defense-policy | On | 0 | 0 |
| real-clear-defense | rss | www.realcleardefense.com | global | defense-news | Off | 0 | 0 |
| military-watch-magazine | rss | militarywatchmagazine.com | global-russia-china-asia | defense-news | On | 0 | 15 |
| eurasian-times | rss | www.eurasiantimes.com | india-china-russia-middle-east | regional-defense | Off | 0 | 0 |
| middle-east-monitor | rss | www.middleeastmonitor.com | middle-east | regional-conflict | On | 0 | 12 |
| al-monitor | rss | www.al-monitor.com | middle-east | regional-conflict | On | 0 | 3 |
| janes-defense-news | rss | www.janes.com | global | defense-intel | Off | 0 | 0 |
| janes-defense-news-1 | rss | www.janes.com | global | defense-intel | Off | 0 | 0 |
| janes-defense-news-2 | rss | www.janes.com | global | defense-intel | Off | 0 | 0 |
| janes-defense-news-3 | rss | www.janes.com | global | defense-intel | Off | 0 | 0 |
| janes-defense-news-4 | rss | www.janes.com | global | defense-intel | Off | 0 | 0 |
| janes-defense-news-5 | rss | www.janes.com | global | defense-intel | Off | 0 | 0 |
| military-times-mobile-rss | rss | www.militarytimes.com | us-global | military-news | Off | 0 | 0 |
| middle-east-eye-live | html | www.middleeasteye.net | middle-east | regional-conflict | On | 1 | 4 |
| intelslava | telegram | t.me | global | osint | On | 1 | 9 |
| reliefweb-reports | api | api.reliefweb.int | global | humanitarian-conflict | Off | 0 | 0 |
| gdelt-doc-api | api | api.gdeltproject.org | global | global-events | Off | 0 | 0 |
| acled-api | api | api.acleddata.com | global | conflict-events | Off | 0 | 0 |
| ucdp-api | api | ucdpapi.pcr.uu.se | global | conflict-events | Off | 0 | 0 |
| cisa-kev-json | api | www.cisa.gov | global | cyber | Off | 0 | 0 |
| gdacs-alerts | api | www.gdacs.org | global | crisis-alerts | Off | 0 | 0 |
| newsapi-everything | api | newsapi.org | global | global-news | Off | 0 | 0 |
| event-registry-api | api | eventregistry.org | global | global-news | Off | 0 | 0 |

## General registry

| Configured operation | Parser | Host | Configured geography | Category | Registry | Poll suggestion, ms | Configured maximum |
| --- | --- | --- | --- | --- | --- | ---: | ---: |
| Warzone Seed | events-array | configured separately | see endpoint/query | strike | On | — | — |
| Telegram OSINT High Signal | telegram | configured separately | see endpoint/query | military | On | — | — |
| Telegram OSINT Mixed | telegram | configured separately | see endpoint/query | military | On | — | — |
| Telegram Narrative / Official | telegram | configured separately | see endpoint/query | military | On | — | — |
| Telegram NOTAM / Aviation Alerts | telegram | configured separately | see endpoint/query | airspace | On | — | — |
| X OSINT High Signal | x-search | configured separately | see endpoint/query | military | On | — | — |
| GDELT Conflict Signals | gdelt | api.gdeltproject.org | Southeast Asia | military | On | 60000 | 75 |
| GDELT Middle East Escalation | gdelt | api.gdeltproject.org | Middle East | strike | On | 60000 | 75 |
| GDELT Gulf Naval Air | gdelt | api.gdeltproject.org | Gulf and Central Asia | military | On | 60000 | 60 |
| GDELT Ukraine Battlefield | gdelt | api.gdeltproject.org | Europe | strike | On | 60000 | 75 |
| GDELT South Asia Alerts | gdelt | api.gdeltproject.org | South Asia | military | On | 60000 | 50 |
| GDELT East Asia Air Naval | gdelt | api.gdeltproject.org | East Asia | military | On | 60000 | 60 |
| GDELT Africa Conflict Signals | gdelt | api.gdeltproject.org | Africa | military | On | 60000 | 50 |
| GDELT Global Missile Drone | gdelt | api.gdeltproject.org | Global | strike | On | 60000 | 75 |
| GDELT Cyber Infrastructure | gdelt | api.gdeltproject.org | Global | cyber | On | 60000 | 50 |
| UCDP Conflict Events | ucdp | ucdpapi.pcr.uu.se | see endpoint/query | strike | On | — | — |
| ACLED Conflict Feed | acled | acleddata.com | see endpoint/query | conflict | Off | — | — |
| Reddit CombatFootage | reddit | www.reddit.com | see endpoint/query | military | On | — | — |
| Reddit UkraineWar | reddit | www.reddit.com | see endpoint/query | military | On | — | — |
| Reddit MiddleEastNews | reddit | www.reddit.com | see endpoint/query | military | On | — | — |
| Reddit WorldNews Military | reddit | www.reddit.com | see endpoint/query | military | On | — | — |
| Reddit GeopoliticsConflict | reddit | www.reddit.com | see endpoint/query | military | On | — | — |
| ADS-B Military Aircraft | adsb-opensky | configured separately | see endpoint/query | military | On | — | — |
| AIS Naval Vessels | ais-stream | configured separately | see endpoint/query | naval | On | — | — |
| IsraelWarRoom Siren Feed | telegram | configured separately | see endpoint/query | alert | On | — | — |
| Tzevaadom | telegram | configured separately | see endpoint/query | alert | On | — | — |
| Pikud HaOref Real-Time Sirens | oref | www.oref.org.il | see endpoint/query | alert | On | — | — |
| Manual Siren Alerts | alerts-array | configured separately | see endpoint/query | alert | Off | — | — |
| CISA Cyber Threat Feed | cyber | www.cisa.gov | see endpoint/query | cyber | On | — | — |
| NASA FIRMS Thermal | firms | firms.modaps.eosdis.nasa.gov | see endpoint/query | thermal | On | — | — |
| USGS Seismic Monitor | usgs | earthquake.usgs.gov | see endpoint/query | seismic | On | — | — |
| Cloudflare Radar Internet Outages | network-cloudflare | api.cloudflare.com | see endpoint/query | network | On | — | — |
| IODA Internet Outages | network-ioda | api.ioda.inetintel.cc.gatech.edu | see endpoint/query | network | On | — | — |
| OONI Network Blocking | network-ooni | api.ooni.io | see endpoint/query | network | On | — | — |
| Manual Airspace Status | airspace-manual | configured separately | see endpoint/query | airspace | On | — | — |
| Aviation Edge Airspace | airspace-api | configured separately | see endpoint/query | airspace | On | — | — |
| Global NOTAM Alerts | notam-api | www.notams.faa.gov | see endpoint/query | airspace | On | — | — |
| — | — | configured separately | see endpoint/query | — | On | — | — |
| Reuters World News | rss | feeds.reuters.com | see endpoint/query | strike | Off | — | — |
| AP Defense & Military | rss | feeds.apnews.com | see endpoint/query | military | Off | — | — |
| Breaking Defense | rss | breakingdefense.com | see endpoint/query | military | On | — | — |
| Defense News | rss | www.defensenews.com | see endpoint/query | military | On | — | — |
| The War Zone | rss | www.thedrive.com | see endpoint/query | military | On | — | — |
| USNI News | rss | news.usni.org | see endpoint/query | military | On | — | — |
| Naval News | rss | www.navalnews.com | see endpoint/query | military | On | — | — |
| Al Jazeera English | rss | www.aljazeera.com | see endpoint/query | strike | On | — | — |
| Kyiv Independent | rss | kyivindependent.com | see endpoint/query | strike | On | — | — |
| Ukrinform | rss | www.ukrinform.net | see endpoint/query | strike | On | — | — |
| Times of Israel | rss | www.timesofisrael.com | see endpoint/query | strike | On | — | — |
| Jerusalem Post | rss | www.jpost.com | see endpoint/query | strike | On | — | — |
| ISW Russia-Ukraine | rss | isw.pub | see endpoint/query | military | Off | — | — |
| Bellingcat | rss | www.bellingcat.com | see endpoint/query | military | On | — | — |
| Middle East Eye | rss | www.middleeasteye.net | see endpoint/query | strike | On | — | — |
| FlightGlobal Defense | rss | www.flightglobal.com | see endpoint/query | military | On | — | — |
| Janes Defense | rss | www.janes.com | see endpoint/query | military | Off | — | — |
| France24 International | rss | www.france24.com | see endpoint/query | strike | On | — | — |
| BBC World News | rss | feeds.bbci.co.uk | see endpoint/query | strike | On | — | — |
| Deutsche Welle Military | rss | rss.dw.com | see endpoint/query | military | On | — | — |
| Radio Free Europe | rss | www.rferl.org | see endpoint/query | military | On | — | — |
| Iran International | rss | iranintl.com | see endpoint/query | strike | Off | — | — |
| South China Morning Post Defense | rss | www.scmp.com | see endpoint/query | military | On | — | — |
| The Diplomat Security | rss | thediplomat.com | see endpoint/query | military | On | — | — |
| War on the Rocks | rss | warontherocks.com | see endpoint/query | military | On | — | — |
| Long War Journal | rss | www.longwarjournal.org | see endpoint/query | military | On | — | — |
| Military Times | rss | www.militarytimes.com | see endpoint/query | military | On | — | — |
| Air Force Times | rss | www.airforcetimes.com | see endpoint/query | military | On | — | — |
| Navy Times | rss | www.navytimes.com | see endpoint/query | military | On | — | — |
| C4ISRNET | rss | www.c4isrnet.com | see endpoint/query | cyber | On | — | — |
| Defense One | rss | www.defenseone.com | see endpoint/query | military | On | — | — |
| Army Technology | rss | www.army-technology.com | see endpoint/query | military | On | — | — |
| Naval Technology | rss | www.naval-technology.com | see endpoint/query | military | On | — | — |
| Airforce Technology | rss | www.airforce-technology.com | see endpoint/query | military | On | — | — |
| Defence Blog | rss | defence-blog.com | see endpoint/query | military | On | — | — |
| Oryx | rss | www.oryxspioenkop.com | see endpoint/query | military | On | — | — |
| Modern War Institute | rss | mwi.westpoint.edu | see endpoint/query | military | On | — | — |
| FDD | rss | www.fdd.org | see endpoint/query | military | On | — | — |
| Arab News | rss | www.arabnews.com | see endpoint/query | strike | On | — | — |
| Al-Monitor | rss | www.al-monitor.com | see endpoint/query | strike | On | — | — |
| Middle East Monitor | rss | www.middleeastmonitor.com | see endpoint/query | strike | On | — | — |
| Global Defense Corp | rss | www.globaldefensecorp.com | see endpoint/query | military | On | — | — |
| Homeland Security News Wire | rss | feeds.feedburner.com | see endpoint/query | cyber | On | — | — |
| Krebs on Security | rss | krebsonsecurity.com | see endpoint/query | cyber | On | — | — |
| Dark Reading | rss | www.darkreading.com | see endpoint/query | cyber | On | — | — |
| SecurityWeek | rss | www.securityweek.com | see endpoint/query | cyber | On | — | — |
| BleepingComputer | rss | www.bleepingcomputer.com | see endpoint/query | cyber | On | — | — |
| CyberScoop | rss | www.cyberscoop.com | see endpoint/query | cyber | On | — | — |
| Infosecurity Magazine | rss | www.infosecurity-magazine.com | see endpoint/query | cyber | On | — | — |
| Security Affairs | rss | www.securityaffairs.com | see endpoint/query | cyber | On | — | — |
| International Crisis Group | rss | www.crisisgroup.org | see endpoint/query | military | On | — | — |
| ReliefWeb Disasters | rss | reliefweb.int | see endpoint/query | signal | On | — | — |
| US Department of Defense | rss | www.defense.gov | see endpoint/query | military | On | — | — |
| EurAsian Times Defense | rss | eurasiantimes.com | see endpoint/query | military | On | — | — |
| ASPI Strategist | rss | www.aspistrategist.org.au | see endpoint/query | military | On | — | — |
| Lowy Interpreter | rss | www.lowyinstitute.org | see endpoint/query | military | On | — | — |

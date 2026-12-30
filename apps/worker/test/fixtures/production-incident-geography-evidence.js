const reutersBrief = 'Reuters reported on a historical intelligence briefing concerning a possible drone threat.';
const reutersRetaliation = 'Reuters reported contingency preparations and that the anticipated retaliation did not take place.';
const navalObservation = 'Observers spotted the warship near Cuba before the airstrikes. The article reviews the vessel’s purpose and earlier deployment.';
const defenseEditions = 'In the air operation against Cuba, aircraft struck a weapons facility in Havana. The report describes support aircraft and cites the same military briefing.';

const context = (source, review, summary) => ({ source, review, summary, category: 'strategic', level: 'unresolved', disposition: 'context' });
const prospective = (source, review, summary) => ({ ...context(source, review, summary), disposition: 'prospective_or_unverified' });
const strike = (source, review, summary) => ({ source, review, summary, category: 'strike', level: 'city', disposition: 'reported_incident' });
const maritime = (source, review) => ({ source, review, summary: navalObservation, category: 'naval_activity', level: 'country', disposition: 'reported_incident' });

// Ordered by the supplied CSV. These notes are test evidence only, not inputs to the worker in production.
export const productionIncidentEvidence = [
    prospective('Middle East Eye Live', 'Historical briefing and hypothetical threat. Same claim as row 3.', reutersBrief),
    strike('The War Zone', '[Damage assessment](https://www.twz.com/news-features/cuban-shipyard-before-and-after-32-small-diameter-bombs-hit-it) for the strike. Separate imagery evidence cited by the publisher.', 'Aircraft attacked a facility in Havana, Cuba. The report compares satellite images from before and after the strike.'),
    prospective('Al-Monitor', '[Reuters briefing story](https://new.streetinsider.com/Reuters/Exclusive-Trump%2Bsaw%2BIsraeli%2Bintelligence%2Bsuggesting%2BCuba%2Bthreat%2C%2Bsources%2Bsay/27523953.html).', reutersBrief),
    context('France 24 Live News', 'Public reaction after the strike. Headline evidence only.'),
    maritime('Navy Times', '[Warship sighting and role](https://www.navytimes.com/news/your-navy/2026/12/29/unique-navy-warships-presence-around-cuba-highlights-its-value-to-the-fleet/). The article dates the cited sighting to Dec. 26.'),
    maritime('Military Times', 'Syndicated edition of row 5.'),
    context('France24', 'Escalation analysis of the reported strike. Headline evidence only.'),
    context('Middle East Monitor', 'Diplomatic reaction. Tehran is part of the quoted political argument. Headline evidence only.'),
    strike('Army Technology', '[Indexed account](https://robottoday.com/industry-briefing/trump-says-us-conducted-precision-strike-on-cuban-military-facility-and-naval-shipyard/23386) describes a completed strike alongside the original order.', 'The United States conducted a strike against a military facility and destroyed a naval shipyard in Havana, Cuba.'),
    context('South China Morning Post World', '[Diplomatic reaction](https://www.scmp.com/news/china/diplomacy/article/3379618/china-says-it-supports-cuba-defending-its-national-sovereignty-and-dignity) delivered in Beijing.', 'The Chinese foreign minister commented on the airstrikes on Havana and discussed other conflicts at a meeting in Beijing.'),
    prospective('Navy Times', '[Reuters story](https://www.navytimes.com/news/pentagon-congress/2026/12/28/us-prepared-for-retaliation-by-cuba-that-never-came/) about retaliation that did not happen.', reutersRetaliation),
    prospective('Defense News', 'Reuters edition of row 11.', reutersRetaliation),
    prospective('Air Force Times', 'Reuters edition of row 11.', reutersRetaliation),
    prospective('Military Times', 'Reuters edition of row 11.', reutersRetaliation),
    context('Global Defense Corp', '[Political and social aftermath](https://www.globaldefensecorp.com/2026/12/29/a-us-air-strike-shakes-cuba-and-exposes-deep-divisions-over-its-future/) with retrospective reporting on the same strike.', 'Aircraft dropped bombs on a weapons facility in Havana. The article primarily describes how people reacted to the attack.'),
    context('Middle East Eye', 'Historical and political commentary. Headline evidence only.'),
    strike('Defense News', '[Briefing-based account](https://www.defensenews.com/air/2026/12/28/us-used-refueling-intelligence-fighter-aircraft-in-cuba-strikes/) of the same strike and its supporting air operation.', defenseEditions),
    strike('Navy Times', 'Syndicated edition of row 17.', defenseEditions),
    strike('Air Force Times', 'Syndicated edition of row 17.', defenseEditions),
    strike('USNI News', '[Shipyard strike dispatch](https://news.usni.org/2026/12/28/u-s-f-35s-strike-cuban-drone-facilities-in-havana-officials-say). The drone and missile facilities were the reported targets.', 'Fighter aircraft dropped munitions against unmanned systems facilities at a shipyard in Havana, Cuba.'),
    strike('Breaking Defense', '[Strike announcement from Washington](https://breakingdefense.com/2026/12/us-launches-military-strikes-on-cuba-in-what-trump-calls-precision-strikes/). The affected site was at the port in Havana.', 'Washington — U.S. aircraft struck a military facility and naval shipyard in Havana, Cuba. The article refers separately to earlier operations abroad.'),
    strike('The War Zone', '[Initial strike reporting](https://www.twz.com/news-features/u-s-executes-unprecedented-strikes-on-cuba). Same incident and publisher as row 2.', 'Aircraft struck a naval shipyard in Havana, Cuba. The article also reports earlier supporting flights from bases in Florida.'),
    prospective('Military Watch Magazine', '[Unverified procurement claim and hypothetical invasion](https://militarywatchmagazine.com/article/new-russian-iranian-strike-drones-cuba). The article does not document a new attack.', 'The article alleges deliveries of drones and discusses a potential invasion. It does not provide independently documented delivery evidence.'),
];

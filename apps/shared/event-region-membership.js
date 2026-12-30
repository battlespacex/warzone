import {lookupLocalCountry} from './country-reference.js';
import {readEventLocation} from './event-location-policy.js';

// Incident geography only. Publisher/source country is never regional membership.
export function matchesEventCountryMembership(event, allowedCountries) {
  if (!allowedCountries?.size) return true; // Boundary data unavailable: keep existing envelope fallback.
  const country = lookupLocalCountry(readEventLocation(event).event_country || event.country_code);
  return !country || allowedCountries.has(country.alpha2);
}

// An envelope crossing the date line is represented by a west value greater than its east value.
export function intersectsLongitudeBounds(west, east, minLon, maxLon) {
  return minLon > maxLon ? east >= minLon || west <= maxLon : east >= minLon && west <= maxLon;
}

export function applyEventLongitudeBounds(query, { minLon, maxLon }) {
  return minLon > maxLon ? query.or(`lon.gte.${minLon},lon.lte.${maxLon}`)
    : query.gte("lon", minLon).lte("lon", maxLon);
}

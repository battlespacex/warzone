import {lookupLocalCountry} from './country-reference.js';
import {readEventLocation} from './event-location-policy.js';

// Incident geography only. Publisher/source country is never regional membership.
export function matchesEventCountryMembership(event, allowedCountries) {
  if (!allowedCountries?.size) return true; // Boundary data unavailable: keep existing envelope fallback.
  const country = lookupLocalCountry(readEventLocation(event).event_country || event.country_code);
  return !country || allowedCountries.has(country.alpha2);
}

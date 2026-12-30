# Offline intelligence geography data

The worker package includes 172,652 populated places in 246 country and territory codes, 833,052 searchable city name keys, 5,202 administrative entries, and 4,584 first-order boundary features. Dataset version `63865f64f2a0cd46` identifies the downloaded source contents. The browser build does not include these files.

- `intelligence-geography.json.gz` stores city references, first-order administrative names, and bounded area envelopes where available.
- `intelligence-city-aliases.bin.gz` stores the normalized search index. Search keys use the GeoNames original names, ASCII spellings, alternate names and transliterations. Its binary layout and data version are defined by the generator.
- `intelligence-admin1-boundaries.json.gz` stores the Natural Earth polygons and their identifiers, with coordinates rounded to four decimal places. The worker uses bounded envelopes derived from these features for the existing illustrative area view. The polygons remain available offline.

GeoNames places and administrative codes are derived from the GeoNames `cities1000` and `admin1CodesASCII` exports. GeoNames data is licensed under Creative Commons Attribution 4.0. Changes include case and accent normalization for searching, duplicate removal, packing of the index, and reduction to fields used by StratOps. [GeoNames export and attribution](https://www.geonames.org/export/) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

Administrative polygons are derived from the Natural Earth 1:10m Admin 1 layer, using the `v5.1.2` vector repository tag. Natural Earth data is in the public domain. The boundary dataset reflects its cartographic policy and does not imply that StratOps endorses territorial claims. [Natural Earth Admin 1](https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-admin-1-states-provinces/) · [Natural Earth terms](https://www.naturalearthdata.com/about/terms-of-use/)

To refresh the checked-in snapshot, download and extract the GeoNames `cities1000.zip`, save `admin1CodesASCII.txt` as `administrativeNames`, and save the [Natural Earth source GeoJSON](https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_10m_admin_1_states_provinces.geojson) as `boundaries` in the same input directory. Run the generator and review the printed counts and version before releasing it. Replace the three files together.

```powershell
node .\scripts\build-intelligence-geography.mjs .generated\geography-inputs
```

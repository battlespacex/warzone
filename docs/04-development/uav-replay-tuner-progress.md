# UAV models, historical replay and aircraft/strike tuners

Implementation record, 28 November 2026. Local changes only; no deployment, commit, push, model edits or new dependencies.

## Root causes

- HRON identification previously selected the MQ-9 visual; the two new UAV assets were not registered.
- Aircraft Calibration requested obsolete `model-aircraft-aw-1.glb` style filenames. Its lines and labels rendered independently, explaining the screenshot with lines but no aircraft.
- The separate aircraft/naval model tuner destroyed previews and DOM on Close. The legacy calibration Close handler also cleared its models.
- Existing event/news panels had no evidence-aware historical playback action. Developer fictional strike animation is kept separate from reported event replay.

## Modified source files

| File | Changes |
|---|---|
| `dev/assets/js/warzone-live-airforce.js` | Aircraft registry/exact rules and HRON handling; exports `getAircraftModelGalleryAssets`; production and gallery both call `flyToAircraftModelFocus`, retaining the existing production offset, duration and callbacks. |
| `dev/assets/js/warzone-dev-panel.js` | Aircraft Calibration launcher opens the registry gallery; legacy Close becomes visibility-only; exposes strike preview action. Formation Tuner is untouched. |
| `dev/assets/js/warzone-model-tuner.js` | Close hides existing mounted UI; reopening preserves its state. Explicit cleanup remains. |
| `dev/assets/js/essential.js` | Replay actions in selected event popups, Intel Wire cards and expanded article bodies. |
| `dev/assets/js/warzone-hotspots.js` | Preserve independent location/evidence/attribution fields when constructing selected hotspot event details. |
| `dev/assets/js/warzone-globe.js` | Exposes the existing impact-ring factory through `createReplayImpactRings`, without creating operational missile records or launching the existing real/developer event lifecycle. |
| `dev/assets/css/root.css` | Replay properties in base root and every existing media query; no breakpoint changes. |
| `apps/worker/test/model-controls-request.test.mjs` | Updated superseded HRON expectation; new UAV aliases, boundaries, metadata and assets. |

## New files

- `dev/assets/js/warzone-event-replay-policy.js`: evidence/date/category policy, independent origin/party/source/verification fields, summary-only eligibility.
- `dev/assets/js/warzone-event-replay.js`: shared historical/synthetic renderer, resolved CSS, bounded asset-availability cache, action integration and lifecycle.
- `dev/assets/js/warzone-aircraft-gallery.js`: replacement for the obsolete calibration launch path; registry-based compact synthetic gallery with model/category selection, previous/next, focus/unfocus, group camera, labels, explicit clear/enable, local overrides and CSS output.
- `dev/assets/js/warzone-strike-preview-tuner.js`: three-model synthetic strike tuning using the same renderer/config reader.
- `apps/worker/test/event-replay.test.mjs`: evidence, unsafe locations, pause/resume/seek, entity reuse, scheduler cleanup, CSS caching and responsive declarations.
- `apps/worker/test/model-tuner-visibility.test.mjs`: repeated close/reopen state preservation.
- This report.

The supplied GLBs are user assets and were not renamed, regenerated or compressed.

## UAV mappings

Heron / Heron 1 / Heron TP, typed HRON, Machatz-1, Eitan, Searcher / Searcher II, Harfang, Eagle System I and Cacador / Cacador with cedilla select `Drone-Heron.glb`. TB-001 / TB001 / TB-001A/B, TW-328 / TW328, Twin-Tailed Scorpion and Scorpion A/B select `Drone-Tengden.glb`. Names remain the reported aircraft names. Callsign-only HRON does not identify a Heron. Existing eligibility/exclusions remain upstream; manufacturer/country alone does not select these models.

## Historical replay and synthetic preview

Historical eligibility requires a supported reported structured weapon/category, a past publication/event date and source references. Ordinary explosions and artillery do not become missile/drone reports. Existing geographic trust rules reject missing, country-centroid, regional and synthetic locations. Those reports retain a summary without invented coordinates. Origins and parties remain unknown unless explicitly supplied. Disputed verification remains disputed.

Historical graphics remain centered at the reported impact point. No launch point, flight route, altitude profile or weapon speed is inferred. Models are illustrations, not verified weapon identifications. The replay label states that no observed trajectory is represented. The selected event is used, including individual grouped-hotspot selections; a later async request cannot overwrite a newer selection. Camera framing is skipped while an operational focus is active.

Synthetic previews use an explicitly fictional open-Pacific presentation, independent of news, operational counts, Supabase and live trackers. Only this mode draws a curved elevated path. Play/Pause/Resume/Restart/Stop/Loop/Seek update existing entities through the shared scheduler. Property edits preserve playback progress. Completion unregisters the task. Clear removes only owned entities; page exit disposes listeners/observers/tasks. Closing a tuner only hides its interface.

The Strike Tuner supplies per-model temporary settings, line/impact presentation controls, speed, visibility, timeline and CSS copying. The gallery reuses production registry, descriptor, focused size/config and camera flight code, plus the existing `readGlbSizing` / `applyGlbDistanceSizing` implementation when the current production distance-sizing configuration is active. No preview record is inserted into live tracking.

## CSS reference

Prefixes:

- `--warzone-replay-model-`
- `--warzone-replay-drone-model-`
- `--warzone-replay-cruise-model-`
- `--warzone-replay-missile-model-`

Each has `scale`, `scale-min`, `scale-max`, `min-pixel-size`, `heading`, `pitch`, `roll`. Category defaults inherit global replay properties. Presentation properties: `--warzone-replay-line-width`, `-line-opacity`, `-line-color`, `-animation-duration`, `-impact-duration`, `-impact-scale`, `-impact-opacity`. Defaults reference existing aircraft sizing and missile colors/line appearance where applicable. All 35 properties are present in base root and the existing five tiers: <=767, 768-1920, 1921-2560, 2561-3839, >=3840 CSS px. Resize refreshes existing graphics without recreating their models or resetting playback.

## Validation and remaining limitations

- 78 selected tests passed across the verification runs, including the new replay tests, UAV model controls, trainer exclusions, tuner visibility, distance sizing, tracker focus ordering, Formation Tuner, shared feature lifecycle and orbital performance tests.
- A broader run found three pre-existing failures: the category-altitude CSS assertion and two focus-population fixtures. All three reproduce against isolated copies of unchanged HEAD. These were not concealed or modified.
- JavaScript syntax and diff whitespace checks passed.
- All five supplied files have valid GLB 2 container headers; compressed views in Kamikazi, Tomahawk and Others-Missile decoded with the existing Meshopt decoder. Heron/Tengden have no compressed views.
- Production build validation uses the existing isolated workspace `.generated/air-patrol-validation/workspace`, preserving normal deployment output. The final application and marketing production build passed with existing asset-size warnings. Integrity verification passed for 72 built GLBs and all 392 Cesium release assets.
- **Asset prerequisite remains:** the user intends to rename `Others-Missile.glb` to `Missile-ICBM.glb`; at the latest check that rename had not occurred. Missing/HTML/error model responses are guarded. Generic missile visuals cannot be accepted until the intended filename exists and is rebuilt.
- Actual Chrome/WebGL appearance, camera/zoom parity, paused camera interactions, visual proportions, UI layout and cold/warm production playback have not been browser-verified. Playwright/Puppeteer/jsdom are unavailable; no dependencies were installed. The existing CloudFront worker delivery incident is outside this change and is not claimed fixed.
- This is not a claim that every visual acceptance criterion has passed. Do not deploy before validating the renamed missile asset and the affected browser flows.

## Follow-up corrections: calibration, replay access and presentation

The gallery grid and synthetic strike demonstration now use the shared inland Saudi Arabia anchor (45.9 E, 24.15 N). A geometry fixture verifies all gallery slots and strike path samples are inside the existing Saudi Arabia polygon. A direct `Drone / Cruise Missile / Missile Tuner` launcher is next to Aircraft Calibration, visible in the Aircraft and Strikes developer sections.

Replay eligibility now also uses explicit report title/summary evidence when structured weapon data is generic. It does not replace a more specific structured classification. Country-centre animations may use a reported origin country, reported attribution, or a country adjective directly associated with the reported weapon. These are labelled illustrations: original launch-site and verification fields remain unknown/disputed where applicable. Destination, manufacturer-only wording and conflict region do not infer a launch country. Country anchors use the bundled Natural Earth label points through the existing country-geometry cache. Actual operational coordinates and event records are never rewritten.

Play is available beside the selected popup's Source/Satellite actions, on eligible single-event hotspot labels, in news cards/articles and directly alongside individual grouped-event entries. Group centroids are not substituted for individual incident coordinates. Popup actions are kept visible for sourced replay records even when the source is supplied as references rather than one source URL.

Orphaned `src`, style attributes and inline CSS fragments are stripped from report text while retaining the caption/report content. The replay trail is a progressively revealed prefix whose last position is the moving GLB anchor. Flight and impact are separate presentation phases; impact starts after arrival. Impact rings are ground-oriented world geometry with outlines and a faint fill instead of screen-facing billboards. Synthetic playback frames its route on load; a CSS-controlled starting presentation height avoids hiding the model below inland terrain. Repeated stop/restart/play cycles retain the same entities and scheduler ownership.

Calibration model names are hidden by default. Optional replay labels are hidden by default and use a small StratOps font when enabled. Gallery focus uses the production flight helper and then anchors the camera's ENU frame to the selected static model without changing the camera world position. Exiting gallery focus uses the existing shared controller cleanup.

Additional root.css controls: `--warzone-replay-label-show`, `--warzone-replay-label-font`, `--warzone-replay-path-base-height`, `--warzone-replay-impact-radius`, `--warzone-replay-impact-border-width`, `--warzone-replay-impact-fill-opacity`. Existing `--hotspot-opacity`, `--warzone-event-marker-fill-alpha`, `--warzone-event-marker-border-alpha`, `--warzone-event-marker-border-width` and `--warzone-event-ring-fill-alpha` control event fills/borders. Default marker fill is now translucent and zero opacity is accepted.

Validation: 110 distinct targeted tests passed across the runs, including the Kuwait report fixture, progressive trail and delayed impact, repeated playback, text fragments, inland placement, popup/compact Play actions and camera-frame anchoring. Hotspot tests require the existing Webpack development constant to be seeded in Node (`--import 'data:text/javascript,globalThis.__STRATOPS_DEV_TOOLS__=false'`). Real Chrome visual acceptance and full production camera/zoom parity are not claimed. The generic missile filename is still awaiting the user's rename from `Others-Missile.glb` to `Missile-ICBM.glb` at the last check.

## Follow-up: path attitude, dynamic trail, direct map actions and replay camera

The shared replay now calculates heading and pitch from the local tangent of the illustrative path. The root CSS heading offset defaults to 180 degrees at every existing breakpoint; pitch and roll remain additive visual offsets. The trail uses one nonconstant Cesium CallbackProperty, preventing per-frame constant geometry rebuilds from delaying its appearance. Its revealed prefix ends exactly at the animated model anchor.

Map Play controls have their own projected overlay, independent of zoom-label visibility. Eligible reports in a group each receive a direct icon with an event-specific tooltip. Overlay projection/hiding uses the existing hotspot anchor path; owned overlays are removed with their hotspot nodes.

Both historical playback and the strike tuner use a model-relative ENU camera frame. Default clearance is 3,000 feet via `--warzone-replay-camera-clearance-ft`, constrained to the requested 2,000-4,000-foot initial range. Subsequent frames move the camera reference without resetting the user's relative zoom or orbit. The camera remains at the impact endpoint when playback finishes. Clear/dispose releases the owned reference frame while retaining the world-space camera pose. Cached terrain height, when available, offsets the illustrative impact endpoint. Existing operational asset focus still takes precedence over automatic replay framing.

112 targeted tests passed, including ascending/descending attitude, constant dynamic-trail property identity, progressive line growth, shared camera offset retention and endpoint following. These are source/math/lifecycle tests, not a claim of measured Chrome/WebGL visual performance.

## Follow-up: calibrated replay axes, fade-in and visible dynamic impact rings

The shared 180-degree heading assumption has been replaced. `warzone-replay-orientation.js` maps each GLB's post-node/post-glTF-up-conversion forward/up axes into a common flight frame. Cesium's zero HPR heading is east-based, whereas the path bearing is north-based; the conversion now accounts for that convention before applying the asset-axis correction. Kamikazi and Tomahawk are horizontal but have different embedded roll, and the intended generic missile asset is vertical. CSS heading/pitch/roll are now extra visual offsets with zero defaults. Reset previous 180-degree tuner overrides before evaluating the calibrated orientation. Model geometry was not altered.

The launch trail fades from zero to its configured opacity using `--warzone-replay-line-fade-duration` (milliseconds; default 600). Impact radii and outline positions now remain nonconstant CallbackProperties instead of triggering geometry reconstruction every frame. Terrain height is refreshed at arrival for both the camera endpoint and impact geometry; rings retain their world orientation and appear during the separate impact phase.

The kamikaze model requires explicit one-way/suicide/loitering-munition/Shahed evidence. A drone firing a missile selects the missile category; an unspecified drone strike uses neutral illustration instead of asserting that the aircraft was a suicide drone. The original report's identity and coordinates remain unchanged.

New regression file: `apps/worker/test/replay-orientation.test.mjs`. Real Cesium quaternion/matrix tests verify nose alignment for every model over five compass bearings and ascending, level and descending attitudes. Renderer tests cover fade alpha, retained callback identities and visible impact opacity. 115 targeted tests passed in the combined run. JavaScript syntax and whitespace checks passed. Real Chrome/WebGL visual acceptance and model-origin interpretation beyond the inspected asset transforms remain unverified.

The final orientation check also includes Cesium's default Z-forward-to-X-forward correction, not only Y-up conversion. A regression reads the supplied GLB node quaternions and verifies those composed axes before checking world-space path alignment. The combined targeted run now passes 116 tests. Only explicit loitering-munition/one-way/suicide evidence or the supported Shahed 131/136 identifiers select the kamikaze visual; merely loitering MQ-9/Predator-type aircraft do not.

Final validation: `npm run build` passed in the existing isolated validation workspace for both application and marketing outputs. The build retained existing asset-size warnings. Output verification passed for 72 GLB assets and 392 Cesium assets. No deployment, commit or push was performed. Browser/WebGL appearance remains unverified; the expected `Missile-ICBM.glb` filename is still absent, pending the user's asset rename.

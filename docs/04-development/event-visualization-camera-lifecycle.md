# Event visualization and camera lifecycle correction

## Findings

The inspected implementation explains the supplied sequence without assuming that a drone model failed to download:

1. `mountEventReplayAction()` classifies the report. When a report has no documented origin coordinates, it deliberately calls the renderer with a neutral kind and no route. `createEventReplay().draw()` therefore has no flight to animate. It previously still displayed impact rings immediately. This fallback incorrectly suggested a ground impact for interceptions or uncertain activity.
2. `restoreCamera()` did not preserve the original view. It flew to the event at a fixed 2,000–3,000 ft above terrain, explaining the additional close-up after the temporary effect finished. This was independent of the initial impact camera distance.
3. Playback started before an asynchronous asset-focus-controller import completed. The later framing call could execute after a short effect completed. `frame()` also accepted an already completed/cleaned replay. Both conditions permitted a late camera command.
4. The popup faded on playback start, while its restoration depended on the strike-arc layer receiving the finish event and still retaining that event. A replay opened through another entry point had no independent restoration guarantee.
5. The globe's marker text used the generic event domain/weapon label. It did not consult the more specific reported-interception classification used by the popup. Consequently a drone interception could retain a MISSILE annotation.
6. Synthetic flights already held their presentation clock until Cesium exposed a ready model, but there was no terminal failure path if initialization never completed. This is separate from the intentional no-trajectory fallback. Asset presence was verified locally; actual GPU initialization was not measured.

## Corrected behavior

- Interceptions, debris incidents, unconfirmed reports and activity without an affirmative reported ground impact use a temporary, labelled **reported-location** indicator. There is no missile/drone model, guessed route or ground-impact ring for that visualization. An indicator at a reported surface location does not assert an interception altitude.
- Affirmative reported impacts retain the existing impact effects. Explicitly documented endpoint coordinates can support a labelled illustrative relationship; nationality, attribution and country centres do not create launch coordinates. No visualization is a verified reconstruction.
- The same Visualize Event button, icon font, event widget and disclaimer remain. The popup stays visible during this action, preserving the disclaimer, source context and Pause/Resume/Stop controls. Existing faded-popup restoration also handles playback finish directly, without depending on an arc, ignores duplicate notifications, and does not reopen a different or dismissed event.
- A camera owner saves independent copies of the original world position, direction and up vector before framing. Completion/Stop restores that snapshot smoothly and only once. The previous terrain-relative post-camera setting remains a fallback when no snapshot is available; the existing automatic-restoration checkbox remains respected.
- Location-only framing retains at least the existing camera altitude as its range, subject to the existing configured effect distance. It does not dive from a regional view into the event point.
- Framing is synchronous before presentation playback. Completed or cleaned replay objects cannot frame again. Delayed flight-completion callbacks check the current model and ownership.
- Globe pointer/wheel input or another asset's focus releases replay camera ownership. Playback can continue, but arrival/completion cannot override the user's camera or the new tracker focus. Existing active tracked entities are not reframed.
- Synthetic drone, cruise missile and generic missile demonstrations retain the full flight, growing trail, model orientation and arrival effects. GPU readiness holds the flight clock; a 30-second initialization failure cleans up and reports failure instead of producing an impact or waiting indefinitely. Visibility changes reset this readiness deadline and the frame timestamp. Pause/resume also resets frame timing.
- The existing shared animation scheduler and request-render calls remain in use. No Cesium clock state, background polling, provider request schedule, layer policy, model geometry, CSS or backend data was changed.

## Changed files and functions

| File | Functions |
| --- | --- |
| `dev/assets/js/warzone-event-replay-policy.js` | `classifyStrikeIntelligence`, `classifyEventReplay`: separate visualization effect from weapon/model classification; unknown interception is not automatically missile |
| `dev/assets/js/warzone-event-replay.js` | `createEventReplay` and its `load`, `draw`, `play`, `frame`, `restoreCamera`, `clear`, visibility/ownership/disposal paths; `mountEventReplayAction`; `mountReplayInformation`; Escape cancellation |
| `dev/assets/js/warzone-globe.js` | `getEventMarkerText`: specific interception/debris/uncertainty annotation before generic domain label |
| `dev/assets/js/essential.js` | Existing event-popup playback listeners and new local `restoreReplayPopup` callback |
| `apps/worker/test/event-replay.test.mjs` | Playback, camera, readiness/failure/retry, interruption, popup restoration, synthetic models and inherited-CSS/icon fixture assertions |
| `apps/worker/test/strike-intelligence.test.mjs` | Effect classification, actual marker-label function and disclaimer assertions |
| This document | Investigation and validation record |

All these source files already had unrelated uncommitted changes. Those changes were retained; only the listed replay/annotation paths were edited for this task. In particular the earlier Published Notice pagination correction and independent Aircraft/Naval controls were not replaced.

## Verification

The replay, classification and persistent-arc suites passed **42 tests**. They include:

- All three existing demonstration GLBs: binary glTF magic/version/declared length checked from actual assets.
- Complete synthetic flights before arrival, growing trails, pause/resume, background timestamp reset and repeated playback.
- Model readiness delay, terminal initialization failure without impact, cleanup and retry.
- Exact saved camera restoration, one return flight, no framing after completion and invalidated late callbacks.
- User camera interruption and another asset taking focus, without later camera theft.
- A regional view retained during location-only framing.
- Unknown/regional/missing coordinates, source requirements and no invented origins.
- Interceptions/debris/uncertainty without a ground-impact visualization; drone interception label despite a generic MISSILE domain.
- Popup availability, exact report selection, arc-independent restoration and duplicate/dismissed-event protection.
- Cesium clock state unchanged; temporary entities and scheduler tasks released.

Some old tests depended on a fixed number of CSS declarations in each media query and on the first child of a button being its icon. They now check inherited CSS availability and the existing icon among the button's children. This preserves intentional empty spans and current CSS architecture without changing production styling.

The broader final regression run passed **232 tests, zero failures**, covering replay/orientation, existing tuner controls, event clustering, Aircraft/Naval authorization and state matrices, Published Notice geometry/lifecycle, API notice filtering and screenshot controls. Log: `.generated/event-visualization-regression.log`. JavaScript syntax parsing and the scoped Git whitespace check also passed. The tracker state matrix is code-level validation, not a claim of browser measurements across all regions.

Browser launch was attempted again using the installed Chrome channel and existing Playwright dependency. It failed with `browserType.launch: spawn EPERM`. The lifecycle tests use VM-controlled camera/scheduler mocks; they are not a browser/GPU performance measurement. The supplied screenshots are user evidence, not a locally reproduced run. Actual globe visibility, terrain occlusion, GPU readiness and camera appearance remain unverified in Chrome.

## Browser verification

Use the current local frontend/API revision. Do not use a previously deployed production bundle as proof of these local changes.

1. Open a sourced drone-interception report. Record the camera view, select Visualize Event and confirm the same popup/disclaimer stays available. Expect a labelled reported-location indicator; no invented missile flight or ground-impact rings. Completion must restore the saved view rather than descend to 2,500 ft.
2. Repeat with an unconfirmed report, a report with insufficient coordinates, and an affirmative reported impact. An insufficient location retains summary-only behavior. A reported impact can show the existing effect; it must not acquire an inferred country-centre flight.
3. In the existing Strike Tuner, play Drone-Kamikazi, Tomahawk and ICBM synthetic previews. Confirm the model/trail before arrival, then the impact. Exercise Pause, Resume, Restart, Stop and repeated playback; closing the Developer Control Panel must not terminate the active demonstration.
4. Zoom/rotate during a replay and focus a live aircraft/naval asset during another. The replay must yield camera ownership and never pull the camera back afterward. Also test completion without interaction: it should smoothly restore its saved position/orientation.
5. Test Escape, popup dismissal and selecting another report before completion. A stale completion must not reopen the old event. Inspect the console for errors and existing `__warzoneAnimationTaskCount` before and after cleanup; task count is not a GPU-memory measurement.
6. Repeat in multiple configured regions and at oblique/overhead views. The code has no region-specific replay branch. No live API calls or production records were altered for the automated tests.

No commit, push or deployment is authorized or performed by this change.

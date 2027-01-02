# StratOps component architecture

Phase 1 establishes the component families for the operational frontend. The operational page includes the partials at build time. Static copy, icons, buttons, and structure belong in HTML. Controllers clone inert templates and bind data, state, and events where the existing lifecycle needs them.

## 1. Widgets

| Component | Feature parent | Where to edit |
| --- | --- | --- |
| Aircraft Tracker and Naval Tracker | `warzone-widget--aircraft`, `warzone-widget--naval` | `widgets.html` for the shells and filters. `tpl-wz-track-row` for both list items. `warzone-track-row.js` applies the existing tracker classes and repairs individual missing parts on reused cards. |
| Orbital Satellite Intel | `warzone-widget--orbital`, `wz-orbital-widget` | `widgets.html` for the shell. `tpl-wz-orbital-widget`, `tpl-wz-orbital-region` and `tpl-wz-orbital-row` for the filters, regional disclosures and results. |
| Cyber Status and Airspace Status | `warzone-widget--cyber`, `warzone-widget--airspace` | `widgets.html` for shells. The country summary, country row, source reports, report card and limited-coverage templates in `component-templates.html` serve both widgets. |
| AOI Intelligence | `warzone-widget--aoi` | `widgets.html` for the header and controls. `tpl-wz-aoi-*` for drawing, scanning, loading, summary sections and list rows. |
| Intel Wire | `warzone-widget--feed`, `wz-feed-item` | `widgets.html` for the panel, toolbar and footer. `tpl-wz-intel-wire-card`, `tpl-wz-intel-wire-tags` and the media templates supply each item and its controls. |
| Strike Counter and Theater Intelligence | `warzone-widget--counter`, `wz-theater-panel` | `widgets.html` for the containing widget and periods. `tpl-wz-theater-card` and `tpl-wz-theater-empty` supply the theater results. |
| GNSS Interference and Escalation Meter | `warzone-widget--gnss`, `warzone-widget--escalation` | `widgets.html` contains the legend, meter and controls. |
| Map Layers | `wz-map-layers-pane` | `widgets.html` for the slide-out shell. `tpl-wz-layer-list`, `tpl-wz-layer-section` and `tpl-wz-layer-row` supply categories, layer rows and toggle slots. |
| Published Notices | `wz-notice-widget` and `#warzone-notice-panel` | `notice-templates.html` supplies the floating shell, filters, notice cards, disclosure, toolbar, capture overlay and export content. |

The standard floating widget uses `warzone-panel warzone-panel--floating`, `panel-container`, `panel-head`, optional `panel-actions`, `panel-content` and optional `panel-footer`. The outer panel owns placement and shadow. Its inner panel owns clipping, and the content owns scrolling. Map Layers has a grid shell and shares the header treatment and scrolling rules.

## 2. Detail popups

| Component | Feature parent | Where to edit |
| --- | --- | --- |
| Event, Cyber event and expanded cluster event details | `wz-event-popup` | `popups.html` holds the root and controls. `tpl-wz-event-satellite`, `tpl-wz-event-media`, `tpl-wz-event-related` and `tpl-wz-event-related-row` supply its subviews. |
| Aircraft and Naval focused information | `wz-aircraft-information`, `wz-naval-information` | `tpl-wz-track-focus` holds map controls. The controllers retain their respective map modes and focus transitions. Tracker cards contain their expanded telemetry and AIS details. |
| Orbital focused information | `wz-orbital-widget__details` | The focused details are a section inside `tpl-wz-orbital-widget`. |
| Military Base and GNSS details | `wz-military-base`, `wz-gnss-detail` | `tpl-wz-military-base`, `tpl-wz-map-detail-row` and `tpl-wz-gnss-detail`. |
| NOTAM detail and compact preview | `wz-notice-popup`, `wz-notice-preview` | `tpl-wz-notice-panel`, `tpl-wz-notice-popup`, `tpl-wz-notice-preview` and the notice row template. |
| Radar details | `wz-sam-radar-card` | `tpl-wz-radar-detail`. Its colored edge, disclosure and configured display-radius copy stay with the feature. |
| Reported Area, Replay context and Replay playback notice | `wz-reported-area-widget`, `wz-replay-report-context`, `wz-replay-playback-notice` | `replay-widgets.html` holds the existing templates. |

Use `wz-popup` for the common map frame. Event and Orbital headers use `wz-popup__header`, while the event body uses `wz-popup__content`. The existing `wz-widget-milbase`, `wz-widget-header`, `wz-widget-header-actions` and `wz-widget-body` share floating-panel rules. Keep those bindings on map-detail markup. Using `panel-head` on a map-detail heading would also enroll it in the floating-widget text animation.

## 3. Summaries and previews

| Component | Feature parent | Where to edit |
| --- | --- | --- |
| Expanded cluster card and headline rows | `wzhs` | `tpl-wz-event-cluster-summary`, `tpl-wz-event-cluster-headline` and the empty state. |
| Regional activity summary | `wzhs-activity-stack` | `tpl-wz-regional-summary` and `tpl-wz-regional-summary-row`. |
| Satellite observation hover | `wz-satellite-hover-preview` | The hover shell and image templates. The controller still checks image URLs and owns loading, attribution and viewport clamping. |
| Orbital hover, station summaries and compact cards | `wz-orbital-hover-card`, `wz-orbital-regions`, `wz-orbital-widget__summary`, `wz-theater-card` | `widgets.html` and their widget templates. |
| GNSS hover | `wz-gnss-tooltip` | `widgets.html` holds the anchor. `tpl-wz-gnss-tooltip-content` holds the metadata and staged-state label. |

Use `wz-summary` as the family selector. Passive cards have optional headers and actions. Keep feature-specific widths, pointer behavior and map anchors on their own variants.

## 4. Modals and dialogs

Use `wz-modal`, `wz-modal-box`, `wz-modal-inner`, semantic `header` and optional `footer`, and `wz-modal-body`. Intro and About put padding on their tab panes via `wz-modal__body--flush`. `wz-modal__tabs` and `wz-modal__tab` share the common tab chrome.

| Component | Feature parent | Where to edit |
| --- | --- | --- |
| Entry, Operational Capabilities, Rules of Engagement, Sign In, Registration, Password Reset and My Account | `wz-intro` and the existing account panes, `wz-login` for the login dialog | `popups.html`. The shared native account dialog is defined in `stratops-account.html` and retains its own shell. |
| Region Selector | `wz-region` | `popups.html`, with the existing region grid. |
| Warnings, confirmation and device notices | `wz-layer-warning`, `wz-performance-warning`, `wz-focus-warning`, `wz-mobile-warning` | `popups.html`. Keep the control IDs and the action, focus and account hooks. |
| About, Support, Support Return and Pricing | `wz-about`, `wz-donate-modal`, `wz-support-return`, `wz-pricing` | `popups.html`. |

## 5. Content viewers

| Component | Feature parent | Where to edit |
| --- | --- | --- |
| Satellite imagery | `wz-viewer wz-satellite-imagery-viewer` | `tpl-wz-satellite-imagery-viewer`, `tpl-wz-satellite-imagery-body`, `tpl-wz-metadata-row` and the existing observation toolbar in `popups.html`. |
| Intel Wire reader | `wz-modal wz-viewer wz-intel-wire-detail-modal` | Reader shell, content and media templates. The tags are shared with the news card. Player and embed templates are shared with the inline feed. |
| Operational Reports | `wz-modal wz-viewer wz-operational-reports` | `popups.html` defines the wrapper. The report pages and PDF viewer define their own content and responsive media controls. |
| Inline media, startup showcase and capture views | `wz-feed-media-panel`, `wz-intel-wire-detail__media`, `wz-notice-capture`, `notam-export`, existing showcase and site-loader classes | The media, notice and startup partials. |

## Controls, tokens and template bindings

- `root.css` contains the original color, type, icon, clip, shadow, and z-index tokens. The Component Typography and Dimensions group supplies modal, panel and popup headings, metadata, body leading, labels, header geometry and tag dimensions. The existing size scale and background tokens remain the fallback for feature styles.
- `warzone-components.css` shares frame, header, scroll, action, media, metadata, list-row, tab, badge and toggle treatment. Use existing `status-pill` and `feed-pill` variants for meaning and color. Compact source reports, related items and feed badges keep their own padding where needed. Use `btn-primary`, `btn-secondary`, `static-icon`, `wz--input`, `wz--dropdown`, `wz-selector` and `wz-check` from `required.css` for compatible controls.
- Add a new template to the closest existing operational partial. Use a unique `tpl-wz-*` ID and a stable feature class on the rendered root. Use `cloneComponentTemplate` for one root or `cloneComponentFragment` for multiple siblings. Keep selectors used by delegated actions and state updates. Repeated rows use data attributes or classes in place of live document IDs.
- Bind provider text through `textContent`. Retain the source URL validators before assigning links, images and video. The article rich-text formatter still emits escaped paragraphs, headings and lists from variable source text.
- Keep tracker and status signatures, cached nodes, feed refresh, collapse state, coordinates and media selection in the controllers. For example, `ensureTrackerRowParts` repairs a missing button without discarding the card or its other controls. The status renderer compares the displayed data before replacing its disclosures.

## Intentional boundaries and sizing

Map markers, leader lines, focus-guide geometry, Cesium and canvas primitives, data-derived options and other variable fragments remain code-driven. Development-only tuners, specialist report viewers, mobile navigation, custom overlays and form defaults retain their own lifecycle and layouts. Several compact tags, metadata grids, scrollbars and media viewers still have local style rules for their distinct dimensions or state. The geographic overlay and z-index rules remain centralized in `root.css`.

`style.css` retains its import order. `required.css` supplies the base controls, `warzone-components.css` supplies interface families and variants, and `navigation.css` and `mediaqueries.css` own the existing navigation and breakpoint rules. Keep root scaling and browser zoom behavior consistent. Use fixed pixels for exact screen-space geometry, such as the NOTAM anchor gap, relative units for typography, unitless line heights where tied to font size, and viewport-relative or fluid limits for available space. Existing measured offsets and fixed headers remain feature-specific.

## Phase 1 files and checks

| Area | Changed files |
| --- | --- |
| CSS | `dev/assets/css/root.css`, `required.css`, `warzone-components.css` |
| Page and partials | `dev/pages/index.html`, `dev/partials/widgets.html`, `popups.html`, `replay-widgets.html`, `component-templates.html`, `notice-templates.html` |
| Shared JavaScript | `dev/assets/js/warzone-component-templates.js`, `warzone-track-row.js` |
| Presentation controllers | `dev/assets/js/essential.js`, `warzone-aoi-lens.js`, `warzone-gnss.js`, `warzone-hotspots.js`, `warzone-layers.js`, `warzone-live-airforce.js`, `warzone-live-naval.js`, `warzone-mil-sats.js`, `warzone-military-bases.js`, `warzone-notice-templates.js`, `warzone-notices.js`, `warzone-satellite-hover-preview.js`, `warzone-sweeper.js`, `warzone-theater-panel.js` |
| Regression tests | `apps/worker/test/component-template-fixture.js`, `stratops-component-templates.test.js`, `aircraft-technical-details.test.js`, `feature-resource-lifecycle.test.js`, `gnss-render-lifecycle.test.js`, `hotspot-anchoring.test.js`, `naval-widget-card.test.js`, `notice-button-label.test.js`, `notice-template-dom.js`, `regional-event-feed-state.test.js`, `regional-status-country-rows.test.js`, `status-feed-reliability.test.js`, `status-pipeline-integration.test.js`, `tests/public-access.test.cjs` |

The isolated production build and HTTP smoke check passed. The compiled operational document had no duplicate IDs, and the copied partials matched their source files. The selected suite passed 169 of 191 checks with the same 22 failures as the original branch revision. Windows denied the browser renderer access, so screenshot comparisons and live visual and lifecycle checks remain open.

## Phase 2 positioning and stacking

| Shell or surface | Responsibility |
| --- | --- |
| `#warzone-app` and `.warzone-view` | The application bounds and persistent operational view. The globe and its map overlays stay under their existing owners. Marker and observation priorities remain local to the map. |
| `#warzone-ui-shell` | Owns HUD visibility and its entry fade. The widget positioning area and widget stacking context now share the existing `.secondary-content.warzone-ui-layer` element. Navigation uses the root navigation band above widgets. |
| `.wz-map-details` | Holds the event details, alerts and sirens in `map-details.html`. Its empty area is pointer-transparent. The event popup participates in the app stack using its existing popup priority. Regional and map-anchored previews keep their local overlay priorities. |
| `#warzone-gate-layer` | Owns the modal dialogs directly. The entry gate retains its pre-entry priority. Active operational dialogs use the modal band, with the established overrides for Region Selection and Operational Reports. The reports controller blocks the app siblings and the other gate children through the existing inert-state logic. |
| Body-mounted viewers and detail panels | Use their own existing feature priorities and lifecycles. Full satellite imagery, Intel Wire and map-relative detail panels stay at their current mount points. |

The root stylesheet defines HUD margins, header and dock clearance, and viewport limits for map details. Military Base and GNSS panels share a minimum inset and bounded width. CSS caps the visible dimensions, while their positioning functions choose a side and clamp the measured box. The event detail retains its own inset and height treatment. NOTAM placement still measures the canvas and nearby controls. Dragging, fullscreen, screen-space offsets, camera projection, viewport measurements, animation state, and tuner-controlled root properties remain runtime responsibilities.

The startup tuner stylesheet lives in `warzone-startup-tuner.css` and is imported by the existing development-only intro entry. Its HTML partial and mount checks still control when the tuner is available.

Phase 2 source changes are in `dev/pages/index.html`, the `map-details.html`, `popups.html`, `widgets.html` and `pre-entry-showcase.html` partials, and the `root.css`, `required.css`, `warzone-components.css`, `mediaqueries.css` and `warzone-startup-tuner.css` stylesheets. The JavaScript changes are in `getOperationalReportBackgroundTargets` in `essential.js`, `positionBasePanel` in `warzone-military-bases.js`, `positionGnssPanel` in `warzone-gnss.js`, and the development tuner mount and cleanup in `warzone-intro.js`. The template and military-base popup tests exercise the new hierarchy and positioning.

The selected regression suite passed 169 of 192 checks. The failure list contains the 22 Phase 1 baseline failures and the status-feed fallback check that also failed intermittently during Phase 1. The targeted hierarchy and popup suite passed all five checks. Windows denied the browser renderer access, so interactive stacking, globe hit testing and visual parity still require browser verification.

## Phase 3 widget presentation

The dock’s Widgets control opens the manager defined in `dev/partials/nav.html`. The manager displays each widget’s presentation mode and separately reports the enabled state of its map layers. Bring forward selects an expanded widget in the existing widget stack. Restore and Open activate the widget and move keyboard focus to it. Minimize all uses the same transition as the individual header buttons. Reset positions clears saved drag coordinates and reapplies the original placement.

| Widget | Existing layer or shared surface |
| --- | --- |
| Aircraft Tracker, Naval Tracker and Orbital Satellite Intel | `aircraft`, `naval` and `orbital-assets`. The compact dock status restores the associated widget or invokes its existing Unfocus action. |
| Cyber Status and Airspace Status | `cyber` and `airspace`. Source reports retain surviving open disclosures and scroll position when refreshed. |
| GNSS Interference | `gnss`. The legend retains the hexagon checkbox, severity filter and observation period. |
| AOI Intelligence | `aoi`. Clear AOI and Exit AOI are explicit actions. The dock provides them while the widget is dismissed, and Escape retains its existing drawing behavior. |
| Strike Counter and Theater Intelligence, Escalation Meter | Existing aggregate panels. Their display continues to follow the operational scope. |
| Intel Wire | The existing feed and article reader. Country and time filters, pagination and expanded item controls stay with the feed. |
| Map Layers | The existing slide-out pane. Its transition still syncs the globe viewport. |
| Published Notices | A shared list for Aviation NOTAM, Airspace/TFR, Naval Warnings and Military Exercise Areas. Its map-anchored detail has an independent mount and lifetime. |

`warzone-widget-presentation.js` owns `expanded`, `minimized` and `closed`. It reads the legacy dock and pane preferences and stores the new modes, drag positions and Intel Wire size in `wz_widget_presentation`. A fresh compact layout starts with widgets closed. Saved preferences take precedence, and position clamping for the current viewport leaves the saved drag coordinates intact. The presentation record contains UI preferences only. Existing feature flags and the app entry gate still control access to their surfaces.

Register an ordinary panel with `data-widget-id` and keep its feature classes. `data-panel-collapse` minimizes the panel, and `data-widget-close` closes it. Map Layers connects its existing `data-map-layers-close` button through the same controller. Minimized and closed panels remain mounted and inert. `.wz-widget--front` uses the existing upper widget priority in `root.css`, below the navigation and modal bands. `warzone-widget-manager.js` binds the editable manager, independent layer indicators and compact focus controls.

Layer changes, region changes, resize and provider refreshes keep the stored mode. Tracker rows, orbital filters, status reports and Intel Wire defer hidden DOM work where their existing lifecycle permits. Map rendering, source refresh and notification work continue on their existing schedules. Published Notices keeps the list shell and selected filters across dismissal. Restoring the list displays its latest available content, and the detail popup can be closed independently. The injected `minimizeOnFocus` policy provides a future layout hook and defaults to keeping the user’s current presentation.

### Phase 3 changed files

| Area | Files |
| --- | --- |
| Shared presentation | `warzone-widget-presentation.js`, `warzone-widget-manager.js`, `warzone-boot.js`, `essential.js`, `stratops-feature-config.js` |
| Feature controllers | `warzone-aoi-lens.js`, `warzone-gnss.js`, `warzone-layers.js`, `warzone-live-naval.js`, `warzone-mil-sats.js`, `warzone-notices.js` |
| Editable partials | `nav.html`, `widgets.html`, `notice-templates.html` |
| Styles | `root.css`, `navigation.css`, `warzone-components.css` |
| Regression coverage | `stratops-widget-presentation.test.js`, `component-template-fixture.js`, `geospatial-notice-lifecycle.test.js`, `intel-wire-refresh.test.js`, `notices-dragging.test.js`, `optional-notice-startup.test.js`, `regional-status-country-rows.test.js`, `startup-layer-state.test.js` |

### Phase 3 integration points

- `createWidgetPresentation` owns registration, rendering, placement, persistence and the `minimizeAll` action. `bindWidgetManager` connects the store to the dock, focus actions and layer indications. The DOM-ready handler in `warzone-boot.js` registers the static panels and adapts Map Layers through `bindMapLayersPane` and `setMapLayersPaneOpen`.
- `essential.js` integrates the store in `bindAircraftMovementsWidget`, `renderAircraftMovementsWidget`, `renderCountryStatus`, `renderStatusFeedRows`, `createStatusReport`, `bindIntelWirePanelLifecycle`, `isIntelWirePanelActive`, `bindFeedControls`, `positionExpandedFeedPanel`, `initDeferredNoticeLayers` and `bindFloatingPanel`. `syncIdleSceneState` and the existing layer listener keep Orbital layer updates independent.
- `notifyChange` in `warzone-layers.js` publishes layer changes. `setLegendVisible` in `warzone-gnss.js` updates the demo tag and dataset status. `renderNavalTrackerWidget` defers hidden card rendering after its existing data cleanup. Orbital uses `initWarzoneMilSats`, `updateControlsOptions`, `ensureControls` and `unfocusWarzoneMilSats` for the presentation and focus integration.
- `initWarzoneAoiLens`, `activate`, `activateEnabledAoi`, `clearAoi`, `close`, `closeEnabledAoi`, `onKeyDown` and `renderSummary` keep AOI actions and scan output independent of dismissal. `initNoticeLayers` registers the list through `mountList`, renders it through `showList` and `showState`, and uses `mountPopup` and `dismissDetails` for the separate detail lifecycle.

### Phase 3 verification

The isolated production build and compiled-page HTTP smoke passed after the final compact-startup and dock icon changes. The compiled page contained all twelve manager entries, the configured dock icon and unique IDs. The generated widget, navigation and notice partials matched their sources byte for byte.

The final regression run passed 149 of 169 checks. It reproduced the failures from the comparable Phase 2 run, which passed 143 of 162 checks, and the intermittent status-feed fallback failure that was also reproduced separately on Phase 2. The focused checks exercised migrated and saved modes, compact startup, resize, independent layer indicators, minimize, restore, close, stacking order, filters and scroll, AOI, and the Intel Wire and notice detail lifecycles. A supplemental DOM check exercised opening the manager, Escape, keyboard focus transfer, and delegation to the existing Aircraft, Naval and Orbital Unfocus actions.

Windows denied Playwright permission to launch Chrome. Live globe hit testing, focus and camera transitions, visual stacking, touch interaction and authenticated onboarding still require browser verification.

## Phase 4 responsive sizing

`dev/assets/css/root.css` holds the responsive viewport, workspace, component, control and navigation tokens. `--wz-viewport-width` and `--wz-viewport-height` use dynamic CSS viewport units. Safe-area insets and HUD clearances define `--wz-workspace-width` and `--wz-workspace-height` for widgets. Popups and dialogs use their own available width or height so the full-screen viewport and the smaller HUD workspace can serve different surfaces.

| Area | Where to adjust |
| --- | --- |
| HUD margins, header and dock clearance | Edit the Responsive Viewport and Workspace group in `root.css`. Dock offset and item dimensions are in Controls and Navigation Dimensions. |
| Floating widgets | Edit the compact, standard, wide, pane and feed dimensions in `root.css`. An individual widget sets `--wz-widget-preferred-width` and `--wz-widget-preferred-height` on its existing feature class. The frame clamps the preferred size to the workspace. Headers and footers retain their actions while the body scrolls. |
| Detail popups and previews | Use the compact, standard and extended detail sizes or the summary width. Edit `--wz-popup-viewport-inset` for the common boundary. Feature selectors retain the event inset, NOTAM detail placement, passive preview widths and measured map anchors. |
| Dialogs and content viewers | Use compact confirmation, standard, wide, entry or viewer tokens. Intro and About keep their tab-pane padding. Support keeps its larger width, and Operational Reports and satellite imagery keep their specialist layouts and scroll owners. |
| Typography and spacing | Edit Component Typography and Dimensions in `root.css`. Panel titles, modal titles, detail headings, metadata and control labels use separate semantic sizes. Military Base, GNSS and NOTAM rows and satellite observation metadata share the metadata size and unitless leading. |
| Tags, controls and scrollbars | Common tags use shared weight, minimum height, padding and clip shape, and can grow for long labels. Compact tags and semantic colors use feature variants. The root control tokens size standard and compact actions, inputs, toggle tracks, dock targets and scrollbars. |

Use pixels for fixed typography and interface dimensions. Use unitless line heights and CSS viewport units for available space, and use `min()`, `max()` and `clamp()` to bound a preferred size. The [pixel sizing standard](#pixel-sizing-standard) defines the current viewport profiles and the CSS values read by map overlays.

### Breakpoint reference

| CSS viewport or capability | Operational sizing behavior |
| --- | --- |
| Up to 480px and up to 600px | Legacy compact controls and narrow dock settings. The dock strip can scroll while the manager stays reachable. |
| Up to 768px, or portrait up to 1024px | The existing compact navigation mode. Applies to narrow landscape windows as well as phone and tablet portrait views. |
| Up to 980px, or portrait up to 1024px | Shared compact widget bounds and default origin. User-dragged coordinates retain priority. |
| Landscape from 769px to 1366px | Existing compact command bar rules for tablets and laptops. The widgets use their bounded feature sizes where the compact widget rule does not apply. |
| At most 540px high | Short landscape and zoomed windows use tighter HUD clearances and scrollable dialog and viewer content. |
| Standard desktop, large desktop and ultrawide | The same viewport and workspace limits apply. Existing desktop positions are used where they fit. The legacy 1920px, 2560px and 3440px thresholds continue to govern the root scale. High-density displays follow their effective CSS viewport. |
| Coarse input, fine hover and reduced motion | Coarse pointers receive larger dock and widget actions. Fine pointers retain dock hover treatment. Reduced-motion preferences shorten the shared HUD and widget transitions. |

Application-wide overrides belong in `mediaqueries.css`. Component-local rules can stay with satellite viewers, report viewers, media grids and other surfaces with their own internal layout. The marketing styles were reviewed for bounded sizes and semantic tokens. They share the imported root stylesheet, so its token declarations appear in both compiled bundles. The marketing rules use their existing sizing system.

Intel Wire retains its existing positional adjustment in `positionExpandedFeedPanel`. CSS supplies the expanded width and JavaScript measures that width to preserve the side of expansion and clamp the panel. Phase 3 continues to own presentation, movement persistence and restore actions. Existing runtime map anchoring, application access and canvas sizing retain their owners.

### Phase 4 files and verification

| Area | Changed files |
| --- | --- |
| Shared styles | `dev/assets/css/root.css`, `required.css`, `warzone-components.css`, `navigation.css`, `mediaqueries.css` |
| Feature styles and positioning | `dev/assets/css/warzone-map.css` for AOI frame sizing, `dev/assets/js/essential.js` for `positionExpandedFeedPanel` and `bindFeedControls` |
| Regression coverage | `apps/worker/test/stratops-responsive-sizing.test.js` |

The isolated production build and compiled-page HTTP smoke passed. The smoke check verified that the compiled CSS consumes the sizing tokens and that the operational page still has all twelve manager entries and unique IDs. The Phase 3 regression selection passed 150 of 169 checks, compared with 149 of 169 in the Phase 3 run. All nineteen remaining failures matched Phase 3. The intermittent status-feed fallback check passed on this run. The final focused selection passed all thirteen checks, including the three new sizing tests.

The CSS token arithmetic passed for all 47 requested viewport pairs and 30 modeled Windows-scaling and browser-zoom pairs. This check exercised the declared viewport formulas with simulated insets and two default text sizes. Playwright reported `spawn EPERM` when launching Chrome. Actual desktop visual parity, browser zoom, Windows scaling, touch behavior, fullscreen transitions, device testing and live Cesium checks remain open.

## Phase 5 desktop workspace

`warzone-workspace-layout.js` fits floating panels to the measured Phase 4 workspace and the visible header and bottom dock. Map Layers keeps its slide-out position and reserves its open footprint. The dock status controls are also reserved when shown. The allocator uses the actual widget width and height, so wider windows create room for placement and globe visibility. The desktop width limits in `root.css` use the pixel sizing profiles in `mediaqueries.css`.

| Default area | Widgets |
| --- | --- |
| Left edge and upper left | Map Layers, Theater Intelligence, Aircraft Tracker and GNSS |
| Upper right | Naval Tracker and Escalation Meter |
| Lower left | Airspace Status and Orbital Satellite Intel |
| Right and lower right | AOI, Intel Wire, Published Notices and Cyber Status |

These are preferred origins. The allocator tries nearby positions along the workspace and panel edges, with clearance between default panels. Saved panels are reserved first. Tight windows can still have overlap, and the existing widget manager, Bring forward and Minimize actions remain available. Positions are recalculated on panel size and visibility changes, resize, and fullscreen through one coalesced layout callback. The layout does not change widget modes, map layers or focus.

A completed header drag saves coordinates through the existing presentation controller. A header click leaves the default placement in place. Saved coordinates remain relative to the widget workspace, with viewport coordinates retained for the fixed Published Notices list. Smaller viewports constrain the displayed position and reserve room below the header for content. Returning to a larger viewport reapplies the saved coordinates. Reset positions clears the saved coordinates and restores adaptive defaults. The original compact navigation query also defines when the desktop allocator yields to the Phase 4 compact layout.

Event and cyber details, Military Base, GNSS, radar, satellite previews, regional and expanded cluster cards, replay context and Reported Area use the desktop frame for screen-space fitting. NOTAM details keep their canvas bounds, side preference and leader line while taking the visible workspace into account. The selected map anchors and projection paths stay with their feature controllers. Popup controllers can reuse the cached bounds between camera frames.

Desktop header controls have reserved space alongside the centered logo. The dock wraps its existing desktop controls while keeping the manager reachable. The manager header stays visible when the list scrolls. Widgets keep their Phase 4 header and footer sizing, and their scrollable bodies accommodate the available height.

### Phase 5 files and integration points

| Area | Files |
| --- | --- |
| Workspace and presentation | `dev/assets/js/warzone-workspace-layout.js`, `warzone-widget-presentation.js`, `warzone-boot.js`, `essential.js` |
| Detail placement | `dev/assets/js/warzone-gnss.js`, `warzone-hotspots.js`, `warzone-military-bases.js`, `warzone-notices.js`, `warzone-replay-presentation.js`, `warzone-satellite-hover-preview.js`, `warzone-sweeper.js` |
| Styles | `dev/assets/css/root.css`, `mediaqueries.css`, `warzone-components.css` |
| Regression coverage | `apps/worker/test/stratops-desktop-workspace.test.js`, `stratops-responsive-sizing.test.js`, `notices-dragging.test.js`, `military-base-popup-persistence.test.js`, `geospatial-notice-lifecycle.test.js`, `event-replay.test.mjs` |

`planDesktopWidgets`, `workspaceBounds`, `constrainWorkspaceBox` and `popupPosition` implement the geometry. The Phase 3 controller connects them through `bindWorkspace` and `reflowPositions`. `bindFloatingPanel` constrains drag movement and saves only after release. `positionExpandedFeedPanel` delegates desktop placement to the workspace while retaining the existing compact behavior. The feature handlers `positionBasePanel`, `positionGnssPanel`, `renderActivityStack`, `positionNoticeAt`, `trackReportedAreaPanel`, `showSatelliteHoverPreview` and `updateRadarLabels` apply the shared bounds to their presentation.

### Phase 5 verification

The isolated production build and compiled-page HTTP smoke passed. The focused suite passed all sixteen checks, including modelled layout at the 21 requested desktop viewport pairs, saved overlap, clamping, resize, fullscreen, and presentation restoration. The radar, regional popup and replay suite passed 47 of 51 checks with the same four failures on Phase 4 and Phase 5. The comparable regression run passed 150 of 167 checks. All seventeen failures matched Phase 4, which passed 150 of 169 checks including two browser launch failures. Phase 5 confirmed `spawn EPERM` with one Chrome attempt and excluded both browser tests from the final comparison.

The geometry tests and HTTP smoke exercised layout calculations and compiled assets. Desktop visual parity, live globe and popup interaction, actual Windows scaling and browser zoom, and physical display transitions remain open for browser verification.

### Manual browser verification

1. Run `npm run dev` from the checkout and use the homepage’s **Enter StratOps** action. Check entry, acknowledgement, sign-in or guest access, and region selection in the test environment.
2. At 1024 × 768, 1280 × 720, 1920 × 1080 and 3440 × 1440 or 5120 × 1440, open Map Layers and several widgets. Check access to Region Selector, account and support controls, the dock, Widget Manager, headers and scrollable bodies. On the widest viewport verify that the globe gains space and the panels retain their widths.
3. Drag two widgets into deliberate overlap. Reload, resize smaller, enter and exit fullscreen, then return to the original size. Confirm that the saved layout returns. Use Minimize, Restore, Bring forward and Reset positions. Confirm the associated layer selections and focused asset remain available.
4. Open event, Military Base, GNSS, radar and NOTAM details near each edge. Check that controls stay within the visible workspace and that notices retain their list and map-anchor behavior. Open imagery, article and report viewers and a confirmation dialog at a short viewport height. Check their header, body scroll and close actions.
5. Repeat the short and wide cases at actual Windows scaling settings from 100% to 200% and browser zoom from 80% to 200%. Record the CSS viewport dimensions alongside the physical display settings.

## 6. Tablet portrait and landscape

The previous portrait layout inherited the compact phone controls. Tablet landscape usually inherited desktop floating placement, which can cover the globe with several expanded widgets. Phase 6 extends the same measured workspace and presentation controller with tablet placement. Classification uses CSS viewport dimensions and orientation. Landscape also uses `any-pointer: coarse`, so connecting a mouse or keyboard does not disable tablet layout. A touch tablet in portrait or an intermediate portrait window gets one bottom panel. Roomy landscape supports two side panels when they leave at least 30% of the measured width and 200 CSS pixels clear in the center. Short or narrow landscape uses one panel.

The manager identifies expanded panels in the background and can bring them forward. These panels stay mounted with their content and scroll state and are inert while hidden. Minimized and closed modes still use the existing persistence. Focusing an aircraft, naval asset or satellite from a visible panel on a constrained tablet minimizes the panel and exposes Unfocus and Restore in the dock. The controller does not change the selected asset or enabled layers. Rotating recomputes placement and keeps the saved desktop coordinates available for return to desktop.

The existing resize callback tracks the visible viewport at normal zoom so the dock and dialogs have room above the virtual keyboard. It caps widget and anchored-detail positions in the measured workspace. All anchored details retain their map projections. GNSS cells and satellite observation icons use the existing tap-to-detail actions. Map Layers has tablet category disclosures alongside its existing activation switches. Portrait Intel Wire uses a single-column feed and opens the same reader with a Back to Intel Wire action. Published Notices opens a list-origin detail above the dock on constrained tablets. Back restores the mounted list and its focus, filters and scroll. Roomy landscape can show an anchored detail alongside the list. Imagery, articles and reports use the existing viewers and shared dialog sizing.

### Local preview

From the checkout, opt in for the development server:

```powershell
$env:STRATOPS_DEV_TABLET_PREVIEW = '1'
npm.cmd run dev:app
```

Open the URL printed by the server on `localhost` or `127.0.0.1` and use browser device emulation. The opt-in is compiled only in webpack development mode and the app applies it only at loopback hostnames. Production builds and normal development startup keep the existing device gate. URL parameters and browser storage do not enable the preview.

### Phase 6 files and integration points

| Files | Changes |
| --- | --- |
| `dev/assets/js/warzone-workspace-layout.js` | `tabletLayoutForViewport`, `planTabletWidgets` and `createDesktopWorkspace` handle viewport classification, the keyboard, temporary placement and popup obstacles. |
| `dev/assets/js/warzone-widget-presentation.js`, `dev/assets/js/warzone-widget-manager.js` | `createWidgetPresentation`, `bindWidgetManager` and `containDialogTab` handle background widgets, accessibility and focus controls. |
| `dev/assets/js/warzone-boot.js`, `dev/assets/js/essential.js` | `bindMapLayersPane`, `setMobileDockMenuOpen`, dock synchronization, `bindFloatingPanel` and the Intel Wire reader open, close and bind functions connect the existing controls. |
| `dev/assets/js/warzone-layers.js`, `dev/assets/js/warzone-notices.js` | `initLayerPanel` binds the tablet disclosures. Notice `showList`, `mountList`, `mountPopup`, `details`, `close`, `dismissDetails`, `positionPopup`, `positionNoticeAt` and `positionTabletReader` keep the list separate from the detail presentation. |
| `dev/assets/css/mediaqueries.css` | Shared orientation, safe-area, scrolling, dialog, dock and touch-target rules. |
| `dev/partials/component-templates.html`, `dev/partials/nav.html`, `dev/partials/notice-templates.html`, `dev/partials/widgets.html` | Editable disclosures, return and fullscreen controls and the GNSS tap hint. |
| `dev/assets/js/stratops-feature-config.js`, `webpack.config.js` | Opt-in development-only loopback preview. |
| `apps/worker/test/stratops-desktop-workspace.test.js`, `apps/worker/test/stratops-responsive-sizing.test.js`, `apps/worker/test/stratops-widget-presentation.test.js`, `apps/worker/test/geospatial-notice-lifecycle.test.js` | Tablet matrix, orientation, keyboard, device gate, widget controls and the two reading flows. |

### Phase 6 verification

The production build and compiled-page HTTP smoke passed. The 20 focused checks and the tablet notice Back test passed. The modelled matrix covers 600 × 960, 768 × 1024, 800 × 1280, 810 × 1080, 820 × 1180, 834 × 1194, 900 × 1200 and 1024 × 1366, including all reversed dimensions. The comparable suite passed 150 of 167 checks and the anchored-detail suite passed 47 of 51. Both failure lists matched Phase 5 with an isolated provider cache. The two Chrome checks were excluded after Phase 5's Windows `spawn EPERM` launch failure. These results cover layout calculations, DOM and state fixtures and compiled assets. Live globe interaction and real tablet browsers and hardware still need verification.

### Manual tablet verification

1. Start the opted-in loopback preview. Test the eight portrait sizes, their landscape reversals and a narrow Split View. Check the region control, logo, clock, account, support, screenshot, fullscreen and manager. Use touch, mouse and keyboard, including Tab, Shift+Tab and Escape.
2. Open several widgets and enable their layers. Minimize, restore, close and reopen widgets with the manager. Focus aircraft, naval and orbital assets and check their dock Unfocus and Restore actions. Scroll tracker results, change filters and rotate in both directions. Confirm the globe remains usable and that selected assets, layers and user settings survive.
3. Draw an AOI, scroll its results, rotate and check Cancel and Clear. Toggle Map Layers category disclosures and exercise the existing performance confirmation. Tap GNSS and satellite observations and open event, base, radar, cyber, reported-area, cluster and regional details near viewport edges.
4. Filter and scroll Published Notices and Intel Wire, open a detail, then return. Check preserved filters, scroll, focus and attribution. Open imagery and Operational Reports, then rotate and confirm media controls, scrolling and close actions remain reachable.
5. Exercise Capabilities, Rules of Engagement, guest entry, region selection, sign-in, registration, reset, account, About, Support and warnings. Open a virtual keyboard in both orientations and verify access to form fields and confirmation buttons. Confirm the same Cesium view, satellite initialization and camera state through entry and rotation, and check that data requests, loaders and event handlers do not duplicate.
6. Return to a fine-pointer desktop viewport and confirm the saved floating positions return. Verify the normal production device gate in a separately served production build without changing feature flags.

## Pixel sizing standard

All first-party operational interface lengths that represent fixed dimensions must use CSS pixels. This applies to authored CSS, HTML templates and inline styles, JavaScript style assignments and all responsive overrides. Put shared typography, spacing and component sizes in `dev/assets/css/root.css`. Use the `--wz-size-*` tokens for common lengths that follow the viewport profile. A component-specific length may use a CSS pixel value with `--wz-ui-scale` when it follows that profile. Existing fixed precision values such as the 44px touch target, viewport insets and saved positions are already in CSS pixels. Retain viewport and percentage sizing, flexible grid tracks, ratios, unitless line heights, glyph-relative tracking and decode effects, and physical dimensions for printed reports.

`dev/assets/css/mediaqueries.css` sets the following screen profiles in CSS viewport pixels.

| Viewport width | `--wz-ui-scale` | Example using `--wz-size-10` |
| --- | --- | --- |
| Up to 1920px, except the phone bands below | .984 | 9.84px |
| 360–414px and 415–440px | 1 | 10px |
| Greater than 1920px and below 2560px | 1.6 | 16px |
| 2560px through widths below 3440px | 1.176 | 11.76px |
| 3440px and wider | 1 | 10px |

The scale is an explicit multiplier on selected pixel lengths. It preserves the former sizes at the standard 16px browser default, including the intermediate desktop profile. Component height, width, orientation and input-capability rules continue to fit the available viewport. The poster and embedded PDF viewer retain their existing 10px profiles. The standalone report and error pages and responsive report template use direct pixels. Browser zoom changes the CSS viewport and stays under user control.

Canvas drawing, hotspot placement, satellite hover previews and the corresponding tuner inputs read the same resolved CSS pixel values as their rendered components. The root stylesheet registers these custom properties as inherited lengths. The globe uses `cssPixelNumberVar` for event marker label sizing in `createEventMarkerTextBillboard`, and hotspots use `cssLengthToPx`. The Map Visualization Tuner reads computed lengths in `mountMapVisualizationTuner`. Military Base and alternate tracker style assignments use the same pixel profile.

### Migration inventory

The baseline search covered 202 first-party operational source files. It found 1,831 active declarations or assignments containing 2,130 root-relative dimensions, plus 50 occurrences in comments. The final recursive check found zero. The migration converted or updated sizing dependencies in 26 source files. The guard in `apps/worker/test/stratops-responsive-sizing.test.js` rejects root-relative dimensions and root-font conversion helpers across the operational source tree.

| Directory | Files |
| --- | --- |
| `dev/assets/css/` | `root.css`, `root copy.css`, `mediaqueries.css`, `required.css`, `navigation.css`, `warzone-components.css`, `warzone-map.css`, `warzone-analytics.css`, `warzone-dev-panel.css`, `warzone-startup-tuner.css`, `stratops-account.css`, `stratops-audience.css`, `poster.css`, `report-capture.css`, `report-pdf-viewer.css` |
| `dev/assets/js/` | `warzone-globe.js`, `warzone-hotspots.js`, `warzone-map-visualization-tuner.js`, `warzone-military-bases.js` |
| `dev/assets/js/Alternative/` | `warzone-live-airforce.js`, `warzone-live-naval1.js`, `warzone-live-naval2.js` |
| `dev/pages/` | `404.html`, `intro.html`, `report.html` |
| `dev/reports/template/` | `reports.css` |
| `apps/worker/test/` | `stratops-responsive-sizing.test.js`, `event-marker-visual-quality.test.js`, `intel-wire-performance.test.js`, `report-html-viewer.test.js` |

### Migration verification

The declaration comparison matched 1,789 converted CSS declarations across four pixel profiles. The comparable regression suite passed 150 of 167 checks and the anchored-detail suite passed 47 of 51. The focused selection passed 43 of 47, with the same four marker, PDF viewer, error-page and reports assertions failing on the unmodified Phase 6 checkout. The isolated production build and compiled-page HTTP smoke passed. A Chromium launch reached Windows `spawn EPERM` before loading the application.

For browser acceptance, use the existing loopback tablet preview and the desktop and tablet checklists above. Include mobile widths from 320px through 480px and their reversed viewport pairs. Compare text, icon hit areas, navigation, widget dragging and saved positions, popup and viewer bounds, internal scrolling, map markers and hotspot connectors. Repeat at Windows scaling from 100% through 200% and browser zoom from 80% through 200%. Verify the normal production device gate separately.

## Phase 7 phone workspace

Phone viewports previously used either the original compact control rules or the tablet allocator. The shared workspace now selects a phone presentation from CSS viewport dimensions and input capabilities. In portrait a width of 544px or less uses a bottom sheet. In landscape a height of 544px or less uses a side panel through 960px wide, or through 1100px wide when a coarse pointer is available. This includes touch devices with connected keyboards and mice. The tablet and desktop allocators continue beyond those ranges.

One primary widget is visible on a phone. The manager can bring any expanded background widget forward and restore minimized or closed widgets. Temporary placement, layout changes and the virtual keyboard do not write desktop drag coordinates. Trackers continue to expose Unfocus and Restore from the dock. Layer switches and AOI actions continue using their existing handlers. The keyboard and browser toolbars update the existing workspace through the coalesced resize and visual-viewport listeners.

The compact header keeps the logo, Region Selector, Zulu clock and status. The dock exposes Map Layers, the existing overflow and the widget manager. The same overflow provides My Account, Settings, Support, screenshots, fullscreen, reports and widget shortcuts. Map Settings uses the existing operational view selector. Account and Settings return keyboard focus through the existing dock controls.

Map popup placement shares the usable viewport and its navigation obstacles. Full phone notices temporarily take over the reading space, and Back returns to the original list and scroll position when a detail was opened from that list. Map previews still use their existing anchors. Intel Wire uses single-column cards and a dedicated reader with Back and Close. The phone rules adapt imagery, reports, PDF controls, region cards and entry and account forms. Safe areas and keyboard limits are combined with the shared PX spacing and text tokens.

### Phase 7 changed files and integration points

| Files | Changes |
| --- | --- |
| `dev/assets/js/warzone-workspace-layout.js` | `mobileLayoutForViewport`, `createDesktopWorkspace` and `planTabletWidgets` add phone classification, viewport clamping and one-panel placement. |
| `dev/assets/js/warzone-widget-presentation.js`, `dev/assets/js/warzone-widget-manager.js` | Compact placement and Focus minimization use the same presentation controller. Phone manager opening focuses its Close control. |
| `dev/assets/js/warzone-boot.js`, `dev/assets/js/stratops-feature-config.js` | The existing menu connects account, map settings, reports and screenshot controls and respects the account feature flag. |
| `dev/assets/js/essential.js`, `dev/assets/js/warzone-notices.js` | Reader focus and feed visibility handling, notice preview and full-detail transitions, and list restoration use the compact workspace. |
| `dev/assets/css/mediaqueries.css`, `dev/assets/css/report-pdf-viewer.css` | Phone orientation rules, safe areas, scroll limits, touch targets and PDF toolbar sizing. |
| `dev/partials/nav.html`, `dev/partials/header.html`, `dev/partials/component-templates.html` | Editable phone overflow actions, relocated Map Settings overlay and Intel Wire Back control. |
| `apps/worker/test/stratops-desktop-workspace.test.js`, `apps/worker/test/stratops-responsive-sizing.test.js`, `apps/worker/test/geospatial-notice-lifecycle.test.js` | Phone matrix and rotation, keyboard and safe-area coverage, navigation structure, production gate and notice Back behavior. |

### Phase 7 verification and browser checklist

The production build and compiled-page HTTP smoke passed. The REM regression passed before and after implementation with zero authored REM dimensions. The comparable suite passed 150 of 167 and the anchored-detail suite passed 47 of 51, with the same failures as the post-migration baseline. The focused suite passed 46 of 50, with the same four baseline failures. The three notice Back cases passed separately. Layout calculations cover all 15 requested phone pairs and their reversals. The previous migration's Windows Chromium launch failed at `spawn EPERM`; Phase 7 did not repeat the blocked launch. Interactive and physical-device acceptance remains open.

1. Start the [existing loopback preview](#local-preview) with `STRATOPS_DEV_TABLET_PREVIEW=1` and `npm.cmd run dev:app`. Test 320 × 568, 390 × 844, 480 × 960 and 540 × 960 and their reversals on iOS Safari and Android Chrome. Include browser toolbar expansion and collapse, landscape cutouts and a foldable viewport change. Verify the phone production entry gate in a separately served production build.
2. Use Region Selector, Map Settings, My Account, Support, Capture Shot, Fullscreen and Reports. Tab through the overflow and manager, use Escape, and check visible focus and return focus. Test the lowest available keyboard height with a form, an Intel Wire filter and a tracker search.
3. Expand, minimize, restore and close widgets. Focus aircraft, naval and orbital assets and exercise Unfocus and Restore. Rotate with filters, a selected item, an enabled layer, and an in-progress or completed AOI. Confirm that scrolling the panel does not draw or pan the globe and that desktop drag positions return on a large viewport.
4. Open each map popup near an edge, then read a long notice, an Intel Wire article, satellite imagery and a PDF. Check that clipping, scroll, zoom, return focus, source links and attribution remain usable. Return from notices and articles to the same filters, loaded items and scroll position.
5. Repeat entry, acknowledgement, guest access, sign-in, registration, reset, verification and region selection while rotating and using the virtual keyboard. Check viewer and satellite lifecycle, camera continuity, and provider requests. Repeat the desktop and tablet checks on the same build before any release decision.

## Phase 7.1 phone refinements and model sizing

The fixed phone dock previously placed general navigation in the bottom attribution area. The phone layout now keeps More and the widget manager in the header and uses the existing Map Layers and Reset controls on the middle-right. The bottom dock appears only for minimized widgets. All twelve managed widgets have an editable icon in the existing navigation template. Restore uses the presentation controller, including for widgets without a layer switch. A single phone Unfocus control dispatches the existing per-feature action. The asset information cards retain their existing Unlock controls.

The phone widget frame reserves at least 35px at each side and 100px at the bottom, including protection for safe areas and the visual viewport. Ordinary widgets are capped at 40% of the visible height. The compact headers target 34px while keeping expanded hit areas on their existing actions. The bottom band keeps branding, provider attribution and altitude separate and places minimized icons above them. The Region Selector and full readers keep their own modal limits. Desktop defaults stay at their current positions when a peer is dragged, and viewport changes can still recalculate the workspace.

### Centralized controls

| Group | Root variables |
| --- | --- |
| Widget frame | `--wz-mobile-widget-inset` (35px), `--wz-mobile-widget-bottom-clearance` (100px), `--wz-mobile-widget-max-height` (.4) |
| Header and scroll | `--wz-mobile-widget-header-height` (34px), `--wz-mobile-widget-header-padding`, `--wz-phone-surface-padding` (10px), `--wz-mobile-widget-content-gap`, `--wz-mobile-scrollbar-width` |
| Rail and footer | `--wz-mobile-utility-inset`, `--wz-mobile-utility-position`, `--wz-mobile-utility-icon-size`, `--wz-mobile-utility-target`, `--wz-mobile-utility-gap`, `--wz-mobile-attribution-height`, `--wz-mobile-minimized-gap` |
| Visual model sizing | `--aircraft-responsive-scale`, `--naval-responsive-scale`, `--satellite-responsive-scale` |

| Profile | Aircraft | Naval | Satellite |
| --- | --- | --- | --- |
| Compact desktop and laptop | .96 | .94 | .98 |
| Standard desktop, including 1920 × 1080 | 1 | 1 | 1 |
| Large desktop | 1.03 | 1.02 | 1.03 |
| Ultrawide | 1.05 | 1.04 | 1.04 |
| Tablet portrait | .94 | .92 | .96 |
| Tablet landscape | .90 | .88 | .92 |
| Phone portrait | .86 | .84 | .88 |
| Phone landscape | .76 | .74 | .78 |

`mediaqueries.css` supplies the viewport overrides. The profile values use the existing desktop appearance as their reference. For example, the existing aircraft close-up goal of 80 CSS pixels becomes about 69px in phone portrait and 61px in phone landscape. The shared GLB curve multiplies its evaluated model scale and pixel floor once, after calculating the original distance response. Aircraft and naval fallback sizing applies the same category multiplier to the authored base and preserves its existing caps. The satellite graphics use the multiplier at the operational style boundary and keep the configured model bounds. Resize refreshes use existing entities. Decorative pre-entry satellites and fixed report captures keep their existing scales. Physical-device visual calibration is still open.

### Changed files and integration

| Files | Changes |
| --- | --- |
| `dev/assets/css/root.css`, `dev/assets/css/mediaqueries.css` | Phone dimensions and modal, card, attribution and control styling. Three model multipliers and the viewport profiles. |
| `dev/partials/nav.html`, `dev/assets/js/warzone-widget-manager.js`, `dev/assets/js/warzone-widget-presentation.js`, `dev/assets/js/warzone-boot.js` | Minimized icons and restore actions, phone Unfocus, and the existing Layers and overflow bindings. |
| `dev/assets/js/warzone-workspace-layout.js` | Phone bounds and navigation obstacles in `createDesktopWorkspace`. `planDesktopWidgets` respects peers pinned by a committed drag. |
| `dev/assets/js/warzone-glb-distance-sizing.js`, `dev/assets/js/warzone-live-airforce.js`, `dev/assets/js/warzone-live-naval.js`, `dev/assets/js/warzone-satellite-models.js` | The shared sizing evaluator, the aircraft and naval visual sizing boundaries, and the operational satellite style cache apply the category multiplier to base values. |
| `apps/worker/test/stratops-desktop-workspace.test.js`, `stratops-responsive-sizing.test.js`, `stratops-widget-presentation.test.js`, `tracker-responsive-css.test.js`, `aircraft-model-responsive-sizing.test.js`, `naval-glb-runtime.test.js`, `model-controls-request.test.mjs` | Frame and drag checks, minimized dock and focus transitions, and independent, non-cumulative model sizing. |

### Verification and visual checklist

The production build and compiled-page HTTP smoke passed. The source guard found zero first-party REM sizing declarations. The comparable suite passed 150 of 167 with the same 17 failures as Phase 7. The focused suite passed 99 of 105. Its six failures matched Phase 7 with the same naval fixture bindings. Automated Chrome was excluded following the prior Windows `spawn EPERM` failure.

1. In the loopback preview, check 320 × 568 and 390 × 844 and their landscape reversals. Measure the widget frame, scroll an active widget, and confirm the header remains compact and its actions remain reachable.
2. Minimize and restore multiple widgets, including a widget without a map-layer switch. Then restore the last icon. Check that the dock disappears, attribution and altitude stay legible, and Map Layers and Reset remain available above the map.
3. Focus and exit an aircraft, vessel and satellite. Use the compact Unfocus control and the existing Unlock controls. Check the Region Selector and long aircraft and vessel titles, metadata, and row actions in both orientations.
4. Compare near, far and focused models at 1920 × 1080, a compact laptop size, tablet in both orientations, phone in both orientations, and an ultrawide size. Adjust one category at a time and verify the other categories and pre-entry satellites keep their sizes. Repeat resize and rotation and check that the camera state and entities remain continuous. Drag a desktop widget past its peers and verify they stay put.

## Phase 8 final corrections and acceptance

Edit phone spacing and size limits in `dev/assets/css/root.css` and the phone surface rules in `dev/assets/css/mediaqueries.css`. Ordinary widgets use the 35px side margins, 100px bottom clearance and the 40% visible-height cap. Dialogs, detail popups and Map Layers use separate height limits. Details can use up to 80dvh within the measured workspace. Entry dialogs use up to 85dvh, with scrollable content and a scrollable shell on very short viewports. Applicable content and footers use 10px padding. Compact widget headers use the same inset horizontally to keep their existing height.

On phones, CSS positions Map Layers. The presentation controller continues to decide which widget is visible or parked. The workspace measures the visible Layers rectangle for popup placement after presentation updates and clears its old inline coordinates when entering phone layout. Tablet and desktop placement still use the workspace planner. Existing editable partials, feature-specific parent classes, model sizing profiles and device access gates remain the integration points.

The production build and compiled-page HTTP smoke passed. All 41 focused checks and all three compact notice Back cases passed. The broader run passed 249 of 280 cases. Its 31 failures reproduced on the Phase 8 starting revision, and two starting failures in the sizing checks now pass. The operational source scan found zero REM dimensions. Windows browser automation was unavailable, so zoom, display scaling, rendered component fit and end-to-end entry remain browser acceptance checks.

### Manual browser acceptance

Use the [opted-in loopback preview](#local-preview) for compact layouts.

1. Check a short laptop window, 1920 × 1080 desktop, 3440 × 1440 ultrawide, 768 × 1024 tablet and 320 × 568 and 390 × 844 phones. Rotate the tablet and phones. Check the 544px and 600px portrait boundaries, 125% and 200% browser zoom, and 125% and 150% Windows display scaling.
2. Complete entry, acknowledgement, sign-in and region selection, including a phone with the virtual keyboard open. Watch for viewer or satellite reinitialization, duplicate requests, camera resets, a returning loader or Region Selector height animation.
3. Open every widget and exercise navigation, Map Layers, Reset, the widget manager and an empty and populated minimized dock. Verify attribution and branding clearance, keyboard and touch access, desktop drag independence, position restoration after resize, and that hidden widgets leave globe input available. Confirm refresh keeps closed widgets closed while their enabled layers continue to render.
4. Exercise Focus, Unfocus and Unlock for tracking widgets. Open map details, a long notice, Intel Wire, imagery and a PDF. Verify scrolling and edge placement, then return to the same filters, loaded items and scroll position. Compare near and far aircraft, vessels and satellites across the viewport matrix.
5. Serve the production output locally and confirm the existing phone access gate with the same devices. Use a local build for this check.


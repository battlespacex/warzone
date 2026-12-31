import { createComponentDocument, installTrackerRowBindings } from "./component-template-fixture.js";
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function harness() {
    const source = fs.readFileSync(new URL('../../../dev/assets/js/warzone-live-naval.js', import.meta.url), 'utf8');
    const start = source.indexOf('function updateNavalWidgetCard(');
    const document = createComponentDocument();
    const context = vm.createContext({ document, __navalState: { collapsedDetailsKey: '' }, blocked: false,
        getNavalDisplayName: (vessel) => vessel.vessel_name,
        getNavalWidgetDetailLabel: () => 'Naval', getNavalWidgetCountryOperatorLabel: () => 'Unknown Navy',
        formatNavalSpeed: () => '12 kt', formatNavalHeading: () => '090°', getNavalCoordinatesLabel: () => '30, 40',
        formatNavalTimeAgo: () => 'Now', getNavalContactStatus: () => 'LIVE', resolveNavalModelUri: () => '',
        isNavalFocusBlocked: () => context.blocked,
    });
    installTrackerRowBindings(context);
    const providerStart = source.indexOf('function getNavalObservationProviderLabel(');
    if (providerStart >= 0) vm.runInContext(source.slice(providerStart, source.indexOf('\n}', providerStart) + 2), context);
    vm.runInContext(source.slice(start, source.indexOf('\n}', start) + 2), context);
    const vessel = { track_key: 'test-vessel', vessel_name: 'Test vessel', last_seen_at: Date.parse('2026-11-10T12:00:00Z'), lat: 30, lon: 40 };
    return { context, vessel, card: document.createElement('article') };
}

test('naval updater creates the focus action when a reused card already has a footer without it', () => {
    const { context, vessel, card } = harness();
    const foot = context.document.createElement('div'); foot.className = 'wz-naval-item__foot'; card.appendChild(foot);
    context.updateNavalWidgetCard(card, vessel);
    const action = card.querySelector('.wz-naval-action');
    assert.ok(action);
    assert.equal(action.disabled, false);
    assert.equal(action.dataset.navalTrackToggle, vessel.track_key);
    assert.equal(card.querySelector('.wz-naval-item__foot'), foot);
    assert.equal(action.textContent, 'Focus');
    assert.equal(card.querySelectorAll('.wz-naval-action').length, 1);
});

test('unchanged naval snapshots repair a removed action and preserve focus/details/collapse state', () => {
    const { context, vessel, card } = harness();
    context.updateNavalWidgetCard(card, vessel, vessel.track_key);
    const foot = card.querySelector('.wz-naval-item__foot');
    const details = card.querySelector('.wz-naval-technical-details');
    card.querySelector('.wz-naval-action').remove();
    context.updateNavalWidgetCard(card, vessel, vessel.track_key);
    const action = card.querySelector('.wz-naval-action');
    assert.ok(action);
    assert.equal(action.textContent, 'Unfocus');
    assert.equal(details.hidden, false);
    context.__navalState.collapsedDetailsKey = vessel.track_key;
    context.updateNavalWidgetCard(card, vessel, vessel.track_key);
    assert.equal(details.hidden, true);
    assert.equal(card.querySelector('.wz-naval-action'), action);
    assert.equal(card.querySelector('.wz-naval-item__foot'), foot);
    assert.equal(card.querySelectorAll('.wz-naval-action').length, 1);
    context.blocked = true;
    context.updateNavalWidgetCard(card, vessel, 'another-vessel');
    assert.equal(action.disabled, true);
    assert.equal(action.hidden, true);
});

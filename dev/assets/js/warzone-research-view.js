import { RESEARCH_COUNTRIES, RESEARCH_SERIES, RESEARCH_SOURCES, RESEARCH_YEARS } from "../../../apps/shared/stratops-research.js";
import { cloneComponentTemplate, componentField } from "./warzone-component-templates.js";

const format = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });

export function researchTrend(observations, metric, places) {
    const byPlaceAndYear = new Map();
    for (const [series, place, year, value] of observations) {
        if (series === metric && places.includes(place)) byPlaceAndYear.set(`${place}:${year}`, value);
    }
    return Array.from({ length: RESEARCH_YEARS.last - RESEARCH_YEARS.first + 1 }, (_, index) => {
        const year = RESEARCH_YEARS.first + index;
        return { year, values: places.map(place => byPlaceAndYear.get(`${place}:${year}`) ?? null) };
    });
}

export function bindResearchViews(load, root = document) {
    let pending;
    let datasets;
    let expires = 0;
    function getDatasets() {
        if (datasets && Date.now() < expires) return Promise.resolve(datasets);
        pending ||= Promise.resolve().then(load).then(data => {
            if (!Array.isArray(data?.datasets)) throw new Error("Research unavailable");
            datasets = data.datasets;
            expires = Date.now() + 5 * 60_000;
            return datasets;
        }).finally(() => { pending = null; });
        return pending;
    }

    for (const details of root.querySelectorAll("[data-research-disclosure]")) {
        const panel = cloneComponentTemplate("tpl-wz-research-view");
        const indicator = componentField(panel, "indicator");
        const first = componentField(panel, "first");
        const second = componentField(panel, "second");
        const comparison = componentField(panel, "comparison");
        const status = componentField(panel, "status");
        const table = componentField(panel, "table");
        const body = table.tBodies[0];
        const publisher = componentField(panel, "publisher");
        const terms = componentField(panel, "terms");
        indicator.append(...Object.entries(RESEARCH_SERIES).map(([id, series]) => new Option(series.label, id)));
        for (const select of [first, second]) {
            select.append(...Object.entries(RESEARCH_COUNTRIES).map(([id, name]) => new Option(name, id)));
        }
        first.value = "CAN";
        second.value = "GBR";

        function render() {
            if (!datasets || !details.open) return;
            const metric = RESEARCH_SERIES[indicator.value];
            const dataset = datasets.find(item => item.id === metric.source);
            const fixedGeography = metric.geography;
            comparison.hidden = Boolean(fixedGeography);
            const places = fixedGeography ? [fixedGeography] : [first.value, second.value];
            const trend = researchTrend(dataset?.observations || [], indicator.value, places);
            const available = trend.flatMap(row => row.values).filter(value => value !== null);
            const max = Math.max(1, ...available);
            publisher.href = metric.url;
            publisher.textContent = metric.attribution;
            terms.href = RESEARCH_SOURCES[metric.source].terms;
            componentField(panel, "note").textContent = metric.note;
            componentField(panel, "name-first").textContent = fixedGeography || RESEARCH_COUNTRIES[first.value];
            componentField(panel, "name-second").textContent = fixedGeography ? "" : RESEARCH_COUNTRIES[second.value];
            componentField(panel, "name-second").hidden = Boolean(fixedGeography);
            status.textContent = !available.length ?
                (dataset?.outcome === "failed" ? "Collection failed. No stored observations for this selection." :
                    dataset?.outcome === "unobserved" ? "This source has not been collected." :
                        "No observations for this selection in the stored snapshot.") :
                `${metric.unit}. Last collected ${dataset.collectedAt?.slice(0, 10) || "at an unknown date"}.${dataset.stale ? " This snapshot is stale." : ""}`;
            table.hidden = !available.length;
            body.replaceChildren(...(available.length ? trend.map(({ year, values }) => {
                const row = cloneComponentTemplate("tpl-wz-research-year");
                componentField(row, "year").textContent = year;
                [componentField(row, "first"), componentField(row, "second")].forEach((cell, index) => {
                    cell.hidden = Boolean(fixedGeography && index === 1);
                    const value = values[index];
                    const meter = cell.querySelector("meter");
                    meter.hidden = value == null;
                    if (value != null) {
                        meter.max = max;
                        meter.value = value;
                    }
                    cell.querySelector("span").textContent = value == null ? "No data" : format.format(value);
                });
                return row;
            }) : []));
        }
        for (const select of [indicator, first, second]) select.addEventListener("change", render);
        details.addEventListener("toggle", async () => {
            if (!details.open) {
                panel.remove();
                return;
            }
            details.append(panel);
            if (!datasets) status.textContent = "Loading historical research";
            try { await getDatasets(); render(); }
            catch {
                if (!details.open) return;
                table.hidden = true;
                status.textContent = "Historical research is unavailable. Reopen this section to retry.";
            }
        });
    }
}

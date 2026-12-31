import * as Cesium from "cesium";
import { groundPriority } from "./warzone-render-priority.js";

// Geometry stays fixed while the material animates the rim in local surface coordinates.
export function createImpactSurface(radiusMeters, stack = "--layer-replay-impact-ground") {
    const type = "StratOpsImpactSurface";
    const cache = Cesium.Material._materialCache;
    if (!cache.getMaterial(type)) {
        cache.addMaterial(type, {
            fabric: {
                type,
                uniforms: { color: Cesium.Color.WHITE, radius: 0, opacity: 0, fill: 0, width: 2 },
                source: `
                    czm_material czm_getMaterial(czm_materialInput materialInput) {
                        czm_material material = czm_getDefaultMaterial(materialInput);
                        float distanceFromCenter = length(materialInput.st - vec2(0.5)) * 2.0;
                        float pixel = max(0.00001, fwidth(distanceFromCenter));
                        float edge = abs(distanceFromCenter - radius);
                        float rim = 1.0 - smoothstep(pixel * max(0.0, width * 0.5 - 0.5),
                            pixel * (width * 0.5 + 0.5), edge);
                        float interior = 1.0 - smoothstep(radius - pixel, radius + pixel, distanceFromCenter);
                        material.emission = czm_gammaCorrect(color).rgb;
                        material.alpha = color.a * max(opacity * rim, fill * interior);
                        return material;
                    }`
            },
            translucent: true,
        });
    }
    const extent = Math.max(1, radiusMeters) * 1.25;
    const uniforms = { color: Cesium.Color.WHITE, radius: 0, opacity: 0, fill: 0, width: 2 };
    return {
        semiMajorAxis: extent,
        semiMinorAxis: extent,
        classificationType: Cesium.ClassificationType.TERRAIN,
        zIndex: groundPriority(stack),
        material: {
            isConstant: false,
            definitionChanged: new Cesium.Event(),
            getType: () => type,
            getValue: (_time, result = {}) => Object.assign(result, uniforms),
            equals(other) { return this === other; },
            setRing(radius, color, opacity, width, fill = 0) {
                Object.assign(uniforms, { color, radius: radius / extent, opacity, fill, width });
            },
        },
    };
}

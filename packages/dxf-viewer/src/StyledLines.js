/* [cad fork] Lines drawn with their lineweight and linetype.
 *
 * WebGL draws GL_LINES one pixel wide, so each segment is drawn instead as an instanced quad: the
 * vertex shader places a rectangle around the segment, extended by half the width at both ends,
 * and the fragment shader cuts round caps out of the ends. Consecutive segments of a polyline,
 * circle or arc overlap in those caps, which gives round joins with no gaps (lines are opaque, so
 * the overlap does not show).
 *
 * Dashes are computed per fragment from the distance along the entity: each segment carries the
 * distance at its start, which restarts at every entity, so a pattern runs on around circles and
 * along polylines instead of starting over at each segment.
 *
 * Lineweights are shown in screen pixels, as AutoCAD shows them in model space: the same at any
 * zoom, at 96 pixels per inch, and never thinner than one device pixel. Dash patterns are in drawing
 * units, so they scale with zoom like the geometry; a pattern too dense to see is drawn solid.
 */

import * as three from "three"

/** Most pattern elements drawn; longer patterns (rare) are cut. */
export const MAX_PATTERN = 16

/** CSS pixels per millimetre of lineweight (96 per inch). */
export const PIXELS_PER_MM = 96 / 25.4

/** A pattern whose repeat is shorter than this many pixels is drawn as a solid line. */
const MIN_PATTERN_PIXELS = 4

/** Segment end points, 4 floats per segment (ax, ay, bx, by), from an indexed LINES chunk. */
export function SegmentsFromIndexed(vertices, indices) {
    const result = new Float32Array(indices.length * 2)
    for (let i = 0; i < indices.length; i++) {
        const v = indices[i] * 2
        result[i * 2] = vertices[v]
        result[i * 2 + 1] = vertices[v + 1]
    }
    return result
}

/** Distance along the entity at each segment's start.
 * @param {Float32Array} segments 4 floats per segment.
 * @param {?Int32Array} sourceRanges (line, start, end) triplets in units of `unitsPerSegment`.
 * @param {number} unitsPerSegment Range units per segment (2: vertices or indices).
 */
export function SegmentDistances(segments, sourceRanges, unitsPerSegment) {
    const count = segments.length / 4
    const starts = new Set()
    for (let i = 0; sourceRanges && i < sourceRanges.length; i += 3) {
        starts.add(Math.floor(sourceRanges[i + 1] / unitsPerSegment))
    }
    const result = new Float32Array(count)
    for (let i = 1; i < count; i++) {
        const p = (i - 1) * 4
        const ax = segments[p], ay = segments[p + 1], bx = segments[p + 2], by = segments[p + 3]
        /* Continues only where the previous segment of the same entity ends. */
        const joined = !starts.has(i) && segments[i * 4] === bx && segments[i * 4 + 1] === by
        result[i] = joined ? result[i - 1] + Math.hypot(bx - ax, by - ay) : 0
    }
    return result
}

/** Geometry for one styled lines object; the segment attributes are per instance.
 * @param {three.InterleavedBuffer} segmentBuffer Instanced, stride 4.
 * @param {Float32Array} distances
 */
export function CreateSegmentsGeometry(segmentBuffer, distances) {
    const geometry = new three.InstancedBufferGeometry()
    /* Quad corners: x 0 at the start, 1 at the end; y -1 and 1 on either side. */
    geometry.setAttribute("corner", new three.BufferAttribute(
        new Float32Array([0, -1, 1, -1, 1, 1, 0, 1]), 2))
    geometry.setIndex([0, 1, 2, 0, 2, 3])
    geometry.setAttribute("segA", new three.InterleavedBufferAttribute(segmentBuffer, 2, 0))
    geometry.setAttribute("segB", new three.InterleavedBufferAttribute(segmentBuffer, 2, 2))
    geometry.setAttribute("segDist", new three.InstancedBufferAttribute(distances, 1))
    geometry.instanceCount = distances.length
    return geometry
}

/** Uniform values for one style. */
export function StyleUniforms(style) {
    const pattern = new Float32Array(MAX_PATTERN)
    const elements = (style?.pattern ?? []).slice(0, MAX_PATTERN)
    pattern.set(elements)
    const length = elements.reduce((sum, x) => sum + Math.abs(x), 0)
    return {
        /* CSS pixels. */
        halfWidth: {value: (style?.lineweight ?? 0) / 100 * PIXELS_PER_MM / 2},
        pattern: {value: pattern},
        patternCount: {value: length > 0 ? elements.length : 0},
        patternLength: {value: length}
    }
}

export function StyledLineShaders(convertToSrgb) {
    const srgbConversion = convertToSrgb ? `
        vec3 LinearToSRGB(vec3 c) {
            return mix(pow(c, vec3(1.0 / 2.4)) * 1.055 - 0.055, c * 12.92,
                       vec3(lessThanEqual(c, vec3(0.0031308))));
        }
        ` : ""
    const fragmentColor = convertToSrgb ? "LinearToSRGB(color)" : "color"
    return {
        vertex: `
        precision highp float;
        precision highp int;
        in vec2 corner;
        in vec2 segA;
        in vec2 segB;
        in float segDist;
        uniform mat4 modelViewMatrix;
        uniform mat4 projectionMatrix;
        /* Drawing units per CSS pixel at the current zoom. */
        uniform float pixelSize;
        /* Half a device pixel, in CSS pixels: the thinnest line drawn. */
        uniform float minHalfWidth;
        /* In CSS pixels. */
        uniform float halfWidth;
        uniform bool weightsOn;
        /* Along the segment from its start, and across it from its center, in drawing units. */
        out vec2 local;
        flat out float segLength;
        flat out float startDist;
        flat out float drawnHalfWidth;

        void main() {
            vec2 d = segB - segA;
            float len = length(d);
            vec2 dir = len > 0.0 ? d / len : vec2(1.0, 0.0);
            vec2 normal = vec2(-dir.y, dir.x);
            float w = max(weightsOn ? halfWidth : 0.0, minHalfWidth) * pixelSize;
            float along = corner.x * len + (corner.x * 2.0 - 1.0) * w;
            float across = corner.y * w;
            local = vec2(along, across);
            segLength = len;
            startDist = segDist;
            drawnHalfWidth = w;
            vec2 p = segA + dir * along + normal * across;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 0.0, 1.0);
        }
        `,
        fragment: `
        precision highp float;
        precision highp int;
        uniform vec3 color;
        uniform float pixelSize;
        uniform bool typesOn;
        uniform float pattern[${MAX_PATTERN}];
        uniform int patternCount;
        uniform float patternLength;
        in vec2 local;
        flat in float segLength;
        flat in float startDist;
        flat in float drawnHalfWidth;
        out vec4 fragColor;
        ${srgbConversion}

        /* Whether the pattern draws at distance s along the line. */
        bool InPattern(float s) {
            float pos = 0.0;
            /* A dot is a short dash, at least a pixel long, centered on its position. */
            float dotHalf = max(drawnHalfWidth, pixelSize);
            for (int i = 0; i < ${MAX_PATTERN}; i++) {
                if (i >= patternCount) {
                    break;
                }
                float e = pattern[i];
                if (e == 0.0) {
                    float d = abs(s - pos);
                    if (min(d, patternLength - d) <= dotHalf) {
                        return true;
                    }
                } else if (e > 0.0) {
                    if (s >= pos && s < pos + e) {
                        return true;
                    }
                    /* A dash shorter than a dot (e.g. QCAD's DOT, 0.1 long) is drawn as one. */
                    if (e < 2.0 * dotHalf) {
                        float d = abs(s - (pos + e * 0.5));
                        if (min(d, patternLength - d) <= dotHalf) {
                            return true;
                        }
                    }
                }
                pos += abs(e);
            }
            return false;
        }

        void main() {
            float t = local.x;
            float r = drawnHalfWidth;
            /* Round caps. */
            if (t < 0.0 && length(local) > r) {
                discard;
            }
            if (t > segLength && length(vec2(t - segLength, local.y)) > r) {
                discard;
            }
            if (typesOn && patternCount > 0 &&
                patternLength > ${MIN_PATTERN_PIXELS.toFixed(1)} * pixelSize) {
                float s = mod(startDist + clamp(t, 0.0, segLength), patternLength);
                if (!InPattern(s)) {
                    discard;
                }
            }
            fragColor = vec4(${fragmentColor}, 1.0);
        }
        `
    }
}

import test from "node:test";
import assert from "node:assert/strict";
import { buildSegments, buildFlossingSegments, buildBrushingSessionTimeline, estimateFlossingBaseSeconds, normalizeFlossEdgeSeconds, normalizeFlossFocusAdjustmentSeconds } from "./brushingTimeline.js";

test("floss edge slider uses exact durations, both sides and movement allowances", () => {
  for (const [top,bottom] of [[14,14],[16,16],[0,5],[4,0],[1,1],[0,0]]) {
    for (const seconds of [2,2.1,3,3.7,4,5.9,6]) {
      for (const extendEnabled of [false,true]) {
        const segments = buildFlossingSegments(buildSegments(top,bottom));
        const timeline = buildBrushingSessionTimeline({segments,secondsPerTooth:seconds,flossing:true,extendEnabled});
        const edges = timeline.filter(e=>e.type==="tooth");
        assert.equal(edges.length, 2*(top+bottom));
        assert.equal(new Set(edges.map(e=>e.jaw+":"+e.mapIndex+":"+e.surface)).size, edges.length);
        assert.ok(edges.every(e=>e.durationSeconds===seconds));
        assert.equal(timeline.at(-1)?.endsAt || 0, estimateFlossingBaseSeconds(top,bottom,seconds));
      }
    }
  }
  assert.equal(estimateFlossingBaseSeconds(14,14,3),182);
});

test("focus adjustment adds time only to the selected tooth edges", () => {
  const segments = buildFlossingSegments(buildSegments(14,14));
  const focusModes = new Map([["top:0","front"]]);
  const normal = buildBrushingSessionTimeline({segments,secondsPerTooth:3,flossing:true});
  const focused = buildBrushingSessionTimeline({segments,secondsPerTooth:3,flossing:true,focusModes,flossFocusAdjustmentSeconds:2});
  const focusedEdges = focused.filter(e => e.type === "tooth" && e.jaw === "top" && e.mapIndex === 0 && e.surface === "front");
  assert.equal(focusedEdges.length, 1);
  assert.equal(focusedEdges[0].durationSeconds, 5);
  assert.equal(focused.filter(e => e.type === "tooth" && !(e.jaw === "top" && e.mapIndex === 0 && e.surface === "front")).every(e => e.durationSeconds === 3), true);
  assert.equal(focused.at(-1).endsAt, normal.at(-1).endsAt + 2);
  const extended = buildBrushingSessionTimeline({segments,secondsPerTooth:3,flossing:true,focusModes,extendEnabled:true});
  const extendedEdges = extended.filter(e => e.type === "tooth");
  assert.equal(extendedEdges.length, focused.filter(e => e.type === "tooth").length);
  assert.equal(extendedEdges.find(e => e.jaw === "top" && e.mapIndex === 0 && e.surface === "front").durationSeconds, 5);
  assert.ok(extendedEdges.filter(e => !(e.jaw === "top" && e.mapIndex === 0 && e.surface === "front")).every(e => e.durationSeconds === 3));
});

test("fractional slider values retain their existing supported ranges and defaults", () => {
  assert.equal(normalizeFlossEdgeSeconds(undefined),4);
  assert.equal(normalizeFlossEdgeSeconds(null),4);
  assert.equal(normalizeFlossEdgeSeconds(3),3);
  assert.equal(normalizeFlossEdgeSeconds(4.26),4.3);
  assert.equal(normalizeFlossEdgeSeconds(2.5),2.5);
  assert.equal(normalizeFlossEdgeSeconds(100),6);
  assert.equal(normalizeFlossEdgeSeconds(-1),2);
  assert.equal(normalizeFlossFocusAdjustmentSeconds(undefined),2);
  assert.equal(normalizeFlossFocusAdjustmentSeconds(2.5),2.5);
  assert.equal(normalizeFlossFocusAdjustmentSeconds(100),5);
  assert.equal(normalizeFlossFocusAdjustmentSeconds(-1),0);
  assert.equal(estimateFlossingBaseSeconds(14,14,3),182);
  assert.equal(estimateFlossingBaseSeconds(14,14,4),238);
});

test("flossing snakes between jaws on the same side for every rotating start", () => {
  for (const [top, bottom] of [[14,14],[16,11],[9,10],[1,6],[6,1],[0,5],[4,0],[1,1],[0,0]]) {
    for (const surface of ["front", "back"]) {
      for (const startJaw of ["top", "bottom"]) {
        for (const side of ["left", "right"]) {
          for (const brushType of ["manual", "electric"]) {
            for (const brushingHand of ["left", "right"]) {
              const route = buildSegments(top, bottom, `${surface}-${startJaw}-${side}`, {brushType, brushingHand});
              const floss = buildFlossingSegments(route);
              const jaws = [startJaw, startJaw === "top" ? "bottom" : "top"].filter(jaw => (jaw === "top" ? top : bottom) > 0);
              const expected = [];
              for (const [archIndex, jaw] of jaws.entries()) {
                const count = jaw === "top" ? top : bottom;
                const ltr = archIndex === 0 ? side === "left" : side === "right";
                const contact = jaw === "top" ? (ltr ? "front" : "back") : (ltr ? "back" : "front");
                for (let i = 0; i < count; i++) {
                  const index = ltr ? i : count - 1 - i;
                  expected.push([jaw, index, contact], [jaw, index, contact === "front" ? "back" : "front"]);
                }
              }
              if (Math.max(top, bottom) > 1) {
                assert.deepEqual(floss.map(s => [s.jaw, s.mapIndices[0], s.surface]), expected);
              } else {
                assert.equal(floss.length, expected.length);
                assert.equal(new Set(floss.map(s => s.key)).size, expected.length);
              }
              const timeline = buildBrushingSessionTimeline({segments: floss, secondsPerTooth: 3, flossing: true});
              assert.equal(timeline.at(-1)?.endsAt || 0, estimateFlossingBaseSeconds(top,bottom,3));
            }
          }
        }
      }
    }
  }
});

test("fractional focus time adds only to selected sides in either Extend mode", () => {
  const segments = buildFlossingSegments(buildSegments(14,14));
  const focusModes = new Map([["top:0","front"]]);
  for (const extendEnabled of [false,true]) {
    for (const adjustment of [0,0.1,1.4,2.5,4.9,5]) {
      const timeline = buildBrushingSessionTimeline({segments,secondsPerTooth:3.7,flossing:true,focusModes,flossFocusAdjustmentSeconds:adjustment,extendEnabled});
      const edges = timeline.filter(e => e.type === "tooth");
      const focused = edges.filter(e => e.jaw === "top" && e.mapIndex === 0 && e.surface === "front");
      assert.equal(focused.length,1);
      assert.equal(focused[0].durationSeconds,Math.round((3.7 + adjustment) * 10) / 10);
      assert.ok(edges.filter(e => e !== focused[0]).every(e => e.durationSeconds === 3.7));
      assert.ok(Math.abs(timeline.at(-1).endsAt - estimateFlossingBaseSeconds(14,14,3.7) - adjustment) < 1e-8);
    }
  }
});

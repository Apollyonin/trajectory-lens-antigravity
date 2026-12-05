import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { transform } from "esbuild";

// Test the TypeScript source without requiring Node's native type stripping.
const source = await readFile(new URL("../ui/src/graph-viewport.ts", import.meta.url), "utf8");
const { code } = await transform(source, { loader: "ts", format: "esm" });
const { actualSize, fitGraph, zoomGraph } = await import(
  `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`
);

const viewport = { width: 760, height: 520 };

for (const bounds of [
  { x: 24, y: 60, width: 60_000, height: 900 },
  { x: 90, y: 24, width: 900, height: 30_000 },
]) {
  test(`a ${bounds.width}×${bounds.height} graph starts at 100% and fits on demand`, () => {
    const start = actualSize(bounds);
    assert.equal(start.scale, 1);
    assert.equal(start.x + bounds.x, 16);
    assert.equal(start.y + bounds.y, 16);

    const fit = fitGraph(bounds, viewport);
    assert.ok(fit.scale < 0.03);
    const left = fit.x + bounds.x * fit.scale;
    const top = fit.y + bounds.y * fit.scale;
    assert.ok(left >= 15.99 && left + bounds.width * fit.scale <= viewport.width - 15.99);
    assert.ok(top >= 15.99 && top + bounds.height * fit.scale <= viewport.height - 15.99);
    const anchor = { x: 320, y: 160 };
    const zoomed = zoomGraph(fit, anchor, 1.25, fit.scale);
    assert.ok(zoomed.scale > fit.scale);
    assert.equal(zoomGraph(zoomed, anchor, 0.8, fit.scale).scale, fit.scale);
    assert.equal(zoomGraph(fit, anchor, 0.5, fit.scale).scale, fit.scale);
  });
}

test("zoom is anchored under the cursor and capped at 400% actual size", () => {
  const view = { x: -850, y: 95, scale: 2 };
  const anchor = { x: 310, y: 270 };
  const zoom = zoomGraph(view, anchor, 20);
  assert.equal(zoom.scale, 4);
  assert.equal((anchor.x - zoom.x) / zoom.scale, (anchor.x - view.x) / view.scale);
  assert.equal((anchor.y - zoom.y) / zoom.scale, (anchor.y - view.y) / view.scale);
  assert.equal(zoomGraph(view, anchor, 0.01).scale, 0.25);
});

test("Fit does not magnify small graphs", () => {
  const fit = fitGraph({ x: 20, y: 45, width: 166, height: 54 }, viewport);
  assert.deepEqual(fit, { x: 277, y: 188, scale: 1 });
});

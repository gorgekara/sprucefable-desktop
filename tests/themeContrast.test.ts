import assert from "node:assert/strict";
import { test } from "node:test";
import { THEME_PRESETS } from "../src/client/lib/themes";

const rgb = (hex: string) =>
  hex
    .slice(1)
    .match(/../g)!
    .map((pair) => parseInt(pair, 16) / 255);
function luminance(rgb: number[]) {
  const [r, g, b] = rgb.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: number[], b: number[]) {
  const l = luminance(a) + 0.05;
  const r = luminance(b) + 0.05;
  return Math.max(l / r, r / l);
}

test("shortcuts, timestamps and selected-row focus meet contrast thresholds in every preset", () => {
  for (const { id, palette } of THEME_PRESETS) {
    const muted = rgb(palette.inkMuted);
    const sidebar = rgb(palette.bgSidebar);
    const ink = rgb(palette.ink);
    // The selected row uses 9% ink over the sidebar in index.css.
    const selected = sidebar.map((v, i) => 0.91 * v + 0.09 * ink[i]);
    assert.ok(contrast(muted, sidebar) >= 4.5, id + " shortcuts");
    assert.ok(contrast(muted, rgb(palette.bgCanvas)) >= 4.5, id + " timestamps");
    assert.ok(contrast(ink, selected) >= 3, id + " focus");
  }
});

import assert from "node:assert/strict";
import test from "node:test";
import { dark, light } from "@smartqueue/design-tokens";

function luminance(hex) {
  const components = hex.slice(1).match(/.{2}/g).map((part) => parseInt(part, 16) / 255);
  const linearChannels = components.map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linearChannels[0] + 0.7152 * linearChannels[1] + 0.0722 * linearChannels[2];
}

function contrast(first, second) {
  const sortedLuminance = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (sortedLuminance[0] + 0.05) / (sortedLuminance[1] + 0.05);
}

for (const [name, palette] of Object.entries({ dark, light })) {
  test(`${name} theme text pairs meet 4.5:1 contrast`, () => {
    for (const foreground of ["text", "muted", "primary"]) {
      for (const background of ["background", "surface"]) {
        assert.ok(contrast(palette[foreground], palette[background]) >= 4.5, `${foreground} on ${background}`);
      }
    }
    assert.ok(contrast(palette.onAccent, palette.accent) >= 4.5, "accent button label");
  });
}

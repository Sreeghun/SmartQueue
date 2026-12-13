import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import ts from "typescript";

test("offer action keeps its visual frame and touch geometry on static native Views", () => {
  const source = ts.createSourceFile("AppointmentOffers.tsx",
    readFileSync(new URL("../AppointmentOffers.tsx", import.meta.url), "utf8"),
    ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const button = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "OfferButton");
  assert.ok(button);
  const render = button.body.statements.find(ts.isReturnStatement)?.expression;
  assert.ok(render && ts.isJsxElement(render));
  const child = (node, name) => node.children.find(item => ts.isJsxElement(item) && item.openingElement.tagName.getText(source) === name);
  const attr = (node, name) => node.openingElement.attributes.properties.find(item => ts.isJsxAttribute(item) && item.name.getText(source) === name)?.initializer?.getText(source);
  const pressable = child(render, "Pressable");
  assert.ok(pressable);
  assert.match(attr(render, "style") ?? "", /backgroundColor:.*primary/);
  assert.match(attr(render, "aria-disabled") ?? "", /busy/);
  assert.equal(attr(pressable, "style"), undefined);
  assert.equal(attr(pressable, "ref"), "{buttonRef}");
  assert.equal(attr(pressable, "disabled"), "{disabled}");
  assert.match(attr(pressable, "onPress") ?? "", /if\(!busy\)onPress/);
  assert.equal(attr(pressable, "accessibilityLabel"), "{accessibleLabel}");
  const target = child(pressable, "View");
  assert.ok(target && child(target, "Text"));
  assert.equal(attr(target, "style"), "{styles.buttonTarget}");
  assert.match(source.getText(), /buttonTarget: \{minHeight: 48,/);
});

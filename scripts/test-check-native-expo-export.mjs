import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import test from "node:test";
import {fileURLToPath} from "node:url";

const cli = fileURLToPath(new URL("./check-native-expo-export.mjs", import.meta.url));
const asset = "assets/" + "a".repeat(32);
const bundleFor = platform => `_expo/static/js/${platform}/AppEntry-fixture.hbc`;
const bytecode = platform => Buffer.concat([Buffer.from("c61fbc03c103191f", "hex"), Buffer.from(platform)]);

function runFixture(t, change = () => {}) {
  const dir = mkdtempSync(join(tmpdir(), "wf-native-export-test-"));
  t.after(() => rmSync(dir, {force: true, recursive: true}));
  const write = (path, data) => {
    mkdirSync(dirname(join(dir, path)), {recursive: true});
    writeFileSync(join(dir, path), data);
  };
  const metadata = {version: 0, bundler: "metro", fileMetadata: {}};
  for (const platform of ["android", "ios"]) {
    metadata.fileMetadata[platform] = {bundle: bundleFor(platform),
      assets: [{path: asset, ext: "png"}, {path: asset, ext: "png"}]};
    write(bundleFor(platform), bytecode(platform));
  }
  write(asset, "synthetic asset bytes");
  change({metadata, write, remove: path => rmSync(join(dir, path))});
  write("metadata.json", JSON.stringify(metadata));
  return spawnSync(process.execPath, [cli, dir], {encoding: "utf8", timeout: 5000});
}

test("reports exact local archive identifiers without claiming device evidence", t => {
  const run = runFixture(t);
  assert.equal(run.status, 0, run.stderr);
  const summary = JSON.parse(run.stdout);
  assert.equal(summary.basis, "metro-export-preflight-not-installed-device-evidence");
  assert.equal(summary.native_device_acceptance, false);
  assert.match(summary.metadata_sha256, /^[a-f0-9]{64}$/);
  const assetDigest = createHash("sha256").update("synthetic asset bytes").digest("hex");
  const inventoryDigest = createHash("sha256").update(`${asset}:${assetDigest}\n`).digest("hex");
  for (const platform of ["android", "ios"]) {
    assert.deepEqual(summary.platforms[platform], {
      bundle_bytes: bytecode(platform).length,
      bundle_sha256: createHash("sha256").update(bytecode(platform)).digest("hex"),
      asset_entries: 2, unique_asset_files: 1, asset_contents_sha256: inventoryDigest,
    });
  }
});

test("identifies an asset change with the same filename, size and bundle bytes", t => {
  const before = runFixture(t);
  const after = runFixture(t, ({write}) => write(asset, "synthetic other bytes"));
  assert.equal(before.status, 0, before.stderr);
  assert.equal(after.status, 0, after.stderr);
  const original = JSON.parse(before.stdout);
  const changed = JSON.parse(after.stdout);
  assert.equal(original.metadata_sha256, changed.metadata_sha256);
  for (const platform of ["android", "ios"]) {
    assert.equal(original.platforms[platform].bundle_sha256, changed.platforms[platform].bundle_sha256);
    assert.notEqual(original.platforms[platform].asset_contents_sha256,
                    changed.platforms[platform].asset_contents_sha256);
  }
});

for (const [label, change, reason] of [
  ["android-only export", ({metadata}) => delete metadata.fileMetadata.ios, /ios.*its own .hbc bundle/],
  ["empty bundle", ({write}) => write(bundleFor("ios"), ""), /ios.*missing or empty bundle/],
  ["ordinary JavaScript bundle", ({write}) => write(bundleFor("android"), "console.log('fixture');"), /android.*Hermes/],
  ["missing declared asset", ({remove}) => remove(asset), /android.*missing or empty declared asset/],
]) {
  test(`refuses ${label} without a partial success receipt`, t => {
    const run = runFixture(t, change);
    assert.equal(run.status, 1, run.stderr);
    assert.equal(run.stdout, "");
    assert.match(run.stderr, reason);
    assert.match(run.stderr, /No device evidence recorded/);
  });
}

/** Inspect a local Metro native export; never certify an installed build or device. */
import {createHash} from "node:crypto";
import {createReadStream} from "node:fs";
import {open, readFile, realpath, stat} from "node:fs/promises";
import {resolve, sep} from "node:path";

const platforms = ["android", "ios"];
const hermes = Buffer.from("c61fbc03c103191f", "hex");

function requireFact(ok, reason) {
  if (!ok) throw new Error(reason);
}

async function artifact(root, relativePath, label) {
  let file, size;
  try {
    file = await realpath(resolve(root, relativePath));
    const rootPrefix = root.endsWith(sep) ? root : root + sep;
    requireFact(file.startsWith(rootPrefix), label);
    const info = await stat(file);
    requireFact(info.isFile() && info.size > 0, label);
    size = info.size;
  } catch {
    throw new Error(label);
  }
  return {file, size};
}

async function fileDigest(file, expectedBytes) {
  const hash = createHash("sha256");
  let observed = 0;
  for await (const block of createReadStream(file)) {
    observed += block.length;
    requireFact(observed <= expectedBytes, "Local export changed during inspection");
    hash.update(block);
  }
  requireFact(observed === expectedBytes, "Local export changed during inspection");
  return hash.digest("hex");
}

async function bundleDigest({file, size}, platform) {
  const handle = await open(file, "r");
  try {
    const header = Buffer.alloc(hermes.length);
    const {bytesRead} = await handle.read(header, 0, header.length, 0);
    requireFact(bytesRead === hermes.length && header.equals(hermes) && size > hermes.length,
      `${platform}: bundle has no Hermes bytecode header or body`);
    return await fileDigest(file, size);
  } finally {
    await handle.close();
  }
}

async function inspect(directory) {
  const root = await realpath(directory);
  const meta = await artifact(root, "metadata.json", "Missing or empty export metadata");
  requireFact(meta.size <= 262144, "Export metadata exceeds 256 KiB");
  let manifest, metadataBytes;
  try {
    metadataBytes = await readFile(meta.file);
    requireFact(metadataBytes.length === meta.size, "Local export metadata changed during inspection");
    manifest = JSON.parse(metadataBytes.toString("utf8"));
  } catch {
    throw new Error("Invalid export metadata");
  }
  requireFact(manifest?.version === 0 && manifest.bundler === "metro", "Expected a Metro export manifest (version 0)");
  const result = {};
  const assetDigests = new Map();
  for (const platform of platforms) {
    const entry = manifest.fileMetadata?.[platform];
    requireFact(typeof entry?.bundle === "string" &&
      new RegExp(`^_expo/static/js/${platform}/[A-Za-z0-9_-]+\\.hbc$`).test(entry.bundle),
    `${platform}: metadata must name its own .hbc bundle`);
    requireFact(Array.isArray(entry.assets) && entry.assets.length > 0 && entry.assets.length <= 4096,
      `${platform}: missing or invalid asset inventory`);
    const bundle = await artifact(root, entry.bundle, `${platform}: missing or empty bundle`);
    const assets = new Set();
    for (const row of entry.assets) {
      requireFact(typeof row?.path === "string" && /^assets\/[0-9a-f]{32}$/.test(row.path)
        && typeof row.ext === "string" && /^[a-zA-Z0-9]+$/.test(row.ext),
      `${platform}: invalid asset entry`);
      assets.add(row.path);
    }
    // Canonical order, unique paths, and hashes of the bytes on disk.
    // Metro can legitimately list the same asset more than once.
    const contents = createHash("sha256");
    for (const path of [...assets].sort()) {
      if (!assetDigests.has(path)) {
        const {file, size} = await artifact(root, path, `${platform}: missing or empty declared asset`);
        assetDigests.set(path, await fileDigest(file, size));
      }
      contents.update(`${path}:${assetDigests.get(path)}\n`);
    }
    result[platform] = {bundle_bytes: bundle.size, bundle_sha256: await bundleDigest(bundle, platform),
      asset_entries: entry.assets.length, unique_asset_files: assets.size,
      asset_contents_sha256: contents.digest("hex")};
  }
  return {basis: "metro-export-preflight-not-installed-device-evidence", native_device_acceptance: false,
    metadata_sha256: createHash("sha256").update(metadataBytes).digest("hex"), platforms: result};
}

if (process.argv.length !== 3) {
  console.error("Usage: node scripts/check-native-expo-export.mjs /path/to/local-export");
  process.exitCode = 2;
} else {
  try {
    console.log(JSON.stringify(await inspect(process.argv[2]), null, 2));
  } catch (error) {
    const reason = error.code ? "Could not read the local export" : error.message;
    console.error(`Native export preflight incomplete: ${reason}. No device evidence recorded.`);
    process.exitCode = 1;
  }
}

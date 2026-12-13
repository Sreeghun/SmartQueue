/** Check a manually recorded local build/browser receipt; never attest hosted CI. */
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {readFileSync, realpathSync, statSync} from "node:fs";
import {join, sep} from "node:path";

const versionPattern = /^\d+\.\d+\.\d+\.\d+$/;
const gitEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
gitEnv.GIT_OPTIONAL_LOCKS = "0";
gitEnv.GIT_TERMINAL_PROMPT = "0";
gitEnv.GIT_ALLOW_PROTOCOL = "";

function insist(ok, message) {
  if (!ok) throw new Error(message);
}

function git(repo, ...args) {
  return execFileSync("git", ["-C", repo, "-c", "core.fsmonitor=false", ...args], {
    encoding:"utf8", timeout:5000, env:gitEnv, stdio:["ignore","pipe","pipe"],
  }).trim();
}

function json(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function verifyPackage(root, packageName) {
  const path = `node_modules/${packageName}`;
  const locked = json(join(root,"package-lock.json")).packages?.[path]?.version;
  const actual = json(join(root,path,"package.json"));
  insist(typeof locked==="string" && actual.name===packageName && actual.version===locked,
    `${packageName}: installed package metadata differs from its lock.`);
  return locked;
}

function digest(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function verifyCompiledRouteInventory(repo, dist) {
  const pages = git(repo,"ls-files","--","apps/web/app").split("\n")
    .filter(file=>/\/page\.(?:jsx?|tsx?)$/.test(file))
    .map(file=>file.slice("apps/web/app".length).replace(/\.[^.]+$/,""));
  insist(pages.length>0 && new Set(pages).size===pages.length,"Tracked app page inventory is missing or ambiguous.");
  const server=realpathSync(join(dist,"server"));
  const path=join(server,"app-paths-manifest.json");
  const info=statSync(path);
  insist(info.isFile() && info.size>0 && info.size<=262144,"Compiled app path manifest is not a bounded file.");
  const raw=readFileSync(path);
  const manifest=JSON.parse(raw.toString("utf8"));
  for(const route of pages) {
    const expected=`app${route}.js`;
    insist(manifest?.[route]===expected,`Compiled app path manifest is missing or disagrees for ${route}.`);
    let file;
    try { file=realpathSync(join(server,expected)); } catch { /* report the specific missing route */ }
    insist(file?.startsWith(server+sep),`Compiled route output unavailable for ${route}.`);
    const details=statSync(file);
    insist(details.isFile() && details.size>0,`Compiled route output unavailable for ${route}.`);
  }
  return {tracked_pages:pages.length, app_path_manifest_sha256:digest(raw),
    next_lock_sha256:digest(readFileSync(join(repo,"apps/web/package-lock.json"))),
    playwright_lock_sha256:digest(readFileSync(join(repo,"qa/browser/package-lock.json"))),
    runtime_verified:false};
}

function inspect(repo, dist, receiptPath) {
  const receipt = json(receiptPath);
  const {revision, build_id, build_started_ms:start, build_finished_ms:finish,
    reported_chromium_version:browser} = receipt;
  insist(/^[0-9a-f]{40}$/.test(revision ?? "") && /^[A-Za-z0-9_-]{1,128}$/.test(build_id ?? ""),
    "Receipt requires the full revision and reported Next BUILD_ID.");
  insist(Number.isSafeInteger(start) && Number.isSafeInteger(finish)
    && start > 0 && start <= finish && finish <= Date.now(),
  "Receipt requires an ordered, non-future build interval in Unix milliseconds.");
  insist(typeof browser==="string" && versionPattern.test(browser), "Receipt requires the full reported Chromium version.");
  insist(git(repo,"rev-parse","HEAD")===revision,"Receipt source revision differs from checkout HEAD.");
  insist(!git(repo,"status","--porcelain=v1","--untracked-files=no"),"Checkout has tracked changes.");
  const idPath = join(dist,"BUILD_ID");
  const file = statSync(idPath);
  insist(file.isFile() && file.size<=256 && readFileSync(idPath,"utf8").trim()===build_id,
    "Next artifact BUILD_ID differs from the receipt.");
  insist(Math.floor(file.mtimeMs)>=start && Math.floor(file.mtimeMs)<=finish,
    "Next BUILD_ID was not written in the reported build interval.");
  const web = join(repo,"apps/web");
  const qa = join(repo,"qa/browser");
  const next = verifyPackage(web,"next");
  const playwright = Object.fromEntries(["@playwright/test","playwright","playwright-core"]
    .map(name=>[name,verifyPackage(qa,name)]));
  const pin = json(join(qa,"node_modules/playwright-core/browsers.json")).browsers;
  const expectedPins = ["chromium","chromium-headless-shell"].map(name => {
    const records = Array.isArray(pin) && pin.filter(entry=>entry?.name===name);
    insist(records?.length===1 && versionPattern.test(records[0].browserVersion ?? "")
      && /^\d+$/.test(records[0].revision ?? ""), "Installed Playwright Chromium pin metadata is incomplete.");
    return records[0];
  });
  const [chromium,headless] = expectedPins;
  insist(chromium.browserVersion===headless.browserVersion && chromium.revision===headless.revision,
    "Installed Chromium and headless shell pins disagree.");
  const expected = chromium.browserVersion;
  return {
    basis:"local-receipt-consistency-not-build-provenance", revision, build_id,
    tracked_source_clean:true, next, playwright, compiled_routes:verifyCompiledRouteInventory(repo,dist),
    browser:{reported_version:browser, pinned_version:expected, pinned_revision:chromium.revision,
      relation:browser===expected ? "reported-version-matches-pin" : "reported-version-differs-from-pin",
      execution_independently_verified:false},
    hosted_ci_verified:false,
  };
}

if (import.meta.main && process.argv.length!==5) {
  console.error("Usage: node scripts/check-local-web-evidence.mjs <checkout> <next-output-dir> <receipt.json>");
  process.exitCode=2;
} else if (import.meta.main) {
  try {
    console.log(JSON.stringify(inspect(...process.argv.slice(2)),null,2));
  } catch (error) {
    const message = error.code || error.status!==undefined || error instanceof SyntaxError
      ? "Could not read local Git, package, build or receipt metadata." : error.message;
    console.error(`Local web receipt rejected: ${message}`);
    process.exitCode=1;
  }
}

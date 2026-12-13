import assert from "node:assert/strict";
import {execFileSync,spawnSync} from "node:child_process";
import {mkdirSync,mkdtempSync,rmSync,utimesSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname,join} from "node:path";
import test from "node:test";
import {fileURLToPath} from "node:url";

const cli = fileURLToPath(new URL("./check-local-web-evidence.mjs",import.meta.url));
const pin = "159.0.8154.6";
const timestamp = 1700000000000;

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(),"wf-web-receipt-test-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const repo = join(root,"repo");
  const dist = join(root,"dist");
  mkdirSync(repo);
  function write(path,data) {
    mkdirSync(dirname(path),{recursive:true});
    writeFileSync(path,typeof data==="string" ? data : JSON.stringify(data));
  }
  const packages = [
    ["apps/web",{"next":"16.5.0"}],
    ["qa/browser",{"@playwright/test":"1.65.2","playwright":"1.65.2","playwright-core":"1.65.2"}],
  ];
  for (const [project,versions] of packages) {
    const entries = {};
    for (const [name,version] of Object.entries(versions)) {
      entries[`node_modules/${name}`] = {version};
      write(join(repo,project,"node_modules",name,"package.json"),{name,version});
    }
    write(join(repo,project,"package-lock.json"),{packages:entries});
  }
  write(join(repo,"qa/browser/node_modules/playwright-core/browsers.json"),
    {browsers:[{name:"chromium",revision:"1255",browserVersion:pin},
      {name:"chromium-headless-shell",revision:"1255",browserVersion:pin}]});
  write(join(repo,".gitignore"),"node_modules/\n");
  write(join(repo,"apps/web/app/operations/page.tsx"),"export default function Page() {}");
  write(join(repo,"apps/web/app/business/[businessId]/page.tsx"),"export default function Page() {}");
  const manifest=join(dist,"server/app-paths-manifest.json");
  write(manifest,{"/operations/page":"app/operations/page.js",
    "/business/[businessId]/page":"app/business/[businessId]/page.js"});
  write(join(dist,"server/app/operations/page.js"),"compiled fixture");
  const dynamicEntry=join(dist,"server/app/business/[businessId]/page.js");
  write(dynamicEntry,"compiled fixture");
  const git = (...args)=>execFileSync("git",["-C",repo,...args],{encoding:"utf8"}).trim();
  git("init","-q");
  git("add",".");
  git("-c","user.name=Fixture","-c","user.email=fixture@example.invalid",
    "commit","-q","--no-gpg-sign","-m","synthetic source");
  const idPath = join(dist,"BUILD_ID");
  write(idPath,"fixture-build\n");
  utimesSync(idPath,timestamp/1000,timestamp/1000);
  const receipt = {
    revision:git("rev-parse","HEAD"),build_id:"fixture-build",build_started_ms:timestamp-1000,
    build_finished_ms:timestamp+1000,reported_chromium_version:"149.0.7818.1",
  };
  function run(overrides={}) {
    const file = join(root,"record.json");
    write(file,{...receipt,...overrides});
    return spawnSync(process.execPath,[cli,repo,dist,file],{encoding:"utf8",timeout:5000});
  }
  return {run,write,repo,idPath,manifest,dynamicEntry};
}

test("reports a non-pin local version without treating it as hosted evidence",t=>{
  const {run}=fixture(t);
  const mismatch=run();
  assert.equal(mismatch.status,0,mismatch.stderr);
  const report=JSON.parse(mismatch.stdout);
  assert.equal(report.browser.relation,"reported-version-differs-from-pin");
  assert.equal(report.browser.pinned_revision,"1255");
  assert.equal(report.browser.execution_independently_verified,false);
  assert.equal(report.hosted_ci_verified,false);
  assert.equal(report.compiled_routes.tracked_pages,2);
  assert.match(report.compiled_routes.app_path_manifest_sha256,/^[a-f0-9]{64}$/);
  assert.match(report.compiled_routes.next_lock_sha256,/^[a-f0-9]{64}$/);
  assert.match(report.compiled_routes.playwright_lock_sha256,/^[a-f0-9]{64}$/);
  assert.equal(report.compiled_routes.runtime_verified,false);
  const exact=run({reported_chromium_version:pin});
  assert.equal(exact.status,0,exact.stderr);
  assert.equal(JSON.parse(exact.stdout).browser.relation,"reported-version-matches-pin");
  assert.equal(JSON.parse(exact.stdout).hosted_ci_verified,false);
});

test("rejects stale revision, artifact ID and build marker time",t=>{
  const {run,idPath}=fixture(t);
  for(const [override,reason] of [[{revision:"a".repeat(40)},/checkout HEAD/],
    [{build_id:"old-build"},/BUILD_ID differs/]]) {
    const result=run(override);
    assert.equal(result.status,1);
    assert.match(result.stderr,reason);
    assert.equal(result.stdout,"");
  }
  utimesSync(idPath,timestamp/1000-10,timestamp/1000-10);
  const result=run();
  assert.equal(result.status,1);
  assert.match(result.stderr,/reported build interval/);
});

test("rejects installed dependency drift and dirty tracked source",t=>{
  const {run,write,repo}=fixture(t);
  write(join(repo,"qa/browser/node_modules/playwright-core/package.json"),
    {name:"playwright-core",version:"1.65.1"});
  const drift=run();
  assert.equal(drift.status,1);
  assert.match(drift.stderr,/playwright-core.*differs from its lock/);
  write(join(repo,".gitignore"),"node_modules/\n# change\n");
  const dirty=run();
  assert.equal(dirty.status,1);
  assert.match(dirty.stderr,/tracked changes/);
});

test("rejects conflicting Chromium and headless shell pins",t=>{
  const {run,write,repo}=fixture(t);
  write(join(repo,"qa/browser/node_modules/playwright-core/browsers.json"),
    {browsers:[{name:"chromium",revision:"1255",browserVersion:pin},
      {name:"chromium-headless-shell",revision:"1254",browserVersion:pin}]});
  const result=run();
  assert.equal(result.status,1);
  assert.match(result.stderr,/pins disagree/);
});

test("a fresh matching BUILD_ID cannot hide a missing manifest entry or compiled page",t=>{
  const {run,write,manifest,dynamicEntry}=fixture(t);
  rmSync(dynamicEntry);
  const missingOutput=run();
  assert.equal(missingOutput.status,1);
  assert.match(missingOutput.stderr,/Compiled route output unavailable for \/business/);
  write(manifest,{"/operations/page":"app/operations/page.js"});
  const missingManifest=run();
  assert.equal(missingManifest.status,1);
  assert.match(missingManifest.stderr,/Compiled app path manifest is missing or disagrees/);
  assert.equal(missingManifest.stdout,"");
});

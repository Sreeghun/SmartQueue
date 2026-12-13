// Temporary compatibility for the pinned Expo CLI and tar, native project prep only.
const {createHash}=require("node:crypto");
const {existsSync,readFileSync,realpathSync,statSync}=require("node:fs");
const Module=require("node:module");
const path=require("node:path");

const sha256=bytes=>createHash("sha256").update(bytes).digest("hex");

function main(){
  if(process.argv.length!==2)throw new Error("No arguments accepted; only the verified Expo bundled template is supported.");
  if(process.versions.node.split(".")[0]!=="24")throw new Error("Use Node 24 for this pinned Expo compatibility step.");
  const root=realpathSync(path.join(__dirname,".."));
  for(let dir=root;;dir=path.dirname(dir)){
    const marker=path.join(dir,".git");
    if(statSync(marker,{throwIfNoEntry:false})?.isFile()||existsSync(path.join(marker,"HEAD")))
      throw new Error("Use a disposable source archive, not a Git checkout.");
    if(path.dirname(dir)===dir)break;
  }
  for(const directory of ["android","ios"]){
    if(existsSync(path.join(root,directory)))throw new Error("Use a fresh source archive without generated native projects.");
  }

  const local=Module.createRequire(path.join(root,"package.json"));
  const expo=local.resolve("expo/package.json");
  const expoRoot=path.dirname(expo);
  const cliRoot=path.join(expoRoot,"node_modules/@expo/cli");
  const helper=path.join(cliRoot,"build/src/utils/npm.js");
  const template=path.join(expoRoot,"template.tgz");
  const cli=path.join(expoRoot,"bin/cli");
  const version=file=>JSON.parse(readFileSync(file,"utf8")).version;
  const tarPackage=Module.createRequire(helper).resolve("tar/package.json");
  if(version(expo)!=="54.0.38"||version(path.join(cliRoot,"package.json"))!=="54.0.28"||version(tarPackage)!=="8.1.3")
    throw new Error("Pinned Expo CLI or tar version changed; recheck upstream prebuild compatibility.");

  // Fail closed on dependency updates. Do not replace or downgrade the extractor.
  const source=readFileSync(helper,"utf8");
  if(sha256(source)!=="2d2e70e60b45b7a6f5e5ca8b950a7daa40ca2004632bedf77f1f78323d84ebc7"||
     sha256(readFileSync(template))!=="08676098b1bc9c6ca1c424714ef7663e1abe573f6eb116c5fd37cad8c8e745a1")
    throw new Error("Expo helper or bundled template differs from the reviewed bytes; prebuild stopped.");

  // Expo uses the old writable-stream API; tar 8 needs input on its options.
  // Keep Expo's original filter, entry transform, list, digest and extraction options.
  const compatible=source
    .replace("await pipeline(stream, transformStream, (0, _tar().extract)({",
      "await Promise.all([pipeline(stream, transformStream), (0, _tar().extract)({ input: transformStream,")
    .replace("    }, fileList));","    }, fileList)]);");
  process.chdir(root);
  process.env.CI="1";
  process.env.EXPO_OFFLINE="1";
  process.env.EXPO_NO_TELEMETRY="1";
  process.env.npm_config_offline="true";
  // Load only this exact Expo helper in memory for this invocation. No files in
  // node_modules are modified and no arbitrary extract calls are intercepted.
  const scoped=new Module(helper,module);
  scoped.filename=helper;
  scoped.paths=Module._nodeModulePaths(path.dirname(helper));
  require.cache[helper]=scoped;
  scoped._compile(compatible,helper);
  process.argv=[process.execPath,cli,"prebuild","--platform","android","--no-install","--template",template];
  require(cli);
}

try{main();}
catch(error){
  console.error("Offline Android prep: "+error.message);
  process.exitCode=1;
}

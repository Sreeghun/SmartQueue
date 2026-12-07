const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");
const { withNativeWind } = require("nativewind/metro");

const config = getDefaultConfig(__dirname);
config.watchFolders = [...new Set([
  ...(config.watchFolders ?? []),
  path.resolve(__dirname, "../../packages"),
])];

module.exports = withNativeWind(config, { input: "./global.css" });

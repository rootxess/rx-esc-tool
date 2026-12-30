const { getDefaultConfig } = require('expo/metro-config');
const { withUniwindConfig } = require('uniwind/metro');
const { wrapWithReanimatedMetroConfig } = require('react-native-reanimated/metro-config');

module.exports = withUniwindConfig(wrapWithReanimatedMetroConfig(getDefaultConfig(__dirname)), {
  cssEntryFile: './src/global.css',
  dtsFile: './src/uniwind.d.ts',
});

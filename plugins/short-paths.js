const { withGradleProperties } = require('expo/config-plugins');

// Windows не открывает пути длиннее 260 знаков, у Reanimated и Gesture Handler они длиннее. С этим пределом CMake заменяет длинные имена хешем.
// Меньше 255 нельзя: в имя должны войти хеш и сам файл, иначе CMake молча оставит длинный путь.
const KEY = 'expo.android.cmakeObjectPathMax';

module.exports = (config) =>
  withGradleProperties(config, (c) => {
    c.modResults = c.modResults.filter((x) => x.key !== KEY);
    c.modResults.push({ type: 'property', key: KEY, value: '255' });
    return c;
  });

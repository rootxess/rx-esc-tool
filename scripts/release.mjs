/**
 * Собирает выпуск в dist/: APK с постоянной подписью и пакет экранов для обновления без переустановки.
 *   node scripts/release.mjs [arm64-v8a|x86_64] [-Pсвойство=значение для Gradle]
 * Ключ ищет по переменной RX_KEY (путь к key.properties) или в папке ~/rx-esc-tool-key.
 * Ничего не публикует.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import fingerprint from '@expo/fingerprint';

const root = resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const abi = args.find((a) => !a.startsWith('-')) ?? 'arm64-v8a';
const extra = args.filter((a) => a.startsWith('-P'));
const stop = (text) => { console.error(text); process.exit(1); };
const run = (file, list, options = {}) => {
  try {
    execFileSync(file, list, { cwd: root, stdio: 'inherit', ...options });
  } catch {
    stop(`Не получилось: ${file}. Причина выше.`);
  }
};

if (!['arm64-v8a', 'x86_64'].includes(abi)) stop(`Не знаю архитектуру ${abi}. Подходят arm64-v8a и x86_64.`);

// Без ключа выпуск не собираем: APK с другой подписью не встанет поверх прежнего
const props = process.env.RX_KEY ?? join(homedir(), 'rx-esc-tool-key', 'key.properties');
if (!existsSync(props)) stop(`Нет файла с ключом: ${props}\nУкажите путь к key.properties в переменной RX_KEY. Для сборки без ключа есть ./gradlew assembleRelease.`);
const key = Object.fromEntries(readFileSync(props, 'utf8').split(/\r?\n/).filter((l) => /^\s*[^#!\s]/.test(l)).map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]));
for (const k of ['storeFile', 'keyAlias', 'storePassword', 'keyPassword']) if (!key[k]) stop(`В ${props} нет строки ${k}.`);
const store = resolve(dirname(props), key.storeFile);
if (!existsSync(store)) stop(`Нет хранилища ключа: ${store}`);
/** Пароли уходят через окружение: в списке процессов и в выводе их нет. */
const secret = { ...process.env, RX_STORE_PASS: key.storePassword, RX_KEY_PASS: key.keyPassword };

const { version, android: { versionCode } } = JSON.parse(readFileSync(join(root, 'app.json'), 'utf8')).expo;
const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT ?? stop('Укажите путь к Android SDK в переменной ANDROID_HOME.');
const tools = join(sdk, 'build-tools', readdirSync(join(sdk, 'build-tools')).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1));
const java = (tool) => (process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', tool) : tool);

// Новые экраны подходят только к той нативной части, под которую собраны. Номер версии на неё не влияет
const { hash: native } = await fingerprint.createFingerprintAsync(root, {
  platforms: ['android'],
  ignorePaths: ['android/**', 'ios/**', 'scripts/**', '.gitignore'],
  sourceSkips: fingerprint.SourceSkips.ExpoConfigVersions | fingerprint.SourceSkips.PackageJsonScriptsAll,
});
// Папку android/ создаём заново, только если с прошлого раза поменялись версия или нативная часть
const made = join(root, 'android/made-for.txt');
const now = `${version} ${versionCode} ${native}`;
if (!existsSync(made) || readFileSync(made, 'utf8') !== now) {
  run(process.execPath, [join(root, 'node_modules/expo/bin/cli'), 'prebuild', '-p', 'android', '--no-install']);
  writeFileSync(made, now);
}
console.log(`RX ESC ${version}, сборка ${versionCode}, ${abi}, нативная часть ${native.slice(0, 12)}`);

const gradle = ['assembleRelease', `-PreactNativeArchitectures=${abi}`, `-PrxNative=${native}`, '--build-cache', '-x', 'lintVitalRelease', '--console=plain', ...extra];
const cwd = join(root, 'android');
if (process.platform === 'win32') run('cmd.exe', ['/d', '/c', '.\\gradlew.bat', ...gradle], { cwd });
else run('./gradlew', gradle, { cwd });

const built = join(root, 'android/app/build');
const out = join(root, 'dist', abi === 'arm64-v8a' ? '' : abi);
mkdirSync(out, { recursive: true });
const apk = join(out, `RX-ESC-${version}.apk`);
const signer = ['-jar', join(tools, 'lib/apksigner.jar')];
run(java('java'), [...signer, 'sign', '--ks', store, '--ks-key-alias', key.keyAlias, '--ks-pass', 'env:RX_STORE_PASS', '--key-pass', 'env:RX_KEY_PASS', '--v4-signing-enabled', 'false', '--out', apk, join(built, 'outputs/apk/release/app-release.apk')], { env: secret });

const pack = join(built, 'screens');
rmSync(pack, { recursive: true, force: true });
cpSync(join(built, 'generated/assets/react/release'), pack, { recursive: true });
cpSync(join(built, 'generated/res/react/release'), pack, { recursive: true });
const zip = join(out, `screens-${version}.zip`);
run(java('jar'), ['--create', '--no-manifest', '--file', zip, '-C', pack, '.']);
const about = join(out, 'update.json');
const sha256 = createHash('sha256').update(readFileSync(zip)).digest('hex');
writeFileSync(about, JSON.stringify({ version, build: versionCode, native, screens: { name: `screens-${version}.zip`, size: statSync(zip).size, sha256 } }, null, 2));
run(java('java'), [join(root, 'scripts/Sign.java'), store, key.keyAlias, about], { env: secret });

run(java('java'), [...signer, 'verify', '--print-certs', apk]);
console.log(`${apk}\n${(statSync(apk).size / 1e6).toFixed(1)} МБ. В выпуск кладут этот APK, screens-${version}.zip, update.json и update.json.sig.`);

import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const SEA_BUILD_DIR = path.join(ROOT, 'build', 'sea');
const DIST_EXE_PATH = path.join(ROOT, 'dist', 'RedmineReportStudio.exe');

async function collectFiles(dir: string, keyPrefix: string, out: Record<string, string>): Promise<void> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    const key = `${keyPrefix}/${entry.name}`;
    if (entry.isDirectory()) {
      await collectFiles(fullPath, key, out);
    } else if (entry.isFile()) {
      out[key] = fullPath;
    }
  }
}

async function computeBuildId(filePaths: string[]): Promise<string> {
  const hash = crypto.createHash('sha1');
  for (const fp of filePaths.sort()) {
    const buf = await fs.readFile(fp);
    hash.update(path.basename(fp));
    hash.update(buf);
  }
  return hash.digest('hex').slice(0, 12);
}

async function findWindowsSigntool(): Promise<string | null> {
  try {
    const out = execFileSync('where.exe', ['signtool.exe'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const first = out.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    if (first) return first;
  } catch {
    // Fall back to Windows Kits SDK paths
  }
  const kitsBin = path.join('C:\\Program Files (x86)\\Windows Kits\\10\\bin');
  try {
    const entries = await fs.readdir(kitsBin, { withFileTypes: true });
    const versions = entries
      .filter((e) => e.isDirectory() && /^\d+\./.test(e.name))
      .map((e) => e.name)
      .sort()
      .reverse();
    for (const ver of versions) {
      const candidate = path.join(kitsBin, ver, 'x64', 'signtool.exe');
      try {
        await fs.access(candidate);
        return candidate;
      } catch {
        // try next SDK version
      }
    }
  } catch {
    // Windows Kits not installed
  }
  return null;
}

async function stripAuthenticodeSignatureIfAvailable(exePath: string): Promise<void> {
  const signtool = await findWindowsSigntool();
  if (!signtool) {
    console.log('[4/4] signtool.exe not found; skipping original Authenticode signature removal.');
    return;
  }
  try {
    execFileSync(signtool, ['remove', '/s', exePath], { stdio: 'inherit' });
  } catch (err) {
    console.warn('[4/4] Warning: signtool remove failed (continuing with postject):', err);
  }
}

async function main(): Promise<void> {
  if (process.platform !== 'win32' || process.arch !== 'x64') {
    throw new Error(`Current SEA build script targets win32-x64 (got ${process.platform}-${process.arch}).`);
  }

  await fs.rm(SEA_BUILD_DIR, { recursive: true, force: true });
  await fs.mkdir(SEA_BUILD_DIR, { recursive: true });
  await fs.mkdir(path.dirname(DIST_EXE_PATH), { recursive: true });

  const bundlePath = path.join(SEA_BUILD_DIR, 'bundle.cjs');
  const blobPath = path.join(SEA_BUILD_DIR, 'sea-prep.blob');
  const seaConfigPath = path.join(SEA_BUILD_DIR, 'sea-config.json');
  const buildIdPath = path.join(SEA_BUILD_DIR, 'build-id.txt');

  console.log('[1/4] Bundling TypeScript server & dependencies with esbuild...');
  const sharpSeaPlugin: esbuild.Plugin = {
    name: 'sharp-sea-native-loader',
    setup(build) {
      build.onLoad({ filter: /node_modules[\\/]sharp[\\/]lib[\\/]sharp\.js$/ }, async () => ({
        contents: `
          'use strict';
          const { createRequire } = require('node:module');
          const nativePath = globalThis.__REDMINE_SHARP_NATIVE_PATH__;
          if (!nativePath) {
            throw new Error('Sharp native module was not extracted before loading.');
          }
          module.exports = createRequire(nativePath)(nativePath);
        `,
        loader: 'js',
      }));
    },
  };

  await esbuild.build({
    entryPoints: [path.join(ROOT, 'src', 'sea', 'entry.ts')],
    outfile: bundlePath,
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'cjs',
    minify: true,
    logLevel: 'info',
    external: ['node:sea'],
    plugins: [sharpSeaPlugin],
  });

  console.log('[2/4] Collecting UI, templates, config & sharp Win32 binaries as SEA assets...');
  const webDistDir = path.join(ROOT, 'dist', 'public');
  try {
    await fs.access(path.join(webDistDir, 'index.html'));
  } catch {
    throw new Error(`Built Web UI not found at ${webDistDir}. Run "npm run build:web" before building SEA.`);
  }
  const assets: Record<string, string> = {};
  await collectFiles(webDistDir, 'public', assets);
  await collectFiles(path.join(ROOT, 'templates'), 'templates', assets);
  await collectFiles(path.join(ROOT, 'config'), 'config', assets);

  const sharpLibDir = path.join(ROOT, 'node_modules', '@img', 'sharp-win32-x64', 'lib');
  const sharpLibEntries = await fs.readdir(sharpLibDir);
  const nativeFiles: string[] = [];
  for (const name of sharpLibEntries) {
    if (name.endsWith('.node') || name.endsWith('.dll')) {
      const fp = path.join(sharpLibDir, name);
      assets[`native/win32-x64/${name}`] = fp;
      nativeFiles.push(fp);
    }
  }
  if (nativeFiles.length === 0) {
    throw new Error(`No @img/sharp-win32-x64 native binaries found in ${sharpLibDir}`);
  }

  const buildId = await computeBuildId(nativeFiles);
  await fs.writeFile(buildIdPath, buildId, 'utf8');
  assets['native/build-id.txt'] = buildIdPath;

  const seaConfig = {
    main: bundlePath,
    output: blobPath,
    disableExperimentalSEAWarning: true,
    useCodeCache: false,
    assets,
  };
  await fs.writeFile(seaConfigPath, JSON.stringify(seaConfig, null, 2), 'utf8');

  console.log(`[3/4] Generating Node 24 SEA blob (${Object.keys(assets).length} embedded assets)...`);
  execFileSync(process.execPath, ['--experimental-sea-config', seaConfigPath], {
    cwd: ROOT,
    stdio: 'inherit',
  });

  console.log(`[4/4] Injecting SEA blob into ${DIST_EXE_PATH}...`);
  await fs.copyFile(process.execPath, DIST_EXE_PATH);
  await stripAuthenticodeSignatureIfAvailable(DIST_EXE_PATH);
  const postjectCli = path.join(ROOT, 'node_modules', 'postject', 'dist', 'cli.js');
  execFileSync(
    process.execPath,
    [
      postjectCli,
      DIST_EXE_PATH,
      'NODE_SEA_BLOB',
      blobPath,
      '--sentinel-fuse',
      'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
      '--overwrite',
    ],
    { cwd: ROOT, stdio: 'inherit' }
  );

  const stat = await fs.stat(DIST_EXE_PATH);
  console.log(`\nDONE: ${DIST_EXE_PATH} (${(stat.size / (1024 * 1024)).toFixed(1)} MB)`);
}

main().catch((err) => {
  console.error('build-sea failed:', err);
  process.exit(1);
});


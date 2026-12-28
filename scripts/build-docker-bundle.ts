import fs from 'node:fs/promises';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const OUT_FILE = path.join(ROOT, 'dist', 'server', 'index.cjs');
const RUNTIME_PKG_OUT = path.join(ROOT, 'dist', 'runtime-package.json');

async function main(): Promise<void> {
  await fs.mkdir(path.dirname(OUT_FILE), { recursive: true });

  await esbuild.build({
    entryPoints: [path.join(ROOT, 'src', 'server', 'index.ts')],
    outfile: OUT_FILE,
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'cjs',
    minify: true,
    sourcemap: false,
    logLevel: 'info',
    external: ['sharp', 'node:sea'],
  });

  const pkgRaw = await fs.readFile(path.join(ROOT, 'package.json'), 'utf8');
  const pkg = JSON.parse(pkgRaw) as {
    name?: string;
    version?: string;
    dependencies?: Record<string, string>;
  };
  const sharpVersion = pkg.dependencies?.sharp;
  if (!sharpVersion) {
    throw new Error('Missing "sharp" in package.json dependencies.');
  }

  const runtimePkg = {
    name: pkg.name || 'redmine-report-generator',
    version: pkg.version || '1.0.0',
    private: true,
    dependencies: {
      sharp: sharpVersion,
    },
  };
  await fs.writeFile(RUNTIME_PKG_OUT, `${JSON.stringify(runtimePkg, null, 2)}\n`, 'utf8');

  const stat = await fs.stat(OUT_FILE);
  console.log(`[build:docker] Bundled ${OUT_FILE} (${(stat.size / (1024 * 1024)).toFixed(2)} MB)`);
}

main().catch((err) => {
  console.error('build-docker-bundle failed:', err);
  process.exit(1);
});

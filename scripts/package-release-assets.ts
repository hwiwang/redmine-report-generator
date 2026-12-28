import crypto from 'node:crypto';
import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import archiver from 'archiver';

const ROOT = process.cwd();
const DIST_DIR = path.join(ROOT, 'dist');
const PLUGIN_SRC_DIR = path.join(ROOT, 'redmine-plugin', 'redmine_engineering_report');
const PLUGIN_ZIP_PATH = path.join(DIST_DIR, 'redmine_engineering_report.zip');
const CHECKSUM_PATH = path.join(DIST_DIR, 'SHA256SUMS.txt');

async function zipPlugin(): Promise<void> {
  await fs.mkdir(DIST_DIR, { recursive: true });
  await new Promise<void>((resolve, reject) => {
    const output = createWriteStream(PLUGIN_ZIP_PATH);
    const archive = archiver('zip', { zlib: { level: 9 } });

    output.on('close', () => resolve());
    output.on('error', reject);
    archive.on('error', reject);

    archive.pipe(output);
    archive.directory(PLUGIN_SRC_DIR, 'redmine_engineering_report');
    void archive.finalize();
  });
}

async function writeChecksums(): Promise<void> {
  const candidates = ['RedmineReportStudio.exe', 'redmine_engineering_report.zip'];
  const lines: string[] = [];

  for (const name of candidates) {
    const fullPath = path.join(DIST_DIR, name);
    try {
      const buf = await fs.readFile(fullPath);
      const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
      lines.push(`${sha256}  ${name}`);
    } catch {
      // Skip missing optional artifact (e.g., running locally on non-Windows)
    }
  }

  if (lines.length === 0) {
    throw new Error(`No release artifacts found in ${DIST_DIR}`);
  }

  await fs.writeFile(CHECKSUM_PATH, `${lines.join('\n')}\n`, 'utf8');
  console.log(`Generated ${CHECKSUM_PATH}:\n${lines.join('\n')}`);
}

async function main(): Promise<void> {
  await zipPlugin();
  await writeChecksums();
}

main().catch((err) => {
  console.error('package-release-assets failed:', err);
  process.exit(1);
});

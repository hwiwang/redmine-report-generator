import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RedmineClient } from '../src/redmine/client.js';
import { computeInstanceCacheKey, MediaService, resizeToJpeg } from '../src/redmine/media.js';
import { RedmineCustomFieldDef, RedmineIssue } from '../src/redmine/types.js';

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

async function makeSampleJpeg(width: number, height: number, orientation?: number): Promise<Buffer> {
  let pipeline = sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 30, g: 90, b: 170 },
    },
  });
  if (orientation) {
    pipeline = pipeline.withMetadata({ orientation });
  }
  return pipeline.jpeg().toBuffer();
}

describe('MediaService', () => {
  it('auto-rotates EXIF oriented image and isolates cache keys per instance URL', async () => {
    const raw = await makeSampleJpeg(400, 200, 6);
    const variant = await resizeToJpeg(raw, 360, 270, 80);
    expect(variant.width).toBeLessThan(variant.height);
    expect(variant.height).toBeLessThanOrEqual(270);
    expect(variant.dataUri.startsWith('data:image/jpeg;base64,')).toBe(true);

    const keyA = computeInstanceCacheKey('https://redmine-a.example.com/project/');
    const keyB = computeInstanceCacheKey('https://redmine-b.example.com');
    expect(keyA).not.toBe(keyB);
  });

  it('strictly follows field_format=attachment regardless of CF ID (e.g. cf_7 string vs cf_10 attachment)', async () => {
    const cacheDir = await fs.mkdtemp(path.join(os.tmpdir(), 'redmine-media-test-'));
    tempDirs.push(cacheDir);

    const sampleJpg = await makeSampleJpeg(1600, 1200);
    const client = new RedmineClient('https://redmine-b.example.com', 'dummy-key');

    vi.spyOn(client, 'getAttachmentMeta').mockImplementation(async (id: number) => ({
      id,
      filename: id === 12342 ? 'as-found.jpg' : 'closed.jpg',
      filesize: sampleJpg.length,
      content_type: 'image/jpeg',
      content_url: `https://redmine-b.example.com/attachments/download/${id}/photo.jpg`,
    }));

    vi.spyOn(client, 'downloadBinary').mockResolvedValue(sampleJpg);

    // Non-standard CF IDs: cf_7 is string, cf_9 is Closed picture, cf_10 is As-found picture
    const defs: RedmineCustomFieldDef[] = [
      { id: 7, name: 'Acceptance Record No.', field_format: 'string' },
      { id: 9, name: 'Closed picture', field_format: 'attachment' },
      { id: 10, name: 'As-found picture', field_format: 'attachment' },
    ];

    const issue: RedmineIssue = {
      id: 17854,
      project: { id: 9, name: '[Demo Findings]' },
      tracker: { id: 7, name: 'Finding' },
      status: { id: 5, name: 'Closed', is_closed: true },
      priority: { id: 13, name: 'D' },
      author: { id: 1, name: 'Tester' },
      subject: 'Test media issue',
      created_on: '2026-11-20T08:00:00Z',
      updated_on: '2026-11-25T08:00:00Z',
      custom_fields: [
        { id: 7, name: 'Acceptance Record No.', value: '12345' }, // numeric string, NOT an attachment!
        { id: 10, name: 'As-found picture', value: '12342' },
        { id: 9, name: 'Closed picture', value: '12343' },
      ],
      attachments: [
        // Duplicate of 12342 should be deduplicated
        {
          id: 12342,
          filename: 'as-found.jpg',
          filesize: sampleJpg.length,
          content_type: 'image/jpeg',
          content_url: 'https://redmine-b.example.com/attachments/download/12342/as-found.jpg',
        },
        {
          id: 12344,
          filename: 'extra-site.png',
          filesize: sampleJpg.length,
          content_type: 'image/png',
          content_url: 'https://redmine-b.example.com/attachments/download/12344/extra-site.png',
        },
        {
          id: 12345,
          filename: 'inspection-sheet.pdf',
          filesize: 20480,
          content_type: 'application/pdf',
          content_url: 'https://redmine-b.example.com/attachments/download/12345/inspection-sheet.pdf',
        },
      ],
    };

    const service = new MediaService(client, cacheDir);
    const result = await service.processSingleIssue(issue, defs);

    expect(result.customImagesByKey['cf_7']).toBeUndefined();
    expect(result.customImagesByKey['cf_10']).toHaveLength(1);
    expect(result.customImagesByKey['cf_10'][0].attachmentId).toBe(12342);
    expect(result.customImagesByKey['cf_10'][0].thumb.dataUri).toBe('');
    expect(result.customImagesByKey['cf_10'][0].medium.dataUri.startsWith('file://')).toBe(true);
    expect(result.customImagesByKey['cf_10'][0].medium.width).toBeLessThanOrEqual(800);
    expect(result.customImagesByKey['cf_10'][0].medium.height).toBeLessThanOrEqual(600);
    expect(result.customImagesByKey['cf_9']).toHaveLength(1);
    expect(result.customImagesByKey['cf_9'][0].attachmentId).toBe(12343);

    expect(result.otherAttachmentImages).toHaveLength(1);
    expect(result.otherAttachmentImages[0].attachmentId).toBe(12344);
    expect(result.nonImageAttachments).toHaveLength(1);
    expect(result.nonImageAttachments[0].filename).toBe('inspection-sheet.pdf');

    // Second call should read from instance-scoped disk cache without hitting network
    const dlSpy = vi.spyOn(client, 'downloadBinary');
    dlSpy.mockClear();
    const cachedResult = await service.processSingleIssue(issue, defs);
    expect(dlSpy).not.toHaveBeenCalled();
    expect(cachedResult.customImagesByKey['cf_10']).toHaveLength(1);
    expect(cachedResult.customImagesByKey['cf_10'][0].medium.dataUri.startsWith('file://')).toBe(true);
  });

  it('builds lazy media URLs with connectionId query suffix without downloading binaries', () => {
    const client = new RedmineClient('https://redmine-b.example.com', 'dummy-key');
    const dlSpy = vi.spyOn(client, 'downloadBinary');
    const service = new MediaService(client, os.tmpdir());

    const defs: RedmineCustomFieldDef[] = [
      { id: 10, name: 'As-found picture', field_format: 'attachment' },
      { id: 9, name: 'Closed picture', field_format: 'attachment' },
    ];
    const issue: RedmineIssue = {
      id: 600,
      project: { id: 9, name: '[Demo Findings]' },
      tracker: { id: 7, name: 'Finding' },
      status: { id: 5, name: 'Closed', is_closed: true },
      priority: { id: 13, name: 'D' },
      author: { id: 1, name: 'Tester' },
      subject: 'Lazy media test',
      created_on: '2026-11-20T08:00:00Z',
      updated_on: '2026-11-25T08:00:00Z',
      custom_fields: [
        { id: 10, name: 'As-found picture', value: '701' },
        { id: 9, name: 'Closed picture', value: '702' },
      ],
      attachments: [
        {
          id: 703,
          filename: 'extra.jpg',
          filesize: 1024,
          content_type: 'image/jpeg',
          content_url: 'https://redmine-b.example.com/attachments/download/703/extra.jpg',
        },
      ],
    };

    const lazyMap = service.buildLazyIssuesMedia([issue], defs, 'http://127.0.0.1:3100/api/media', 'connectionId=site-b');
    const media = lazyMap.get(600)!;
    expect(dlSpy).not.toHaveBeenCalled();
    expect(media.customImagesByKey['cf_10'][0].medium.dataUri).toBe('http://127.0.0.1:3100/api/media/701?variant=medium&connectionId=site-b');
    expect(media.customImagesByKey['cf_9'][0].medium.dataUri).toBe('http://127.0.0.1:3100/api/media/702?variant=medium&connectionId=site-b');
    expect(media.otherAttachmentImages[0].thumb.dataUri).toBe('http://127.0.0.1:3100/api/media/703?variant=thumb&connectionId=site-b');
  });
});

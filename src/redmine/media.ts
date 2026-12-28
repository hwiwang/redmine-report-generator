import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';

sharp.cache(false);
sharp.concurrency(2);
import { RedmineClient } from './client.js';
import {
  cleanupMediaCache,
  MediaCacheCleanupOptions,
  MediaCacheCleanupResult,
  touchCacheEntry,
} from './media-cache.js';
import {
  NonImageAttachment,
  ProcessedImage,
  ProcessedImageVariant,
  RedmineAttachment,
  RedmineCustomFieldDef,
  RedmineIssue,
} from './types.js';

export {
  cleanupMediaCache,
  getMediaCacheCleanupConfigFromEnv,
  startMediaCacheCleanupScheduler,
  type MediaCacheCleanupOptions,
  type MediaCacheCleanupResult,
  type MediaCacheSchedulerHandle,
  type MediaCacheSchedulerOptions,
} from './media-cache.js';

const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.tif', '.tiff']);

export interface IssueMediaResult {
  customImagesByKey: Record<string, ProcessedImage[]>;
  otherAttachmentImages: ProcessedImage[];
  nonImageAttachments: NonImageAttachment[];
}

export interface MediaLoadOptions {
  /** Whether to load the thumb JPEG buffer into memory (needed by Excel). Defaults to true. */
  loadThumbBuffer?: boolean;
  /** Whether to load the medium JPEG buffer into memory (needed by Word). Defaults to true. */
  loadMediumBuffer?: boolean;
}

interface CachedVariantMeta {
  width: number;
  height: number;
}

interface DiskCachedAttachment {
  meta: RedmineAttachment;
  isImage: boolean;
  thumbPath: string;
  thumbMeta: CachedVariantMeta;
  mediumV2Path: string;
  mediumMeta: CachedVariantMeta;
  mediumFileUri: string;
  /** Populated only when freshly generated in this call; avoided on subsequent cache hits */
  freshThumbBuf?: Buffer;
  freshMediumBuf?: Buffer;
}

export function isImageAttachment(att: Pick<RedmineAttachment, 'filename' | 'content_type'>): boolean {
  if (att.content_type && att.content_type.toLowerCase().startsWith('image/')) {
    return true;
  }
  const ext = path.extname(att.filename || '').toLowerCase();
  return IMAGE_EXTENSIONS.has(ext);
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function computeInstanceCacheKey(baseUrl: string): string {
  return crypto
    .createHash('sha1')
    .update(baseUrl.trim().toLowerCase().replace(/\/+$/, ''))
    .digest('hex')
    .slice(0, 12);
}

export class MediaService {
  private readonly client: RedmineClient;
  private readonly cacheDir: string;
  public readonly instanceKey: string;
  private readonly inFlight = new Map<number, Promise<DiskCachedAttachment>>();

  constructor(client: RedmineClient, cacheDir: string) {
    this.client = client;
    this.cacheDir = cacheDir;
    this.instanceKey = computeInstanceCacheKey(client.baseUrl);
  }

  public cleanupCache(options?: MediaCacheCleanupOptions): Promise<MediaCacheCleanupResult> {
    return cleanupMediaCache(this.cacheDir, options);
  }

  public isAttachmentCustomField(cfId: number, cfName: string, defs: RedmineCustomFieldDef[]): boolean {
    const def = defs.find((d) => d.id === cfId);
    if (def) {
      return def.field_format === 'attachment';
    }
    return /picture|photo|image|附件|照片/i.test(cfName);
  }

  public async processIssuesMedia(
    issues: RedmineIssue[],
    customFieldDefs: RedmineCustomFieldDef[],
    concurrency = 4,
    onProgress?: (completed: number, total: number) => void,
    loadOptions?: MediaLoadOptions
  ): Promise<Map<number, IssueMediaResult>> {
    const resultMap = new Map<number, IssueMediaResult>();
    if (issues.length === 0) return resultMap;

    let index = 0;
    let completed = 0;

    const worker = async () => {
      while (index < issues.length) {
        const i = index++;
        const issue = issues[i];
        const media = await this.processSingleIssue(issue, customFieldDefs, loadOptions);
        resultMap.set(issue.id, media);
        completed++;
        onProgress?.(completed, issues.length);
      }
    };

    const workers = Array.from({ length: Math.min(concurrency, issues.length) }, () => worker());
    await Promise.all(workers);
    return resultMap;
  }

  public async processSingleIssue(
    issue: RedmineIssue,
    customFieldDefs: RedmineCustomFieldDef[],
    loadOptions?: MediaLoadOptions
  ): Promise<IssueMediaResult> {
    return this.collectIssueMedia(issue, customFieldDefs, (attId, fieldLabel, slotKey, knownMeta) =>
      this.safeLoadProcessedImage(attId, fieldLabel, slotKey, knownMeta, loadOptions)
    );
  }

  public buildLazyIssuesMedia(
    issues: RedmineIssue[],
    customFieldDefs: RedmineCustomFieldDef[],
    mediaBasePath = '/api/media',
    querySuffix = ''
  ): Map<number, IssueMediaResult> {
    const resultMap = new Map<number, IssueMediaResult>();
    const base = mediaBasePath.replace(/\/+$/, '');
    const suffix = querySuffix ? `&${querySuffix.replace(/^[?&]+/, '')}` : '';

    for (const issue of issues) {
      const customImagesByKey: Record<string, ProcessedImage[]> = {};
      const otherAttachmentImages: ProcessedImage[] = [];
      const nonImageAttachments: NonImageAttachment[] = [];

      const { customRefs, regularAttachments, seenIds } = this.extractAttachmentRefs(issue, customFieldDefs);
      const attachmentMetaById = new Map<number, RedmineAttachment>();
      for (const att of issue.attachments ?? []) {
        attachmentMetaById.set(att.id, att);
      }

      const makeLazyImg = (
        attId: number,
        fieldLabel: string,
        slotKey: string,
        knownMeta?: RedmineAttachment
      ): ProcessedImage => ({
        attachmentId: attId,
        filename: knownMeta?.filename ?? `attachment-${attId}.jpg`,
        fieldLabel,
        slotKey,
        thumb: {
          buffer: Buffer.alloc(0),
          width: 360,
          height: 270,
          dataUri: `${base}/${attId}?variant=thumb${suffix}`,
        },
        medium: {
          buffer: Buffer.alloc(0),
          width: 1200,
          height: 900,
          dataUri: `${base}/${attId}?variant=medium${suffix}`,
        },
        contentUrl: knownMeta?.content_url,
      });

      for (const ref of customRefs) {
        const knownMeta = attachmentMetaById.get(ref.attId);
        const img = makeLazyImg(ref.attId, ref.fieldLabel, ref.slotKey, knownMeta);
        if (!customImagesByKey[ref.slotKey]) customImagesByKey[ref.slotKey] = [];
        customImagesByKey[ref.slotKey].push(img);
      }

      for (const att of regularAttachments) {
        if (seenIds.has(att.id)) continue;
        seenIds.add(att.id);
        if (isImageAttachment(att)) {
          otherAttachmentImages.push(
            makeLazyImg(att.id, '其他附件图片 / Attachments', '__attachments', att)
          );
        } else {
          nonImageAttachments.push({
            id: att.id,
            filename: att.filename,
            filesize: att.filesize,
            filesizeLabel: formatFileSize(att.filesize),
            contentUrl: att.content_url,
          });
        }
      }

      resultMap.set(issue.id, {
        customImagesByKey,
        otherAttachmentImages,
        nonImageAttachments,
      });
    }

    return resultMap;
  }

  public async getAttachmentVariant(
    attachmentId: number,
    variant: 'thumb' | 'medium' = 'medium'
  ): Promise<{ buffer: Buffer; filename: string; contentType: string; isPlaceholder: boolean }> {
    try {
      const loaded = await this.getOrBuildAttachmentVariants(attachmentId, undefined, {
        loadThumbBuffer: variant === 'thumb',
        loadMediumBuffer: variant === 'medium',
      });
      const chosen = variant === 'thumb' ? loaded.thumb : loaded.medium;
      if (chosen.buffer.length === 0) {
        const placeholder = await buildPlaceholderImage(attachmentId, 'Not an image');
        return {
          buffer: placeholder.buffer,
          filename: `${attachmentId}.jpg`,
          contentType: 'image/jpeg',
          isPlaceholder: true,
        };
      }
      return {
        buffer: chosen.buffer,
        filename: loaded.meta.filename || `${attachmentId}.jpg`,
        contentType: 'image/jpeg',
        isPlaceholder: false,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const placeholder = await buildPlaceholderImage(attachmentId, message);
      return {
        buffer: placeholder.buffer,
        filename: `${attachmentId}.jpg`,
        contentType: 'image/jpeg',
        isPlaceholder: true,
      };
    }
  }

  private extractAttachmentRefs(issue: RedmineIssue, customFieldDefs: RedmineCustomFieldDef[]) {
    const seenIds = new Set<number>();
    const customRefs: Array<{ attId: number; fieldLabel: string; slotKey: string }> = [];

    for (const cf of issue.custom_fields ?? []) {
      if (!this.isAttachmentCustomField(cf.id, cf.name, customFieldDefs)) continue;
      const def = customFieldDefs.find((d) => d.id === cf.id);
      const fieldLabel = def?.name || cf.name;
      const slotKey = `cf_${cf.id}`;
      const rawValues = Array.isArray(cf.value) ? cf.value : [cf.value];
      for (const val of rawValues) {
        const trimmed = typeof val === 'string' ? val.trim() : '';
        if (!trimmed || !/^\d+$/.test(trimmed)) continue;
        const attId = Number(trimmed);
        if (seenIds.has(attId)) continue;
        seenIds.add(attId);
        customRefs.push({ attId, fieldLabel, slotKey });
      }
    }

    return {
      customRefs,
      regularAttachments: issue.attachments ?? [],
      seenIds,
    };
  }

  private async collectIssueMedia(
    issue: RedmineIssue,
    customFieldDefs: RedmineCustomFieldDef[],
    loader: (
      attId: number,
      fieldLabel: string,
      slotKey: string,
      knownMeta?: RedmineAttachment
    ) => Promise<{ image?: ProcessedImage; nonImage?: NonImageAttachment }>
  ): Promise<IssueMediaResult> {
    const customImagesByKey: Record<string, ProcessedImage[]> = {};
    const otherAttachmentImages: ProcessedImage[] = [];
    const nonImageAttachments: NonImageAttachment[] = [];

    const attachmentMetaById = new Map<number, RedmineAttachment>();
    for (const att of issue.attachments ?? []) {
      attachmentMetaById.set(att.id, att);
    }

    const { customRefs, regularAttachments, seenIds } = this.extractAttachmentRefs(issue, customFieldDefs);

    for (const ref of customRefs) {
      const knownMeta = attachmentMetaById.get(ref.attId);
      const resolved = await loader(ref.attId, ref.fieldLabel, ref.slotKey, knownMeta);
      if (resolved.image) {
        if (!customImagesByKey[ref.slotKey]) customImagesByKey[ref.slotKey] = [];
        customImagesByKey[ref.slotKey].push(resolved.image);
      } else if (resolved.nonImage) {
        nonImageAttachments.push(resolved.nonImage);
      }
    }

    for (const att of regularAttachments) {
      if (seenIds.has(att.id)) continue;
      seenIds.add(att.id);
      if (isImageAttachment(att)) {
        const resolved = await loader(att.id, '其他附件图片 / Attachments', '__attachments', att);
        if (resolved.image) {
          otherAttachmentImages.push(resolved.image);
        }
      } else {
        nonImageAttachments.push({
          id: att.id,
          filename: att.filename,
          filesize: att.filesize,
          filesizeLabel: formatFileSize(att.filesize),
          contentUrl: att.content_url,
        });
      }
    }

    return {
      customImagesByKey,
      otherAttachmentImages,
      nonImageAttachments,
    };
  }

  private async safeLoadProcessedImage(
    attachmentId: number,
    fieldLabel: string,
    slotKey: string,
    knownMeta?: RedmineAttachment,
    loadOptions?: MediaLoadOptions
  ): Promise<{ image?: ProcessedImage; nonImage?: NonImageAttachment }> {
    try {
      const loaded = await this.getOrBuildAttachmentVariants(attachmentId, knownMeta, loadOptions);
      if (!isImageAttachment(loaded.meta)) {
        return {
          nonImage: {
            id: loaded.meta.id,
            filename: loaded.meta.filename,
            filesize: loaded.meta.filesize,
            filesizeLabel: formatFileSize(loaded.meta.filesize),
            contentUrl: loaded.meta.content_url,
          },
        };
      }
      return {
        image: {
          attachmentId,
          filename: loaded.meta.filename,
          fieldLabel,
          slotKey,
          thumb: loaded.thumb,
          medium: loaded.medium,
          contentUrl: loaded.meta.content_url,
        },
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const placeholder = await buildPlaceholderImage(attachmentId, message);
      return {
        image: {
          attachmentId,
          filename: knownMeta?.filename ?? `attachment-${attachmentId}`,
          fieldLabel,
          slotKey,
          thumb: placeholder,
          medium: placeholder,
          contentUrl: knownMeta?.content_url,
          error: message,
        },
      };
    }
  }

  private async getOrBuildAttachmentVariants(
    attachmentId: number,
    knownMeta?: RedmineAttachment,
    loadOptions?: MediaLoadOptions
  ): Promise<{
    meta: RedmineAttachment;
    thumb: ProcessedImageVariant;
    medium: ProcessedImageVariant;
  }> {
    const diskEntry = await this.ensureDiskCachedVariants(attachmentId, knownMeta);
    if (!diskEntry.isImage) {
      const emptyVariant: ProcessedImageVariant = {
        buffer: Buffer.alloc(0),
        width: 0,
        height: 0,
        dataUri: '',
      };
      return { meta: diskEntry.meta, thumb: emptyVariant, medium: emptyVariant };
    }

    const wantThumb = loadOptions?.loadThumbBuffer !== false;
    const wantMedium = loadOptions?.loadMediumBuffer !== false;

    const [thumbBuf, mediumBuf] = await Promise.all([
      wantThumb
        ? diskEntry.freshThumbBuf ?? (await readFileIfExists(diskEntry.thumbPath)) ?? Buffer.alloc(0)
        : Promise.resolve(Buffer.alloc(0)),
      wantMedium
        ? diskEntry.freshMediumBuf ?? (await readFileIfExists(diskEntry.mediumV2Path)) ?? Buffer.alloc(0)
        : Promise.resolve(Buffer.alloc(0)),
    ]);

    return {
      meta: diskEntry.meta,
      thumb: {
        buffer: thumbBuf,
        width: diskEntry.thumbMeta.width,
        height: diskEntry.thumbMeta.height,
        dataUri: '',
      },
      medium: {
        buffer: mediumBuf,
        width: diskEntry.mediumMeta.width,
        height: diskEntry.mediumMeta.height,
        dataUri: diskEntry.mediumFileUri,
      },
    };
  }

  private ensureDiskCachedVariants(
    attachmentId: number,
    knownMeta?: RedmineAttachment
  ): Promise<DiskCachedAttachment> {
    const existing = this.inFlight.get(attachmentId);
    if (existing) return existing;

    const promise = this.loadOrCreateDiskCache(attachmentId, knownMeta).finally(() => {
      this.inFlight.delete(attachmentId);
    });
    this.inFlight.set(attachmentId, promise);
    return promise;
  }

  private async loadOrCreateDiskCache(
    attachmentId: number,
    knownMeta?: RedmineAttachment
  ): Promise<DiskCachedAttachment> {
    const attDir = path.join(this.cacheDir, this.instanceKey, 'attachments', String(attachmentId));
    const metaPath = path.join(attDir, 'meta.json');
    const thumbPath = path.join(attDir, 'thumb.jpg');
    const thumbMetaPath = path.join(attDir, 'thumb.meta.json');
    const legacyMediumPath = path.join(attDir, 'medium.jpg');
    const mediumV2Path = path.join(attDir, 'medium_800.jpg');
    const mediumV2MetaPath = path.join(attDir, 'medium_800.meta.json');
    const mediumFileUri = pathToFileURL(mediumV2Path).href;

    const cachedMeta = await readJsonIfExists<RedmineAttachment>(metaPath);
    const meta = cachedMeta ?? knownMeta ?? (await this.client.getAttachmentMeta(attachmentId));

    if (!isImageAttachment(meta)) {
      await fs.mkdir(attDir, { recursive: true });
      await fs.writeFile(metaPath, JSON.stringify(meta, null, 2), 'utf8');
      return {
        meta,
        isImage: false,
        thumbPath,
        thumbMeta: { width: 0, height: 0 },
        mediumV2Path,
        mediumMeta: { width: 0, height: 0 },
        mediumFileUri: '',
      };
    }

    const [thumbExists, thumbMeta, mediumExists, mediumMeta] = await Promise.all([
      fileExists(thumbPath),
      readJsonIfExists<CachedVariantMeta>(thumbMetaPath),
      fileExists(mediumV2Path),
      readJsonIfExists<CachedVariantMeta>(mediumV2MetaPath),
    ]);

    if (thumbExists && thumbMeta && mediumExists && mediumMeta) {
      touchCacheEntry(metaPath);
      return {
        meta,
        isImage: true,
        thumbPath,
        thumbMeta,
        mediumV2Path,
        mediumMeta,
        mediumFileUri,
      };
    }

    const rawPath = path.join(attDir, 'raw.bin');
    let sourceBuf = await readFileIfExists(rawPath);
    if (!sourceBuf) {
      sourceBuf = await readFileIfExists(legacyMediumPath);
    }
    if (!sourceBuf) {
      const downloadUrl = meta.content_url || `/attachments/download/${attachmentId}/${encodeURIComponent(meta.filename)}`;
      sourceBuf = await this.client.downloadBinary(downloadUrl);
      await fs.mkdir(attDir, { recursive: true });
      await fs.writeFile(rawPath, sourceBuf);
    } else {
      await fs.mkdir(attDir, { recursive: true });
    }

    await fs.writeFile(metaPath, JSON.stringify(meta, null, 2), 'utf8');

    const [thumb, medium] = await Promise.all([
      resizeToJpeg(sourceBuf, 360, 270, 75, false),
      resizeToJpeg(sourceBuf, 800, 600, 75, false),
    ]);

    await Promise.all([
      fs.writeFile(thumbPath, thumb.buffer),
      fs.writeFile(thumbMetaPath, JSON.stringify({ width: thumb.width, height: thumb.height })),
      fs.writeFile(mediumV2Path, medium.buffer),
      fs.writeFile(mediumV2MetaPath, JSON.stringify({ width: medium.width, height: medium.height })),
    ]);

    return {
      meta,
      isImage: true,
      thumbPath,
      thumbMeta: { width: thumb.width, height: thumb.height },
      mediumV2Path,
      mediumMeta: { width: medium.width, height: medium.height },
      mediumFileUri,
      freshThumbBuf: thumb.buffer,
      freshMediumBuf: medium.buffer,
    };
  }
}

export async function resizeToJpeg(
  inputBuffer: Buffer,
  maxWidth: number,
  maxHeight: number,
  quality: number,
  includeDataUri = true
): Promise<ProcessedImageVariant> {
  const { data, info } = await sharp(inputBuffer)
    .rotate()
    .resize({
      width: maxWidth,
      height: maxHeight,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality, mozjpeg: true })
    .toBuffer({ resolveWithObject: true });

  return {
    buffer: data,
    width: info.width,
    height: info.height,
    dataUri: includeDataUri ? `data:image/jpeg;base64,${data.toString('base64')}` : '',
  };
}

async function buildPlaceholderImage(attachmentId: number, errMessage: string): Promise<ProcessedImageVariant> {
  const safeMsg = errMessage.replace(/[<>&"']/g, '').slice(0, 48);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="220">
    <rect width="100%" height="100%" fill="#f8fafc" stroke="#cbd5e1" stroke-width="2"/>
    <text x="50%" y="44%" dominant-baseline="middle" text-anchor="middle" font-family="sans-serif" font-size="14" fill="#64748b">Image #${attachmentId} Unavailable</text>
    <text x="50%" y="58%" dominant-baseline="middle" text-anchor="middle" font-family="sans-serif" font-size="11" fill="#94a3b8">${safeMsg}</text>
  </svg>`;
  return resizeToJpeg(Buffer.from(svg), 360, 220, 80);
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function readFileIfExists(filePath: string): Promise<Buffer | null> {
  try {
    return await fs.readFile(filePath);
  } catch {
    return null;
  }
}

async function readJsonIfExists<T>(filePath: string): Promise<T | null> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

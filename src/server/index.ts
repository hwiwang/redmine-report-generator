import { existsSync } from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import dotenv from 'dotenv';
import express, { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { parseCorsAllowedOrigins } from '../config/security.js';
import { getCacheDir, getOutputDir, hasAsset, isSeaRuntime, readAssetBuffer, readAssetText } from '../config/runtime-paths.js';
import { HttpError } from '../redmine/auth.js';
import { closeSharedPdfBrowser } from '../generators/pdf-browser.js';
import { createApiRouter } from './routes.js';

dotenv.config();

const PORT = Number(process.env.PORT || 3100);
const REDMINE_URL = process.env.REDMINE_URL || '';
const REDMINE_API_KEY = process.env.REDMINE_API_KEY || '';
const COMPANY_NAME = process.env.COMPANY_NAME || 'Engineering Co.';
const PROJECT_TITLE = process.env.PROJECT_TITLE || 'Redmine Engineering Report';

const STATIC_MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  const rawTrustProxy = process.env.TRUST_PROXY_HOPS;
  const parsedHops =
    rawTrustProxy !== undefined && rawTrustProxy.trim() !== '' && Number.isFinite(Number(rawTrustProxy))
      ? Math.floor(Number(rawTrustProxy))
      : 1;
  app.set('trust proxy', parsedHops <= 0 ? false : parsedHops);

  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  const allowedOrigins = parseCorsAllowedOrigins();
  if (allowedOrigins.length > 0) {
    app.use(
      cors({
        origin: allowedOrigins,
        credentials: true,
      })
    );
  }
  app.use(express.json({ limit: '4mb' }));

  const noCacheExtensions = /\.(html|js|css|webmanifest)$/i;
  const publicDir = path.resolve(process.cwd(), 'public');
  if (!isSeaRuntime() && existsSync(publicDir)) {
    app.use(
      express.static(publicDir, {
        setHeaders: (res, filePath) => {
          if (noCacheExtensions.test(filePath)) {
            res.setHeader('Cache-Control', 'no-cache, must-revalidate');
          }
        },
      })
    );
  } else {
    app.get(/^(?!\/api(?:\/|$)).*/, async (req, res, next) => {
      try {
        const rawPath = req.path === '/' ? 'index.html' : req.path.replace(/^\/+/, '');
        const normalized = path.posix.normalize(rawPath);
        if (!normalized || normalized.startsWith('..') || normalized.includes('/..')) {
          next();
          return;
        }
        const assetKey = `public/${normalized}`;
        if (!hasAsset(assetKey)) {
          next();
          return;
        }
        const ext = path.extname(normalized).toLowerCase();
        const mime = STATIC_MIME[ext] || 'application/octet-stream';
        if (noCacheExtensions.test(normalized)) {
          res.setHeader('Cache-Control', 'no-cache, must-revalidate');
        }
        if (ext === '.png') {
          const buf = await readAssetBuffer(assetKey);
          res.type(mime).send(buf);
        } else {
          const content = await readAssetText(assetKey);
          res.type(mime).send(content);
        }
      } catch (err) {
        next(err);
      }
    });
  }

  app.use(
    '/api',
    createApiRouter({
      defaultRedmineUrl: REDMINE_URL,
      defaultApiKey: REDMINE_API_KEY,
      cacheDir: getCacheDir(),
      outputDir: getOutputDir(),
      companyName: COMPANY_NAME,
      projectTitle: PROJECT_TITLE,
    })
  );

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    if (err instanceof ZodError || (err instanceof Error && err.name === 'ZodError')) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid request payload' });
      return;
    }
    const message = err instanceof Error ? err.message : String(err);
    const status = message.includes('ZodError') ? 400 : 500;
    if (status === 500) {
      console.error('[server] Unhandled error:', err);
      const isProd = process.env.NODE_ENV === 'production';
      res.status(500).json({ error: isProd ? '服务器内部错误，请稍后重试。' : message });
      return;
    }
    res.status(status).json({ error: message });
  });

  return app;
}

if (process.argv[1] && path.resolve(process.argv[1]).endsWith('index.ts')) {
  const app = createApp();
  const server = app.listen(PORT, () => {
    console.log(`Redmine Report Generator Web UI: http://localhost:${PORT}`);
  });

  const gracefulShutdown = (signal: string) => {
    console.log(`[server] Received ${signal}, shutting down...`);
    server.close(() => {
      void closeSharedPdfBrowser().finally(() => process.exit(0));
    });
  };
  process.once('SIGINT', () => gracefulShutdown('SIGINT'));
  process.once('SIGTERM', () => gracefulShutdown('SIGTERM'));
}

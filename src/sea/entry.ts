import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { extractSeaNativeAssets, getUserDataDir } from '../config/runtime-paths.js';

function openBrowser(url: string): void {
  try {
    if (process.platform === 'win32') {
      const child = spawn('cmd.exe', ['/c', 'start', '', url], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
      child.unref();
    } else if (process.platform === 'darwin') {
      const child = spawn('open', [url], { detached: true, stdio: 'ignore' });
      child.unref();
    } else {
      const child = spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
      child.unref();
    }
  } catch {
    // Non-fatal if OS browser launch fails
  }
}

function listenWithFallback(
  app: ReturnType<typeof import('../server/index.js').createApp>,
  preferredPort: number
): Promise<http.Server> {
  return new Promise((resolve, reject) => {
    const server = app.listen(preferredPort, '127.0.0.1', () => resolve(server));
    server.once('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE' && preferredPort !== 0) {
        const fallback = app.listen(0, '127.0.0.1', () => resolve(fallback));
        fallback.once('error', reject);
      } else {
        reject(err);
      }
    });
  });
}

async function main(): Promise<void> {
  process.title = 'Redmine 工程报告工作台 (Redmine Report Studio)';

  const dataDir = getUserDataDir();
  await fs.mkdir(dataDir, { recursive: true });
  await extractSeaNativeAssets();

  const { createApp } = await import('../server/index.js');
  const app = createApp();

  const preferredPort = Number(process.env.PORT || 3100);
  const server = await listenWithFallback(app, preferredPort);
  const addr = server.address() as AddressInfo;
  const url = `http://127.0.0.1:${addr.port}`;

  console.log('==============================================================');
  console.log('  Redmine 工程报告平台 (单文件独立版) 已启动');
  console.log(`  工作台地址: ${url}`);
  console.log(`  本地数据目录: ${dataDir}`);
  console.log('  提示: 请保持本窗口开启；关闭此窗口将停止服务。');
  console.log('==============================================================');

  const noOpen = process.argv.includes('--no-open') || process.env.NO_OPEN === '1';
  if (!noOpen) {
    openBrowser(url);
  }

  const { closeSharedPdfBrowser } = await import('../generators/pdf-browser.js');
  const gracefulShutdown = (signal: string) => {
    console.log(`\n[sea] 收到退出信号 (${signal})，正在释放资源...`);
    server.close(() => {
      void closeSharedPdfBrowser().finally(() => process.exit(0));
    });
    const forceTimer = setTimeout(() => {
      void closeSharedPdfBrowser().finally(() => process.exit(0));
    }, 5000);
    forceTimer.unref?.();
  };
  process.once('SIGINT', () => gracefulShutdown('SIGINT'));
  process.once('SIGTERM', () => gracefulShutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('启动失败:', err);
  if (process.stdin.isTTY) {
    console.log('\n按回车键退出...');
    process.stdin.resume();
    process.stdin.once('data', () => process.exit(1));
  } else {
    process.exit(1);
  }
});


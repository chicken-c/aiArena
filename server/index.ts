import { createServer as createHttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { apiRouter } from './routes';

const DEFAULT_PORT = 5173;
const HOST = 'localhost';

// 端口：process.env.PORT，未设置或无效时回落到 5173。
function resolvePort(raw: string | undefined): number {
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 && parsed < 65536 ? parsed : DEFAULT_PORT;
}

// 以本文件的位置推算项目根目录，不依赖启动时的工作目录。
const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const port = resolvePort(process.env.PORT);

const app = express();
const httpServer = createHttpServer(app);

// JSON 接口必须排在 Vite 之前，否则 /api/* 的请求会被前端的页面回退接走。
app.use('/api', apiRouter);

// Vite 以中间件方式运行：React 页面和接口由同一个进程、同一个端口提供。
// 热更新通过 server.hmr.server 复用同一个 http 服务，不会再开第二个端口。
const vite = await createViteServer({
  root: projectRoot,
  appType: 'spa',
  server: {
    middlewareMode: true,
    hmr: { server: httpServer },
  },
});

app.use(vite.middlewares);

httpServer.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`端口 ${port} 已被占用，请换一个端口启动，例如：PORT=${port + 1} npm run dev`);
  } else {
    console.error('服务端启动失败：', error);
  }
  process.exit(1);
});

httpServer.listen(port, HOST, () => {
  const actualPort = (httpServer.address() as AddressInfo).port;
  console.log(`AI 竞技场已启动：http://${HOST}:${actualPort}`);
});

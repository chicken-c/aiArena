import { Router } from 'express';

// 所有 JSON 接口都挂在这个路由上。
// 单独导出是为了让测试可以直接把它挂到一个临时的 Express 实例上，不必启动 Vite。
export const apiRouter = Router();

apiRouter.get('/health', (_request, response) => {
  response.json({ ok: true });
});

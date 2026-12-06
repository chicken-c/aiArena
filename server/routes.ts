import express, { Router, type NextFunction, type Request, type Response } from 'express';
import { createMatchStore, StoreError, type CreateMatchInput, type MatchStoreOptions } from './store';

function handleRoute(fn: (req: Request, res: Response) => void) {
  return (req: Request, res: Response, next: NextFunction): void => {
    try {
      fn(req, res);
    } catch (error) {
      if (error instanceof StoreError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      next(error);
    }
  };
}

// 单独导出工厂函数，方便测试使用独立的临时 matches 目录。
export function createApiRouter(options?: MatchStoreOptions): Router {
  const router = Router();
  const store = createMatchStore(options);

  router.use(express.json({ limit: '1mb' }));

  router.get('/health', (_request, response) => {
    response.json({ ok: true });
  });

  router.post(
    '/matches',
    handleRoute((request, response) => {
      const body = (request.body ?? {}) as CreateMatchInput;
      const result = store.createMatch(body);
      response.status(result.cached ? 200 : 201).json(result);
    }),
  );

  router.get(
    '/matches/:id',
    handleRoute((request, response) => {
      const id = String(request.params.id);
      response.json(store.getPublicMatch(id));
    }),
  );

  router.get(
    '/matches/:id/timeline',
    handleRoute((request, response) => {
      const id = String(request.params.id);
      response.json(store.getMatchTimeline(id));
    }),
  );

  router.post(
    '/matches/:id/finish',
    handleRoute((request, response) => {
      const id = String(request.params.id);
      response.json(store.finishMatch(id));
    }),
  );

  router.get(
    '/matches/:id/review',
    handleRoute((request, response) => {
      const id = String(request.params.id);
      response.json(store.getMatchReview(id));
    }),
  );

  // JSON 解析错误（如请求体格式损坏）返回 400。
  router.use((error: unknown, _request: Request, response: Response, next: NextFunction) => {
    if (error instanceof SyntaxError && 'status' in error) {
      response.status(400).json({ error: '请求体不是合法的 JSON' });
      return;
    }
    next(error);
  });

  // 兜底必须放在所有接口之后：否则未知的 /api/* 会被 Vite 的页面回退接走，返回 200 和一段 HTML。
  router.use((_request, response) => {
    response.status(404).json({ error: '接口不存在' });
  });

  return router;
}

// 所有 JSON 接口都挂在这个路由上。
// 单独导出是为了让测试可以直接把它挂到一个临时的 Express 实例上，不必启动 Vite。
export const apiRouter = createApiRouter();

import { useEffect, useState } from 'react';

type BackendStatus = 'connecting' | 'connected' | 'disconnected';

const STATUS_TEXT: Record<BackendStatus, string> = {
  connecting: '服务端：连接中…',
  connected: '服务端：已连接',
  disconnected: '服务端：未连接',
};

// /api/health 的返回值很小，这里直接做结构检查，不引入额外的校验依赖。
function isHealthy(payload: unknown): boolean {
  return typeof payload === 'object' && payload !== null && (payload as { ok?: unknown }).ok === true;
}

export default function App() {
  const [status, setStatus] = useState<BackendStatus>('connecting');

  useEffect(() => {
    const controller = new AbortController();

    fetch('/api/health', { signal: controller.signal })
      .then(async (response): Promise<BackendStatus> => {
        if (!response.ok) {
          return 'disconnected';
        }
        return isHealthy(await response.json()) ? 'connected' : 'disconnected';
      })
      .then(setStatus)
      .catch(() => {
        // 组件卸载或严格模式重跑时会中止请求，中止不算"未连接"
        if (!controller.signal.aborted) {
          setStatus('disconnected');
        }
      });

    return () => controller.abort();
  }, []);

  return (
    <main className="frame">
      <h1>AI 竞技场</h1>
      <p className="status" data-status={status} aria-live="polite">
        <span className="status-dot" aria-hidden="true" />
        {STATUS_TEXT[status]}
      </p>
    </main>
  );
}

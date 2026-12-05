import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Vite 与 Vitest 共用这一份配置（见 spec.md 第 3 节）。
// 服务端通过 server/index.ts 以中间件方式调用 Vite，不单独启动 Vite 的开发服务器。
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});

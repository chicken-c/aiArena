import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Vite 与 Vitest 共用这一份配置（见 spec.md 第 3 节）。
// 服务端通过 server/index.ts 以中间件方式调用 Vite，不单独启动 Vite 的开发服务器。
export default defineConfig({
  plugins: [react()],
  server: {
    // Vite 会把项目根目录下的文件当作静态资源提供。商品真实价值（data/）和比赛记录（matches/）
    // 只能由服务端读取，不能被浏览器直接下载。
    fs: {
      deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', 'data/**', 'matches/**'],
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});

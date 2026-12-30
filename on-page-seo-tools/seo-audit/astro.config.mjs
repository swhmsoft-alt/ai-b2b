// Self-contained internal On Page SEO audit tool.
// output: 'server' is REQUIRED here (POST → same-page SSR report).
// This config is intentionally independent from the host repository (AstroFlow stays `output: 'static'`).
import { defineConfig } from 'astro/config';
import node from '@astrojs/node';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  output: 'server',
  adapter: node({ mode: 'standalone' }),
  trailingSlash: 'always',
  // 4322 to avoid clashing with the host repo's dev server (4321)
  server: { port: 4322 },
  // 说明：本工具**无 cookie / 无 session / 无登录 / 无持久化**（SPEC §0.2），
  // 访问控制由公司网关负责 → 表单 POST 的 CSRF 面为零。
  // 同时 @astrojs/node standalone 模式用 security.allowedDomains 拼 URL，端口在构建期未知，
  // 保留默认 checkOrigin 会导致浏览器正常 POST 被 403 拦截，故显式关闭。
  security: { checkOrigin: false },
  vite: { plugins: [tailwindcss()] },
});

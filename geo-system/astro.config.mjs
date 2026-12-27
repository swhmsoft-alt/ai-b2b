import { defineConfig } from 'astro/config';
import preact from '@astrojs/preact';

// 阶段 1：纯静态看板（无 adapter），dist 可直接部署 Cloudflare Pages。
export default defineConfig({
  site: 'https://geo-system.example.com',
  output: 'static',
  integrations: [preact()],
});

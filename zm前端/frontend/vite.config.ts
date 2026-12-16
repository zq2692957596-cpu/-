import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'

// 独立前端使用自有端口 5180，避免与队长原前端(5173)冲突；API 仍指向队长后端 5174。
// 通过 VITE_API_BASE 覆盖后端地址；可选 VITE_DEV_PROXY=1 开启开发代理以规避跨域。
const apiTarget = process.env.VITE_API_TARGET || 'http://localhost:5174'
const useProxy = process.env.VITE_DEV_PROXY === '1'

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@': path.resolve(__dirname, 'src') },
  },
  server: {
    host: '0.0.0.0',
    port: 5180,
    proxy: useProxy ? { '/api': { target: apiTarget, changeOrigin: true } } : undefined,
  },
  preview: { host: '0.0.0.0', port: 5180 },
})

import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { runAI } from './server/ai.js'

export default defineConfig(({ mode }) => {
  const { HF_TOKEN } = loadEnv(mode, '.', 'HF_TOKEN')
  function configure(server) {
    server.middlewares.use((req, res, next) => {
      const path = req.url.split('?')[0]
      if (path !== '/api/predict' && path !== '/api/treatment') return next()
      runAI(req, res, path.slice(5), HF_TOKEN).catch(next)
    })
  }
  return {
    plugins: [react(), { name: 'atlas-api', configureServer: configure, configurePreviewServer: configure }],
    server: { port: 5174, strictPort: true }
  }
})

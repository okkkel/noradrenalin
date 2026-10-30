import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig, loadEnv } from 'vite'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // `loadEnv` is required here: Vite deliberately does not inject .env files
  // into process.env while the config itself is being evaluated. Loading all
  // vars (prefix '') lets `VITE_BACKEND_URL` come from frontend/.env, while an
  // exported shell variable still wins for ad-hoc runs.
  const env = loadEnv(mode, process.cwd(), '')
  const backendUrl = env.VITE_BACKEND_URL || process.env.VITE_BACKEND_URL || 'http://localhost:8000'

  return {
    plugins: [react(), tailwindcss()],
    server: {
      proxy: {
        '/api': backendUrl,
        '/health': backendUrl,
      },
    },
  }
})

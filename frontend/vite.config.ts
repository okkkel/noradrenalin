import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig(() => {
  const backendUrl = process.env.VITE_BACKEND_URL ?? 'http://localhost:8000'

  return {
    plugins: [react()],
    server: {
      proxy: {
        '/api': backendUrl,
        '/health': backendUrl,
      },
    },
  }
})

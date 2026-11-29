import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  base: './',
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return
          if (id.includes('hls.js')) return 'hls-player'
          if (id.includes('dashjs')) return 'dash-player'
          if (id.includes('mpegts.js')) return 'mpegts-player'
          if (id.includes('shaka-player')) return 'shaka-player'
          if (id.includes('react-dom') || id.includes('/react/') || id.includes('/scheduler/')) return 'react-vendor'
          if (id.includes('fast-xml-parser')) return 'xmltv'
        },
      },
    },
  },
})

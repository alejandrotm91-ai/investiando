import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import {defineConfig} from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    // No volver a "assets": hubo respuestas HTML con caché de un año en esa carpeta
    assetsDir: 'static',
    rollupOptions: {
      output: {
        // Librerías grandes aparte: cambian poco y el navegador las conserva entre versiones
        manualChunks(id) {
          if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'react';
          if (/node_modules\/(recharts|d3-|victory-vendor|@reduxjs|react-redux|redux|immer|reselect|decimal|es-toolkit)/.test(id)) return 'charts';
          if (/node_modules\/(lucide-react|motion|framer-motion)/.test(id)) return 'ui';
        },
      },
    },
  },
});

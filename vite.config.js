import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

function vercelDevHtmlFix() {
  return {
    name: 'vercel-dev-html-fix',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url && (req.url === '/index.html' || req.url.startsWith('/index.html'))) {
          req.headers.accept = 'text/html,' + (req.headers.accept || '');
        }
        next();
      });
    }
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    tailwindcss(),
    react(),
    vercelDevHtmlFix()
  ],
  server: {
    // Proxy /api/* to Vercel Dev (port 3000) so serverless functions are
    // reachable from the Vite dev server (port 5173) during local development.
    // In production Vercel handles /api/* natively — this proxy is only active
    // during `npm run dev` and has no effect on the production build.
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
        // No rewrite — keep the /api prefix so Vercel Dev serves the right handler
      }
    }
  }
})

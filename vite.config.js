import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import fs from 'node:fs';
import path from 'node:path';

function localBudgetStoragePlugin() {
  const dataDir = path.resolve(process.cwd(), 'data');
  const dataFilePath = path.resolve(dataDir, 'budget-data.json');

  const setupMiddleware = (server) => {
    server.middlewares.use((req, res, next) => {
      const url = req.url ? req.url.split('?')[0] : '';
      if (url === '/api/budget') {
        if (req.method === 'GET') {
          if (fs.existsSync(dataFilePath)) {
            try {
              const raw = fs.readFileSync(dataFilePath, 'utf-8');
              res.setHeader('Content-Type', 'application/json');
              res.statusCode = 200;
              res.end(raw);
              return;
            } catch (err) {
              res.statusCode = 500;
              res.end(JSON.stringify({ error: err.message }));
              return;
            }
          } else {
            res.setHeader('Content-Type', 'application/json');
            res.statusCode = 200;
            res.end(JSON.stringify({ exists: false, data: null }));
            return;
          }
        }

        if (req.method === 'POST') {
          let body = '';
          req.on('data', (chunk) => {
            body += chunk;
          });
          req.on('end', () => {
            try {
              const parsed = JSON.parse(body);
              if (!fs.existsSync(dataDir)) {
                fs.mkdirSync(dataDir, { recursive: true });
              }
              fs.writeFileSync(
                dataFilePath,
                JSON.stringify(parsed, null, 2),
                'utf-8'
              );
              res.setHeader('Content-Type', 'application/json');
              res.statusCode = 200;
              res.end(JSON.stringify({ success: true }));
            } catch (err) {
              res.statusCode = 400;
              res.end(JSON.stringify({ error: err.message }));
            }
          });
          return;
        }
      }
      next();
    });
  };

  return {
    name: 'local-budget-storage-plugin',
    configureServer(server) {
      setupMiddleware(server);
    },
    configurePreviewServer(server) {
      setupMiddleware(server);
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), localBudgetStoragePlugin()],
  server: {
    watch: {
      ignored: ['**/data/**', '**/.data/**', '**/budget-data*.json'],
    },
  },
});

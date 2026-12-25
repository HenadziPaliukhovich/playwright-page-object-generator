import { existsSync } from 'node:fs';
import { app } from './app.js';

const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT ?? 3001);

const server = app.listen(PORT, HOST, () => {
  console.log(`Backend server running on http://${HOST}:${PORT}`);
  if (process.env.npm_lifecycle_event === 'start' && existsSync('dist/frontend/index.html')) {
    console.log(`\nOpen http://localhost:${PORT} in your browser. Press Ctrl+C to stop.`);
  }
});

server.on('error', (error: NodeJS.ErrnoException) => {
  console.error(
    error.code === 'EADDRINUSE'
      ? `Port ${PORT} is already in use. Stop the other program or choose another port, e.g. PORT=3002 npm start`
      : error.message
  );
  process.exit(1);
});

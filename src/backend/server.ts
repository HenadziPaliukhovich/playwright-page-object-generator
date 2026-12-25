import { app } from './app.js';

const HOST = '127.0.0.1';
const PORT = 3001;

app.listen(PORT, HOST, () => {
  console.log(`Backend server running on http://${HOST}:${PORT}`);
});

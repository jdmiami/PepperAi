import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createControlPlaneApp } from './server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 4321);
const dataDir = process.env.PEPPER_DATA_DIR || path.resolve(__dirname, '../data');
const persistPath = path.join(dataDir, 'state.json');
const staticUiDir = path.resolve(__dirname, '../../console-ui/dist');
const osAssetsDir = process.env.PEPPER_OS_ASSETS_DIR || path.resolve(__dirname, '../../../os/netboot/out');

const { app } = createControlPlaneApp({
  persistPath,
  publicUrl: process.env.PEPPER_PUBLIC_URL || `http://localhost:${port}`,
  staticUiDir,
  osAssetsDir
});

app.listen(port, '0.0.0.0', () => {
  console.log(`[PepperAi Control Plane] Online at http://localhost:${port}`);
  console.log(`[PepperAi Control Plane] Netboot Manifest -> http://localhost:${port}/api/v1/boot/manifest`);
  console.log(`[PepperAi Control Plane] OS Assets Dir    -> ${osAssetsDir}`);
});

// Loads .env for CLI scripts (Next.js loads it itself for the app). Existing env vars win.
import { existsSync } from 'node:fs';

if (existsSync('.env')) process.loadEnvFile('.env');

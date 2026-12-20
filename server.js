#!/usr/bin/env node
// 터미널에서 실행: npm start  (가짜 AI: npm run mock)
import { exec } from 'node:child_process';
import { startServer } from './src/server.js';

const args = process.argv.slice(2);
const mock = process.env.VERITY_MOCK === '1' || args.includes('--mock');
const { url } = await startServer({ mock, port: process.env.PORT ? Number(process.env.PORT) : undefined });
if (!args.includes('--no-open') && process.platform === 'darwin') exec(`open ${url}`);

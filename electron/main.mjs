// 맥 앱(Electron) 진입점: 로컬 서버를 띄우고 창에 띄운다.
import { app, BrowserWindow, shell, Menu } from 'electron';
import { startServer } from '../src/server.js';

const mock = process.argv.includes('--mock') || process.env.VERITY_MOCK === '1';
let win = null;
let server = null;

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

function createWindow() {
  win = new BrowserWindow({
    width: 920,
    height: 780,
    minWidth: 520,
    minHeight: 480,
    title: '진리가 뭘까',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.loadURL(server.url);
  // 창 안에서는 우리 서버만 열고, 다른 링크는 기본 브라우저로.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(server.url)) e.preventDefault();
  });
  win.on('closed', () => { win = null; });
  if (process.env.VERITY_SMOKE) smoke(process.env.VERITY_SMOKE);
}

// 개발용 확인: 질문 하나 보내고 화면을 PNG로 저장한 뒤 종료.
async function smoke(outFile) {
  const { writeFileSync } = await import('node:fs');
  win.webContents.once('did-finish-load', async () => {
    await fetch(server.url + '/api/say', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: '진리가 뭘까?' }) });
    await new Promise(r => setTimeout(r, 6000));
    if (process.env.VERITY_SMOKE_SETUP) await win.webContents.executeJavaScript("document.querySelector('#setup').showModal()");
    await new Promise(r => setTimeout(r, 300));
    writeFileSync(outFile, (await win.webContents.capturePage()).toPNG());
    app.quit();
  });
}

app.whenReady().then(async () => {
  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { role: 'appMenu' }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' },
    ]));
  }
  // 아이콘으로 열면 LANG이 없어 언어가 영어로 잡힌다. 컴퓨터의 언어 설정을 대신 알려 준다.
  process.env.VERITY_LANG ||= app.getPreferredSystemLanguages()[0] || '';
  server = await startServer({ port: 0, mock, log: () => {} });
  createWindow();
  app.on('activate', () => { if (!win) createWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('before-quit', () => server?.close());

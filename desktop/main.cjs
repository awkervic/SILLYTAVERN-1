const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage, nativeImage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { randomUUID } = require('node:crypto');
const { normalize, book, readPng, writePng, namespace } = require('./card.cjs');
const model = require('./model.cjs');

app.setName('酒馆管理');
app.setPath('userData', app.commandLine.getSwitchValue('user-data-dir') ||
  path.join(app.getPath('appData'), 'TavernManager'));
const entry = pathToFileURL(path.join(__dirname, 'index.html')).href;
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
const defaultDir = () => path.join(app.getPath('documents'), '酒馆管理数据');
const activeRequests = new Map();
const maximumFileSize = 48 * 1024 * 1024;

function read(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return fallback; }
}

function write(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temp, JSON.stringify(value, null, 2), { flush: true });
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

const settings = () => read(settingsFile(), { profiles: [] });
const directory = () => settings().directory || defaultDir();
const libraryFile = (dir = directory()) => path.join(dir, 'tavern-library.json');
const emptyLibrary = () => ({ version: 1, cards: [], chats: [] });
function library(dir) {
  const data = read(libraryFile(dir), emptyLibrary());
  if (data.version !== 1 || !Array.isArray(data.cards) || !Array.isArray(data.chats)) {
    throw Error('数据目录中存在不兼容的酒馆资料库');
  }
  return data;
}

function getFiles(files) {
  return files.map(file => {
    if (fs.statSync(file).size > maximumFileSize) throw Error('单个文件不得超过 48 MB');
    return { file, bytes: fs.readFileSync(file) };
  });
}

function imageUrl(bytes, extension) {
  const mime = { jpg: 'jpeg', jpeg: 'jpeg', png: 'png', gif: 'gif', webp: 'webp' }[extension];
  if (!mime) throw Error('图片格式须为 PNG、JPG、WebP 或 GIF');
  return 'data:image/' + mime + ';base64,' + bytes.toString('base64');
}

function state() {
  const { profiles = [] } = settings();
  return {
    directory: directory(), library: library(),
    profiles: profiles.map(({ secret, ...profile }) => ({ ...profile, hasKey: Boolean(secret) }))
  };
}

function credentials(profile) {
  const existing = settings().profiles?.find(item => item.id === profile.id);
  const savedKey = () => existing?.secret && existing.base === profile.base
    ? safeStorage.decryptString(Buffer.from(existing.secret, 'base64')) : '';
  return [profile, profile.key === undefined ? savedKey() : profile.key];
}

function protect(name, handler) {
  ipcMain.handle(name, async (event, ...args) => {
    if (event.senderFrame?.url !== entry || event.senderFrame.parent) throw Error('无效的桌面请求');
    return handler(event, ...args);
  });
}

protect('load', state);
protect('directory:choose', async event => {
  const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), {
    title: '选择资料库文件夹', properties: ['openDirectory', 'createDirectory']
  });
  if (result.canceled) return null;
  const dir = result.filePaths[0];
  if (path.resolve(dir).toLowerCase() === path.resolve(directory()).toLowerCase()) return state();
  if (fs.existsSync(libraryFile(dir))) {
    library(dir);
    const confirm = await dialog.showMessageBox(BrowserWindow.fromWebContents(event.sender), {
      type: 'question', buttons: ['打开此资料库', '取消'], cancelId: 1, defaultId: 1,
      message: '这个文件夹已有酒馆资料库。是否切换过去？'
    });
    if (confirm.response !== 0) return null;
  } else {
    write(libraryFile(dir), library());
  }
  write(settingsFile(), { ...settings(), directory: dir });
  return state();
});
protect('directory:open', async () => {
  fs.mkdirSync(directory(), { recursive: true });
  const error = await shell.openPath(directory());
  if (error) throw Error(error);
});
protect('library:save', (_event, kind, item) => {
  const data = library();
  if (!['cards', 'chats'].includes(kind) || typeof item.id !== 'string') throw Error('无效的保存请求');
  if (kind === 'cards') item.card = normalize(item.card);
  const records = data[kind];
  const index = records.findIndex(record => record.id === item.id);
  if (index === -1) records.unshift(item);
  else records[index] = item;
  write(libraryFile(), data);
  return data;
});
protect('library:remove', (_event, kind, id) => {
  if (!['cards', 'chats'].includes(kind)) throw Error('无效的删除请求');
  const data = library();
  data[kind] = data[kind].filter(item => item.id !== id);
  write(libraryFile(), data);
  return data;
});
protect('file:pick', async (event, kind) => {
  const filters = {
    card: { name: '角色卡', extensions: ['json', 'png'] },
    book: { name: '世界书', extensions: ['json'] },
    image: { name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }
  };
  if (!filters[kind]) throw Error('无效的文件类型');
  const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), {
    title: filters[kind].name, properties: ['openFile', 'multiSelections'], filters: [filters[kind]]
  });
  return getFiles(result.filePaths).map(({ file, bytes }) => {
    const extension = path.extname(file).slice(1).toLowerCase();
    if (kind === 'image') return imageUrl(bytes, extension);
    if (kind === 'book') return book(JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')));
    if (extension === 'png') {
      const card = readPng(bytes);
      const image = nativeImage.createFromBuffer(bytes);
      if (image.isEmpty()) throw Error('PNG 封面无法解码');
      return { card, avatar: imageUrl(image.toPNG(), 'png') };
    }
    const card = normalize(JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')));
    return { card, avatar: card.data.extensions[namespace]?.avatar || '' };
  });
});
protect('file:export', async (event, record, format) => {
  if (!['json', 'png', 'book'].includes(format)) throw Error('无效的导出格式');
  const card = normalize(record.card);
  const local = card.data.extensions[namespace] = { ...card.data.extensions[namespace] };
  if (!card.data.first_mes.trim()) {
    const index = card.data.alternate_greetings.findIndex(item => item.trim());
    if (index >= 0) {
      card.data.first_mes = card.data.alternate_greetings.splice(index, 1)[0];
      const openings = { ...local.openingMessages };
      local.openingMessages = { ...Object.fromEntries(Object.entries(openings)
        .filter(([key]) => Number(key) !== index + 1 && key !== '0')
        .map(([key, value]) => [Number(key) > index + 1 ? Number(key) - 1 : key, value])), 0: openings[index + 1] || [] };
    }
  }
  if (format === 'json' && record.avatar) local.avatar = record.avatar;
  else delete local.avatar;
  const name = (card.data.name || '未命名角色').replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_').slice(0, 100);
  let bytes;
  if (format === 'png') {
    const placeholder = path.join(__dirname, 'icon.png');
    const image = record.avatar ? nativeImage.createFromDataURL(record.avatar) : nativeImage.createFromPath(placeholder);
    if (image.isEmpty()) throw Error('封面无法转换成 PNG，请先更换为 PNG 或 JPG');
    bytes = writePng(image.toPNG(), card);
  } else {
    bytes = JSON.stringify(format === 'book' ? card.data.character_book : card, null, 2);
    if (!bytes) throw Error('请先添加世界书条目');
  }
  const result = await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender), {
    defaultPath: name + (format === 'book' ? '-世界书' : '') + '.' + (format === 'png' ? 'png' : 'json')
  });
  if (result.canceled) return false;
  fs.writeFileSync(result.filePath, bytes);
  return true;
});
protect('profiles:save', (_event, profile) => {
  model.endpoint(profile.base, 'models');
  if (!profile.name?.trim()) throw Error('请填写服务名称');
  const config = settings();
  const [ , key] = credentials(profile);
  if (key && !safeStorage.isEncryptionAvailable()) throw Error('系统加密不可用，无法保存 API Key');
  const { id, name, base, model: modelId, imageModel } = profile;
  const next = { id, name: name.trim(), base, model: modelId?.trim() || '', imageModel: imageModel?.trim() || '' };
  if (key) next.secret = safeStorage.encryptString(key).toString('base64');
  config.profiles = (config.profiles || []).filter(item => item.id !== id).concat(next);
  write(settingsFile(), config);
  return state().profiles;
});
protect('profiles:remove', (_event, id) => {
  const config = settings();
  config.profiles = (config.profiles || []).filter(item => item.id !== id);
  write(settingsFile(), config);
  return state().profiles;
});
protect('profiles:models', (_event, profile) => model.models(...credentials(profile)));
protect('model:image', async (_event, profile, prompt) => {
  const image = nativeImage.createFromBuffer(await model.generateImage(...credentials(profile), prompt));
  if (image.isEmpty()) throw Error('模型返回的图片无法解码');
  return imageUrl(image.toPNG(), 'png');
});
protect('model:complete', async (event, id, profile, messages, streaming) => {
  const controller = new AbortController();
  activeRequests.set(id, controller);
  try {
    return await model.complete(...credentials(profile), messages,
      AbortSignal.any([controller.signal, AbortSignal.timeout(300000)]),
      streaming ? delta => { if (!event.sender.isDestroyed()) event.sender.send('model:delta', id, delta); } : null);
  } finally {
    activeRequests.delete(id);
  }
});
protect('model:stop', (_event, id) => activeRequests.get(id)?.abort());
protect('window:confirm-close', event => {
  const owner = BrowserWindow.fromWebContents(event.sender);
  if (!owner || owner !== window) return;
  closeInProgress = false;
  closeApproved = true;
  owner.close();
});
protect('window:cancel-close', () => { closeInProgress = false; });

let window;
let closeInProgress = false;
let closeApproved = false;
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.whenReady().then(() => {
    window = new BrowserWindow({
      title: '酒馆管理', width: 1320, height: 880, minWidth: 860, minHeight: 580,
      backgroundColor: '#f6f5f0', icon: path.join(__dirname, 'icon.png'), autoHideMenuBar: true,
      webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true }
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.on('close', event => {
      if (closeApproved || window.webContents.isLoading() || window.webContents.isCrashed()) return;
      event.preventDefault();
      if (closeInProgress) return;
      closeInProgress = true;
      window.webContents.send('window:closing');
    });
    window.loadFile(path.join(__dirname, 'index.html'));
  });
  app.on('window-all-closed', () => app.quit());
}

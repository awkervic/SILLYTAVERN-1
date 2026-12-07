const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { once } = require('node:events');
const { _electron } = require('playwright-core');
const { normalize, readPng, writePng, book } = require('./card.cjs');

test('V2 and V3 PNG metadata round-trip with unknown extensions', () => {
  const png = fs.readFileSync(path.join(__dirname, 'icon.png'));
  const base = normalize({ name: '测试卡', first_mes: '你好', extensions: { other: { value: 1 } } });
  assert.deepEqual(readPng(writePng(png, base)), base);
  const v3 = normalize({ ...base, spec: 'chara_card_v3', data: { ...base.data, assets: [{ type: 'icon' }] } });
  assert.deepEqual(readPng(writePng(writePng(png, base), v3)), v3);
  assert.deepEqual(book({ entries: { 0: { key: ['酒馆'], content: '有一间酒馆', order: 9, disable: true } } }).entries[0].keys, ['酒馆']);
});

test('desktop creates and reopens a character, streams a local reply and exports a card', {
  timeout: 65000, skip: process.platform !== 'win32'
}, async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tavern-manager-test-'));
  const store = path.join(temp, 'library');
  const exported = path.join(temp, 'export.png');
  const userData = path.join(temp, 'local');
  fs.mkdirSync(store);
  const received = [];
  const imageRequests = [];
  const server = http.createServer(async (req, res) => {
    if (req.url === '/v1/models') {
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ data: [{ id: 'test-model' }] }));
    }
    if (!['/v1/chat/completions', '/v1/images/generations'].includes(req.url)) { res.statusCode = 404; return res.end(); }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks));
    if (req.url === '/v1/images/generations') {
      imageRequests.push(body);
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ data: [{ b64_json: fs.readFileSync(path.join(__dirname, 'icon.png')).toString('base64') }] }));
    }
    received.push(body);
    if (!body.stream) {
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ choices: [{ message: { content: '连接成功。' } }] }));
    }
    res.setHeader('Content-Type', 'text/event-stream');
    res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: '旅客，' } }] }) + '\n\n');
    res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: '欢迎来到酒馆！' } }] }) + '\n\n');
    res.end('data: [DONE]\n\n');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  let electron;
  const executablePath = process.env.TAVERN_TEST_EXE;
  const launch = () => _electron.launch({
    executablePath, args: [...(executablePath ? [] : [__dirname]), '--user-data-dir=' + userData],
    env: { ...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' }
  });
  try {
    electron = await launch();
    await electron.evaluate(({ dialog }, locations) => {
      dialog.showOpenDialog = async (_window, options) => ({
        canceled: false, filePaths: options.properties.includes('openDirectory') ? [locations.store] : [locations.exported]
      });
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: locations.exported });
    }, { store, exported });
    const window = await electron.firstWindow();
    window.setDefaultTimeout(5000);
    window.on('pageerror', error => console.error(error));
    const click = name => window.getByRole('button', { name, exact: true }).first().click();
    await click('数据目录');
    await click('选择文件夹');
    await window.getByText('数据目录已切换').waitFor();
    await click('模型服务');
    await click('本地 Ollama');
    await window.getByLabel('API 基础地址').fill('http://127.0.0.1:' + server.address().port + '/v1');
    await click('获取模型列表');
    await window.getByText('已获取 1 个模型').waitFor();
    await click('测试聊天');
    await window.getByText('模型回复：连接成功。').waitFor();
    await window.getByLabel('生图模型 ID（可选）').fill('test-image');
    await click('保存服务');
    await window.getByText('模型服务已保存').waitFor();
    await click('角色库');
    await click('快速创建');
    await window.getByLabel('角色名', { exact: true }).fill('守夜人');
    await window.getByLabel('详细描述', { exact: false }).fill('住在酒馆阁楼。');
    await click('AI 生成头像');
    await window.getByRole('dialog').getByRole('button', { name: '开始生成' }).click();
    await window.getByText('已将图片加入角色卡').waitFor();
    assert.match(imageRequests[0].prompt, /守夜人/);
    await window.getByLabel('AI', { exact: true }).fill('想在酒馆留宿吗？');
    await click('添加一组开场对话');
    await window.getByLabel('AI', { exact: true }).last().fill('外面下雨了。');
    await click('切换到专业模式');
    await window.getByLabel('角色卡介绍', { exact: false }).fill('这段介绍只给读者。');
    await click('世界书');
    await click('添加条目');
    await window.getByLabel('条目标题').fill('酒馆');
    await window.getByLabel('关键词').fill('酒馆');
    await window.getByLabel('内容', { exact: true }).fill('酒馆有一扇蓝门。');
    await click('聊天页美化');
    await window.getByLabel('成套样式').selectOption('paper');
    await click('导出 PNG');
    await window.getByText('已导出', { exact: true }).waitFor();
    assert.equal(readPng(fs.readFileSync(exported)).data.name, '守夜人');
    await click('开始对话');
    await window.getByRole('dialog').getByRole('combobox').selectOption('1');
    await window.getByRole('dialog').getByRole('button', { name: '开始对话' }).click();
    await window.getByLabel('聊天记录').getByText('外面下雨了。', { exact: true }).waitFor();
    await window.getByRole('textbox', { name: '消息' }).fill('酒馆有客房吗？');
    await window.getByRole('textbox', { name: '消息' }).press('Enter');
    await window.getByText('旅客，欢迎来到酒馆！', { exact: true }).waitFor();
    await window.getByRole('button', { name: '发送', exact: true }).waitFor();
    assert.match(received.at(-1).messages[0].content, /有一扇蓝门/);
    assert.doesNotMatch(received.at(-1).messages[0].content, /这段介绍只给读者/);
    await click('角色库');
    await click('导入角色卡');
    await window.getByText('已导入 1 张角色卡').waitFor();
    await electron.close();
    electron = await launch();
    const reopened = await electron.firstWindow();
    await reopened.getByText('旅客，欢迎来到酒馆！', { exact: true }).waitFor({ timeout: 6000 });
    const stored = JSON.parse(fs.readFileSync(path.join(store, 'tavern-library.json'), 'utf8'));
    assert.equal(stored.cards.length, 2);
    assert.equal(stored.chats[0].messages.length, 3);
  } finally {
    await electron?.close().catch(() => {});
    server.closeAllConnections();
    server.close();
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
  }
});

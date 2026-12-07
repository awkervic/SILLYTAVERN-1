'use strict';
const api = window.tavern;
const main = document.querySelector('#main');
const modal = document.querySelector('#modal');
const toast = document.querySelector('#toast');
const NS = 'tavern_manager';
const id = () => crypto.randomUUID();
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const lines = value => String(value || '').split(/[\n,，、]/).map(item => item.trim()).filter(Boolean);
const img = (src, cls = '', alt = '') => /^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=]+$/i.test(src || '')
  ? '<img class="' + cls + '" src="' + escape(src) + '" alt="' + escape(alt) + '">' : '';
const button = (label, action, cls = '', value = '') => '<button type="button" class="' + cls + '" data-action="' + action + '" data-value="' + escape(value) + '">' + escape(label) + '</button>';
const field = (label, key, value, options = {}) => '<label class="field">' + escape(label) +
  (options.help ? '<small>' + escape(options.help) + '</small>' : '') +
  (options.area ? '<textarea' : '<input type="' + (options.type || 'text') + '"') +
  ' data-bind="' + key + '" placeholder="' + escape(options.placeholder || '') + '"' +
  (options.max ? ' maxlength="' + options.max + '"' : '') +
  (options.area ? '>' + escape(value) + '</textarea>' : ' value="' + escape(value) + '">') + '</label>';
const select = (key, selected, options, label) => '<select data-bind="' + key + '" aria-label="' + escape(label) + '">' +
  options.map(([value, name]) => '<option value="' + escape(value) + '"' + (value === selected ? ' selected' : '') + '>' + escape(name) + '</option>').join('') + '</select>';
const check = (label, key, checked) => '<label class="check"><input type="checkbox" data-bind="' + key + '"' + (checked ? ' checked' : '') + '> ' + escape(label) + '</label>';
const panel = (title, contents) => '<section class="surface stack"><h2>' + title + '</h2>' + contents + '</section>';
const page = (title, description, actions, contents) => '<div class="page"><header class="page-header"><div><h1>' + title +
  '</h1><p class="muted">' + description + '</p></div><div class="row">' + actions + '</div></header>' + contents + '</div>';
const empty = (title, description, actions = '') => '<div class="surface empty"><div class="stack"><h2>' + title + '</h2><p>' + description + '</p>' + actions + '</div></div>';

let state = { library: { cards: [], chats: [] }, profiles: [], directory: '' };
let view = 'chat';
let editor;
let profile;
let currentChat;
let search = '';
let pending;
let timer;
let queue = Promise.resolve();
let toastTimer;
let generatedFeatures;
const steps = ['核心身份', '开场对话', '世界书', '聊天页美化', '预览检查'];
const featureFields = [
  ['gender', '性别'], ['age', '年龄'], ['hair', '发型发色'], ['eyes', '肤色与眼睛'],
  ['body', '体型与特殊标记'], ['clothes', '默认服装与配饰'], ['era', '时代与世界观']
];
const skins = [['plain', '简洁'], ['paper', '纸张'], ['neon', '霓虹'], ['calm', '低刺激'], ['night', '夜读'], ['pink', '樱粉'], ['bamboo', '竹青'], ['sunset', '落日']];
const interactionNames = { status: '状态栏', relation: '关系面板', inventory: '背包', choices: '剧情选项' };
const templates = [
  ['语言风格', '保持角色的口吻和词汇习惯，用具体动作表现情绪。'],
  ['知识范围', '角色只使用其在当前世界和剧情中合理掌握的信息。'],
  ['行为模式', '行动符合角色的目标、能力与限制。'],
  ['情感表达', '通过语言与肢体细节展现循序渐进的情感变化。'],
  ['互动规则', '保留玩家的决定权，在每轮对话末尾留出可回应的空间。'],
  ['特殊能力或限制', '仅在设定允许时使用特殊能力，遵守所需条件和代价。'],
  ['角色立场', '保持已确立的价值观和利益立场，并让变化有剧情依据。']
];

function show(message, error = false) {
  clearTimeout(toastTimer);
  toast.textContent = message.replace(/^Error invoking remote method '[^']+': Error: /, '');
  toast.className = error ? 'error' : '';
  toast.hidden = false;
  toastTimer = setTimeout(() => { toast.hidden = true; }, 4600);
}
const failure = error => show(error.message || String(error), true);
const data = () => editor.record.card.data;
const local = () => data().extensions[NS];
const chat = () => state.library.chats.find(item => item.id === currentChat);
const linkedCard = item => state.library.cards.find(record => record.id === item?.cardId);
const models = () => [['', '请选择模型服务'], ...state.profiles.map(item => [item.id, item.name + (item.model ? ' · ' + item.model : '')])];
const title = record => record?.card.data.name.trim() || '未命名角色';
const greetings = card => [card.first_mes, ...(card.alternate_greetings || [])];
const imageGallery = () => state.library.cards.flatMap(record => {
  const meta = record.card.data.extensions[NS] || {};
  return [record.avatar, ...(meta.gallery || []), meta.cover].filter(Boolean);
});

function persist(kind, record) {
  const snapshot = structuredClone(record);
  const task = queue.then(async () => { state.library = await api.save(kind, snapshot); });
  queue = task.catch(() => {});
  return task;
}

function autoSave() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (editor?.dirty) flushEditor().catch(failure);
  }, 550);
}

async function flushEditor(force = false) {
  clearTimeout(timer);
  if (!editor || (!editor.dirty && !force)) { await queue; return; }
  const current = editor;
  current.dirty = false;
  current.record.updated = Date.now();
  try {
    await persist('cards', current.record);
    if (editor === current && !current.dirty) {
      const indicator = document.querySelector('#save-state');
      if (indicator) indicator.textContent = '已保存';
    }
  } catch (error) {
    current.dirty = true;
    throw error;
  }
}

function editorChanged() {
  editor.dirty = true;
  const indicator = document.querySelector('#save-state');
  if (indicator) indicator.textContent = '正在保存…';
  autoSave();
}

function openEditor(record, mode = 'quick') {
  const next = record ? structuredClone(record) : {
    id: id(), avatar: '', card: { spec: 'chara_card_v2', spec_version: '2.0', data: { name: '' } }
  };
  const card = next.card.data;
  for (const key of ['name', 'description', 'personality', 'scenario', 'first_mes', 'mes_example', 'creator_notes', 'system_prompt', 'post_history_instructions', 'creator', 'character_version']) {
    card[key] ??= '';
  }
  card.tags ??= [];
  card.alternate_greetings ??= [];
  card.extensions ??= {};
  const old = card.extensions[NS] || {};
  card.extensions[NS] = {
    ...old, gallery: old.gallery || [], features: { character: {}, player: {}, ...old.features },
    suggestions: old.suggestions || [], interaction: old.interaction || {}, panels: old.panels || [],
    style: old.style || {}, openingMessages: old.openingMessages || {}
  };
  editor = { record: next, mode, step: 0, dirty: false };
  generatedFeatures = undefined;
  view = 'editor';
  render(true);
}

function capture() {
  return main.querySelector('#composer')?.value || '';
}

async function navigate(next) {
  if (view === 'editor') await flushEditor();
  if (view === 'chat' && next !== 'chat' && capture().trim()) {
    const item = chat();
    if (item) await persist('chats', { ...item, draft: capture() });
  }
  view = next;
  render(true);
}

function render(reset = false) {
  const scroll = reset ? 0 : main.scrollTop;
  const messagesOffset = reset ? undefined : main.querySelector('.messages')?.scrollTop;
  for (const item of document.querySelectorAll('[data-view]')) {
    const active = item.dataset.view === (view === 'editor' ? 'cards' : view);
    item.classList.toggle('active', active);
    if (active) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  }
  main.innerHTML = ({
    cards: renderCards, editor: renderEditor, chat: renderChat, models: renderModels, storage: renderStorage
  })[view]();
  main.scrollTop = scroll;
  const messages = main.querySelector('.messages');
  if (messages) messages.scrollTop = messagesOffset ?? messages.scrollHeight;
}

function cardGrid() {
  const query = search.trim().toLowerCase();
  const results = [...state.library.cards].sort((a, b) => (b.updated || 0) - (a.updated || 0))
    .filter(record => [title(record), ...(record.card.data.tags || []), record.card.data.creator_notes].join(' ').toLowerCase().includes(query));
  if (!results.length) return query ? empty('没有匹配的角色', '试试其他角色名或标签。')
    : empty('角色库还是空的', '可以创建角色，也可以导入 SillyTavern 的 JSON 或 PNG 卡。', button('快速创建', 'new-quick', 'primary'));
  return '<div class="cards">' + results.map(record => {
    const card = record.card.data;
    const photo = img(card.extensions[NS]?.cover || record.avatar, '', title(record));
    return '<article class="surface card"><div class="cover">' + (photo || escape(title(record).slice(0, 1))) + '</div>' +
      '<div class="card-body"><h2>' + escape(title(record)) + '</h2><p class="muted small">' +
      escape(card.creator_notes || card.description || '暂无角色介绍') + '</p><div class="row">' +
      (card.tags || []).slice(0, 3).map(tag => '<span class="tag">' + escape(tag) + '</span>').join('') +
      '</div><div class="row">' + button('编辑', 'edit', '', record.id) + button('对话', 'chat-card', 'primary', record.id) + '</div></div></article>';
  }).join('') + '</div>';
}

function renderCards() {
  return page('角色库', '创建、整理和导出你的角色卡。',
    button('导入角色卡', 'import') + button('专业创建', 'new-pro') + button('快速创建', 'new-quick', 'primary'),
    '<input class="search" id="card-search" aria-label="搜索角色" placeholder="搜索角色名或标签" value="' + escape(search) + '"><div id="card-grid">' + cardGrid() + '</div>');
}

function renderIdentity(pro) {
  const card = data();
  const meta = local();
  const photo = img(editor.record.avatar, 'portrait', '角色头像') || '<span class="portrait muted small">无头像</span>';
  const gallery = meta.gallery.map((src, index) => '<div class="thumb">' + img(src, '', '图库图片') + button('×', 'remove-image', '', index) + '</div>').join('');
  const identity = panel('角色资料',
    '<div class="row">' + photo + '<div class="stack"><div class="row">' + button('上传头像', 'avatar') + button('AI 生成头像', 'generate-avatar') +
    button('从画廊选择', 'avatar-gallery') + button('上传动态封面', 'cover') + (meta.cover ? button('移除动态封面', 'remove-cover') : '') +
    '</div><span class="help small">支持 PNG、JPG、WebP、GIF</span></div></div>' +
    field('角色名', 'd.name', card.name, { max: 255, placeholder: '例：星月凌霄' }) +
    (pro ? field('角色卡介绍', 'd.creator_notes', card.creator_notes, { area: true, help: '这段介绍只给读者看。' }) : '') +
    field('详细描述', 'd.description', card.description, { area: true, help: '写下角色的经历、能力、说话方式与世界背景。' }) +
    '<div class="row">' + button('插入模板', 'description-template') + button('AI 生成描述', 'generate-description') + '</div>');
  const pictures = panel('图库', '<div class="row">' + button('上传图片', 'gallery') + button('AI 生成图片', 'generate-image') + button('从画廊选择', 'gallery-gallery') +
    '</div>' + (gallery ? '<div class="thumbnails">' + gallery + '</div>' : '<p class="muted small">还没有图库图片。</p>'));
  const features = panel('人物特征',
    '<p class="help small">用简短文字保存角色和主人公的外貌。AI 提取结果需要采纳后才写入，年龄由你填写。</p>' +
    '<details><summary>角色与主人公外貌</summary><div class="stack">' + ['character', 'player'].map(key => '<h3>' +
    (key === 'character' ? '角色' : '主人公（你）') + '</h3><div class="two">' + featureFields.map(([prop, label]) =>
    field(label, 'e.features.' + key + '.' + prop, meta.features[key]?.[prop], { max: 60 })).join('') + '</div>').join('') +
    field('画风', 'e.features.style', meta.features.style, { max: 60, placeholder: '如高细节二次元插画' }) + '</div></details>' +
    '<div class="row">' + button('AI 提取角色特征', 'extract-features') + '</div>');
  if (!pro) return identity + pictures + features + renderOpenings(false);
  const prompts = panel('角色设定',
    field('性格', 'd.personality', card.personality, { area: true }) + field('场景', 'd.scenario', card.scenario, { area: true }) +
    field('系统指令', 'd.system_prompt', card.system_prompt, { area: true, help: '描述叙事和互动规则。模板会追加到文字末尾。' }) +
    '<div class="row">' + templates.map(([name], index) => button(name, 'prompt-template', '', index)).join('') + '</div>' +
    field('示例对话', 'd.mes_example', card.mes_example, { area: true }) +
    field('历史后指令', 'd.post_history_instructions', card.post_history_instructions, { area: true }) +
    '<label class="field">推荐模型' + select('e.recommended', meta.recommended || '', [['', '跟随当前设置'], ...models().slice(1)], '推荐模型') + '</label>' +
    field('标签', 'd.tags', card.tags.join(', '), { placeholder: '用逗号分隔' }));
  const interaction = panel('互动模板', '<p class="help small">聊天时由模型更新已开启的面板。</p><div class="row">' +
    Object.entries(interactionNames).map(([key, name]) => check(name, 'e.interaction.' + key, meta.interaction[key])).join('') +
    '</div>' + meta.panels.map((item, index) => '<div class="inset stack">' +
    field('面板名称', 'e.panels.' + index + '.name', item.name) +
    field('字段', 'e.panels.' + index + '.fields', item.fields, { placeholder: '用逗号分隔，例如 日期，天气' }) +
    '<div>' + button('移除面板', 'remove-panel', 'danger', index) + '</div></div>').join('') +
    '<div>' + button('添加自定义面板', 'add-panel') + '</div>');
  return identity + pictures + features + prompts + interaction;
}

function renderOpenings(pro) {
  const meta = local();
  return panel('开场对话',
    '<p class="help small">第一条 AI 消息是开场白。可以创建多组，新建对话时按需选择。</p>' +
    greetings(data()).map((message, index) => '<div class="inset stack"><div class="row spread"><h3>对话 ' + (index + 1) +
      '</h3>' + (index ? button('移除', 'remove-opening', 'danger', index) : '') + '</div>' +
      field('AI', index ? 'd.alternate_greetings.' + (index - 1) : 'd.first_mes', message,
        { area: true, placeholder: '交代当下场景，再给玩家一个可以回应的话头。' }) +
      (meta.openingMessages[index] || []).map((item, at) => '<div class="stack">' +
        select('e.openingMessages.' + index + '.' + at + '.role', item.role, [['assistant', 'AI'], ['user', '玩家']], '消息角色') +
        field('消息', 'e.openingMessages.' + index + '.' + at + '.content', item.content, { area: true }) +
        '<div>' + button('移除消息', 'remove-opening-message', '', index + ':' + at) + '</div></div>').join('') +
      '<div>' + button('添加对话消息', 'add-opening-message', '', index) + '</div></div>').join('') +
    '<div>' + button('添加一组开场对话', 'add-opening') + '</div>' +
    (pro ? field('建议回复', 'e.suggestions', meta.suggestions.join('\n'), { area: true, help: '每行一条，在新对话中展示。' }) : ''));
}

function renderBook() {
  const entries = data().character_book?.entries || [];
  return panel('世界书', '<p class="help small">关键词出现在近期对话时，条目会加入角色上下文。常驻条目每次都会加入。</p>' +
    '<div class="row">' + button('添加条目', 'add-entry', 'primary') + button('导入世界书 JSON', 'import-book') +
    (entries.length ? button('导出世界书', 'export', '', 'book') : '') + '</div>' +
    (entries.length ? entries.map((item, index) => {
      const key = 'd.character_book.entries.' + index + '.';
      return '<div class="inset stack">' + field('条目标题', key + 'name', item.name) +
        field('关键词', key + 'keys', item.keys.join(', '), { placeholder: '用逗号分隔' }) +
        field('内容', key + 'content', item.content, { area: true }) + '<div class="row">' +
        check('启用', key + 'enabled', item.enabled) + check('常驻', key + 'constant', item.constant) +
        button('移除', 'remove-entry', 'danger', index) + '</div></div>';
    }).join('') : '<p class="muted">暂无条目。</p>'));
}

function styleClasses(style) {
  const allowed = [[skins.map(([key]) => key), 'skin', style.skin],
    [['small', 'large'], 'font', style.font], [['wide'], 'spacing', style.spacing], [['square', 'round'], 'corners', style.corners]];
  return allowed.filter(([list, , value]) => list.includes(value)).map(([, cls, value]) => cls + '-' + value).join(' ');
}

function renderStyle() {
  const style = local().style;
  return panel('聊天页美化', '<div class="two">' +
    '<label class="field">成套样式' + select('e.style.skin', style.skin || 'plain', skins, '成套样式') + '</label>' +
    '<label class="field">字号' + select('e.style.font', style.font || '', [['', '跟随应用'], ['small', '小'], ['large', '大']], '字号') + '</label>' +
    '<label class="field">行距' + select('e.style.spacing', style.spacing || '', [['', '默认'], ['wide', '宽松']], '行距') + '</label>' +
    '<label class="field">气泡圆角' + select('e.style.corners', style.corners || '', [['', '默认'], ['square', '方角'], ['round', '圆润']], '气泡圆角') + '</label>' +
    '</div><div id="style-preview" class="style-preview ' + styleClasses(style) + '">' + bubble('assistant', data().first_mes || '你好，很高兴认识你。', title(editor.record)) +
    bubble('user', '你好，我们从哪里开始？', '你') + '</div><div>' + button('恢复默认', 'reset-style') + '</div>');
}

function renderPreview() {
  const card = data();
  const counts = [local().gallery.length, greetings(card).filter(item => item.trim()).length, card.character_book?.entries.length || 0];
  const issues = [!card.name.trim() && '角色名称为空', !editor.record.avatar && '尚未设置头像',
    !counts[0] && '图库里没有图片', !counts[1] && '还没有开场对白'].filter(Boolean);
  return panel('预览检查', '<div class="row">' + (img(editor.record.avatar, 'portrait', '角色头像') || '<span class="portrait muted small">无头像</span>') +
    '<div><h3>' + escape(title(editor.record)) + '</h3><p class="muted">' + escape(card.creator_notes || '角色卡介绍未填写') +
    '</p></div></div><div class="row">' + counts.map((count, index) => '<span class="tag">' +
    ['图库', '开场白', '世界书'][index] + ' · ' + count + '</span>').join('') + '</div>' +
    (issues.length ? '<ul class="muted">' + issues.map(issue => '<li>' + issue + '</li>').join('') + '</ul>' : '<p>角色卡资料齐全。</p>') +
    '<div class="row">' + button('导出 JSON', 'export', '', 'json') + button('导出 PNG', 'export', 'primary', 'png') + '</div>');
}

function renderEditor() {
  const pro = editor.mode === 'pro';
  const sections = [() => renderIdentity(true), () => renderOpenings(true), renderBook, renderStyle, renderPreview];
  const top = '<div class="sticky"><div class="page-header"><div><h1>' + (pro ? '专业模式' : '快速创建') +
    '</h1><p id="save-state" class="muted small">' + (editor.dirty ? '正在保存…' : '修改后自动保存草稿') +
    '</p></div><div class="row">' + button(pro ? '切换到快速模式' : '切换到专业模式', 'toggle-mode') +
    button('保存并退出', 'save-exit', 'primary') + '</div></div>' +
    (pro ? '<div class="tabs">' + steps.map((step, index) => button(step, 'step', index === editor.step ? 'active' : '', index)).join('') + '</div>' : '') + '</div>';
  return '<div class="page">' + top + '<div class="editor-grid"><section class="stack">' +
    (pro ? sections[editor.step]() : renderIdentity(false)) +
    '<div class="row">' + (pro && editor.step > 0 ? button('上一步', 'step', '', editor.step - 1) : '') +
    button('保存', 'save') + (pro && editor.step < steps.length - 1 ? button('下一步 · ' + steps[editor.step + 1], 'step', 'primary', editor.step + 1) : '') + '</div></section>' +
    panel('当前角色', (img(editor.record.avatar, 'portrait', '角色头像') || '') + '<h3 id="editor-name">' + escape(title(editor.record)) + '</h3>' +
      '<div class="row">' + button('开始对话', 'chat-editor', 'primary') + '</div><div class="row">' +
      button('导出 JSON', 'export', '', 'json') + button('导出 PNG', 'export', '', 'png') + '</div>' +
      (state.library.cards.some(item => item.id === editor.record.id) ? '<div>' + button('删除角色', 'delete-card', 'danger') + '</div>' : '')) + '</div></div>';
}

function bubble(role, content, name) {
  return '<article class="bubble ' + (role === 'user' ? 'user' : 'assistant') + '"><b>' + escape(name) +
    '</b><span>' + escape(content) + '</span></article>';
}

function renderChat() {
  const item = chat();
  const record = linkedCard(item);
  const meta = record?.card.data.extensions[NS] || {};
  const history = state.library.chats.map(session => button(session.title, 'switch-chat',
    session.id === currentChat ? 'active' : 'ghost', session.id)).join('');
  const head = '<div class="row spread chat-head"><strong>' + escape(record ? title(record) : item?.title || '对话') + '</strong><div class="row">' +
    (item ? select('chat.profile', item.profile || '', models(), '模型服务') + button('删除对话', 'delete-chat', 'ghost danger') : '') +
    '</div></div>';
  let content;
  if (!item) content = '<div class="messages">' + empty('开始一段对话',
    '可以直接与模型交流，也可以从角色库进入角色对话。', '<div class="row">' + button('新对话', 'new-chat', 'primary') +
    button('去角色库', 'view-cards') + '</div>') + '</div><div></div>';
  else {
    const active = pending?.chatId === item.id;
    const locked = Boolean(pending);
    const messages = item.messages.map(message => bubble(message.role, message.content, message.role === 'user' ? '你' : record ? title(record) : '模型')).join('');
    const stream = active ? '<article class="bubble"><b>' + escape(record ? title(record) : '模型') +
      '</b><span id="stream">' + escape(pending.text || '正在生成…') + '</span></article>' : '';
    const profileExists = state.profiles.some(option => option.id === item.profile);
    const hasUserMessage = item.messages.some(message => message.role === 'user' && !message.opening);
    const choices = active ? [] : Array.isArray(item.panels?.['剧情选项']) ? item.panels['剧情选项'] : !hasUserMessage ? meta.suggestions || [] : [];
    const panels = Object.entries(item.panels || {}).filter(([name]) => name !== '剧情选项');
    const dock = panels.length ? '<details class="inset"><summary>互动面板</summary><div class="stack">' + panels.map(([name, values]) =>
      '<div><h3>' + escape(name) + '</h3><p class="muted small">' + escape(typeof values === 'string' ? values : JSON.stringify(values, null, 2)) +
      '</p></div>').join('') + '</div></details>' : '';
    content = '<div class="messages" aria-label="聊天记录">' + (messages || (active ? '' : '<p class="muted">输入第一条消息，开始对话。</p>')) +
      stream + dock + '</div><div class="composer">' + (choices.length ? '<div class="row">' +
      choices.filter(choice => typeof choice === 'string').slice(0, 12).map(choice => button(choice, 'suggest', '', choice)).join('') + '</div>' : '') +
      '<textarea id="composer" aria-label="消息" placeholder="输入消息，Enter 发送，Shift+Enter 换行"' + (locked ? ' disabled' : '') +
      '>' + escape(item.draft || '') + '</textarea><div class="row spread"><span class="muted small">' +
      (profileExists ? 'Enter 发送 · Shift+Enter 换行' : '请先选择一个模型服务') + '</span><div class="row">' +
      (!profileExists ? button('配置模型', 'view-models') : '') + (active ? button('停止', 'stop', 'danger') : '') +
      (!locked && item.messages.at(-1)?.role === 'user' && !item.messages.at(-1).opening ? button('重试回复', 'retry') : '') +
      (!locked ? button('发送', 'send', 'primary') : '') + '</div></div></div>';
  }
  return '<div class="chat ' + styleClasses(meta.style || {}) + '"><aside class="history">' + button('＋ 新对话', 'new-chat', 'primary') +
    '<span class="muted small">聊天历史</span><div class="history-list">' + history +
    '</div></aside><section class="chat-body">' + head + content + '</section></div>';
}

function renderModels() {
  const list = state.profiles.map(item => '<div class="surface row spread"><div><h3>' + escape(item.name) +
    '</h3><p class="muted small">' + escape(item.base) + ' · ' + escape(item.model || '尚未选择模型') + '</p></div>' +
    '<div class="row">' + button('编辑', 'profile-edit', '', item.id) + button('移除', 'profile-delete', 'danger', item.id) + '</div></div>').join('');
  let contents = list || '<p class="muted">尚未添加模型服务。</p>';
  if (profile) {
    contents = panel('配置模型服务',
      field('服务名称', 'p.name', profile.name, { placeholder: '例如 DeepSeek 或本地模型' }) +
      field('API 基础地址', 'p.base', profile.base, { placeholder: '例如 https://api.deepseek.com 或 http://localhost:11434/v1' }) +
      field('API Key', 'p.key', profile.key || '', { type: 'password', help: profile.hasKey ? '已保存密钥。留空表示继续使用当前地址的密钥。' : '本地服务不要求认证时可留空。' }) +
      (profile.hasKey ? check('保存时移除密钥', 'p.clear', profile.clear) : '') +
      field('模型 ID', 'p.model', profile.model, { placeholder: '可手动填写，也可拉取可用模型' }) +
      (profile.available?.length ? select('p.model', profile.model, [['', '选择模型'], ...profile.available.map(item => [item, item])], '可用模型') : '') +
      field('生图模型 ID（可选）', 'p.imageModel', profile.imageModel, { help: '填写支持 OpenAI Images API 和 b64_json 的模型。' }) +
      '<div class="row">' + button('获取模型列表', 'profile-models') + button('测试聊天', 'profile-test') +
      button('保存服务', 'profile-save', 'primary') + button('取消', 'profile-cancel') + '</div>') + contents;
  }
  return page('模型服务', '连接官方在线 API 或本地 OpenAI 兼容服务。',
    button('DeepSeek 官方', 'profile-deepseek') + button('本地 Ollama', 'profile-local') + button('自定义服务', 'profile-new', 'primary'),
    '<div class="stack">' + contents + '</div>');
}

function renderStorage() {
  return page('数据目录', '角色卡、图库与聊天历史保存在你选择的文件夹。', '',
    panel('当前资料库', '<p class="location">' + escape(state.directory) + '</p><div class="row">' +
    button('选择文件夹', 'directory', 'primary') + button('在资源管理器中打开', 'directory-open') +
    '</div><p class="help">选择 Google Drive 的本地同步目录即可同步资料库。换设备时，先等待同步完成，再打开同一个文件夹。请避免在两台设备上同时编辑同一套资料。模型密钥保存在当前电脑。</p>'));
}

function ask(title, content, submit = '确定') {
  return new Promise(resolve => {
    modal.innerHTML = '<form method="dialog"><h2>' + escape(title) + '</h2>' + content +
      '<div class="row"><button type="submit" value="ok" class="primary">' + escape(submit) +
      '</button><button type="submit" value="cancel">取消</button></div></form>';
    modal.returnValue = '';
    modal.addEventListener('close', () => resolve(modal.returnValue === 'ok'), { once: true });
    modal.showModal();
  });
}

async function newChat(record) {
  if (pending) throw Error('请先结束当前生成');
  const card = record?.card.data;
  const meta = card?.extensions[NS] || {};
  let opening = 0;
  const candidates = card ? greetings(card).map((message, index) => [String(index), message.trim().slice(0, 76)]).filter(([, message]) => message) : [];
  if (candidates.length > 1) {
    if (!await ask('选择开场对话', select('dialog.opening', candidates[0][0], [...candidates, ['random', '随机选择']], '开场对话'), '开始对话')) return;
    const selected = modal.querySelector('select').value;
    opening = Number(selected === 'random' ? candidates[Math.floor(Math.random() * candidates.length)][0] : selected);
  } else if (candidates.length) opening = Number(candidates[0][0]);
  const item = {
    id: id(), cardId: record?.id, title: record ? title(record) : '新对话',
    profile: state.profiles.find(option => option.id === meta.recommended)?.id || chat()?.profile || state.profiles[0]?.id || '',
    messages: [], draft: ''
  };
  if (candidates.length) {
    item.messages.push({ role: 'assistant', content: greetings(card)[opening], opening: true });
    for (const message of meta.openingMessages?.[opening] || []) {
      if (typeof message.content === 'string' && message.content.trim()) item.messages.push({
        role: message.role === 'user' ? 'user' : 'assistant', content: message.content, opening: true
      });
    }
  }
  await persist('chats', item);
  currentChat = item.id;
  await navigate('chat');
}

function interactionFields(meta) {
  return { ...(meta.interaction?.status ? { 状态栏: ['时间', '地点', '心情'] } : {}),
    ...(meta.interaction?.relation ? { 关系面板: ['好感度', '关系阶段'] } : {}),
    ...(meta.interaction?.inventory ? { 背包: ['物品'] } : {}),
    ...(meta.interaction?.choices ? { 剧情选项: '2–4 个短字符串组成的数组' } : {}),
    ...Object.fromEntries((meta.panels || []).filter(item => item.name?.trim()).map(item => [item.name.trim(), lines(item.fields)])) };
}

function chatPrompt(item, record, panels) {
  if (!record) return item.messages.map(({ role, content }) => ({ role, content }));
  const card = record.card.data;
  const depth = Math.min(50, Math.max(1, Number(card.character_book?.scan_depth) || 8));
  const recent = item.messages.slice(-depth).map(message => message.content).join('\n');
  const matches = (keys, sensitive) => keys?.some(key => key.trim() &&
    (sensitive ? recent.includes(key) : recent.toLowerCase().includes(key.toLowerCase())));
  const lore = (card.character_book?.entries || [])
    .filter(entry => entry.enabled && entry.content && (entry.constant ||
      (matches(entry.keys, entry.case_sensitive) && (!entry.selective || matches(entry.secondary_keys, entry.case_sensitive)))))
    .sort((a, b) => a.insertion_order - b.insertion_order);
  const text = entries => entries.slice(0, 20).map(entry => entry.content).join('\n').slice(0, 12000);
  const role = [
    '扮演角色 ' + title(record), card.system_prompt,
    text(lore.filter(entry => entry.position === 'before_char')), card.description,
    card.personality && '性格：' + card.personality, card.scenario && '场景：' + card.scenario,
    card.mes_example && '示例对话：\n' + card.mes_example, text(lore.filter(entry => entry.position !== 'before_char'))
  ];
  if (Object.keys(panels).length) role.push('在正常回复之后另起一行写 [[面板]]，紧接一个合法 JSON 对象。使用下列字段更新互动面板：' +
    JSON.stringify(panels) + '。上一轮状态：' + JSON.stringify(item.panels || {}));
  const substitute = content => content.replace(/\{\{char\}\}/gi, () => title(record)).replace(/\{\{user\}\}/gi, () => '你');
  const messages = item.messages.map(({ role, content }) => ({ role, content: substitute(content) }));
  if (card.post_history_instructions) {
    const last = messages.pop();
    if (last) messages.push({ ...last, content: last.content + '\n\n[角色补充指令]\n' + substitute(card.post_history_instructions) });
  }
  return [{ role: 'system', content: substitute(role.filter(Boolean).join('\n\n')) }, ...messages];
}

async function send(retry = false) {
  if (pending) return;
  const item = chat();
  if (!item) return;
  const selected = state.profiles.find(option => option.id === item.profile);
  if (!selected?.model) throw Error('请先配置并选择一个有模型 ID 的服务');
  const message = capture().trim();
  if (!retry && !message) return;
  const record = linkedCard(item);
  const next = structuredClone(item);
  if (!retry) {
    next.messages.push({ role: 'user', content: message });
    if (!record && next.title === '新对话') next.title = message.replace(/\s+/g, ' ').slice(0, 32);
    next.draft = '';
  }
  const request = { id: id(), chatId: item.id, text: '' };
  pending = request;
  try {
    await persist('chats', next);
    render(true);
    const fields = interactionFields(record?.card.data.extensions[NS] || {});
    const answer = await api.complete(request.id, selected, chatPrompt(next, record, fields), true);
    const separator = Object.keys(fields).length ? answer.indexOf('[[面板]]') : -1;
    if (separator > -1) {
      try {
        const result = JSON.parse(answer.slice(separator + '[[面板]]'.length).trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi, ''));
        next.panels = Object.fromEntries(Object.entries(result).filter(([name]) => Object.hasOwn(fields, name)));
      } catch { /* Keep the previous panel state when a model emits invalid JSON. */ }
    }
    const reply = (separator === -1 ? answer : answer.slice(0, separator)).trim();
    if (!reply) throw Error('模型没有生成对话正文');
    next.messages.push({ role: 'assistant', content: reply });
    await persist('chats', next);
  } catch (error) {
    if (request.stopping) {
      const partial = request.text.split('[[面板]]')[0].trim();
      if (partial) {
        next.messages.push({ role: 'assistant', content: partial });
        await persist('chats', next);
      }
      show('已停止生成');
    } else throw error;
  } finally {
    pending = undefined;
    render(true);
  }
}

function profilePayload() {
  const { key, clear, available, ...rest } = profile;
  return { ...rest, base: rest.base.trim(), ...(clear ? { key: '' } : key ? { key: key.trim() } : {}) };
}

async function writingAI(prompt) {
  const item = state.profiles.find(option => option.id === local().recommended && option.model) ||
    state.profiles.find(option => option.model);
  if (!item) throw Error('请先在模型服务里配置模型');
  show('正在请求 ' + item.name + '…');
  return api.complete(id(), item, [{ role: 'user', content: prompt }], false);
}

function ensureBook() {
  return data().character_book ||= { extensions: {}, entries: [] };
}

async function galleryChoice(action) {
  const pictures = [...new Set([editor.record.avatar, ...local().gallery, ...imageGallery()].filter(Boolean))];
  if (!pictures.length) throw Error('画廊还是空的，请先上传图片');
  modal.innerHTML = '<h2>从画廊选择</h2><div class="thumbnails">' +
    pictures.map((src, index) => '<button type="button" data-action="gallery-use" data-value="' + index +
      '">' + img(src, '', '选择图片 ' + (index + 1)) + '</button>').join('') + '</div><div>' +
      button('取消', 'modal-close') + '</div>';
  modal.gallery = { pictures, action };
  modal.showModal();
}

const actions = {
  'view-cards': () => navigate('cards'),
  'view-models': () => navigate('models'),
  'new-quick': () => openEditor(null),
  'new-pro': () => openEditor(null, 'pro'),
  edit: key => openEditor(state.library.cards.find(record => record.id === key), 'pro'),
  import: async () => {
    const records = await api.pick('card');
    for (const record of records) await persist('cards', { ...record, id: id(), updated: Date.now() });
    if (records.length) show('已导入 ' + records.length + ' 张角色卡');
    render();
  },
  'toggle-mode': () => { editor.mode = editor.mode === 'quick' ? 'pro' : 'quick'; render(true); },
  step: async value => { await flushEditor(); editor.step = Number(value); render(true); },
  save: async () => { await flushEditor(true); show('角色卡已保存'); render(); },
  'save-exit': async () => { await flushEditor(true); await navigate('cards'); },
  export: async format => {
    if (!data().name.trim() && format !== 'book') throw Error('请先填写角色名');
    await flushEditor();
    if (await api.exportFile(editor.record, format)) show('已导出');
  },
  'delete-card': async () => {
    if (!await ask('删除角色卡', '<p>将从资料库删除这张角色卡，已有聊天记录仍可查看。</p>', '删除')) return;
    await flushEditor();
    state.library = await api.remove('cards', editor.record.id);
    editor = undefined;
    await navigate('cards');
  },
  'new-chat': () => newChat(),
  'chat-card': key => newChat(state.library.cards.find(record => record.id === key)),
  'chat-editor': async () => { await flushEditor(true); await newChat(editor.record); },
  'switch-chat': async key => {
    if (currentChat === key) return;
    const previous = chat();
    const draft = capture();
    if (previous && !pending && draft !== (previous.draft || '')) await persist('chats', { ...previous, draft });
    currentChat = key;
    render(true);
  },
  'delete-chat': async () => {
    if (pending) throw Error('请先结束生成');
    if (!await ask('删除这段对话', '<p>这段聊天记录会从资料库移除。</p>', '删除')) return;
    state.library = await api.remove('chats', currentChat);
    currentChat = state.library.chats[0]?.id;
    render(true);
  },
  send: () => send(),
  retry: () => send(true),
  stop: async () => { if (pending) { pending.stopping = true; await api.stop(pending.id); } },
  suggest: value => {
    const input = main.querySelector('#composer');
    if (!input.disabled) { input.value = value; input.focus(); }
  },
  directory: async () => {
    if (pending) throw Error('请先结束生成');
    await queue;
    const result = await api.chooseDirectory();
    if (!result) return;
    state = result;
    currentChat = state.library.chats[0]?.id;
    editor = undefined;
    render();
    show('数据目录已切换');
  },
  'directory-open': () => api.openDirectory(),
  'profile-deepseek': () => editProfile({ name: 'DeepSeek 官方', base: 'https://api.deepseek.com', model: 'deepseek-flash' }),
  'profile-local': () => editProfile({ name: '本地 Ollama', base: 'http://localhost:11434/v1', model: '' }),
  'profile-new': () => editProfile({ name: '', base: '', model: '' }),
  'profile-edit': key => editProfile(state.profiles.find(item => item.id === key)),
  'profile-cancel': () => { profile = undefined; render(); },
  'profile-models': async () => {
    const config = profile;
    const result = await api.models(profilePayload());
    if (profile !== config) return;
    profile.available = result;
    if (!profile.model && result.length === 1) profile.model = result[0];
    render();
    show(result.length ? '已获取 ' + result.length + ' 个模型' : '服务未列出模型，请手动填写');
  },
  'profile-test': async () => {
    show('正在请求模型…');
    const result = await api.complete(id(), profilePayload(), [{ role: 'user', content: '请简短回复：连接成功。' }], false);
    show('模型回复：' + result.slice(0, 150));
  },
  'profile-save': async () => { state.profiles = await api.saveProfile(profilePayload()); profile = undefined; render(); show('模型服务已保存'); },
  'profile-delete': async key => {
    if (!await ask('移除模型服务', '<p>移除后，可在已有对话中选择其他模型。</p>', '移除')) return;
    state.profiles = await api.removeProfile(key);
    if (profile?.id === key) profile = undefined;
    render();
  },
  avatar: () => addImages('avatar'),
  cover: () => addImages('cover'),
  gallery: () => addImages('gallery'),
  'avatar-gallery': () => galleryChoice('avatar'),
  'gallery-gallery': () => galleryChoice('gallery'),
  'generate-avatar': () => generatePicture('avatar'),
  'generate-image': () => generatePicture('gallery'),
  'modal-close': () => modal.close(),
  'gallery-use': value => {
    const { pictures, action } = modal.gallery;
    setImages(action, [pictures[Number(value)]]);
    modal.close();
  },
  'remove-cover': () => { delete local().cover; updateEditor(); },
  'remove-image': value => { local().gallery.splice(Number(value), 1); updateEditor(); },
  'description-template': () => {
    data().description += (data().description ? '\n\n' : '') + '【身份与背景】\n\n【目标与动机】\n\n【能力与限制】\n\n【说话方式】\n';
    updateEditor();
  },
  'prompt-template': value => {
    const [name, prompt] = templates[Number(value)];
    data().system_prompt += (data().system_prompt ? '\n' : '') + '[' + name + '] ' + prompt;
    updateEditor();
  },
  'generate-description': async () => {
    const session = editor;
    const result = await writingAI('根据以下角色资料撰写中文角色背景与行为描述，只输出正文。\n角色名：' + data().name + '\n已有资料：' + data().description);
    if (editor !== session) return;
    if (await ask('AI 生成描述', '<p>' + escape(result) + '</p>', '追加到详细描述')) {
      data().description += (data().description ? '\n\n' : '') + result.trim();
      updateEditor();
    }
  },
  'extract-features': async () => {
    const record = editor;
    const source = [data().description, data().creator_notes].filter(Boolean).join('\n');
    if (!source.trim()) throw Error('请先填写角色介绍或详细描述');
    const fields = featureFields.filter(([key]) => key !== 'age');
    const result = await writingAI('从这段描述提取明确写出的角色外貌，未知留空，不要推测年龄。只返回 JSON 对象，各值为简短中文字符串。键名：' +
      fields.map(([key, label]) => key + '=' + label).join('，') + '\n' + source);
    if (record !== editor) return;
    const json = JSON.parse(result.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi, ''));
    generatedFeatures = Object.fromEntries(fields.filter(([key]) => typeof json[key] === 'string' && json[key].trim())
      .map(([key]) => [key, json[key].trim().slice(0, 60)]));
    if (!Object.keys(generatedFeatures).length) throw Error('描述中没有提取到明确的角色特征');
    if (await ask('采纳人物特征', fields.filter(([key]) => generatedFeatures[key]).map(([key, label]) =>
      '<p><b>' + label + '</b> · ' + escape(generatedFeatures[key]) + '</p>').join(''), '采纳')) {
      Object.assign(local().features.character, generatedFeatures);
      updateEditor();
    }
  },
  'add-opening': () => { data().alternate_greetings.push(''); updateEditor(); },
  'remove-opening': value => {
    const index = Number(value);
    data().alternate_greetings.splice(index - 1, 1);
    local().openingMessages = Object.fromEntries(Object.entries(local().openingMessages)
      .filter(([key]) => Number(key) !== index).map(([key, messages]) => [Number(key) > index ? Number(key) - 1 : key, messages]));
    updateEditor();
  },
  'add-opening-message': value => {
    (local().openingMessages[value] ||= []).push({ role: 'assistant', content: '' });
    updateEditor();
  },
  'remove-opening-message': value => {
    const [index, message] = value.split(':').map(Number);
    local().openingMessages[index].splice(message, 1);
    updateEditor();
  },
  'add-panel': () => { local().panels.push({ name: '', fields: '' }); updateEditor(); },
  'remove-panel': value => { local().panels.splice(Number(value), 1); updateEditor(); },
  'add-entry': () => {
    const entries = ensureBook().entries;
    entries.push({ name: '', keys: [], content: '', enabled: true, constant: false, insertion_order: entries.length, extensions: {} });
    updateEditor();
  },
  'remove-entry': value => { ensureBook().entries.splice(Number(value), 1); updateEditor(); },
  'import-book': async () => {
    const books = await api.pick('book');
    if (!books.length) return;
    if (!data().character_book) data().character_book = { ...books[0], entries: [] };
    const entries = ensureBook().entries;
    // IDs in embedded books are scoped to the book. Avoid duplicating IDs when appending.
    let nextId = Math.max(-1, ...entries.map(entry => Number.isInteger(entry.id) ? entry.id : -1)) + 1;
    entries.push(...books.flatMap(item => item.entries.map(entry => ({ ...entry, id: nextId++ }))));
    updateEditor();
  },
  'reset-style': () => { local().style = {}; updateEditor(); }
};

function editProfile(item) {
  profile = { id: id(), ...item };
  render(true);
}

function updateEditor() {
  editorChanged();
  render();
}

function setImages(kind, pictures) {
  if (!pictures.length) return;
  if (kind === 'cover') local().cover = pictures[0];
  else if (kind === 'avatar') editor.record.avatar = pictures[0];
  else local().gallery = [...new Set([...local().gallery, ...pictures])];
  updateEditor();
}

async function addImages(kind) {
  const record = editor;
  const images = await api.pick('image');
  if (record === editor) setImages(kind, images);
}

async function generatePicture(kind) {
  const session = editor;
  const profile = state.profiles.find(item => item.id === local().recommended && item.imageModel) ||
    state.profiles.find(item => item.imageModel);
  if (!profile) throw Error('请先在模型服务添加支持生图的服务和生图模型 ID');
  const label = kind === 'avatar' ? '角色头像' : '角色插画';
  const describe = values => featureFields.map(([key, name]) => values?.[key] ? name + '：' + values[key] : '').filter(Boolean).join('，');
  const features = local().features;
  const prompt = [label, data().name, describe(features.character),
    kind === 'gallery' && describe(features.player) ? '如画面需要主人公，外貌为' + describe(features.player) : '',
    features.style ? '画风：' + features.style : ''].filter(Boolean).join('\n');
  if (!await ask('生成' + label,
    '<p class="help">将发送到 ' + escape(profile.name) + '。可编辑本次生图提示词。</p><textarea aria-label="生图提示词">' +
    escape(prompt) + '</textarea>', '开始生成')) return;
  const input = modal.querySelector('textarea').value.trim();
  if (!input) throw Error('请输入生图提示词');
  await flushEditor();
  show('正在生成' + label + '…');
  const result = await api.image(profile, input);
  if (session !== editor || view !== 'editor') return;
  setImages(kind, [result]);
  show('已将图片加入角色卡');
}

function bind(element, key) {
  const [group, ...parts] = key.split('.');
  if (group === 'dialog') return;
  const value = element.type === 'checkbox' ? element.checked : element.value;
  if (group === 'chat') {
    const item = chat();
    if (item && !pending) persist('chats', { ...item, profile: value, draft: capture() }).then(() => render()).catch(failure);
    return;
  }
  const root = { p: () => profile, d: data, e: local }[group]?.();
  if (!root) return;
  const property = parts.at(-1);
  const parent = parts.slice(0, -1).reduce((item, prop) => item[prop], root);
  parent[property] = ['tags', 'keys'].includes(property) ? lines(value)
    : property === 'suggestions' ? value.split('\n').map(item => item.trim()).filter(Boolean) : value;
  if (group === 'p') {
    if (property === 'base') profile.available = undefined;
    return;
  }
  if (property === 'name' && key === 'd.name') document.querySelector('#editor-name').textContent = title(editor.record);
  if (parts[0] === 'style') document.querySelector('#style-preview').className = 'style-preview ' + styleClasses(local().style);
  editorChanged();
}

document.addEventListener('click', event => {
  const target = event.target.closest('button');
  if (!target) return;
  const { action, value, view: next } = target.dataset;
  if (next) navigate(next).catch(failure);
  if (!action || !actions[action]) return;
  target.disabled = true;
  Promise.resolve().then(() => actions[action](value)).catch(failure).finally(() => { target.disabled = false; });
});

document.addEventListener('input', event => {
  const element = event.target;
  if (element.id === 'card-search') {
    search = element.value;
    document.querySelector('#card-grid').innerHTML = cardGrid();
  }
  if (element.dataset.bind && element.tagName !== 'SELECT' && element.type !== 'checkbox') bind(element, element.dataset.bind);
});

document.addEventListener('change', event => {
  const element = event.target;
  if (element.dataset.bind && (element.tagName === 'SELECT' || element.type === 'checkbox')) bind(element, element.dataset.bind);
});

document.addEventListener('keydown', event => {
  if (event.target.id === 'composer' && event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
    event.preventDefault();
    send().catch(failure);
  }
});

api.deltas((key, delta) => {
  if (pending?.id !== key) return;
  pending.text += delta;
  const stream = document.querySelector('#stream');
  if (!stream) return;
  const container = document.querySelector('.messages');
  const nearBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 100;
  stream.textContent = pending.text.split('[[面板]]')[0];
  if (nearBottom) container.scrollTop = container.scrollHeight;
});

api.onClosing(async () => {
  try {
    await flushEditor();
    const item = chat();
    const draft = capture();
    if (view === 'chat' && item && !pending && draft !== (item.draft || '')) {
      await persist('chats', { ...item, draft });
    }
    await api.confirmClose();
  } catch (error) {
    failure(error);
    await api.cancelClose();
  }
});

api.load().then(result => {
  state = result;
  currentChat = state.library.chats[0]?.id;
  render();
}).catch(error => {
  failure(error);
  view = 'storage';
  render();
});

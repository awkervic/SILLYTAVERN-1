const { inflateSync } = require('node:zlib');

const signature = Buffer.from('89504e470d0a1a0a', 'hex');
const namespace = 'tavern_manager';
const textFields = [
  'name', 'description', 'personality', 'scenario', 'first_mes', 'mes_example',
  'creator_notes', 'system_prompt', 'post_history_instructions', 'creator', 'character_version'
];
const object = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const list = value => Array.isArray(value) ? value.filter(item => typeof item === 'string') : [];

function normalize(input) {
  const source = object(input?.data || input);
  if (!Object.keys(source).some(key => textFields.includes(key))) throw Error('文件中没有可识别的角色卡数据');
  const extras = input.data ? input : {};
  const data = { ...source };
  for (const key of textFields) data[key] = typeof source[key] === 'string' ? source[key] : '';
  data.tags = list(source.tags);
  data.alternate_greetings = list(source.alternate_greetings);
  data.extensions = object(source.extensions);
  if (source.character_book) data.character_book = book(source.character_book);
  const v3 = extras.spec === 'chara_card_v3';
  return { ...extras, spec: v3 ? 'chara_card_v3' : 'chara_card_v2', spec_version: v3 ? '3.0' : '2.0', data };
}

function book(input) {
  const source = object(input?.data?.character_book || input?.character_book || input);
  if (!source.entries || typeof source.entries !== 'object') throw Error('世界书缺少 entries');
  const entries = Object.values(source.entries).filter(entry => entry && typeof entry === 'object');
  return {
    ...source, extensions: object(source.extensions),
    entries: entries.map((entry, index) => ({
      ...entry,
      keys: list(entry.keys ?? entry.key),
      secondary_keys: list(entry.secondary_keys ?? entry.keysecondary),
      content: typeof entry.content === 'string' ? entry.content : '',
      enabled: entry.enabled ?? !entry.disable,
      insertion_order: entry.insertion_order ?? entry.order ?? index,
      name: entry.name ?? entry.comment ?? '',
      extensions: {
        ...object(entry.extensions),
        ...(entry.selectiveLogic == null ? {} : { selectiveLogic: entry.selectiveLogic }),
        ...(entry.position == null || typeof entry.position === 'string' ? {} : { position: entry.position })
      },
      position: typeof entry.position === 'string' ? entry.position : entry.position === 0 ? 'before_char' : 'after_char'
    }))
  };
}

function* chunks(png) {
  if (!png.subarray(0, 8).equals(signature)) throw Error('无效的 PNG 文件');
  for (let offset = 8; offset + 12 <= png.length;) {
    const length = png.readUInt32BE(offset);
    const end = offset + length + 12;
    if (end > png.length) throw Error('PNG 文件不完整');
    const type = png.toString('ascii', offset + 4, offset + 8);
    yield { type, raw: png.subarray(offset, end), data: png.subarray(offset + 8, end - 4) };
    if (type === 'IEND') return;
    offset = end;
  }
  throw Error('PNG 文件缺少结束块');
}

function readPng(png) {
  const cards = {};
  for (const { type, data } of chunks(png)) {
    const separator = data.indexOf(0);
    if (separator === -1 || !['tEXt', 'zTXt', 'iTXt'].includes(type)) continue;
    const key = data.toString('ascii', 0, separator);
    if (key !== 'ccv3' && key !== 'chara') continue;
    try {
      let value = data.subarray(separator + 1);
      if (type === 'iTXt') {
        const compressed = value[0] === 1;
        const languageEnd = value.indexOf(0, 2);
        const translationEnd = value.indexOf(0, languageEnd + 1);
        if (languageEnd < 0 || translationEnd < 0) continue;
        value = value.subarray(translationEnd + 1);
        if (compressed) value = inflateSync(value, { maxOutputLength: 40_000_000 });
      }
      if (type === 'zTXt') value = inflateSync(value.subarray(1), { maxOutputLength: 40_000_000 });
      const json = value.toString('utf8').trim();
      cards[key] = normalize(JSON.parse(json.startsWith('{') ? json : Buffer.from(json, 'base64').toString('utf8')));
    } catch { /* An alternate card chunk may still be readable. */ }
  }
  if (!cards.ccv3 && !cards.chara) throw Error('这张 PNG 没有可读取的角色卡元数据');
  return cards.ccv3 || cards.chara;
}

function cardChunk(key, card) {
  const body = Buffer.from('tEXt' + key + '\0' + Buffer.from(JSON.stringify(card)).toString('base64'));
  let crc = 0xffffffff;
  for (const byte of body) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  const header = Buffer.alloc(4);
  const footer = Buffer.alloc(4);
  header.writeUInt32BE(body.length - 4);
  footer.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([header, body, footer]);
}

function writePng(png, input) {
  const card = normalize(input);
  const output = [signature];
  for (const { type, raw, data } of chunks(png)) {
    if (['tEXt', 'zTXt', 'iTXt'].includes(type) && /^(chara|ccv3)\0/.test(data.toString('ascii', 0, 7))) continue;
    if (type === 'IEND') {
      output.push(cardChunk('chara', { ...card, spec: 'chara_card_v2', spec_version: '2.0' }));
      if (card.spec === 'chara_card_v3') output.push(cardChunk('ccv3', card));
    }
    output.push(raw);
  }
  return Buffer.concat(output);
}

module.exports = { normalize, book, readPng, writePng, namespace };

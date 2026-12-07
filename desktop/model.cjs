function endpoint(base, resource) {
  const url = new URL(base);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw Error('请输入完整的 HTTP(S) API 基础地址，例如 http://localhost:11434/v1');
  }
  url.pathname = url.pathname.replace(/\/+$/, '').replace(/\/(chat\/completions|images\/generations|models)$/, '') + '/' + resource;
  return url;
}

async function request(profile, key, resource, body, signal) {
  let response;
  try {
    response = await fetch(endpoint(profile.base, resource), {
      method: body ? 'POST' : 'GET',
      headers: { ...(key ? { Authorization: 'Bearer ' + key } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body && JSON.stringify(body), redirect: 'error', signal
    });
  } catch (error) {
    if (signal.aborted) throw Error(signal.reason?.name === 'TimeoutError' ? '模型请求超时' : '已停止生成');
    throw Error('无法连接模型。请检查 API 地址、网络或本地模型服务。', { cause: error });
  }
  if (!response.ok) {
    const detail = await response.text();
    const safeDetail = key ? detail.replaceAll(key, '••••') : detail;
    throw Error('模型返回 HTTP ' + response.status + ' · ' + safeDetail.slice(0, 400));
  }
  return response;
}

async function models(profile, key) {
  const response = await request(profile, key, 'models', null, AbortSignal.timeout(15000));
  const json = await response.json();
  if (!Array.isArray(json.data)) throw Error('接口未返回 OpenAI 兼容的模型列表，可以手动填写模型 ID');
  return [...new Set(json.data.map(item => item.id).filter(id => typeof id === 'string'))].sort();
}

async function generateImage(profile, key, prompt) {
  if (!profile.imageModel) throw Error('请先在模型服务中填写生图模型 ID');
  const response = await request(profile, key, 'images/generations', {
    model: profile.imageModel, prompt, n: 1, response_format: 'b64_json'
  }, AbortSignal.timeout(180000));
  const json = await response.json();
  const encoded = json.data?.[0]?.b64_json;
  if (typeof encoded !== 'string' || !encoded.length || encoded.length > 32_000_000) {
    throw Error('生图接口需要返回有效的 b64_json 图片');
  }
  return Buffer.from(encoded, 'base64');
}

async function complete(profile, key, messages, signal, onDelta) {
  if (!profile.model?.trim()) throw Error('请先填写模型 ID');
  const response = await request(profile, key, 'chat/completions', {
    model: profile.model.trim(), messages, stream: Boolean(onDelta)
  }, signal);
  if (!response.headers.get('content-type')?.includes('text/event-stream')) {
    const json = await response.json();
    const result = json.choices?.[0]?.message?.content;
    if (typeof result !== 'string' || !result.trim()) throw Error('模型没有返回文本回复');
    return result;
  }
  let pending = '';
  let result = '';
  try {
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      pending += chunk;
      const lines = pending.split('\n');
      pending = lines.pop();
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const value = line.slice(5).trim();
        if (!value) continue;
        if (value === '[DONE]') {
          if (!result.trim()) throw Error('模型没有返回文本回复');
          return result;
        }
        const json = JSON.parse(value);
        if (json.error) throw Error('模型在生成过程中报告错误');
        const delta = json.choices?.[0]?.delta?.content;
        if (typeof delta === 'string') {
          result += delta;
          onDelta?.(delta);
        }
      }
    }
  } catch (error) {
    if (signal.aborted) throw Error(signal.reason?.name === 'TimeoutError' ? '模型请求超时' : '已停止生成');
    throw error;
  }
  if (!result.trim()) throw Error('模型没有返回文本回复');
  return result;
}

module.exports = { endpoint, models, complete, generateImage };

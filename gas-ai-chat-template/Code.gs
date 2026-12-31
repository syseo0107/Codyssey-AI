/**
 * ============================================================================
 *  나만의 AI 채팅 (Claude + GPT) — Google Apps Script 백엔드
 * ============================================================================
 *  이 파일이 하는 일
 *    1) 웹 앱 화면(Index.html)을 브라우저에 보여 줍니다.            → doGet
 *    2) API 키를 "내 Google 계정 전용 저장소"에 저장/조회/삭제합니다. → saveApiKeys 등
 *    3) Claude(Anthropic) / GPT(OpenAI) API를 대신 호출합니다.        → sendChat
 *
 *  ⚠️ 이 파일 어디에도 API 키를 직접 적지 마세요.
 *     키는 배포한 웹 앱 화면의 [API 키] 버튼에서 입력합니다.
 *
 *  함수 이름 끝에 밑줄(_)이 붙은 함수는 "비공개 함수"입니다.
 *  Apps Script 규칙상 브라우저(화면)에서 직접 호출할 수 없어 더 안전합니다.
 * ============================================================================
 */


// ============================================================================
//  1. 설정  ── 초보자가 바꿔 볼 만한 값은 전부 여기에 모여 있습니다.
// ============================================================================

/** 브라우저 탭과 화면 왼쪽 위에 표시되는 앱 이름 */
const APP_TITLE = '나만의 AI 채팅';

/**
 * 다른 웹사이트(구글 사이트 도구, 노션 등) 안에 이 앱을 "끼워 넣기(iframe)" 할지 여부.
 *  - false(권장): 끼워 넣기 금지. 남의 사이트가 내 앱을 몰래 덮어씌우는 공격(클릭재킹)을 막습니다.
 *  - true       : 끼워 넣기 허용. 꼭 필요한 경우에만 바꾸세요.
 */
const ALLOW_EMBEDDING = false;

/** 한 번의 답변이 가질 수 있는 최대 길이(토큰). 길게 생각하는 모델은 "생각"에도 이 한도를 씁니다. */
const MAX_OUTPUT_TOKENS = 16000;

/**
 * AI에게 함께 보내는 "이전 대화"의 최대 메시지 수.
 * 대화가 길어질수록 매번 보내는 양(=요금)이 늘어나므로, 이 개수를 넘으면
 * 가장 오래된 메시지부터 HISTORY_TRIM_STEP개씩 묶어서 제외합니다.
 * (묶어서 제외하는 이유: 앞부분이 자주 바뀌지 않아야 Claude의 프롬프트 캐시 할인이 적용됩니다.)
 */
const MAX_HISTORY_MESSAGES = 60;
const HISTORY_TRIM_STEP = 20;

/** Claude API 버전 헤더 값 */
const ANTHROPIC_VERSION = '2023-06-01';

/** Claude의 "안전 필터 거절 시 대체 모델로 자동 재시도(fallbacks)" 기능에 필요한 베타 헤더 값 */
const ANTHROPIC_FALLBACK_BETA = 'server-side-fallback-2026-07-01';

/**
 * 어느 서버의 API 키를 쓰는지 고릅니다.
 *  - 'official' : Anthropic, OpenAI에서 직접 발급받은 키
 *  - 'codyssey' : Codyssey 교육 과정에서 받은 키 (Codyssey API 중계 서버로 보냅니다)
 */
const API_SERVER = 'official';

/** 서버별 API 주소 */
const API_URLS = {
  official: {
    anthropic: 'https://api.anthropic.com/v1/messages',
    openai: 'https://api.openai.com/v1/chat/completions'
  },
  codyssey: {
    anthropic: 'https://copa.codyssey.kr/v1/messages',
    openai: 'https://copa.codyssey.kr/v1/chat/completions'
  }
};
const ANTHROPIC_URL = API_URLS[API_SERVER].anthropic;
const OPENAI_URL = API_URLS[API_SERVER].openai;

/**
 * 화면의 모델 선택 목록.
 *   provider : 'anthropic'(Claude) 또는 'openai'(GPT)
 *   id       : API에 보내는 정확한 모델 ID (오타가 있으면 "모델을 찾을 수 없음" 오류가 납니다)
 *   label    : 화면에 보이는 이름
 *   extra    : (선택) 요청에 덧붙일 부가 옵션. 이 옵션 때문에 요청이 거절(HTTP 400)되면
 *              옵션을 빼고 자동으로 한 번 더 시도하므로, 잘 모르면 그대로 두세요.
 *
 * 새 모델이 나오면 아래에 한 줄을 추가하거나, 화면의 "＋ 모델 직접 입력…"을 쓰면 됩니다.
 * (2026년 12월 기준 목록입니다. 수정 후에는 README의 "코드를 고친 뒤 다시 배포하기"를 따라 주세요.)
 */
const OFFICIAL_MODELS = [
  // ── Claude (Anthropic) ──────────────────────────────────────────────────
  //   output_config.effort : 답하기 전에 얼마나 깊이 생각할지(low < medium < high). 낮을수록 빠르고 저렴합니다.
  //   fallbacks            : 안전 필터가 요청을 거절하면 Anthropic이 권장하는 다른 모델로 자동 재시도합니다.
  //   cache_control        : 대화 앞부분을 캐시해 이어지는 대화의 입력 요금을 줄입니다.
  {
    provider: 'anthropic', id: 'claude-opus-5-6', label: 'Claude Opus 5.6 · 추천',
    extra: { output_config: { effort: 'medium' }, fallbacks: 'default', cache_control: { type: 'ephemeral' } }
  },
  {
    provider: 'anthropic', id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6 · 빠르고 저렴',
    extra: { output_config: { effort: 'low' }, fallbacks: 'default', cache_control: { type: 'ephemeral' } }
  },
  {
    provider: 'anthropic', id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 · 가장 저렴',
    extra: { cache_control: { type: 'ephemeral' } }
  },
  {
    provider: 'anthropic', id: 'claude-fable-5-2', label: 'Claude Fable 5.2 · 최고 성능(고가)',
    extra: { output_config: { effort: 'medium' }, fallbacks: 'default', cache_control: { type: 'ephemeral' } }
  },

  // ── GPT (OpenAI) ────────────────────────────────────────────────────────
  { provider: 'openai', id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol · 추천' },
  { provider: 'openai', id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra · 최고 성능(고가)' },
  { provider: 'openai', id: 'gpt-6-luna', label: 'GPT-6 Luna · 가장 저렴' }
];

/**
 * Codyssey API에서 쓸 수 있는 모델 목록 (API_SERVER가 'codyssey'일 때 표시).
 * Gemini 모델도 OpenAI 방식으로 호출하므로 provider가 'openai'입니다.
 */
const CODYSSEY_MODELS = [
  { provider: 'openai', id: 'gpt-5.4-mini', label: 'GPT-5.4 mini' },
  { provider: 'openai', id: 'gpt-5-mini', label: 'GPT-5 mini' },
  { provider: 'openai', id: 'gpt-5.4', label: 'GPT-5.4' },
  { provider: 'openai', id: 'gpt-5.5', label: 'GPT-5.5' },
  { provider: 'openai', id: 'gemini-3-flash', label: 'Gemini 3 Flash' },
  { provider: 'openai', id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash Lite' },
  { provider: 'openai', id: 'gemini-3.1-pro', label: 'Gemini 3.1 Pro' },
  { provider: 'anthropic', id: 'claude-sonnet-4', label: 'Claude Sonnet 4' },
  { provider: 'anthropic', id: 'claude-haiku-4', label: 'Claude Haiku 4' },
  { provider: 'anthropic', id: 'claude-opus-4-8', label: 'Claude Opus 4.8' },
  { provider: 'anthropic', id: 'claude-opus-4-7', label: 'Claude Opus 4.7' }
];

const MODELS = API_SERVER === 'codyssey' ? CODYSSEY_MODELS : OFFICIAL_MODELS;

/** 처음 접속했을 때 선택되어 있을 모델 (위 목록에 있는 것이어야 합니다) */
const DEFAULT_MODEL = API_SERVER === 'codyssey'
  ? { provider: 'openai', id: 'gpt-5.4-mini' }
  : { provider: 'anthropic', id: 'claude-opus-5-6' };

/** 제공사별 정보. propertyKey는 키를 저장할 때 쓰는 이름입니다. */
const PROVIDERS = API_SERVER === 'codyssey' ? {
  anthropic: { name: 'Codyssey(Anthropic 방식)', propertyKey: 'CODYSSEY_ANTHROPIC_API_KEY' },
  openai: { name: 'Codyssey(OpenAI 방식)', propertyKey: 'CODYSSEY_OPENAI_API_KEY' }
} : {
  anthropic: { name: 'Anthropic(Claude)', propertyKey: 'ANTHROPIC_API_KEY' },
  openai: { name: 'OpenAI(GPT)', propertyKey: 'OPENAI_API_KEY' }
};


// ============================================================================
//  2. 웹 앱 화면 보여 주기
// ============================================================================

/**
 * 누군가 웹 앱 주소(URL)를 열면 Google이 자동으로 실행하는 함수입니다.
 * Index.html 파일을 읽어 화면으로 돌려줍니다.
 *
 * @param {Object} e 주소 뒤에 붙은 값 등 요청 정보(이 앱에서는 사용하지 않습니다)
 * @return {HtmlOutput} 브라우저에 보여 줄 화면
 */
function doGet(e) {
  const output = HtmlService.createHtmlOutputFromFile('Index')
    .setTitle(APP_TITLE)
    // 휴대폰에서도 글자가 작게 보이지 않도록 화면 폭에 맞춥니다.
    // (Apps Script는 HTML 파일 안의 viewport 메타 태그를 무시하므로 반드시 여기서 설정해야 합니다.)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');

  // 다른 사이트 안에 끼워 넣기(iframe) 허용 여부 — 위쪽 ALLOW_EMBEDDING 설정을 따릅니다.
  output.setXFrameOptionsMode(
    ALLOW_EMBEDDING
      ? HtmlService.XFrameOptionsMode.ALLOWALL
      : HtmlService.XFrameOptionsMode.DEFAULT
  );

  return output;
}

/**
 * 화면이 처음 열릴 때 필요한 정보를 한 번에 돌려줍니다.
 * (모델 목록, 기본 모델, API 키 등록 여부)
 *
 * @return {Object} { title, server, models, defaultModel, keyStatus }
 */
function getInitialData() {
  return {
    title: APP_TITLE,
    server: API_SERVER,
    // 화면에는 표시용 정보만 보냅니다(부가 옵션 extra는 서버에서만 사용).
    models: MODELS.map(function (m) {
      return { provider: m.provider, id: m.id, label: m.label };
    }),
    defaultModel: DEFAULT_MODEL,
    keyStatus: getApiKeyStatus()
  };
}


// ============================================================================
//  3. API 키 관리
// ----------------------------------------------------------------------------
//  키는 PropertiesService의 "사용자 속성(UserProperties)"에 저장합니다.
//   - 코드나 브라우저에는 키가 남지 않습니다.
//   - 이 스크립트를 "실행하는 Google 계정"만 읽을 수 있는 저장소입니다.
//   - 웹 앱을 [실행: 나 / 액세스: 나만]으로 배포하면 → 나만 읽고 쓸 수 있습니다.
// ============================================================================

/**
 * API 키가 등록되어 있는지 알려 줍니다.
 * 보안을 위해 키 원문은 절대 돌려주지 않고, "등록 여부"와 "가려진 미리보기"만 돌려줍니다.
 *
 * @return {Object} 예) { anthropic: { saved: true, masked: 'sk-ant-…AbCd' }, openai: { saved: false, masked: '' } }
 */
function getApiKeyStatus() {
  const props = PropertiesService.getUserProperties();
  const status = {};
  Object.keys(PROVIDERS).forEach(function (provider) {
    const key = props.getProperty(PROVIDERS[provider].propertyKey) || '';
    status[provider] = { saved: key.length > 0, masked: key ? maskKey_(key) : '' };
  });
  return status;
}

/**
 * 화면의 설정 창에서 입력한 API 키를 저장합니다.
 * 비워 둔 칸은 "변경 없음"으로 처리하므로, 한쪽 키만 입력해도 됩니다.
 *
 * @param {Object} keys 예) { anthropic: 'sk-ant-...', openai: '' }
 * @return {Object} { ok: true, status } 또는 { ok: false, error, status }
 */
function saveApiKeys(keys) {
  try {
    keys = keys || {};
    const toSave = {};
    const providers = Object.keys(PROVIDERS);

    for (let i = 0; i < providers.length; i++) {
      const provider = providers[i];
      const value = typeof keys[provider] === 'string' ? keys[provider].trim() : '';
      if (!value) continue; // 빈 칸 = 변경 없음

      const problem = checkKeyFormat_(provider, value);
      if (problem) return { ok: false, error: problem, status: getApiKeyStatus() };

      toSave[PROVIDERS[provider].propertyKey] = value;
    }

    if (Object.keys(toSave).length === 0) {
      return { ok: false, error: '입력된 키가 없습니다. 키를 붙여 넣은 뒤 저장해 주세요.', status: getApiKeyStatus() };
    }

    // 기존에 저장된 다른 값은 그대로 두고, 입력한 키만 저장(덮어쓰기)합니다.
    PropertiesService.getUserProperties().setProperties(toSave);
    return { ok: true, status: getApiKeyStatus() };
  } catch (err) {
    console.error('saveApiKeys 실패: ' + errorText_(err));
    return { ok: false, error: '키를 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.\n(상세: ' + errorText_(err) + ')', status: null };
  }
}

/**
 * 저장된 API 키 하나를 삭제합니다.
 *
 * @param {string} provider 'anthropic' 또는 'openai'
 * @return {Object} { ok: true, status } 또는 { ok: false, error, status }
 */
function deleteApiKey(provider) {
  try {
    if (!PROVIDERS[provider]) {
      return { ok: false, error: '알 수 없는 키 종류입니다.', status: getApiKeyStatus() };
    }
    PropertiesService.getUserProperties().deleteProperty(PROVIDERS[provider].propertyKey);
    return { ok: true, status: getApiKeyStatus() };
  } catch (err) {
    console.error('deleteApiKey 실패: ' + errorText_(err));
    return { ok: false, error: '키를 삭제하지 못했습니다.\n(상세: ' + errorText_(err) + ')', status: null };
  }
}

/**
 * 키를 화면에 보여 줄 때 가운데를 가립니다.  예) sk-ant-…AbCd
 * @param {string} key 키 원문
 * @return {string} 가려진 키
 */
function maskKey_(key) {
  if (key.length <= 12) return '••••';
  return key.slice(0, 7) + '…' + key.slice(-4);
}

/**
 * 붙여 넣은 키에 흔한 실수가 없는지 가볍게 확인합니다.
 * (실제로 유효한 키인지는 첫 대화를 보낼 때 API가 알려 줍니다.)
 *
 * @param {string} provider 'anthropic' 또는 'openai'
 * @param {string} key 입력한 키
 * @return {string} 문제가 있으면 안내 문구, 없으면 빈 문자열
 */
function checkKeyFormat_(provider, key) {
  const name = PROVIDERS[provider].name;

  // 키는 영문·숫자·기호로만 이루어집니다. 공백이나 한글이 섞였다면 잘못 복사한 것입니다.
  if (!/^[\x21-\x7E]+$/.test(key)) {
    return name + ' 키에 공백·줄바꿈·한글 같은 잘못된 문자가 섞여 있습니다. 키만 정확히 복사해 붙여 넣어 주세요.';
  }
  if (key.length < 20) {
    return name + ' 키가 너무 짧습니다. 키 전체를 복사했는지 확인해 주세요.';
  }
  // Codyssey 키는 공식 키와 앞 글자가 달라 아래 검사를 적용하지 않습니다.
  if (API_SERVER === 'codyssey') return '';

  // 가장 흔한 실수: 두 칸에 키를 서로 바꿔 넣는 경우
  if (provider === 'anthropic' && key.indexOf('sk-') === 0 && key.indexOf('sk-ant-') !== 0) {
    return 'Anthropic 칸에 OpenAI 키를 넣은 것 같습니다. Anthropic 키는 "sk-ant-"로 시작합니다.';
  }
  if (provider === 'openai' && key.indexOf('sk-ant-') === 0) {
    return 'OpenAI 칸에 Anthropic 키를 넣은 것 같습니다. "sk-ant-"로 시작하는 키는 Anthropic 칸에 넣어 주세요.';
  }
  return '';
}


// ============================================================================
//  4. 채팅 — 화면에서 호출하는 단 하나의 입구
// ============================================================================

/**
 * 대화 내용을 선택한 AI에게 보내고 답변을 돌려줍니다.
 *
 * 어떤 경우에도 예외를 던지지 않고 아래 두 형태 중 하나를 돌려줍니다.
 *   성공: { ok: true,  text: '답변', model: '실제로 답한 모델 ID', notices: ['참고 안내', ...] }
 *   실패: { ok: false, error: '초보자도 이해할 수 있는 한국어 안내' }
 *
 * @param {Object} request
 *   request.provider {string}  'anthropic' 또는 'openai'
 *   request.model    {string}  모델 ID
 *   request.system   {string}  시스템 프롬프트(없으면 빈 문자열)
 *   request.messages {Array}   [{ role: 'user' | 'assistant', content: '...' }, ...]  ← 지금까지의 대화 전체
 * @return {Object} 위 설명 참고
 */
function sendChat(request) {
  try {
    request = request || {};
    const provider = String(request.provider || '');
    const model = String(request.model || '').trim();

    if (!PROVIDERS[provider]) {
      return fail_('알 수 없는 AI 종류입니다. 페이지를 새로고침한 뒤 모델을 다시 선택해 주세요.');
    }
    // 모델 ID에는 영문·숫자와 몇 가지 기호만 허용합니다(이상한 값이 API로 넘어가지 않게 방지).
    if (!/^[A-Za-z0-9][A-Za-z0-9._:\-]{0,99}$/.test(model)) {
      return fail_('모델 ID 형식이 올바르지 않습니다. 모델을 다시 선택해 주세요.');
    }

    const apiKey = PropertiesService.getUserProperties().getProperty(PROVIDERS[provider].propertyKey);
    if (!apiKey) {
      return fail_(PROVIDERS[provider].name + ' API 키가 등록되어 있지 않습니다. 오른쪽 위 [API 키] 버튼에서 키를 먼저 등록해 주세요.');
    }

    const history = prepareMessages_(request.messages);
    if (history.messages.length === 0) {
      return fail_('보낼 메시지가 없습니다. 내용을 입력한 뒤 다시 전송해 주세요.');
    }

    const system = typeof request.system === 'string' ? request.system.trim() : '';
    const result = provider === 'anthropic'
      ? callClaude_(apiKey, model, system, history.messages)
      : callOpenAI_(apiKey, model, system, history.messages);

    // 오래된 메시지를 제외하고 보냈다면 사용자에게 알려 줍니다(조용히 잘라내지 않기).
    if (result.ok && history.dropped > 0) {
      result.notices.push('대화가 길어져 가장 오래된 메시지 ' + history.dropped + '개는 AI에게 전달하지 않았습니다. 주제가 바뀌었다면 [새 대화]로 시작하는 편이 더 정확하고 저렴합니다.');
    }
    return result;
  } catch (err) {
    console.error('sendChat 실패: ' + errorText_(err));
    return fail_('예상하지 못한 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.\n(상세: ' + errorText_(err) + ')');
  }
}

/**
 * 화면에서 받은 대화 목록을 API에 보내기 좋은 형태로 정리합니다.
 *  1) user / assistant 역할의, 내용이 있는 글만 남깁니다.
 *  2) 같은 역할이 연달아 나오면 하나로 합칩니다(예: 답변을 못 받은 질문 뒤에 새 질문을 보낸 경우).
 *  3) 너무 길면 오래된 메시지를 묶음 단위로 제외합니다.
 *  4) 대화는 반드시 '사용자' 글로 시작하고 '사용자' 글로 끝나야 합니다.
 *
 * @param {Array} raw 화면에서 받은 메시지 목록
 * @return {Object} { messages: 정리된 목록, dropped: 제외한 메시지 수 }
 */
function prepareMessages_(raw) {
  const list = [];
  (Array.isArray(raw) ? raw : []).forEach(function (m) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) return;
    if (typeof m.content !== 'string' || !m.content.trim()) return;

    const last = list[list.length - 1];
    if (last && last.role === m.role) {
      last.content += '\n\n' + m.content;
    } else {
      list.push({ role: m.role, content: m.content });
    }
  });

  // 마지막 글이 AI의 답변이면 답할 질문이 없는 것이므로 보낼 수 없습니다.
  if (list.length === 0 || list[list.length - 1].role !== 'user') {
    return { messages: [], dropped: 0 };
  }

  // 오래된 메시지 제외: 시작 위치를 HISTORY_TRIM_STEP의 배수로만 옮깁니다.
  let start = 0;
  if (list.length > MAX_HISTORY_MESSAGES) {
    start = Math.ceil((list.length - MAX_HISTORY_MESSAGES) / HISTORY_TRIM_STEP) * HISTORY_TRIM_STEP;
  }
  // 잘라낸 뒤 첫 글이 AI 답변이면 한 칸 더 넘겨 '사용자' 글부터 시작하게 합니다.
  while (start < list.length && list[start].role !== 'user') start++;

  return { messages: list.slice(start), dropped: start };
}


// ============================================================================
//  5. Claude (Anthropic) API 호출
// ============================================================================

/**
 * Claude Messages API를 호출합니다.
 *
 * @param {string} apiKey   Anthropic API 키
 * @param {string} model    모델 ID
 * @param {string} system   시스템 프롬프트(없으면 빈 문자열)
 * @param {Array}  messages 정리된 대화 목록
 * @return {Object} sendChat과 같은 형태의 결과
 */
function callClaude_(apiKey, model, system, messages) {
  // 꼭 필요한 값만 담은 기본 요청.
  // ※ 최신 Claude 모델은 temperature 같은 샘플링 옵션을 보내면 오류가 나므로 보내지 않습니다.
  const body = { model: model, max_tokens: MAX_OUTPUT_TOKENS, messages: messages };
  if (system) body.system = system;

  // MODELS 목록에 적어 둔 부가 옵션(extra)이 있으면 덧붙입니다.
  const preset = findModel_('anthropic', model);
  const extra = preset && preset.extra ? preset.extra : null;

  let res = postJson_(ANTHROPIC_URL, claudeHeaders_(apiKey, extra), extra ? Object.assign({}, body, extra) : body);

  // 부가 옵션 때문에 거절(400)됐을 수 있으므로, 옵션을 뺀 기본 요청으로 딱 한 번 다시 시도합니다.
  // (크레딧 부족처럼 옵션과 무관한 400이라면 두 번째도 실패하고, 그 오류를 그대로 안내합니다.)
  if (extra && res.status === 400) {
    console.warn('Claude 부가 옵션 요청이 400으로 거절되어 기본 요청으로 재시도합니다: ' + apiErrorDetail_(res.data));
    res = postJson_(ANTHROPIC_URL, claudeHeaders_(apiKey, null), body);
  }

  if (res.networkError) return fail_(explainNetworkError_('Claude', res.networkError));
  if (res.status !== 200) return fail_(explainAnthropicError_(res.status, res.data));

  const data = res.data || {};
  const notices = [];

  // 안전 필터가 답변을 거절한 경우(HTTP 200으로 오지만 내용이 비어 있을 수 있음)
  if (data.stop_reason === 'refusal') {
    return fail_('Claude가 안전 정책에 따라 이 요청에는 답하지 않았습니다. 질문 표현을 바꾸거나 다른 모델로 시도해 보세요.');
  }

  // 응답 content는 여러 "블록"의 배열입니다. 그중 글(text) 블록만 모읍니다.
  // (최신 모델은 생각(thinking) 블록 등이 함께 오므로 content[0]만 읽으면 안 됩니다.)
  const text = (Array.isArray(data.content) ? data.content : [])
    .filter(function (block) { return block && block.type === 'text' && typeof block.text === 'string'; })
    .map(function (block) { return block.text; })
    .join('');

  if (data.stop_reason === 'max_tokens') {
    if (!text.trim()) {
      return fail_('답변을 만들기 전에 최대 길이 한도에 도달했습니다. 질문을 나눠서 보내거나, Code.gs의 MAX_OUTPUT_TOKENS 값을 늘려 주세요.');
    }
    notices.push('답변이 최대 길이에 도달해 중간에 끊겼습니다. "계속"이라고 보내면 이어서 답합니다.');
  }
  if (!text.trim()) {
    return fail_('AI가 빈 답변을 보냈습니다. 다시 시도해 주세요.');
  }

  // 안전 필터 거절로 대체 모델이 대신 답했는지 확인(usage.iterations에 fallback_message가 있으면 대체 응답)
  const iterations = data.usage && Array.isArray(data.usage.iterations) ? data.usage.iterations : [];
  const usedFallback = iterations.some(function (it) { return it && it.type === 'fallback_message'; });
  if (usedFallback) {
    notices.push('선택한 모델의 안전 필터가 요청을 거절해, 대체 모델(' + (data.model || '알 수 없음') + ')이 대신 답했습니다.');
  }

  return { ok: true, text: text, model: data.model || model, notices: notices };
}

/**
 * Claude API 요청 헤더를 만듭니다.
 * @param {string} apiKey Anthropic API 키
 * @param {Object} extra  부가 옵션(없으면 null)
 * @return {Object} 헤더
 */
function claudeHeaders_(apiKey, extra) {
  const headers = {
    'x-api-key': apiKey,
    'anthropic-version': ANTHROPIC_VERSION
  };
  // fallbacks는 베타 기능이라 전용 헤더가 함께 있어야 합니다.
  if (extra && extra.fallbacks) headers['anthropic-beta'] = ANTHROPIC_FALLBACK_BETA;
  return headers;
}

/**
 * Claude API 오류를 초보자용 한국어 안내로 바꿉니다.
 * @param {number} status HTTP 응답 코드
 * @param {Object} data   응답 본문(JSON)
 * @return {string} 안내 문구
 */
function explainAnthropicError_(status, data) {
  if (API_SERVER === 'codyssey') return explainCodysseyError_('Anthropic 방식', status, data);
  const err = (data && data.error) || {};
  const type = err.type || '';
  const detail = apiErrorDetail_(data);
  let message;

  if (status === 401 || type === 'authentication_error') {
    message = 'Anthropic API 키가 올바르지 않습니다. 키가 삭제·만료되었거나 잘못 복사되었을 수 있습니다. [API 키] 버튼에서 키를 다시 등록해 주세요.';
  } else if (status === 402 || type === 'billing_error' || (status === 400 && /credit balance/i.test(detail))) {
    // 크레딧 부족은 400으로 올 때가 있어, 안내 문구에 'credit balance'가 있으면 함께 처리합니다(보조 판별).
    message = 'Anthropic 크레딧(잔액)이 부족하거나 결제 정보에 문제가 있습니다. Claude Console의 Billing 메뉴에서 크레딧을 확인·충전해 주세요. (Claude 앱 구독과 API 요금은 별개입니다.)';
  } else if (status === 403 || type === 'permission_error') {
    message = '이 키로는 해당 기능/모델을 사용할 권한이 없습니다. Claude Console에서 조직·워크스페이스 설정과 모델 사용 권한을 확인해 주세요.';
  } else if (status === 404 || type === 'not_found_error') {
    message = '선택한 Claude 모델을 찾을 수 없습니다. 모델 ID에 오타가 있거나, 지원이 종료되었거나, 내 계정에서 쓸 수 없는 모델입니다. 다른 모델을 선택해 주세요.';
  } else if (status === 413 || type === 'request_too_large') {
    message = '보내는 내용이 너무 큽니다. [새 대화]로 다시 시작하거나 메시지를 줄여 주세요.';
  } else if (status === 429 || type === 'rate_limit_error') {
    message = '요청 한도를 초과했습니다. 짧은 시간에 너무 많이 보냈거나 월 사용 한도에 도달했습니다. 잠시 후 다시 시도하거나 Claude Console에서 한도를 확인해 주세요.';
  } else if (status === 529 || type === 'overloaded_error') {
    message = 'Claude 서버가 일시적으로 혼잡합니다. 잠시 후 다시 시도해 주세요.';
  } else if (status === 504 || type === 'timeout_error') {
    message = 'Claude가 답변을 만드는 데 시간이 너무 오래 걸렸습니다. 질문을 나눠서 보내거나 더 빠른 모델을 선택해 주세요.';
  } else if (status >= 500) {
    message = 'Claude 서버에 일시적인 문제가 있습니다. 잠시 후 다시 시도해 주세요.';
  } else if (status === 400) {
    message = 'Claude API가 요청을 받아들이지 않았습니다. 대화가 너무 길거나 모델 설정이 맞지 않을 수 있습니다. [새 대화]로 다시 시작하거나 다른 모델을 선택해 보세요.';
  } else {
    message = 'Claude API 요청이 실패했습니다.';
  }
  return withDetail_(message, status, detail);
}


// ============================================================================
//  6. GPT (OpenAI) API 호출
// ============================================================================

/**
 * OpenAI Chat Completions API를 호출합니다.
 *
 * @param {string} apiKey   OpenAI API 키
 * @param {string} model    모델 ID
 * @param {string} system   시스템 프롬프트(없으면 빈 문자열)
 * @param {Array}  messages 정리된 대화 목록
 * @return {Object} sendChat과 같은 형태의 결과
 */
function callOpenAI_(apiKey, model, system, messages) {
  // OpenAI는 시스템 프롬프트를 대화 목록 맨 앞에 role: 'system'으로 넣습니다.
  const list = system ? [{ role: 'system', content: system }].concat(messages) : messages;

  // ※ 최신 GPT 모델은 max_tokens 대신 max_completion_tokens를 사용하고,
  //    temperature를 바꾸면 오류가 나는 모델이 많아 보내지 않습니다.
  const body = { model: model, messages: list, max_completion_tokens: MAX_OUTPUT_TOKENS };

  const preset = findModel_('openai', model);
  const extra = preset && preset.extra ? preset.extra : null;
  const headers = { Authorization: 'Bearer ' + apiKey };

  let res = postJson_(OPENAI_URL, headers, extra ? Object.assign({}, body, extra) : body);
  if (extra && res.status === 400) {
    console.warn('GPT 부가 옵션 요청이 400으로 거절되어 기본 요청으로 재시도합니다: ' + apiErrorDetail_(res.data));
    res = postJson_(OPENAI_URL, headers, body);
  }

  if (res.networkError) return fail_(explainNetworkError_('GPT', res.networkError));
  if (res.status !== 200) return fail_(explainOpenAIError_(res.status, res.data));

  const data = res.data || {};
  const choice = Array.isArray(data.choices) && data.choices.length > 0 ? data.choices[0] : null;
  const message = (choice && choice.message) || {};
  const notices = [];

  if (typeof message.refusal === 'string' && message.refusal) {
    return fail_('GPT가 이 요청에는 답하지 않았습니다. 질문 표현을 바꾸거나 다른 모델로 시도해 보세요.\n(상세: ' + message.refusal + ')');
  }
  if (choice && choice.finish_reason === 'content_filter') {
    return fail_('OpenAI의 콘텐츠 필터가 이 답변을 차단했습니다. 질문 표현을 바꿔 다시 시도해 주세요.');
  }

  const text = typeof message.content === 'string' ? message.content : '';

  if (choice && choice.finish_reason === 'length') {
    if (!text.trim()) {
      return fail_('답변을 만들기 전에 최대 길이 한도에 도달했습니다. 질문을 나눠서 보내거나, Code.gs의 MAX_OUTPUT_TOKENS 값을 늘려 주세요.');
    }
    notices.push('답변이 최대 길이에 도달해 중간에 끊겼습니다. "계속"이라고 보내면 이어서 답합니다.');
  }
  if (!text.trim()) {
    return fail_('AI가 빈 답변을 보냈습니다. 다시 시도해 주세요.');
  }

  return { ok: true, text: text, model: data.model || model, notices: notices };
}

/**
 * OpenAI API 오류를 초보자용 한국어 안내로 바꿉니다.
 * @param {number} status HTTP 응답 코드
 * @param {Object} data   응답 본문(JSON)
 * @return {string} 안내 문구
 */
function explainOpenAIError_(status, data) {
  if (API_SERVER === 'codyssey') return explainCodysseyError_('OpenAI 방식', status, data);
  const err = (data && data.error) || {};
  const code = err.code || '';
  const type = err.type || '';
  const detail = apiErrorDetail_(data);
  let message;

  if (status === 401 || code === 'invalid_api_key') {
    message = 'OpenAI API 키가 올바르지 않습니다. 키가 삭제·만료되었거나 잘못 복사되었을 수 있습니다. [API 키] 버튼에서 키를 다시 등록해 주세요.';
  } else if (code === 'insufficient_quota' || type === 'insufficient_quota') {
    // OpenAI는 잔액 부족도 429로 보내므로 code 값으로 구분합니다.
    message = 'OpenAI 크레딧(잔액)이 부족하거나 결제 수단이 등록되어 있지 않습니다. OpenAI Platform의 Billing 메뉴에서 잔액을 확인·충전해 주세요. (ChatGPT 구독과 API 요금은 별개입니다.)';
  } else if (status === 403) {
    message = '이 키로는 해당 모델을 사용할 권한이 없거나, 지원되지 않는 국가/지역에서의 요청입니다. OpenAI Platform에서 조직·프로젝트 권한을 확인해 주세요.';
  } else if (status === 404 || code === 'model_not_found') {
    message = '선택한 GPT 모델을 찾을 수 없습니다. 모델 ID에 오타가 있거나, 지원이 종료되었거나, 내 계정에서 쓸 수 없는 모델입니다. 다른 모델을 선택해 주세요.';
  } else if (code === 'context_length_exceeded' || status === 413) {
    message = '대화가 너무 길어 모델이 한 번에 읽을 수 없습니다. [새 대화]로 다시 시작하거나 메시지를 줄여 주세요.';
  } else if (status === 429) {
    message = '요청 한도를 초과했습니다. 짧은 시간에 너무 많이 보냈습니다. 잠시 후 다시 시도해 주세요.';
  } else if (status >= 500) {
    message = 'OpenAI 서버에 일시적인 문제가 있거나 혼잡합니다. 잠시 후 다시 시도해 주세요.';
  } else if (status === 400) {
    message = 'OpenAI API가 요청을 받아들이지 않았습니다. 이 모델이 채팅(Chat Completions)을 지원하지 않거나 설정이 맞지 않을 수 있습니다. 다른 모델을 선택해 보세요.';
  } else {
    message = 'OpenAI API 요청이 실패했습니다.';
  }
  return withDetail_(message, status, detail);
}


// ============================================================================
//  7. 공통 도우미 함수
// ============================================================================

/**
 * Codyssey API 오류를 한국어 안내로 바꿉니다.
 * @param {string} kind   'OpenAI 방식' 또는 'Anthropic 방식'
 * @param {number} status HTTP 응답 코드
 * @param {Object} data   응답 본문(JSON)
 * @return {string} 안내 문구
 */
function explainCodysseyError_(kind, status, data) {
  let message;
  if (status === 401) {
    message = 'Codyssey 키가 올바르지 않습니다. 이 모델에는 ' + kind + ' 키가 필요합니다. 두 키를 바꿔 넣지 않았는지 확인하고 [API 키] 버튼에서 다시 등록해 주세요.';
  } else if (status === 402) {
    message = 'Codyssey 사용 한도가 부족합니다. Codyssey에서 남은 사용량을 확인해 주세요.';
  } else if (status === 403) {
    message = '이 Codyssey 키로는 선택한 모델을 쓸 권한이 없습니다. 다른 모델을 선택해 주세요.';
  } else if (status === 404) {
    message = 'Codyssey API에서 선택한 모델을 찾을 수 없습니다. 다른 모델을 선택해 주세요.';
  } else if (status === 429) {
    message = '요청 한도를 초과했습니다. 잠시 후 다시 시도하거나 Codyssey에서 남은 사용량을 확인해 주세요.';
  } else if (status >= 500) {
    message = 'Codyssey 서버에 일시적인 문제가 있습니다. 잠시 후 다시 시도해 주세요.';
  } else {
    message = 'Codyssey API가 요청을 받아들이지 않았습니다. 다른 모델을 선택하거나 [새 대화]로 다시 시작해 보세요.';
  }
  return withDetail_(message, status, apiErrorDetail_(data));
}

/**
 * JSON을 POST로 보내고 결과를 정리해서 돌려줍니다.
 * muteHttpExceptions: true 덕분에 401·429 같은 오류 응답도 예외 없이 받아서 직접 해석할 수 있습니다.
 *
 * @param {string} url     API 주소
 * @param {Object} headers 요청 헤더
 * @param {Object} body    요청 본문
 * @return {Object} { status, data } 또는 연결 자체가 실패하면 { status: 0, data: null, networkError }
 */
function postJson_(url, headers, body) {
  let response;
  try {
    response = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      headers: headers,
      payload: JSON.stringify(body),
      muteHttpExceptions: true
    });
  } catch (err) {
    // 주소를 찾지 못함, 연결 끊김, 응답 대기 시간 초과 등
    return { status: 0, data: null, networkError: errorText_(err) };
  }

  let data = null;
  try {
    data = JSON.parse(response.getContentText());
  } catch (err) {
    data = null; // JSON이 아닌 응답(점검 페이지 등)
  }
  return { status: response.getResponseCode(), data: data };
}

/**
 * MODELS 목록에서 모델 정보를 찾습니다. 직접 입력한 모델처럼 목록에 없으면 null.
 * @param {string} provider 'anthropic' 또는 'openai'
 * @param {string} id 모델 ID
 * @return {Object|null} 모델 정보
 */
function findModel_(provider, id) {
  for (let i = 0; i < MODELS.length; i++) {
    if (MODELS[i].provider === provider && MODELS[i].id === id) return MODELS[i];
  }
  return null;
}

/**
 * API 오류 응답에서 원문 설명을 꺼냅니다. (Claude·OpenAI 모두 { error: { message } } 형태)
 * @param {Object} data 응답 본문
 * @return {string} 원문 설명(없으면 빈 문자열)
 */
function apiErrorDetail_(data) {
  const err = data && data.error;
  if (err && typeof err.message === 'string') return err.message;
  if (typeof err === 'string') return err;
  return '';
}

/**
 * 안내 문구 뒤에 원인 파악용 상세 정보를 붙입니다.
 * @param {string} message 한국어 안내
 * @param {number} status  HTTP 응답 코드
 * @param {string} detail  API가 보낸 원문 설명
 * @return {string} 합친 문구
 */
function withDetail_(message, status, detail) {
  return message + '\n(상세: HTTP ' + status + (detail ? ' · ' + detail : '') + ')';
}

/**
 * 연결 실패(네트워크 오류)를 안내 문구로 바꿉니다.
 * @param {string} name   'Claude' 또는 'GPT'
 * @param {string} detail 오류 원문
 * @return {string} 안내 문구
 */
function explainNetworkError_(name, detail) {
  return name + ' 서버에 연결하지 못했거나 응답을 기다리다 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요. 답변이 아주 길어질 질문이라면 나눠서 보내 보세요.\n(상세: ' + detail + ')';
}

/**
 * 실패 결과를 만듭니다.
 * @param {string} message 안내 문구
 * @return {Object} { ok: false, error }
 */
function fail_(message) {
  return { ok: false, error: message };
}

/**
 * 예외 객체에서 설명 문구만 꺼냅니다.
 * @param {*} err 예외
 * @return {string} 설명
 */
function errorText_(err) {
  return err && err.message ? String(err.message) : String(err);
}

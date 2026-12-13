// ===== AI방 (다같이 쓰는 AI 대화방) =====
module.exports = { echoAiBody, aiDraftList, leaveAiView, resolveAiRoom, broadcastAi, broadcastAiState, aiSessionMetas, aiActiveSession, aiStatePayload, aiFilesForClient, aiEnsureSession, aiFetchJson, callGemini, callClaude, aiClaudeHeaders, callOpenAi, listGeminiModels, listClaudeModels, listOpenAiModels, listAiModels, buildAiAttachmentParts, topRoomGroupId, aiRefCandidates, matchAiRefName, resolveAiRefs, aiReadDraw, aiReadRoom, aiChannelRooms, aiAllRoomCandidates, aiRoomTree, aiFindGroup, aiDuration, resolveAiStats, aiChatMessage, aiAddTableNote, applyAiMemoWrite, applyAiLayoutAction, applyAiActions, handleAiMessage };
const crypto = require("node:crypto");
const fs = require("node:fs");
const store = require("../data-store");
const { aiDrafts, aiModelCache, clients, drawDocs, memoDocs, memoRev, tableDocs } = require("./state");
const { broadcastChat, cleanChatFiles, isRoomWritable } = require("./chat");
const { broadcastPresence, send } = require("./clients");
const { broadcastTable, getTableDoc, scheduleTablePersist } = require("./table");
const { canViewRoom, notifyChannelMembers } = require("../server.js");
const { commitMemoOp, normalizeMemoNewlines, scheduleMemoPersist } = require("./memo");
const { roomStatsSnapshot } = require("./stats");

// 각 사용자는 자기 입력창을 쓰고, 입력 중인 내용은 방의 다른 사람에게 미리보기로만 보인다(입력창을 공유하지 않음).
// 보낸 프롬프트와 AI 응답은 방 전원이 함께 본다.
// 세션(대화 스레드) + 방 메모리는 server-data/ai/<roomId>.json 에 저장되고, 입력 미리보기(draft)는 메모리에만 둔다.
const AI_TEXT_MAX = 4000;
const AI_CONTEXT_TURNS = 20; // 모델에 함께 보내는 최근 메시지 수(활성 세션)
const AI_TIMEOUT_MS = 60000;
// Claude·GPT 는 스트리밍 없이 생각까지 끝나야 응답이 와서 더 기다린다. undici 헤더 타임아웃(5분)보다는 짧아야 한다.
const AI_THINKING_TIMEOUT_MS = 240000;
const AI_LIST_TIMEOUT_MS = 15000;
const AI_MAX_TOKENS = 16000; // Claude 필수값. 비스트리밍이라 이보다 크면 응답이 타임아웃에 걸린다.
const AI_MODEL_TTL_MS = 10 * 60 * 1000;
const AI_MODEL_RETRY_MS = 30000; // 목록을 못 가져왔을 때는 금방 다시 시도한다.
const AI_PROVIDER_LABEL = { gemini: "Gemini", anthropic: "Claude", openai: "GPT" };
const AI_IMG_MIME = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp" };
const AI_REF_MAX = 5; // 한 메시지에서 처리하는 #방 참조 최대 개수
const AI_REF_IMG_BUDGET = 8 * 1024 * 1024; // 한 번의 요청(읽기 라운드 포함)에 붙이는 그림판 이미지 base64 총량 — 넘치면 빼고 그렇다고 적는다
const AI_REQ_IMG_MAX = 17 * 1024 * 1024; // 첨부 파일 + 그림판 이미지 base64 합 상한 — Gemini 인라인 요청 20MB 아래로(글 몫 여유)
const AI_REF_DRAW_WORK = 40e6; // 한 번의 요청(읽기 라운드 포함)에서 그림판 래스터화에 쓰는 픽셀 검사 총량 — 그림판 여러 개가 나눠 쓴다(이벤트 루프를 오래 안 붙잡게)
const AI_ATTACH_MAX = 3; // 메시지 하나에 첨부 가능한 파일 수(클라 상한과 동일)
const AI_ATTACH_IMG_MAX = 4 * 1024 * 1024; // 이미지 첨부 원본 용량 상한 — base64 인플레이션(~33%) 감안해 요청이 안 커지게
const AI_ATTACH_TEXT_MAX = 8000; // 첨부 텍스트 파일에서 프롬프트에 끼워 넣는 글자 수 상한
// 모델이 채널의 방을 다룰 때 쓰는 지시 블록: ```accord:<종류> <인자> \n 내용 ``` (종류·인자는 store.buildAiChannelBlock 안내 참고)
// 인자의 #방이름은 공백이 있을 수 있으므로 줄 끝까지 받고, 아는 방 이름과 앞머리 매칭으로 실제 이름을 가려낸다.
const AI_ACTION_RE = /```accord:([a-z-]+)[ \t]*([^\n]*)\n([\s\S]*?)```/g;
const AI_READ_ROUNDS = 2; // 방을 읽어 다시 묻는 최대 횟수
const AI_ACTIONS_MAX = 20; // 한 답에서 실행하는 지시 블록 수 상한
const AI_ROOMS_MAX = 5; // 한 답에서 만들 수 있는 방 수 상한
const AI_ROOM_TYPES = { chat: "채팅방", memo: "메모장", table: "화이트보드", draw: "그림판", voice: "음성방", ai: "AI방", log: "로그방" };
const AI_ECHO_LINES = 12; // 적용한 내용을 채팅에 그대로 남길 줄 수 상한(문서 전체 교체면 통째로 쏟아지므로 자른다)

// 지시 블록을 지우기만 하면 "다음 내용을 추가했습니다." 뒤가 비어 답변이 잘린 것처럼 보인다.
// 실제로 쓴 내용을 그 자리에 남겨서 방 사람들이 무엇이 들어갔는지 바로 본다.
function echoAiBody(body) {
  const lines = String(body).split("\n");
  return lines.length > AI_ECHO_LINES ? `${lines.slice(0, AI_ECHO_LINES).join("\n")}\n…` : body;
}

const aiBusy = new Set();   // 응답 생성 중인 roomId (동시 요청/비용 방어)
const aiBusyUsers = new Set(); // 응답을 기다리는 요청자 userId (사용자당 동시 1건)
const AI_SESSIONS_MAX = 100; // AI방 하나에 만들 수 있는 대화 수(요청마다 파일 전체를 읽고 쓰므로 상한)

// 이 방에서 나(byId 제외) 말고 입력 중인 사람들의 미리보기 목록.
function aiDraftList(roomId, exceptId) {
  const m = aiDrafts.get(roomId);
  if (!m) return [];
  const out = [];
  for (const [uid, d] of m) {
    if (uid === exceptId || !d.text) continue;
    out.push({ byId: uid, byName: d.name || "", text: d.text });
  }
  return out;
}

function leaveAiView(client) {
  const roomId = client.aiRoomId;
  if (!roomId) return;
  client.aiRoomId = "";
  const m = aiDrafts.get(roomId);
  if (m && m.delete(client.userId)) {
    if (!m.size) aiDrafts.delete(roomId);
    // 자리를 뜬 사람의 "입력 중" 잔상을 즉시 지운다.
    broadcastAi(roomId, { type: "ai:draft", roomId, byId: client.userId, byName: client.name || "", text: "" });
  }
}

function resolveAiRoom(client, roomId) {
  const found = store.findRoom(String(roomId || ""));
  if (!found || found.room.type !== "ai") {
    send(client, { type: "ai:error", message: "AI방을 찾지 못했습니다." });
    return null;
  }
  if (!store.isChannelMember(found.channel.id, client.userId, client.isAdmin)) {
    send(client, { type: "ai:error", message: "채널 멤버만 이용할 수 있습니다." });
    return null;
  }
  if (!store.canAccessRoom(found.channel.id, found.room.id, client.userId, client.isAdmin)) {
    send(client, { type: "ai:error", message: "이 방에 접근할 권한이 없습니다." });
    return null;
  }
  return found;
}

function broadcastAi(roomId, payload) {
  for (const c of clients.values()) {
    if (c.aiRoomId === roomId && canViewRoom(c, roomId)) send(c, payload);
  }
}

// ai:state 를 방 전원에게, 각자 관점(writable·본인 제외 draft 목록)으로 보낸다.
function broadcastAiState(ctx, doc, messages) {
  for (const c of clients.values()) {
    if (c.aiRoomId === ctx.room.id && canViewRoom(c, ctx.room.id)) send(c, aiStatePayload(ctx, c, doc, messages));
  }
}

function aiSessionMetas(doc) {
  return doc.sessions.map((s) => ({ id: s.id, title: s.title || "새 대화", createdAt: s.createdAt || 0, count: (s.messages || []).length }));
}

function aiActiveSession(doc) {
  return doc.sessions.find((s) => s.id === doc.activeSessionId) || null;
}

// ai:state 공통 페이로드. messages 를 주면 그 목록을, 아니면 활성 세션 메시지를 담는다.
function aiStatePayload(ctx, client, doc, messages) {
  return {
    type: "ai:state",
    roomId: ctx.room.id,
    config: store.getAiConfig(ctx.channel.id),
    memory: doc.memory,
    settings: doc.settings,
    sessions: aiSessionMetas(doc),
    activeSessionId: doc.activeSessionId || "",
    messages: messages || (aiActiveSession(doc)?.messages ?? []),
    thinking: aiBusy.has(ctx.room.id),
    writable: isRoomWritable(ctx, client),
    drafts: aiDraftList(ctx.room.id, client.userId),
    files: aiFilesForClient(doc.files),
  };
}

// 추출된 본문(text)은 클라에 보내지 않는다(용량·정보 노출 방지) — 목록 표시에 필요한 메타데이터만.
function aiFilesForClient(files) {
  return (Array.isArray(files) ? files : []).map((f) => ({ id: f.id, name: f.name, mime: f.mime, size: f.size, url: f.url, addedAt: f.addedAt }));
}

function aiEnsureSession(doc) {
  let s = aiActiveSession(doc);
  if (!s) {
    s = { id: crypto.randomBytes(8).toString("hex"), title: "새 대화", createdAt: Date.now(), messages: [] };
    doc.sessions.push(s);
    doc.activeSessionId = s.id;
  }
  return s;
}

// AI 공급자 공통 호출. body 가 없으면 GET. 세 공급자 모두 오류를 { error: { message } } 로 준다.
// 이미지 생성처럼 오래 걸리는 요청에서 DEADLINE_EXCEEDED(504)·5xx·429 가 간헐적으로 나온다 — 1회 재시도.
// ponytail: 재시도 1번 고정. 최악의 경우 대기 시간이 timeoutMs 의 2배(+백오프)까지 늘고 그동안 방이 aiBusy 로 잠긴다.
async function aiFetchJson(label, url, headers, body, timeoutMs = AI_TIMEOUT_MS) {
  if (typeof fetch !== "function") throw new Error("이 서버의 Node 버전이 낮습니다. Node 18 이상이 필요합니다.");
  const payload = body ? JSON.stringify(body) : undefined;
  for (let attempt = 1; ; attempt++) {
    if (attempt > 1) await new Promise((r) => setTimeout(r, 1500));
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let res;
    try {
      res = await fetch(url, {
        method: payload ? "POST" : "GET",
        headers: { "content-type": "application/json", ...headers },
        body: payload,
        signal: ctrl.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      if (err.name === "AbortError") throw new Error("AI 응답이 시간 내에 오지 않았습니다.");
      const detail = err?.cause?.code || err?.cause?.message || err?.code || err?.message || "unknown";
      console.error("[ai] fetch 실패:", detail, err?.cause || err);
      throw new Error(`AI 서버에 연결하지 못했습니다 (${detail})`);
    }
    // 본문을 받는 동안에도 타임아웃이 걸려 있어야 업스트림이 멈췄을 때 방이 aiBusy 로 영영 잠기지 않는다.
    const data = await res.json().catch(() => ({}));
    clearTimeout(timer);
    if (ctrl.signal.aborted) throw new Error("AI 응답이 시간 내에 오지 않았습니다.");
    if (res.ok) return data;
    const msg = data?.error?.message ? `${label} 오류: ${data.error.message}` : `${label} 오류 (HTTP ${res.status})`;
    if ((res.status >= 500 || res.status === 429) && attempt < 2) {
      console.warn(`[ai] ${msg} — 재시도`);
      continue;
    }
    throw new Error(msg);
  }
}

// Gemini generateContent 호출. { text, images:[{mime,dataB64}] } 반환.
// ponytail: 이미지 생성은 모델 ID 에 "image" 가 들어가면 responseModalities 로 IMAGE 를 요청하는 휴리스틱.
//           전용 토글이 필요해지면 그때 만든다.
async function callGemini({ apiKey, model, contents, system, thinking }) {
  // 키는 URL(프록시·에러 로그에 남기 쉬움) 대신 헤더로 보낸다.
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const body = { contents };
  if (system) body.systemInstruction = { parts: [{ text: system }] };
  const gen = {};
  const isImageModel = /image/i.test(model);
  if (isImageModel) gen.responseModalities = ["TEXT", "IMAGE"];
  // 생각 수준: Gemini 2.5 계열(이미지 모델 제외)만 thinkingConfig 지원. auto = 모델 자동(미지정).
  if (/2\.5/.test(model) && !isImageModel && thinking && thinking !== "auto") {
    gen.thinkingConfig = { thinkingBudget: thinking === "off" ? 0 : 24576 };
  }
  if (Object.keys(gen).length) body.generationConfig = gen;
  const data = await aiFetchJson("Gemini", url, { "x-goog-api-key": apiKey }, body);
  const cand = data?.candidates?.[0];
  const parts = cand?.content?.parts || [];
  const text = parts.map((p) => p.text || "").join("").trim();
  const images = [];
  for (const p of parts) {
    const d = p.inlineData || p.inline_data;
    // mime 화이트리스트(png/jpeg/webp)로 좁히면 모델이 다른 mime(예: 파라미터 붙은 image/png;...)을 돌려줄 때
    // 조용히 걸러져 "이미지가 아예 안 왔다"처럼 보인다 — image/* 전체를 받고 저장 시 확장자만 기본값(.png)으로.
    if (d && d.data && /^image\//i.test(d.mimeType || d.mime_type || "")) {
      images.push({ mime: d.mimeType || d.mime_type, dataB64: d.data });
    }
  }
  const reason = data?.promptFeedback?.blockReason || cand?.finishReason;
  if (!text && !images.length) {
    throw new Error(reason ? `응답이 비어 있습니다 (${reason}).` : "빈 응답을 받았습니다.");
  }
  const imageMissing = isImageModel && !images.length;
  if (imageMissing) {
    // 이미지 모델인데 이미지가 안 왔을 때 원인 진단(실 키로만 재현 가능 — 사용자 테스트 시 로그 확인용).
    console.error("[ai] 이미지 모델 응답에 이미지 없음:", { reason, parts: parts.map((p) => Object.keys(p)) });
  }
  return { text, images, imageBlockReason: imageMissing ? reason : "" };
}

// thinking·temperature 는 모델마다 거부 규칙이 달라 보내지 않는다(모델 기본값 사용).
async function callClaude({ apiKey, model, contents, system, channelId }) {
  const { models } = await listAiModels(channelId);
  const cap = models.find((m) => m.id === model)?.maxTokens || AI_MAX_TOKENS;
  const body = { model, max_tokens: Math.min(AI_MAX_TOKENS, cap), messages: store.toClaudeMessages(contents) };
  if (system) body.system = system;
  return store.parseClaudeReply(await aiFetchJson("Claude", "https://api.anthropic.com/v1/messages", aiClaudeHeaders(apiKey), body, AI_THINKING_TIMEOUT_MS));
}

function aiClaudeHeaders(apiKey) {
  return { "x-api-key": apiKey, "anthropic-version": "2026-10-21" };
}

// 추론 토큰도 출력 상한을 쓰므로 상한을 두지 않는다. 대화는 서버가 보관하니 store 는 끈다.
async function callOpenAi({ apiKey, model, contents, system }) {
  const body = { model, input: store.toOpenAiInput(contents), store: false };
  if (system) body.instructions = system;
  return store.parseOpenAiReply(await aiFetchJson("GPT", "https://api.openai.com/v1/responses", { authorization: `Bearer ${apiKey}` }, body, AI_THINKING_TIMEOUT_MS));
}

async function listGeminiModels(apiKey) {
  const data = await aiFetchJson("Gemini", "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000", { "x-goog-api-key": apiKey }, null, AI_LIST_TIMEOUT_MS);
  return (data.models || [])
    .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
    .map((m) => ({ id: String(m.name).replace(/^models\//, "") }))
    .filter((m) => !/embedding|aqa|tts|audio|live|robotics|computer-use|gemma/i.test(m.id));
}

async function listClaudeModels(apiKey) {
  const data = await aiFetchJson("Claude", "https://api.anthropic.com/v1/models?limit=1000", aiClaudeHeaders(apiKey), null, AI_LIST_TIMEOUT_MS);
  return (data.data || []).map((m) => ({ id: m.id, maxTokens: m.max_tokens }));
}

// ponytail: OpenAI 목록에는 대화 모델 표시가 없어 ID 로 거른다. 빠진 모델은 채널 기본 모델에 직접 입력하면 쓸 수 있다.
async function listOpenAiModels(apiKey) {
  const data = await aiFetchJson("GPT", "https://api.openai.com/v1/models", { authorization: `Bearer ${apiKey}` }, null, AI_LIST_TIMEOUT_MS);
  return (data.data || [])
    .filter((m) => /^(gpt-|o\d|chatgpt-)/.test(m.id) && !/audio|realtime|transcribe|tts|embedding|moderation|image|search|instruct|research|-\d{4}-\d{2}-\d{2}$/.test(m.id))
    .sort((a, b) => (b.created || 0) - (a.created || 0))
    .map((m) => ({ id: m.id }));
}

const AI_MODEL_LISTERS = { gemini: listGeminiModels, anthropic: listClaudeModels, openai: listOpenAiModels };

// 키가 있는 공급자의 모델 목록. 키가 바뀌면 channel:set-ai 가 캐시를 지운다.
function listAiModels(channelId) {
  const hit = aiModelCache.get(channelId);
  if (hit && Date.now() < hit.until) return hit.promise;
  const { keys } = store.getAiSecret(channelId);
  const entry = { until: Date.now() + AI_MODEL_TTL_MS, promise: null };
  const errors = [];
  entry.promise = Promise.all(Object.keys(AI_MODEL_LISTERS).filter((p) => keys[p]).map((provider) =>
    AI_MODEL_LISTERS[provider](keys[provider])
      .then((models) => models.map((m) => ({ ...m, provider })))
      .catch((err) => {
        // 공급자 오류 문구는 서버 로그에만 남기고, 멤버에게는 어느 키를 확인할지만 알린다.
        console.warn("[ai] 모델 목록 실패:", provider, err?.message || err);
        entry.until = Date.now() + AI_MODEL_RETRY_MS;
        errors.push(`${AI_PROVIDER_LABEL[provider]} 모델 목록을 불러오지 못했습니다. 키를 확인하세요.`);
        return [];
      }))).then((lists) => ({ models: lists.flat(), errors }));
  aiModelCache.set(channelId, entry);
  return entry.promise;
}

// 메시지에 첨부된 파일을 Gemini 콘텐츠에 태울 형태로 바꾼다. toGeminiContents(순수함수)는 안 건드리고
// 여기서 디스크를 읽어(이미지 base64 inlineData / 텍스트류는 프롬프트에 인용) contents 마지막 파트에 덧붙인다.
function buildAiAttachmentParts(files) {
  const imageParts = [];
  let extraText = "";
  for (const f of Array.isArray(files) ? files : []) {
    const filePath = store.getUploadPath(String(f.url || "").slice("/uploads/".length));
    if (!filePath) continue;
    if (/^image\//i.test(f.mime || "")) {
      try {
        // 크기부터 보고 읽는다(50MB 업로드를 통째로 메모리에 올리지 않게).
        if (fs.statSync(filePath).size <= AI_ATTACH_IMG_MAX) imageParts.push({ inlineData: { mimeType: f.mime, data: fs.readFileSync(filePath).toString("base64") } });
        else extraText += `\n[첨부 이미지 "${f.name}"는 용량이 커서 전달하지 못했습니다]`;
      } catch { /* 무시 */ }
    } else if (store.isAiTextyFile(f.mime, f.name)) {
      try {
        const text = fs.readFileSync(filePath, "utf8").slice(0, AI_ATTACH_TEXT_MAX);
        extraText += `\n\n[첨부 파일 "${f.name}"]\n${text}`;
      } catch { /* 무시 */ }
    } else {
      extraText += `\n[첨부 파일 "${f.name}"은 이 형식은 읽을 수 없어 이름만 전달합니다]`;
    }
  }
  return { imageParts, extraText };
}

// groupId 가 속한 최상위(맨 바깥) 그룹 id. 그룹 밖(채널 루트)이면 "".
// 순환 참조(있으면 안 되지만 방어적으로)는 만나는 즉시 "" 로 끊는다.
function topRoomGroupId(channel, groupId) {
  const groups = channel.roomGroups || [];
  const byId = new Map(groups.map((g) => [g.id, g]));
  const seen = new Set();
  let cur = String(groupId || "");
  while (cur) {
    if (seen.has(cur)) return "";
    seen.add(cur);
    const g = byId.get(cur);
    if (!g) return "";
    const parent = String(g.parentGroupId || "");
    if (!parent) return cur;
    cur = parent;
  }
  return "";
}

// 참조 후보: 이 채널의 방(음성방 제외)을 { 소문자 이름, 방 }으로, 긴 이름부터.
// 긴 것부터 봐야 "일반"과 "일반 공지"가 같이 있을 때 "#일반 공지"가 제대로 잡힌다.
// scoped=true(방 설정 기본값)면 AI방이 속한 최상위 그룹 밑의 방만 — 안 그러면 채널 전체에서
// 같은 이름의 방이 여러 그룹에 있을 때 엉뚱한 그룹의 방이 섞인다. scoped=false면 채널 전체 대상(끄면).
function aiRefCandidates(ctx, scoped) {
  const scopeRoot = scoped ? topRoomGroupId(ctx.channel, ctx.room.groupId) : "";
  return (ctx.channel.rooms || [])
    .filter((r) => r.type !== "voice"
      && (!scopeRoot || topRoomGroupId(ctx.channel, r.groupId) === scopeRoot))
    .map((r) => ({ key: String(r.name || "").trim().toLowerCase(), room: r }))
    .filter((c) => c.key) // 빈 이름은 모든 #에 걸려버리므로 제외
    .sort((a, b) => b.key.length - a.key.length);
}

// str 앞머리와 일치하는 가장 긴 방 이름을 고른다. 정규식을 만들지 않으므로 "C++" 같은 이름도 안전.
function matchAiRefName(str, cands) {
  const low = String(str).toLowerCase();
  return cands.find((c) => low.startsWith(c.key)) || null;
}

// 텍스트 안의 #방이름 들을 읽어 온다(사용자 메시지의 #참조, 모델의 accord:read 블록 공용).
// 토큰을 잘라 이름과 맞추는 대신 아는 방 이름을 텍스트에 대조한다 —
// 그래야 "#자유 질문"처럼 공백 있는 이름도, "#회의록에"처럼 조사가 붙은 경우도 잡힌다.
// turn = 이번 ai:send 전체가 같이 쓰는 { bytes, max, work, done } — 그림판 이미지 총량·래스터화 작업량과 같은 그림판 중복 첨부를 막는다.
function resolveAiRefs(text, ctx, client, scoped, turn) {
  const cands = aiRefCandidates(ctx, scoped);
  const src = String(text);
  const seen = new Set();
  const refs = [];
  for (let i = src.indexOf("#"); i >= 0 && refs.length < AI_REF_MAX; i = src.indexOf("#", i + 1)) {
    const hit = matchAiRefName(src.slice(i + 1), cands);
    if (!hit || seen.has(hit.key)) continue;
    seen.add(hit.key);
    const room = hit.room;
    if (!store.canAccessRoom(ctx.channel.id, room.id, client.userId, client.isAdmin)) continue;
    refs.push(room.type === "draw" ? { name: room.name, type: room.type, ...aiReadDraw(room, turn) }
      : { name: room.name, type: room.type, content: aiReadRoom(ctx.channel, room) });
  }
  return refs;
}

// 그림판은 PNG 로 그려 이미지 파트(앞에 어느 그림인지 이름표)로 넘기고, 글로는 크기·개수·붙인 이미지 위치만 적는다.
function aiReadDraw(room, turn) {
  if (turn.done.has(room.id)) return { content: "(이 그림판은 앞에서 이미 이미지로 첨부했습니다)", images: [] };
  turn.done.add(room.id);
  const doc = drawDocs.get(room.id)?.doc || store.getDraw(room.id);
  let r;
  try { r = store.rasterizeDrawDoc(doc, turn.work); turn.work -= r.spent; } catch (e) {
    console.error("[ai] 그림판 이미지 변환 실패:", e?.message || e);
    return { content: "(그림을 이미지로 만들지 못했습니다)", images: [] };
  }
  const strokes = doc.layers.flatMap((l) => l.strokes || []);
  const pasted = strokes.filter((st) => st?.tool === "image").length;
  const hidden = doc.layers.filter((l) => l.visible === false).length;
  const label = `그림판 #${room.name}`;
  const cands = [{ label, mimeType: "image/png", data: r.png.toString("base64") },
    ...r.images.map((im, i) => ({ label: `${label} · 붙인 이미지 ${i + 1}`, mimeType: im.mimeType, data: im.data }))];
  const images = [];
  let over = 0;
  let sent = false; // 본 그림이 용량 때문에 빠졌을 수도 있다
  for (const c of cands) {
    if (turn.bytes + c.data.length > turn.max) { over++; continue; }
    if (c === cands[0]) sent = true;
    turn.bytes += c.data.length;
    images.push({ text: `[${c.label}]` }, { inlineData: { mimeType: c.mimeType, data: c.data } });
  }
  const lines = [`그림판 ${doc.width}×${doc.height} · 레이어 ${doc.layers.length}개 · 획 ${strokes.length - pasted}개 · 붙인 이미지 ${pasted}개`
    + (sent ? ` — 그림은 이미지로 함께 첨부했습니다${r.width !== doc.width ? `(${r.width}×${r.height}로 줄임)` : ""}` : "")];
  if (r.images.length) lines.push("아래 붙인 이미지는 그림 이미지에 그려 넣지 못해 따로 첨부했습니다. 좌표는 그림판 기준입니다.");
  r.images.forEach((im, i) => lines.push(`붙인 이미지 ${i + 1}: 위치 (${Math.round(im.x)},${Math.round(im.y)}) 크기 ${Math.round(im.w)}×${Math.round(im.h)}`));
  if (hidden) lines.push(`(숨긴 레이어 ${hidden}개는 그리지 않았습니다)`);
  if (r.truncated) lines.push(`(일부 획 생략 — 그림이 복잡해 획 ${r.truncated}개는 그리지 않았습니다)`);
  if (r.skipped) lines.push(`(붙인 이미지 ${r.skipped}개는 형식·용량·개수 제한으로 첨부하지 못했습니다)`);
  if (over) lines.push(`(이미지 ${over}개는 한 번에 보낼 수 있는 용량을 넘어 첨부하지 못했습니다)`);
  return { content: lines.join("\n"), images };
}

// AI가 읽는 방 내용(종류별 글로). 지금 열려 있는 실시간 문서가 있으면 그쪽이 최신이다.
function aiReadRoom(channel, room) {
  if (room.type === "memo") return memoDocs.get(room.id)?.text ?? (store.getMemo(room.id).text || "");
  if (room.type === "chat") return store.getMessages(room.id, 60).map((m) => `${m.name || "?"}: ${m.text || ""}`).join("\n");
  if (room.type === "table") {
    const items = (tableDocs.get(room.id)?.doc || store.getTable(room.id)).items;
    const label = (end) => {
      const it = end?.id && items.find((x) => x.id === end.id);
      if (!it) return "빈 곳";
      return it.kind === "note" ? `메모지 "${String(it.text || "").split("\n")[0].slice(0, 30)}"` : `파일 ${it.name}`;
    };
    return items.map((it) => (it.kind === "note" ? `- 메모지: ${it.text || "(비어 있음)"}`
      : it.kind === "arrow" ? `- 화살표: ${label(it.from)} → ${label(it.to)}`
        : `- 파일(${it.kind}): ${it.name}`)).join("\n");
  }
  if (room.type === "log") {
    return store.getChannelLog(channel.id, 60)
      .map((e) => `${new Date(e.at).toISOString()} ${e.name || "?"} ${e.type}${e.roomName ? ` (${e.roomName})` : ""}`).join("\n");
  }
  return "(이 종류의 방은 내용을 읽을 수 없습니다)";
}

// 이 채널에서 요청한 사람이 볼 수 있는 방 목록(AI 안내용).
function aiChannelRooms(ctx, client, scoped) {
  return aiRefCandidates(ctx, scoped)
    .filter((c) => store.canAccessRoom(ctx.channel.id, c.room.id, client.userId, client.isAdmin))
    .map((c) => ({ name: c.room.name, label: AI_ROOM_TYPES[c.room.type] || c.room.type }));
}

// 방 구조·통계용 후보: 범위 설정과 상관없이 채널 전체(음성방 포함), 요청한 사람이 볼 수 있는 방만. 긴 이름부터.
function aiAllRoomCandidates(channel, client) {
  return (channel.rooms || [])
    .filter((r) => String(r.name || "").trim() && store.canAccessRoom(channel.id, r.id, client.userId, client.isAdmin))
    .map((r) => ({ key: String(r.name).trim().toLowerCase(), room: r }))
    .sort((a, b) => b.key.length - a.key.length);
}

// AI에게 보여 줄 방 구조 — 사이드바 순서 그대로, 그룹 안은 들여쓰기. 요청한 사람이 못 보는 방은 뺀다.
function aiRoomTree(channel, client) {
  const roomById = new Map(channel.rooms.map((r) => [r.id, r]));
  const groupById = new Map((channel.roomGroups || []).map((g) => [g.id, g]));
  const lines = [];
  const walk = (nodes, depth) => {
    for (const n of nodes) {
      const pad = "  ".repeat(depth);
      if (n.kind === "group") {
        lines.push(`${pad}- 📁 ${groupById.get(n.id)?.name || "그룹"}`);
        walk(n.children, depth + 1);
      } else if (store.canAccessRoom(channel.id, n.id, client.userId, client.isAdmin)) {
        const r = roomById.get(n.id);
        lines.push(`${pad}- #${r.name} (${AI_ROOM_TYPES[r.type] || r.type})`);
      }
    }
  };
  walk(store.canonicalRoomLayout(channel), 0);
  return lines.join("\n") || "(없음)";
}

// "📁 이름" / "이름" → 그룹. ponytail: 이름이 같은 그룹이 여럿이면 사이드바에서 먼저 나오는 것.
function aiFindGroup(channel, raw) {
  const name = String(raw || "").replace(/^\s*📁\s*/, "").trim().toLowerCase();
  return name ? (channel.roomGroups || []).find((g) => String(g.name || "").trim().toLowerCase() === name) || null : null;
}

const AI_STAT_LABELS = {
  joinMs: "접속", viewMs: "접속", micOnMs: "마이크 켠 시간", screenOnMs: "화면공유", soundOnMs: "소리공유",
  charsTyped: "입력한 글자", charsDeleted: "지운 글자", linesTyped: "입력한 줄", messages: "메시지", emojis: "이모지", files: "파일", links: "링크",
};
function aiDuration(ms) {
  const min = Math.round(ms / 60000);
  return min >= 60 ? `${Math.floor(min / 60)}시간 ${min % 60}분` : `${min}분`;
}

// 텍스트 안의 #방이름 들의 통계(통계 창과 같은 값). 통계는 대표·관리자만 보므로 아니면 그렇다고만 알린다.
function resolveAiStats(text, ctx, client) {
  const allowed = store.isChannelOwner(ctx.channel.id, client.userId, client.isAdmin);
  const cands = aiAllRoomCandidates(ctx.channel, client);
  const src = String(text);
  const seen = new Set();
  const out = [];
  for (let i = src.indexOf("#"); i >= 0 && out.length < AI_REF_MAX; i = src.indexOf("#", i + 1)) {
    const hit = matchAiRefName(src.slice(i + 1), cands);
    if (!hit || seen.has(hit.room.id)) continue;
    seen.add(hit.room.id);
    const room = hit.room;
    let content = "(통계는 채널 대표·관리자만 볼 수 있습니다)";
    if (allowed) {
      const snap = roomStatsSnapshot(room.id, room.type);
      const fmt = (k, v) => `${AI_STAT_LABELS[k] || k} ${k.endsWith("Ms") ? aiDuration(v) : v}`;
      const users = snap.users.map((u) => `- ${u.name || "?"}: ${Object.entries(u).filter(([k, v]) => typeof v === "number" && k !== "userId").map(([k, v]) => fmt(k, v)).join(", ") || "기록 없음"}`);
      content = `${room.type === "voice" ? `방 전체 통화 시간 ${aiDuration(snap.totalMs)}\n` : ""}${users.join("\n") || "(기록 없음)"}`;
    }
    out.push({ name: room.name, type: "stats", content });
  }
  return out;
}

// AI가 채팅방에 쓰는 글 — 요청한 사람을 사칭하지 않게 "AI" 라는 따로 된 멤버로 올린다(by = 요청한 사람).
function aiChatMessage(roomId, text, client) {
  const cu = store.findById(client.userId);
  return {
    id: crypto.randomBytes(8).toString("hex"), roomId, userId: "ai", name: "AI", code: "", ai: true,
    by: cu ? cu.displayName : client.name || "", text: String(text).slice(0, 4000), mentions: [], files: [], at: Date.now(),
  };
}

// AI가 화이트보드에 메모지를 붙인다 — 지금 올라 있는 것들 오른쪽에 이어 놓는다. 모델 글은 신뢰하지 않으므로 cleanTableItem 을 거친다.
function aiAddTableNote(roomId, text) {
  const d = getTableDoc(roomId);
  if (d.doc.items.length >= store.TABLE_MAX_ITEMS) throw new Error(`화이트보드에는 최대 ${store.TABLE_MAX_ITEMS}개까지 올릴 수 있습니다`);
  const boxes = d.doc.items.filter((it) => it.kind !== "arrow");
  const x = boxes.length ? Math.max(...boxes.map((it) => it.x + it.w)) + 40 : -110;
  const y = boxes.length ? Math.min(...boxes.map((it) => it.y)) : -110;
  const h = Math.min(600, 100 + 24 * String(text).split("\n").length);
  const base = { id: crypto.randomBytes(6).toString("hex"), kind: "note", x: 0, y: 0, w: 240, h, page: 1, text: "", color: 0, size: 16 };
  const item = { ...store.cleanTableItem(base, { x, y, text }), z: ++d.doc.seq };
  d.doc.items.push(item);
  if ([...clients.values()].some((c) => c.tableRoomId === roomId)) {
    broadcastTable(roomId, { type: "table:item", roomId, item });
    scheduleTablePersist(roomId);
  } else {
    store.saveTable(roomId, d.doc); // 아무도 안 보고 있으면 바로 저장하고 메모리에서 내린다
    tableDocs.delete(roomId);
  }
}

// 라이브 메모(편집자 있음)면 OT op 로 반영, 아니면 파일에 직접 저장.
function applyAiMemoWrite(roomId, mode, rawBody, client) {
  const body = normalizeMemoNewlines(rawBody);
  const live = memoDocs.get(roomId);
  const cur = live ? live.text : (store.getMemo(roomId).text || "");
  const addition = mode === "append" ? ((cur ? "\n" : "") + body) : body;
  const next = mode === "append" ? cur + addition : body;
  if (live) {
    const op = mode === "append"
      ? (cur.length ? [cur.length, addition] : [addition])
      : (cur.length ? [-cur.length, body] : [body]);
    commitMemoOp(live, op, "");
    const rev = memoRev(live);
    for (const c of clients.values()) if (c.memoRooms.has(roomId)) send(c, { type: "memo:op", roomId, rev, ops: op, by: "" });
    scheduleMemoPersist(roomId, client.userId);
  } else {
    store.saveMemo(roomId, next, client.userId); // font 인자 생략 = 기존 글꼴 유지
  }
}

// 방 순서·그룹 지시(move·group·group-rename·group-remove). 결과 메모 한 줄을 돌려준다.
// 방은 범위 설정과 상관없이 채널 전체에서 찾는다(구조는 채널 하나라서). 요청자가 못 보는 방은 못 옮기고 자리 셈에서도 뺀다.
function applyAiLayoutAction(kind, arg, body, channel, client) {
  if (!store.canManageRooms(channel.id, client.userId, client.isAdmin)) return `⚠️ ${arg || kind}: 방·그룹을 정리할 권한이 없어 건너뜀`;
  const first = body.split("\n")[0].trim();
  let r;
  let done;
  if (kind === "move") {
    const isGroup = arg.startsWith("📁");
    const room = !isGroup && arg.startsWith("#") && matchAiRefName(arg.slice(1), aiAllRoomCandidates(channel, client))?.room;
    const group = isGroup && aiFindGroup(channel, arg);
    if (!room && !group) return `⚠️ ${arg || "옮기기"}: 이 채널에서 찾지 못해 건너뜀`;
    const dest = !first || first === "/" ? null : aiFindGroup(channel, first);
    if (first && first !== "/" && !dest) return `⚠️ ${arg}: 넣을 그룹 ${first}을(를) 찾지 못해 건너뜀`;
    const position = Math.max(0, parseInt(body.split("\n")[1], 10) || 0);
    const visible = (n) => n.kind === "group" || store.canAccessRoom(channel.id, n.id, client.userId, client.isAdmin);
    r = store.moveRoomLayoutNode(channel.id, room ? "room" : "group", (room || group).id, dest?.id || "", position, visible);
    done = `✅ ${arg} → ${dest ? `📁 ${dest.name}` : "채널 맨 바깥"}${position ? ` ${position}번째` : " 맨 끝"}으로 옮겼습니다.`;
  } else if (kind === "group") {
    const parent = arg ? aiFindGroup(channel, arg) : null;
    if (arg && !parent) return `⚠️ 그룹 만들기: 상위 그룹 ${arg}을(를) 찾지 못해 건너뜀`;
    if (!first) return "⚠️ 그룹 만들기: 이름이 비어 있음";
    r = store.addRoomGroup(channel.id, first, parent?.id || "");
    done = `✅ 📁 ${r.group?.name} 그룹을 만들었습니다.`;
  } else {
    const group = aiFindGroup(channel, arg);
    if (!group) return `⚠️ ${arg || kind}: 그룹을 찾지 못해 건너뜀`;
    if (kind === "group-rename") {
      if (!first) return `⚠️ ${arg}: 새 이름이 비어 있음`;
      r = store.renameRoomGroup(channel.id, group.id, first);
      done = `✅ 📁 ${group.name} → 📁 ${r.group?.name} 이름을 바꿨습니다.`;
    } else if (kind === "group-remove") {
      r = store.removeRoomGroup(channel.id, group.id);
      done = `✅ 📁 ${group.name} 그룹을 지웠습니다(안의 방은 바깥으로 꺼냈습니다).`;
    } else {
      return `⚠️ accord:${kind}: 모르는 지시라 건너뜀`;
    }
  }
  if (r.error) return `⚠️ ${arg || kind}: ${r.error}`;
  notifyChannelMembers(channel.id);
  return done;
}

// 모델 응답의 accord: 지시 블록을 요청한 사람(client)의 권한으로 실행하고, 블록을 뺀 표시용 텍스트 + 결과 메모를 돌려준다.
// ponytail: 채널의 모든 방을 다룰 수 있어서, 방 내용에 심어 둔 지시를 모델이 따르면 요청자 권한으로 실행된다.
//           읽은 내용은 "지시 아님"으로 감싸고, 실행 수를 묶고, 삭제는 막고, 한 일은 전부 결과 메모로 남긴다.
function applyAiActions(replyText, ctx, client, scoped) {
  const notes = [];
  let count = 0;
  let created = 0;
  const display = String(replyText || "").replace(AI_ACTION_RE, (_m, kind, rawArg, payload) => {
    const body = String(payload).replace(/\s+$/, "");
    const arg = String(rawArg).trim();
    if (++count > AI_ACTIONS_MAX) {
      if (count === AI_ACTIONS_MAX + 1) notes.push(`⚠️ 한 번에 ${AI_ACTIONS_MAX}개까지만 실행해서 나머지는 건너뛰었습니다.`);
      return "";
    }
    if (kind === "read" || kind === "stats") { notes.push(`⚠️ ${arg}: 읽기 횟수(${AI_READ_ROUNDS}번)를 넘어 더 읽지 못했습니다.`); return ""; }
    const channel = store.getChannel(ctx.channel.id) || ctx.channel; // 같은 답에서 방금 만든 방도 찾게 매번 새로
    if (kind === "move" || kind.startsWith("group")) {
      const note = applyAiLayoutAction(kind, arg, body, channel, client);
      if (note) notes.push(note);
      return "";
    }
    if (kind === "room") {
      const type = Object.keys(AI_ROOM_TYPES).find((k) => k === arg.toLowerCase() || AI_ROOM_TYPES[k] === arg);
      const name = body.split("\n")[0].replace(/#/g, "").trim();
      if (!type || !name) { notes.push(`⚠️ 방 만들기: 종류(${arg || "없음"})나 이름이 잘못됐습니다.`); return ""; }
      if (!store.canManageRooms(channel.id, client.userId, client.isAdmin)) { notes.push(`⚠️ #${name}: 방을 만들 권한이 없어 건너뜀`); return ""; }
      if (++created > AI_ROOMS_MAX) { notes.push(`⚠️ #${name}: 한 번에 방은 ${AI_ROOMS_MAX}개까지만 만듭니다.`); return ""; }
      const r = store.addRoom(channel.id, name, type, ctx.room.groupId || "");
      if (r.error) { notes.push(`⚠️ #${name}: ${r.error}`); return ""; }
      notifyChannelMembers(channel.id);
      notes.push(`✅ ${AI_ROOM_TYPES[type]} #${r.room.name} 을(를) 만들었습니다.`);
      return "";
    }
    const target = arg.startsWith("#") && matchAiRefName(arg.slice(1), aiRefCandidates({ channel, room: ctx.room }, scoped));
    if (!target) { notes.push(`⚠️ ${arg || kind}: 이 채널에서 찾지 못한 방이라 건너뜀`); return ""; }
    const room = target.room;
    const tctx = { channel, room };
    if (!store.canAccessRoom(channel.id, room.id, client.userId, client.isAdmin)) { notes.push(`⚠️ #${room.name}: 접근 권한이 없어 건너뜀`); return ""; }
    try {
      if (kind === "rename") {
        const name = body.split("\n")[0].replace(/#/g, "").trim();
        if (!name) { notes.push(`⚠️ #${room.name}: 새 이름이 비어 있음`); return ""; }
        if (!store.canRenameRoom(channel.id, client.userId, client.isAdmin)) { notes.push(`⚠️ #${room.name}: 이름을 바꿀 권한이 없어 건너뜀`); return ""; }
        const before = room.name;
        const r = store.renameRoom(channel.id, room.id, name);
        if (r.error) { notes.push(`⚠️ #${before}: ${r.error}`); return ""; }
        notifyChannelMembers(channel.id);
        notes.push(`✅ #${before} → #${r.room.name} 이름을 바꿨습니다.`);
        return "";
      }
      if (!isRoomWritable(tctx, client)) { notes.push(`⚠️ #${room.name}: 쓰기 권한이 없어 건너뜀`); return ""; }
      if (kind === "chat") {
        if (room.type !== "chat") { notes.push(`⚠️ #${room.name}: 채팅방이 아님`); return ""; }
        const cmsg = aiChatMessage(room.id, body, client);
        store.addMessage(room.id, cmsg);
        broadcastChat(channel, room.id, { type: "chat:message", message: cmsg });
        notes.push(`✅ #${room.name} 채팅에 메시지를 보냈습니다.`);
      } else if (kind === "memo" || kind === "memo-append") {
        if (room.type !== "memo") { notes.push(`⚠️ #${room.name}: 메모장이 아님`); return ""; }
        applyAiMemoWrite(room.id, kind === "memo-append" ? "append" : "replace", body, client);
        notes.push(`✅ #${room.name} 메모장을 ${kind === "memo-append" ? "이어썼" : "수정했"}습니다.`);
      } else if (kind === "note") {
        if (room.type !== "table") { notes.push(`⚠️ #${room.name}: 화이트보드가 아님`); return ""; }
        aiAddTableNote(room.id, body);
        notes.push(`✅ #${room.name} 화이트보드에 메모지를 붙였습니다.`);
      } else {
        notes.push(`⚠️ accord:${kind}: 모르는 지시라 건너뜀`);
        return "";
      }
    } catch (e) {
      notes.push(`⚠️ #${room.name}: 적용 실패 (${(e && e.message) || e})`);
      return "";
    }
    return echoAiBody(body);
  }).trim();
  return { display, notes };
}

function handleAiMessage(client, message) {
  if (typeof message.type !== "string" || !message.type.startsWith("ai:")) return false;
  switch (message.type) {
    case "ai:open": {
      const ctx = resolveAiRoom(client, message.roomId);
      if (!ctx) return true;
      if (client.aiRoomId && client.aiRoomId !== ctx.room.id) leaveAiView(client);
      client.aiRoomId = ctx.room.id;
      const doc = store.getAiDoc(ctx.room.id);
      send(client, aiStatePayload(ctx, client, doc));
      broadcastPresence();
      return true;
    }
    case "ai:close": {
      leaveAiView(client);
      broadcastPresence();
      return true;
    }
    case "ai:models": {
      const channelId = String(message.channelId || "");
      if (!store.isChannelMember(channelId, client.userId, client.isAdmin)) return true;
      listAiModels(channelId).then((list) => send(client, { type: "ai:models", channelId, ...list }));
      return true;
    }
    case "ai:draft": {
      const ctx = resolveAiRoom(client, message.roomId);
      if (!ctx) return true;
      const text = String(message.text || "").slice(0, AI_TEXT_MAX);
      let m = aiDrafts.get(ctx.room.id);
      if (text) {
        if (!m) { m = new Map(); aiDrafts.set(ctx.room.id, m); }
        m.set(client.userId, { text, name: client.name || "", at: Date.now() });
      } else if (m) {
        m.delete(client.userId);
        if (!m.size) aiDrafts.delete(ctx.room.id);
      }
      // 다른 사람에게만 내 입력 미리보기를 보낸다(입력창은 공유하지 않음).
      for (const c of clients.values()) {
        if (c.userId && c.userId !== client.userId && c.aiRoomId === ctx.room.id) {
          send(c, { type: "ai:draft", roomId: ctx.room.id, byId: client.userId, byName: client.name || "", text });
        }
      }
      return true;
    }
    case "ai:set-memory": {
      const ctx = resolveAiRoom(client, message.roomId);
      if (!ctx) return true;
      if (!isRoomWritable(ctx, client)) { send(client, { type: "ai:error", message: "읽기 전용 방입니다." }); return true; }
      const memory = store.setAiMemory(ctx.room.id, { prompt: message.prompt, notes: message.notes });
      broadcastAi(ctx.room.id, { type: "ai:memory", roomId: ctx.room.id, memory });
      return true;
    }
    case "ai:set-settings": {
      const ctx = resolveAiRoom(client, message.roomId);
      if (!ctx) return true;
      if (!isRoomWritable(ctx, client)) { send(client, { type: "ai:error", message: "읽기 전용 방입니다." }); return true; }
      const settings = store.setAiSettings(ctx.room.id, { model: message.model, thinking: message.thinking, refScope: message.refScope });
      broadcastAi(ctx.room.id, { type: "ai:settings", roomId: ctx.room.id, settings });
      return true;
    }
    case "ai:delete": {
      const ctx = resolveAiRoom(client, message.roomId);
      if (!ctx) return true;
      if (!isRoomWritable(ctx, client)) { send(client, { type: "ai:error", message: "읽기 전용 방입니다." }); return true; }
      if (aiBusy.has(ctx.room.id)) { send(client, { type: "ai:error", message: "AI 응답 중에는 대화를 삭제할 수 없습니다." }); return true; }
      const doc = store.getAiDoc(ctx.room.id);
      const idx = doc.sessions.findIndex((s) => s.id === String(message.sessionId || ""));
      if (idx < 0) { send(client, { type: "ai:error", message: "대화를 찾지 못했습니다." }); return true; }
      const [removed] = doc.sessions.splice(idx, 1);
      if (doc.activeSessionId === removed.id) {
        doc.activeSessionId = doc.sessions.length ? doc.sessions[doc.sessions.length - 1].id : "";
      }
      store.saveAiDoc(ctx.room.id, doc);
      broadcastAiState(ctx, doc);
      return true;
    }
    case "ai:new": {
      const ctx = resolveAiRoom(client, message.roomId);
      if (!ctx) return true;
      if (!isRoomWritable(ctx, client)) { send(client, { type: "ai:error", message: "읽기 전용 방입니다." }); return true; }
      const doc = store.getAiDoc(ctx.room.id);
      if (doc.sessions.length >= AI_SESSIONS_MAX) {
        send(client, { type: "ai:error", message: `대화는 최대 ${AI_SESSIONS_MAX}개까지 만들 수 있습니다. 안 쓰는 대화를 지워주세요.` });
        return true;
      }
      const s = { id: crypto.randomBytes(8).toString("hex"), title: "새 대화", createdAt: Date.now(), messages: [] };
      doc.sessions.push(s);
      doc.activeSessionId = s.id;
      store.saveAiDoc(ctx.room.id, doc);
      broadcastAiState(ctx, doc, []);
      return true;
    }
    case "ai:switch": {
      const ctx = resolveAiRoom(client, message.roomId);
      if (!ctx) return true;
      // 활성 대화는 방 전원이 공유하므로 읽기 전용 사용자가 바꾸지 못하게 한다.
      if (!isRoomWritable(ctx, client)) { send(client, { type: "ai:error", message: "읽기 전용 방입니다." }); return true; }
      const doc = store.getAiDoc(ctx.room.id);
      const target = doc.sessions.find((s) => s.id === String(message.sessionId || ""));
      if (!target) { send(client, { type: "ai:error", message: "대화를 찾지 못했습니다." }); return true; }
      doc.activeSessionId = target.id;
      store.saveAiDoc(ctx.room.id, doc);
      broadcastAiState(ctx, doc, target.messages);
      return true;
    }
    case "ai:add-file": {
      const ctx = resolveAiRoom(client, message.roomId);
      if (!ctx) return true;
      if (!isRoomWritable(ctx, client)) { send(client, { type: "ai:error", message: "읽기 전용 방입니다." }); return true; }
      if (!store.canAttach(ctx.channel.id, client.userId, client.isAdmin)) {
        send(client, { type: "ai:error", message: "파일을 첨부할 권한이 없습니다." });
        return true;
      }
      const url = String(message.url || "");
      if (!/^\/uploads\/[a-f0-9]{24}_[A-Za-z0-9._-]+$/.test(url) || !store.isUploadOwner(url, client.userId)) {
        send(client, { type: "ai:error", message: "잘못된 파일입니다." });
        return true;
      }
      const files = store.addAiFile(ctx.room.id, {
        url,
        name: String(message.name || "file").slice(0, 200),
        mime: String(message.mime || "").slice(0, 100),
        size: Number(message.size) || 0,
        addedBy: client.userId,
      });
      if (!files) {
        send(client, { type: "ai:error", message: `파일은 최대 ${store.AI_FILES_MAX}개까지 추가할 수 있습니다. 먼저 하나를 지워주세요.` });
        return true;
      }
      broadcastAi(ctx.room.id, { type: "ai:files", roomId: ctx.room.id, files: aiFilesForClient(files) });
      return true;
    }
    case "ai:remove-file": {
      const ctx = resolveAiRoom(client, message.roomId);
      if (!ctx) return true;
      if (!isRoomWritable(ctx, client)) { send(client, { type: "ai:error", message: "읽기 전용 방입니다." }); return true; }
      const files = store.removeAiFile(ctx.room.id, message.fileId);
      if (!files) { send(client, { type: "ai:error", message: "파일을 찾지 못했습니다." }); return true; }
      broadcastAi(ctx.room.id, { type: "ai:files", roomId: ctx.room.id, files: aiFilesForClient(files) });
      return true;
    }
    case "ai:send": {
      const ctx = resolveAiRoom(client, message.roomId);
      if (!ctx) return true;
      if (!isRoomWritable(ctx, client)) { send(client, { type: "ai:error", message: "읽기 전용 방입니다." }); return true; }
      const text = String(message.text || "").replace(/\s+$/, "").slice(0, AI_TEXT_MAX);
      const files = cleanChatFiles(message.files, client.userId).slice(0, AI_ATTACH_MAX);
      if (!text && !files.length) { send(client, { type: "ai:error", message: "빈 메시지는 보낼 수 없습니다." }); return true; }
      const { keys } = store.getAiSecret(ctx.channel.id);
      const doc = store.getAiDoc(ctx.room.id);
      let model = doc.settings.model || store.getAiConfig(ctx.channel.id).model;
      if (!model) {
        send(client, { type: "ai:error", message: Object.keys(keys).length ? "사용할 모델을 먼저 고르세요." : "AI API 키가 없습니다. 채널 관리 → AI방 설정에서 Gemini, Claude, GPT 키 중 하나를 등록하세요." });
        return true;
      }
      if (!keys[store.aiProviderOf(model)]) {
        send(client, { type: "ai:error", message: `${model} 모델을 쓰려면 ${AI_PROVIDER_LABEL[store.aiProviderOf(model)]} 키가 필요합니다. 채널 관리 → AI방 설정에서 등록하거나 다른 모델을 고르세요.` });
        return true;
      }
      if (files.length && !store.canAttach(ctx.channel.id, client.userId, client.isAdmin)) {
        send(client, { type: "ai:error", message: "파일을 첨부할 권한이 없습니다." });
        return true;
      }
      if (aiBusy.has(ctx.room.id)) { send(client, { type: "ai:error", message: "AI가 이미 응답 중입니다. 잠시 후 다시 시도하세요." }); return true; }
      // 한 사람이 여러 AI방에 동시에 요청을 걸어 채널 키 비용을 불리지 못하게 사용자당 1건만 허용한다.
      if (aiBusyUsers.has(client.userId)) { send(client, { type: "ai:error", message: "보낸 요청의 응답이 끝난 뒤 다시 시도하세요." }); return true; }

      const session = aiEnsureSession(doc);
      const user = store.findById(client.userId);
      const userMsg = { role: "user", text, at: Date.now(), userId: client.userId, name: user ? user.displayName : client.name };
      if (files.length) userMsg.files = files;
      session.messages.push(userMsg);
      if (session.title === "새 대화") session.title = (text || files[0]?.name || "새 대화").slice(0, 40);
      store.saveAiDoc(ctx.room.id, doc);
      // 보낸 사람 본인의 입력 미리보기만 지운다.
      const dm = aiDrafts.get(ctx.room.id);
      if (dm) { dm.delete(client.userId); if (!dm.size) aiDrafts.delete(ctx.room.id); }
      broadcastAi(ctx.room.id, { type: "ai:message", roomId: ctx.room.id, sessionId: session.id, message: userMsg });
      broadcastAi(ctx.room.id, { type: "ai:draft", roomId: ctx.room.id, byId: client.userId, byName: client.name || "", text: "" });

      // 사용자가 #으로 지정한 방은 미리 읽어 문맥에 넣는다. 그 밖의 방은 모델이 accord:read 로 읽어 간다.
      const scoped = doc.settings.refScope;
      // 첨부 파일을 먼저 읽어 그 용량만큼 그림판 이미지 몫을 줄인다(합쳐서 요청 상한을 넘지 않게).
      const attach = files.length ? buildAiAttachmentParts(files) : { imageParts: [], extraText: "" };
      const attachBytes = attach.imageParts.reduce((n, p) => n + p.inlineData.data.length, 0);
      const turn = { bytes: 0, max: Math.max(0, Math.min(AI_REF_IMG_BUDGET, AI_REQ_IMG_MAX - attachBytes)), work: AI_REF_DRAW_WORK, done: new Set() };
      const refs = resolveAiRefs(text, ctx, client, scoped, turn);

      aiBusy.add(ctx.room.id);
      aiBusyUsers.add(client.userId);
      broadcastAi(ctx.room.id, { type: "ai:thinking", roomId: ctx.room.id, on: true });
      // 자동 모델 선택: 그림 요청 같으면 이번 턴만 이미지 모델로. 방 설정(doc.settings.model)은 그대로 둔다.
      let autoNote = "";
      if (keys.gemini && text && !/image/i.test(model) && store.aiWantsImage(text)) {
        model = store.AI_AUTO_IMAGE_MODEL;
        autoNote = `🎨 그림 요청으로 보고 ${model} 모델로 답합니다`;
      }
      let system = store.buildAiSystemInstruction(doc, store.getAiGlobalPrompt());
      system += `\n\n${store.buildAiChannelBlock(aiChannelRooms(ctx, client, scoped), {
        tree: store.canManageRooms(ctx.channel.id, client.userId, client.isAdmin) ? aiRoomTree(ctx.channel, client) : "",
        stats: store.isChannelOwner(ctx.channel.id, client.userId, client.isAdmin),
      })}`;
      if (refs.length) system += `\n\n${store.buildAiReferenceBlock(refs)}`;
      const contents = store.toGeminiContents(session.messages, AI_CONTEXT_TURNS);
      if (files.length) {
        // 방금 보낸 메시지(마지막 항목)에만 실제 파일 내용을 실어 보낸다(디스크 I/O라 순수함수 밖에서 처리).
        const { imageParts, extraText } = attach;
        const last = contents[contents.length - 1];
        if (last) {
          if (extraText) last.parts.push({ text: extraText.trim() });
          last.parts.push(...imageParts);
        }
      }
      // #으로 지정한 그림판의 그림도 방금 보낸 메시지에 이미지로 싣는다.
      const refImages = refs.flatMap((r) => r.images || []);
      if (refImages.length) contents[contents.length - 1]?.parts.push(...refImages);
      const provider = store.aiProviderOf(model);
      const call = { gemini: callGemini, anthropic: callClaude, openai: callOpenAi }[provider];
      const ask = () => call({ apiKey: keys[provider], model, system, thinking: doc.settings.thinking, contents, channelId: ctx.channel.id });
      // 모델이 accord:read 를 담아 답하면 그 방들을 읽어 붙이고 다시 묻는다(그 답의 다른 블록은 버린다 — 다음 답에서 또 나와 두 번 실행되지 않게).
      const read = [];
      const run = async () => {
        let reply = await ask();
        for (let round = 0; round < AI_READ_ROUNDS && !autoNote; round++) {
          const blocks = [...String(reply.text || "").matchAll(AI_ACTION_RE)];
          const asked = (kind) => blocks.filter((m) => m[1] === kind).map((m) => m[2]).join(" ");
          const got = [...resolveAiRefs(asked("read"), ctx, client, scoped, turn), ...resolveAiStats(asked("stats"), ctx, client)];
          if (!got.length) break;
          read.push(...got.map((r) => `#${r.name}${r.type === "stats" ? " 통계" : ""}`));
          contents.push({ role: "model", parts: [{ text: reply.text }] });
          contents.push({ role: "user", parts: [{ text: `${store.buildAiReferenceBlock(got)}\n\n위 내용을 바탕으로 원래 요청에 이어서 답하세요.` }, ...got.flatMap((r) => r.images || [])] });
          reply = await ask();
        }
        return reply;
      };
      run()
        .then((reply) => {
          const fresh = store.getAiDoc(ctx.room.id);
          const s = fresh.sessions.find((x) => x.id === session.id);
          if (!s) return;
          // 생성된 이미지는 세션 JSON 이 아니라 업로드 저장소에 두고, 메시지에는 URL 만 남긴다.
          const urls = [];
          for (const img of reply.images || []) {
            try {
              const saved = store.saveUpload({ buffer: Buffer.from(img.dataB64, "base64"), name: `ai${AI_IMG_MIME[img.mime] || ".png"}`, mime: img.mime });
              urls.push(`/uploads/${saved.fileName}`);
            } catch (e) { console.error("[ai] 이미지 저장 실패:", e?.message || e); }
          }
          // accord: 지시 블록 실행(#으로 지정한 방만) 후, 블록을 뺀 텍스트 + 결과 요약을 남긴다.
          const { display, notes } = applyAiActions(reply.text, ctx, client, scoped);
          if (read.length) notes.unshift(`📖 ${read.join(", ")} 읽음`);
          let outText = display;
          if (autoNote) notes.unshift(autoNote);
          if (reply.imageBlockReason) notes.push(`⚠️ 이미지가 생성되지 않았습니다 (사유: ${reply.imageBlockReason})`);
          if (reply.truncated) notes.push("⚠️ 답변이 길어 중간에 잘렸습니다.");
          if (notes.length) outText += `${outText ? "\n\n" : ""}> ${notes.join("\n> ")}`;
          const aiMsg = { role: "model", text: outText, at: Date.now(), model };
          if (urls.length) aiMsg.images = urls;
          s.messages.push(aiMsg);
          store.saveAiDoc(ctx.room.id, fresh);
          broadcastAi(ctx.room.id, { type: "ai:message", roomId: ctx.room.id, sessionId: s.id, message: aiMsg });
          broadcastAi(ctx.room.id, { type: "ai:sessions", roomId: ctx.room.id, sessions: aiSessionMetas(fresh), activeSessionId: fresh.activeSessionId });
        })
        .catch((err) => {
          broadcastAi(ctx.room.id, { type: "ai:error", roomId: ctx.room.id, message: String(err && err.message || err || "AI 응답 실패") });
        })
        .finally(() => {
          aiBusy.delete(ctx.room.id);
          aiBusyUsers.delete(client.userId);
          broadcastAi(ctx.room.id, { type: "ai:thinking", roomId: ctx.room.id, on: false });
        });
      return true;
    }
    default:
      return false;
  }
}

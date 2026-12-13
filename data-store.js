// Accord 영속 데이터 스토어 창구: init() 과 server 쪽이 쓰는 store.x 내보내기만 둔다. 본체는 store/*.js.
// - 순수 node:crypto + JSON 파일. 외부 의존성 없음.
// - server-data/ 폴더에 저장되며 .gitignore 로 커밋 금지(비밀번호 해시 포함).
const fs = require("node:fs");
const { AI_AUTO_IMAGE_MODEL, AI_FILES_MAX, DATA_DIR, DEFAULT_AI_MODEL, DRAW_MAX_BYTES, MEMO_MAX_LEN, TABLE_MAX_ITEMS, TABLE_NOTE_TEXT_MAX, UPLOAD_MAX_BYTES, lockDataDir } = require("./store/base");
const { addAiFile, aiProviderOf, aiWantsImage, buildAiChannelBlock, buildAiReferenceBlock, buildAiSystemInstruction, getAiConfig, getAiDoc, getAiGlobalPrompt, getAiSecret, isAiTextyFile, parseClaudeReply, parseOpenAiReply, removeAiFile, saveAiDoc, setAiConfig, setAiGlobalPrompt, setAiMemory, setAiSettings, toClaudeMessages, toGeminiContents, toOpenAiInput } = require("./store/ai");
const { addDmMessage, deleteDmMessage, dmConvId, getDmMessages, listDmThreads, loadDmThreads, markDmRead } = require("./store/dm");
const { addMessage, appendChannelLog, cleanTableItem, deleteChannelLog, deleteMessage, deleteRoomDraw, deleteRoomMemo, deleteRoomMessages, deleteRoomStats, deleteUpload, editMessage, getChannelLog, getDraw, getMemo, getMessages, getRoomStats, getTable, getUploadPath, isUploadOwner, loadUploadOwners, saveDraw, saveMemo, saveRoomStats, saveTable, saveUpload } = require("./store/rooms-data");
const { rasterizeDrawDoc } = require("./store/raster");
const { addEmoji, addFont, addMember, addRoom, addRoomGroup, canAccessRoom, canAddEmoji, canAttach, canManageFont, canManageRooms, canRemoveEmoji, canRenameRoom, canUseEmoji, canUseRoom, canonicalRoomLayout, channelSummary, clearRoomPerm, createChannel, createRole, deleteChannel, deleteRole, deleteUser, findRoom, getChannel, getChannelByInvite, isChannelCreator, isChannelMember, isChannelOwner, joinChannelByCode, listChannelsForUser, loadChannels, moveRoomLayoutNode, removeEmoji, removeFont, removeMember, removeRoom, removeRoomGroup, renameChannel, renameRoom, renameRoomGroup, reorderRoomLayout, resolveRoomPerms, setChannelIcon, setChannelPerms, setFontMeta, setManager, setRoleMember, setRoomLimit, setRoomPerm, setRoomReadOnly, setUserPerm, updateRole } = require("./store/channels");
const { authenticate, changePassword, createSession, createUser, destroySession, findByCode, findById, findByUsername, getUserByToken, listHostUsers, listUsers, loadUsers, recordConnection, resetPassword, sanitizeUser, sanitizeUserAdmin, seedAdmin, setAdmin, setUserCode, updateProfile } = require("./store/users");

function init() {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  // 비밀번호 해시·세션 토큰·API 키가 든 폴더라 같은 PC 의 다른 사용자가 못 읽게 한다(윈도우에선 무시된다).
  try { fs.chmodSync(DATA_DIR, 0o700); } catch {}
  lockDataDir();
  loadUsers();
  loadChannels();
  loadDmThreads();
  loadUploadOwners();
}

module.exports = {
  init,
  createUser,
  authenticate,
  changePassword,
  updateProfile,
  recordConnection,
  createSession,
  getUserByToken,
  destroySession,
  findByUsername,
  findByCode,
  findById,
  seedAdmin,
  listUsers,
  listHostUsers,
  resetPassword,
  setAdmin,
  setUserCode,
  deleteUser,
  sanitizeUser,
  sanitizeUserAdmin,
  // 채널 · 방
  createChannel,
  getChannel,
  getChannelByInvite,
  isChannelOwner,
  isChannelCreator,
  setManager,
  setChannelIcon,
  isChannelMember,
  listChannelsForUser,
  joinChannelByCode,
  addMember,
  removeMember,
  addRoom,
  removeRoom,
  renameRoom,
  addRoomGroup,
  renameRoomGroup,
  removeRoomGroup,
  reorderRoomLayout,
  moveRoomLayoutNode,
  canonicalRoomLayout,
  setRoomLimit,
  setRoomReadOnly,
  // AI방
  getAiDoc,
  saveAiDoc,
  setAiMemory,
  setAiSettings,
  getAiSecret,
  getAiConfig,
  setAiConfig,
  getAiGlobalPrompt,
  setAiGlobalPrompt,
  toGeminiContents,
  toClaudeMessages,
  toOpenAiInput,
  parseClaudeReply,
  parseOpenAiReply,
  aiProviderOf,
  buildAiSystemInstruction,
  buildAiReferenceBlock,
  rasterizeDrawDoc,
  buildAiChannelBlock,
  addAiFile,
  removeAiFile,
  isAiTextyFile,
  aiWantsImage,
  AI_FILES_MAX,
  DEFAULT_AI_MODEL,
  AI_AUTO_IMAGE_MODEL,
  // 권한 역할
  createRole,
  updateRole,
  deleteRole,
  setRoleMember,
  setRoomPerm,
  clearRoomPerm,
  setChannelPerms,
  setUserPerm,
  resolveRoomPerms,
  canAccessRoom,
  canUseRoom,
  // 커스텀 이모지
  canAddEmoji,
  canRemoveEmoji,
  canUseEmoji,
  canAttach,
  addEmoji,
  removeEmoji,
  // 공유 글꼴 · 추가 권한
  addFont,
  setFontMeta,
  removeFont,
  canRenameRoom,
  canManageFont,
  renameChannel,
  deleteChannel,
  findRoom,
  channelSummary,
  // 채팅 · 업로드
  getMessages,
  addMessage,
  editMessage,
  deleteMessage,
  deleteRoomMessages,
  saveUpload,
  getUploadPath,
  deleteUpload,
  isUploadOwner,
  canManageRooms,
  getTable,
  saveTable,
  cleanTableItem,
  TABLE_MAX_ITEMS,
  TABLE_NOTE_TEXT_MAX,
  UPLOAD_MAX_BYTES,
  // 메모장
  getMemo,
  saveMemo,
  deleteRoomMemo,
  MEMO_MAX_LEN,
  // 그림판
  getDraw,
  saveDraw,
  deleteRoomDraw,
  DRAW_MAX_BYTES,
  // 방 통계
  getRoomStats,
  saveRoomStats,
  deleteRoomStats,
  // 전역 로그
  getChannelLog,
  appendChannelLog,
  deleteChannelLog,
  // 다이렉트 메시지
  dmConvId,
  getDmMessages,
  addDmMessage,
  listDmThreads,
  markDmRead,
  deleteDmMessage,
};

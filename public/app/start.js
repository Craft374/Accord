// ===== 시작: 모든 스크립트가 로드된 뒤 init() 호출 =====
init().catch((error) => {
  setStatus("오류", "bad");
  recordClientError("init-failed", error.message || String(error));
  setMessage(error.message || "초기화에 실패했습니다.");
});

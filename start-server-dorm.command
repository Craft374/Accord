#!/bin/zsh
# 기숙사/학교망 등 TLS 가로채기(SSL 인젝션) 환경 전용.
# 링크 미리보기 요청만 인증서 검증을 끄고 여는 임시용 실행 파일(AI 호출은 API 키가 실리므로 늘 검증한다).
# AI 가 인증서 오류로 막히면 망의 루트 인증서를 NODE_EXTRA_CA_CERTS=/경로/루트.pem 으로 지정해 실행할 것.
# 집 등 정상망에서는 이거 말고 npm run server / start-server-mac.command 를 쓸 것.

cd "$(dirname "$0")"

echo "⚠️  링크 미리보기의 인증서 검증을 끄고 서버를 실행합니다 (기숙사망 임시용)."
ACCORD_INSECURE_LINK_PREVIEW=1 node server.js
exit_code=$?

echo ""
if [[ $exit_code -eq 0 ]]; then
  echo "서버가 종료되었습니다."
else
  echo "서버 실행에 실패했습니다. 위 메시지를 확인해 주세요."
fi
read -k 1 "?창을 닫으려면 아무 키나 누르세요..."
exit "$exit_code"

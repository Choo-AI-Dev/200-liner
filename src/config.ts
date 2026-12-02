// 구글 클라우드 콘솔에서 만든 OAuth 클라이언트 ID(웹 애플리케이션)를 넣는다.
// 빌드할 때 환경 변수 GOOGLE_CLIENT_ID로 넣는다(GitHub 저장소 변수). 비어 있으면 앱의 설정 화면에서 직접 입력한다.
// README의 '구글 동기화 설정' 참고.
export const GOOGLE_CLIENT_ID: string = process.env.GOOGLE_CLIENT_ID || '';

export const APP_VERSION = '0.1.0';

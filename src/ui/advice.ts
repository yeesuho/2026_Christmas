/** Why there is no picture: no 3D here, files that did not come, graphics that gave up twice. */
export type Trouble = 'webgl' | 'asset' | 'lost';
export interface Advice {
  text: string;
  /** Opens this page in the browser of the phone. Only KakaoTalk knows such an address; anywhere else it would be a dead button. */
  out?: string;
}

/** What somebody reads instead of the hall, and what he can do about it where he is. */
export function advice(kind: Trouble, ua: string, href: string): Advice {
  const kakao = /KAKAOTALK/i.test(ua),
    inApp = kakao || /NAVER|FBAN|FBAV|Instagram|Line\//i.test(ua),
    out = kakao ? `kakaotalk://web/openExternal?url=${encodeURIComponent(href.split('#')[0])}` : undefined,
    menu = '오른쪽 메뉴에서 ‘다른 브라우저로 열기’를 눌러 주세요.';
  if (kind === 'asset') return { text: '그림을 불러오지 못했어요. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.', out };
  if (kind === 'lost')
    return {
      text: `휴대폰이 힘들어해서 그림이 멈췄어요. ${kakao ? '브라우저에서 열면 더 편하게 볼 수 있어요.' : '다른 창을 닫고 다시 시도해 주세요.'}`,
      out,
    };
  if (kakao) return { text: `카카오톡 안에서는 3D 작품을 열 수 없어요. 아래 버튼으로 열리지 않으면 ${menu}`, out };
  return {
    text: inApp
      ? `이 화면에서는 3D 작품을 열 수 없어요. ${menu}`
      : '이 기기에서는 3D 작품을 열 수 없어요. 최신 Chrome이나 Safari에서 열어 주세요.',
  };
}

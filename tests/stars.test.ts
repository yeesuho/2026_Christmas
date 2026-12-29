import { describe, expect, it } from 'vitest';
import { village } from './village';

describe('the seven stars', () => {
  it('say what they are for with the first one, and only once', async () => {
    const V = await village(),
      said = V.world.stars.map(({ p }) => {
        const from = V.lines.length;
        V.put(p.x, p.z);
        V.cat.place(p.x, p.y - 0.3, p.z, 0);
        V.run(0.1);
        return V.lines.slice(from).filter((l) => l.startsWith('별'));
      });
    expect(said).toEqual([
      ['별 하나를 찾았어요. 일곱\u00a0개를\u00a0모으면 좋은 일이 생겨요.'],
      ...[2, 3, 4, 5, 6].map((n) => [expect.stringMatching(new RegExp(`^별 ${n}개를 찾았어요\\. 다음 별은 .+ 반짝여요\\.$`))]),
      ['별 일곱 개를 모두 찾았어요. 교회 앞으로 가 보세요.'],
    ]);
  }, 60_000);
});

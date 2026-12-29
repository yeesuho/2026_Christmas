/** Dev-only: the capture list of the brief, stored through T.shot() into docs/captures. */
/* eslint-disable @typescript-eslint/no-explicit-any */
export async function world(T: any): Promise<string[]> {
  const o: string[] = [],
    c = T.app.cat;
  T.play();
  T.app.save.data.stars = [];
  const at = async (n: string, x: number, z: number, yaw: number, sec = 1, y?: number): Promise<void> => {
    T.put(x, z, yaw, y);
    T.run(sec);
    o.push(await T.shot(n));
  };
  const sit = async (n: string, x: number, z: number, yaw: number, y?: number, up = 0): Promise<void> => {
    T.put(x, z, yaw, y);
    T.run(0.4);
    c.sit();
    for (let i = 0; i < Math.abs(up); i++) {
      T.app.input.look.y -= 12 * Math.sign(up);
      T.run(1 / 60);
    }
    T.run(up ? 7.1 : 2.5);
    o.push(await T.shot(n));
    c.wake();
    T.run(0.3);
  };
  const run = async (n: string, x: number, z: number, yaw: number, sec: number): Promise<void> => {
    T.put(x, z, yaw);
    T.keys('KeyW', 'ShiftLeft');
    T.run(sec);
    o.push(await T.shot(n));
    T.keys();
    T.run(0.3);
  };
  await at('12-home-interior', 1.6, 5.2, -2.2, 1, 0.02);
  await at('13-hill-overlook', -1, -9, 3.0, 2.5);
  await run('14-running-downhill', -1, -10, 2.95, 1.6);
  await at('15-plaza-tree', 5.2, -23.4, 3.0, 1.5);
  await run('35-running-on-flagstones', -3.4, -43, 0.05, 1.1);
  await at('16-church', 1.5, -62, 3.14, 1.5);
  await at('17-church-interior', 1.5, -72.6, 3.14, 1, -2.52);
  await sit('21-lake-sitting', 33, -58, -0.95, -4.9);
  await sit('36-sitting-by-the-bridge', 30.4, -49.4, -1.75, undefined);
  await at('18-forest-deer', -31, -52.6, -2.2, 1.5);
  await at('19-cabin-easel', -41.2, -78.4, -2.9, 3.5);
  await at('20-golden-trail', -57, -59.4, -1.5, 4);
  T.put(17, -84.6, Math.PI, 0.6);
  T.run(5);
  await sit('22-lookout-meteors', 17, -84.6, Math.PI, 0.6, 9);
  return o;
}
export async function ending(T: any): Promise<string[]> {
  const o: string[] = [],
    a = T.app;
  T.play();
  T.put(1.5, -66, Math.PI);
  T.run(1);
  a.startEnding();
  for (const [t, n] of [
    [3, '23-ending-03s'],
    [7, '24-ending-07s'],
    [11.5, '25-ending-11s'],
    [15.5, '26-ending-15s-aurora'],
    [18.5, '27-ending-18s'],
  ] as const) {
    while (a.ending.t < t) a.frame(1 / 60);
    o.push(await T.shot(n));
  }
  while (a.state === 'SECRET_ENDING') a.frame(1 / 60);
  for (const [t, n] of [
    [2.3, '28-return-23s'],
    [5, '29-return-26s'],
    [8.7, '30-return-cat-in-museum'],
  ] as const) {
    while (a.returnT < t) a.frame(1 / 60);
    o.push(await T.shot(n));
  }
  return o;
}

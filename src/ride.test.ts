import assert from 'node:assert/strict';
import test from 'node:test';
import { EMPTY, kmh, perKm, ride } from './ride.ts';

test('скорость по полюсам, передаче и колесу', () => {
  // 25 000 ERPM, 15 пар, мотор в колесе 280 мм: 1666,7 об/мин на 0,8796 м
  assert.ok(Math.abs(kmh(25000, { poles: 15, ratio: 1, wheel: 280 })! - 87.96) < 0.01);
  assert.equal(kmh(-25000, { poles: 15, ratio: 1, wheel: 280 }), kmh(25000, { poles: 15, ratio: 1, wheel: 280 }));
  assert.equal(kmh(25000, { poles: 15, ratio: 1 }), null);
});

test('путь, время, расход и разрыв связи', () => {
  let t = EMPTY;
  for (let i = 0; i < 36000; i++) t = ride(t, 0.1, 30, 600);
  assert.ok(Math.abs(t.km - 30) < 1e-6 && Math.abs(t.wh - 600) < 1e-6 && Math.abs(perKm(t)! - 20) < 1e-6);
  assert.ok(Math.abs(t.seconds - 3600) < 1e-6);
  assert.equal(ride(t, 12, 30, 600).km, t.km);
  assert.equal(ride(EMPTY, 0.1, 0, 5).seconds, 0);
  assert.equal(perKm(ride(EMPTY, 0.1, 30, 600)), null);
  assert.equal(ride(EMPTY, 0.1, null, -900).peak, 900);
});

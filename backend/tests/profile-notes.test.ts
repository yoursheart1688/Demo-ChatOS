import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/server.js';
import { closeDb, initDb, query } from '../src/db.js';
import { mergeProfile } from '../src/svc/customer/profile.js';

let app: FastifyInstance;
let property: any;
const staff = { 'x-staff-token': 'demo-staff' };
beforeAll(async () => {
  await initDb({ memory: true });
  property = (
    await query<any>(
      "select id,name,slug,address,timezone,currency,check_in_time,check_out_time,hold_minutes,max_discount_pct,public_api_key from svc_shop.properties where slug='hostia-demo-homestay'",
    )
  ).rows[0];
  app = await buildApp({ initialize: false, property });
});
afterAll(async () => {
  await app.close();
  await closeDb();
});

describe('panel Tích hợp: ghi chú & lưu ý, số điện thoại có mã quốc gia', () => {
  it('lễ tân lưu / xoá ghi chú; AI không ghi được vào ghi chú; số nước ngoài giữ đúng mã', async () => {
    const c = (
      await query<any>(
        "insert into svc_inbox.conversations(property_id,channel,external_user_id) values($1,'web',$2) returning id",
        [property.id, 'notes-' + crypto.randomUUID()],
      )
    ).rows[0];
    const put = (body: any) =>
      app.inject({
        method: 'PUT',
        url: `/api/v1/inbox/conversations/${c.id}/profile`,
        headers: staff,
        payload: body,
      });
    const a = await put({
      notes: 'Khách đến muộn sau 22h, ăn chay',
      phone: '+82 10 1234 5678',
      country: 'KR',
    });
    expect(a.statusCode, a.body).toBe(200);
    expect(a.json()).toMatchObject({
      notes: 'Khách đến muộn sau 22h, ăn chay',
      phone: '+821012345678',
      country: 'KR',
    });
    await mergeProfile(c.id, property.id, { notes: 'AI tự bịa ghi chú' }, 'ai');
    const got = (
      await app.inject({ url: `/api/v1/inbox/conversations/${c.id}/profile`, headers: staff })
    ).json();
    expect(got.notes).toBe('Khách đến muộn sau 22h, ăn chay');
    expect(got.filled_by.notes).toBeUndefined();
    expect((await put({ notes: '' })).json().notes).toBe('');
    expect((await put({ phone: '+84912345678' })).json().phone).toBe('+84912345678');
  });
  it('mốc "đã tích hợp" được lưu trên máy chủ: AI tự điền thì không, bấm Tích hợp / lễ tân sửa thì có, giữ nguyên lần đầu', async () => {
    const mk = async () =>
      (
        await query<any>(
          "insert into svc_inbox.conversations(property_id,channel,external_user_id) values($1,'web',$2) returning id",
          [property.id, 'int-' + crypto.randomUUID()],
        )
      ).rows[0].id;
    const get = async (id: string) =>
      (await app.inject({ url: `/api/v1/inbox/conversations/${id}/profile`, headers: staff })).json();
    const a = await mk();
    await mergeProfile(a, property.id, { full_name: 'Khách Ngầm' }, 'ai');
    expect((await get(a)).integrated_at).toBeNull(); // AI điền ngầm khi khách nhắn: panel vẫn trống
    const r = await app.inject({
      method: 'POST',
      url: `/api/v1/inbox/conversations/${a}/analyze`,
      headers: staff,
      payload: {},
    });
    expect(r.statusCode, r.body).toBe(200);
    const first = (await get(a)).integrated_at;
    expect(first).toBeTruthy();
    await app.inject({
      method: 'POST',
      url: `/api/v1/inbox/conversations/${a}/analyze`,
      headers: staff,
      payload: {},
    });
    expect(String((await get(a)).integrated_at)).toBe(String(first));
    const b = await mk();
    await app.inject({
      method: 'PUT',
      url: `/api/v1/inbox/conversations/${b}/profile`,
      headers: staff,
      payload: { notes: 'Đến muộn' },
    });
    expect((await get(b)).integrated_at).toBeTruthy();
  });
});

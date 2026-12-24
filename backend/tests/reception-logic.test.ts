import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/server.js';
import { closeDb, initDb, query } from '../src/db.js';
import { inferDates } from '../src/svc/ai/agent.js';
import { matchRoom } from '../src/svc/ai/extract.js';

let app: FastifyInstance;
const keys = ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY'];
let saved: (string | undefined)[] = [];
beforeAll(async () => {
  saved = keys.map((k) => process.env[k]);
  keys.forEach((k) => delete process.env[k]);
  await initDb({ memory: true });
  const property = (await query<any>("select * from svc_shop.properties where slug='hostia-demo-homestay'"))
    .rows[0];
  app = await buildApp({ initialize: false, property });
});
afterAll(async () => {
  keys.forEach((k, i) => {
    if (saved[i] !== undefined) process.env[k] = saved[i];
  });
  await app.close();
  await closeDb();
});
const chat = () => {
  const uid = 'logic-' + crypto.randomUUID();
  return async (text: string) =>
    (
      await app.inject({
        method: 'POST',
        url: '/api/v1/inbox/dev/simulate',
        headers: { 'x-staff-token': 'demo-staff' },
        payload: { channel: 'messenger', sender_name: 'Khách', text, external_user_id: uid },
      })
    ).json();
};
const ask = async (text: string) => (await chat()(text)).ai_reply.content as string;

describe('AI reception logic', () => {
  it('understands relative dates and nights', () => {
    const iso = (n: number) => {
      const d = new Date();
      d.setDate(d.getDate() + n);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    expect(inferDates('Mình muốn đặt phòng tối nay')).toEqual({ check_in: iso(0), check_out: iso(1) });
    expect(inferDates('Mai còn phòng không?')).toEqual({ check_in: iso(1), check_out: iso(2) });
    expect(inferDates('Mai Anh đây ạ')).toBeUndefined();
    expect(inferDates('tomorrow, 3 nights')).toEqual({ check_in: iso(1), check_out: iso(4) });
  });
  it('does not read "đổi" or "view đồi" as the double room', () => {
    const rooms: any = [
      { room_type_id: 'd', name: 'Phòng Đôi Tiêu Chuẩn', max_adults: 2, tags: ['đôi'] },
      { room_type_id: 'g', name: 'Phòng Gia Đình view đồi', max_adults: 4, tags: ['gia đình', 'view đồi'] },
    ];
    expect(matchRoom(rooms, 'cho mình đổi ngày')).toBeUndefined();
    expect(matchRoom(rooms, 'lấy phòng đôi')?.room_type_id).toBe('d');
    expect(matchRoom(rooms, 'phong doi nhe')?.room_type_id).toBe('d');
  });
});

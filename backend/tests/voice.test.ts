import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/server.js';
import { closeDb, initDb, query } from '../src/db.js';
import { storeMedia } from '../src/svc/inbox/media.js';

let app: FastifyInstance;
let property: any;
const staff = { 'x-staff-token': 'demo-staff' };
const KEYS = ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'OPENAI_BASE_URL'];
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

describe('tin nhắn thoại: AI nghe rồi điền panel khi bấm Tích hợp', () => {
  it('chép lời tin thoại của khách và dùng nó để điền họ tên, SĐT; không có khoá AI thì không bịa', async () => {
    const saved = KEYS.map((k) => process.env[k]);
    KEYS.forEach((k) => delete process.env[k]);
    const c = (
      await query<any>(
        "insert into svc_inbox.conversations(property_id,channel,external_user_id) values($1,'web',$2) returning id",
        [property.id, 'voice-' + crypto.randomUUID()],
      )
    ).rows[0];
    const media = await storeMedia(
      property.id,
      c.id,
      Buffer.from('fake-voice'),
      'audio/webm',
      'tin-nhan-thoai-4s.webm',
    );
    await query(
      "insert into svc_inbox.messages(conversation_id,role,content,direction,attachments) values($1,'ai','Dạ anh/chị cho em xin họ tên và số điện thoại ạ','out','[]'::jsonb)",
      [c.id],
    );
    const msg = (
      await query<any>(
        "insert into svc_inbox.messages(conversation_id,role,content,direction,attachments) values($1,'guest','','in',$2::jsonb) returning id",
        [c.id, JSON.stringify([{ type: 'audio', url: media.url, name: media.name, mime: 'audio/webm' }])],
      )
    ).rows[0];
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    try {
      // 1) chưa cấu hình AI: không gọi nhà cung cấp, không chép lời, không điền gì
      const a = await app.inject({
        method: 'POST',
        url: `/api/v1/inbox/conversations/${c.id}/analyze`,
        headers: staff,
      });
      expect(a.statusCode, a.body).toBe(200);
      expect(
        (await query<any>('select transcript from svc_inbox.messages where id=$1', [msg.id])).rows[0]
          .transcript,
      ).toBeNull();
      expect(a.json().profile?.full_name ?? null).toBeNull();
      expect(fetchSpy).not.toHaveBeenCalled();
      // 2) có khoá: gửi file âm thanh tới /audio/transcriptions, lưu lời chép, trích họ tên + SĐT từ lời nói
      process.env.OPENAI_API_KEY = 'test-key';
      process.env.OPENAI_BASE_URL = 'http://stt.test/v1';
      fetchSpy.mockImplementation(async (url: any, init: any) => {
        if (String(url) === 'http://stt.test/v1/audio/transcriptions') {
          expect(init.body).toBeInstanceOf(FormData);
          expect((init.body as FormData).get('model')).toBe('whisper-1');
          return new Response(JSON.stringify({ text: 'Nguyễn Văn An, số điện thoại 0912 345 678' }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response('{}', { status: 500 });
      });
      const b = await app.inject({
        method: 'POST',
        url: `/api/v1/inbox/conversations/${c.id}/analyze`,
        headers: staff,
      });
      expect(b.statusCode, b.body).toBe(200);
      expect(
        (await query<any>('select transcript from svc_inbox.messages where id=$1', [msg.id])).rows[0]
          .transcript,
      ).toBe('Nguyễn Văn An, số điện thoại 0912 345 678');
      expect(b.json().profile.full_name).toBe('Nguyễn Văn An');
      expect(b.json().profile.phone).toContain('912345678');
      const list = (
        await app.inject({ url: `/api/v1/inbox/conversations/${c.id}/messages`, headers: staff })
      ).json();
      expect(list.find((m: any) => m.id === msg.id).transcript).toContain('Nguyễn Văn An');
      // 3) bấm lại không chép lại lần nữa
      const calls = fetchSpy.mock.calls.filter((x) => String(x[0]).endsWith('/audio/transcriptions')).length;
      await app.inject({
        method: 'POST',
        url: `/api/v1/inbox/conversations/${c.id}/analyze`,
        headers: staff,
      });
      expect(fetchSpy.mock.calls.filter((x) => String(x[0]).endsWith('/audio/transcriptions')).length).toBe(
        calls,
      );
    } finally {
      fetchSpy.mockRestore();
      KEYS.forEach((k, i) => (saved[i] === undefined ? delete process.env[k] : (process.env[k] = saved[i]!)));
      await fs.rm(media.path, { force: true });
    }
  });
  it('khách gửi tin thoại thì AI không xin ảnh giấy tờ (chỉ ảnh mới được coi là giấy tờ)', async () => {
    const saved = KEYS.map((k) => process.env[k]);
    KEYS.forEach((k) => delete process.env[k]);
    try {
      const r = (
        await app.inject({
          method: 'POST',
          url: '/api/v1/inbox/dev/simulate',
          headers: staff,
          payload: {
            channel: 'messenger',
            sender_name: 'Voice Guest',
            text: 'Cho mình hỏi giá phòng đôi',
            external_user_id: 'voice-guest-' + crypto.randomUUID(),
            attachments: [{ type: 'audio', url: 'https://cdn.example.test/voice.mp4' }],
          },
        })
      ).json();
      expect(r.ai_reply?.content || '').not.toMatch(/giấy tờ|CCCD|hộ chiếu/i);
    } finally {
      KEYS.forEach((k, i) => (saved[i] === undefined ? delete process.env[k] : (process.env[k] = saved[i]!)));
    }
  });
});

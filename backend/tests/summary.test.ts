import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/server.js';
import { closeDb, initDb, query } from '../src/db.js';
import { isClearlyEnglish, detectGuestLanguage } from '../src/svc/customer/profile.js';
import { translateMessageInBackground } from '../src/svc/inbox/translation.js';
import { mockAgent, guestQuestions } from '../src/svc/ai/agent.js';
import { getSummary, refreshSummary } from '../src/svc/inbox/summary.js';
import { inboxEvents } from '../src/shared/events.js';

let app: FastifyInstance;
let property: any;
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

describe('conversation summary and language detection', () => {
  it('defaults to Vietnamese for ASCII typed Vietnamese and needs clear English evidence', () => {
    expect(isClearlyEnglish('toi muon dat phong hom nay')).toBe(false);
    expect(isClearlyEnglish('yes')).toBe(false);
    expect(isClearlyEnglish('cho minh 2 pho bo to, toi nay can ban')).toBe(false);
    expect(isClearlyEnglish('How much is the pho?')).toBe(true);
    expect(isClearlyEnglish('Hello, I am looking for a room')).toBe(true);
    expect(detectGuestLanguage('안녕하세요')).toBe('ko');
    expect(detectGuestLanguage('你好')).toBe('zh');
    expect(detectGuestLanguage('こんにちは')).toBe('ja');
    expect(detectGuestLanguage('Hello, I need a room')).toBe('en');
    expect(detectGuestLanguage('Xin chào, tôi cần phòng')).toBe('vi');
  });
  it('stores a translated message after save and skips translation without a key', async () => {
    const c = (
      await query<any>(
        "insert into svc_inbox.conversations(property_id,channel,external_user_id) values($1,'web',$2) returning id",
        [property.id, 'translate-' + crypto.randomUUID()],
      )
    ).rows[0];
    const m = (
      await query<any>(
        "insert into svc_inbox.messages(conversation_id,role,content,direction) values($1,'guest','안녕하세요','in') returning *",
        [c.id],
      )
    ).rows[0];
    const keys = ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY'],
      saved = keys.map((k) => process.env[k]);
    keys.forEach((k) => (process.env[k] = 'mock-key'));
    try {
      await translateMessageInBackground(m, 'ko', async () => 'Xin chào, tôi có thể giúp gì?');
      expect(
        (await query<any>('select translation_vi from svc_inbox.messages where id=$1', [m.id])).rows[0]
          .translation_vi,
      ).toBe('Xin chào, tôi có thể giúp gì?');
    } finally {
      keys.forEach((k, i) => (saved[i] === undefined ? delete process.env[k] : (process.env[k] = saved[i]!)));
    }
    const prev = keys.map((k) => process.env[k]);
    keys.forEach((k) => delete process.env[k]);
    try {
      await translateMessageInBackground(m, 'ko', async () => {
        throw new Error('must not run');
      });
    } finally {
      keys.forEach((k, i) => (prev[i] === undefined ? delete process.env[k] : (process.env[k] = prev[i]!)));
    }
  });
  it('answers a Korean discount request with the fixed Korean policy', async () => {
    const c = (
      await query<any>(
        "insert into svc_inbox.conversations(property_id,channel,external_user_id) values($1,'web',$2) returning id",
        [property.id, 'ko-fixed-' + crypto.randomUUID()],
      )
    ).rows[0];
    await query(
      "insert into svc_inbox.messages(conversation_id,role,content,direction) values($1,'guest','할인해 주세요','in')",
      [c.id],
    );
    const answer = await mockAgent('할인해 주세요', { conversation_id: c.id });
    expect(answer.content).toBe((guestQuestions as any).ko.fixed);
  });
  it('refreshes and serves a persisted summary with profile through analyze', async () => {
    const c = (
      await query<any>(
        "insert into svc_inbox.conversations(property_id,channel,external_user_id) values($1,'messenger',$2) returning id",
        [property.id, 'summary-' + crypto.randomUUID()],
      )
    ).rows[0];
    await query(
      "insert into svc_inbox.messages(conversation_id,role,content,direction) values($1,'guest','I am looking for a room for two people?','in')",
      [c.id],
    );
    const eventPromise = new Promise<any>((resolve) => inboxEvents.once('event', resolve));
    const summary = await refreshSummary(c.id);
    expect(summary).toMatchObject({ conversation_id: c.id, intent: 'Hỏi thông tin', source: 'rules' });
    expect(summary.questions).toContain('I am looking for a room for two people?');
    expect(summary.details).toEqual([]);
    expect(summary.headline).toContain('Khách đang hỏi');
    const event = await eventPromise;
    expect(event.name).toBe('summary.updated');
    expect(event.data.conversation_id).toBe(c.id);
    expect(await getSummary(c.id)).toMatchObject({
      headline: 'Khách đang hỏi: I am looking for a room for two people.',
    });
    const analyze = await app.inject({
      method: 'POST',
      url: `/api/v1/inbox/conversations/${c.id}/analyze`,
      headers: { 'x-staff-token': 'demo-staff' },
    });
    expect(analyze.statusCode).toBe(200);
    expect(analyze.json()).toHaveProperty('summary');
    expect(analyze.json()).toHaveProperty('profile');
    const get = await app.inject({
      method: 'GET',
      url: `/api/v1/inbox/conversations/${c.id}/summary`,
      headers: { 'x-staff-token': 'demo-staff' },
    });
    expect(get.json().conversation_id).toBe(c.id);
    const suggest = await app.inject({
      method: 'GET',
      url: `/api/v1/inbox/conversations/${c.id}/suggest`,
      headers: { 'x-staff-token': 'demo-staff' },
    });
    expect(suggest.json().suggestions).toEqual([]);
    expect(suggest.json().summary.conversation_id).toBe(c.id);
  });
  it('gives a concrete answer — never just repeats the guest question back', async () => {
    const prev = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    const ask = async (text: string) => {
      const c = (
        await query<any>(
          "insert into svc_inbox.conversations(property_id,channel,external_user_id) values($1,'messenger',$2) returning id",
          [property.id, 'hint-' + crypto.randomUUID()],
        )
      ).rows[0];
      await query(
        "insert into svc_inbox.messages(conversation_id,role,content,direction) values($1,'guest',$2,'in')",
        [c.id, text],
      );
      return (await refreshSummary(c.id)).next_action;
    };
    try {
      expect(await ask('Phở bò tái bao nhiêu tiền vậy?')).toBe('Trả lời: Phở bò tái giá 65.000đ.');
      expect(await ask('Quán mở cửa mấy giờ?')).toMatch(/^Trả lời: quán mở cửa 07:00–22:00/);
      expect(await ask('Phí ship bao nhiêu ạ?')).toContain('16.000đ cho 2 km đầu');
      expect(await ask('Có giảm giá không ạ?')).toContain('chưa có chương trình giảm giá');
      expect(await ask('Có chỗ đậu xe ô tô không?')).toContain('kiểm tra với chủ quán');
      for (const t of ['Có wifi không?', 'Bên mình có karaoke không?']) expect(await ask(t)).not.toContain(t);
    } finally {
      if (prev !== undefined) process.env.OPENAI_API_KEY = prev;
    }
  });
});

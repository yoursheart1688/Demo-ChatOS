// Thả cảm xúc 2 chiều: quán ↔ khách trên khung chat web, Messenger, Instagram và Zalo.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/server.js';
import { closeDb, initDb, query } from '../src/db.js';
import { inboxEvents } from '../src/shared/events.js';
import { metaSignature } from '../src/svc/channel/meta.js';
import { zaloSignature } from '../src/svc/channel/zalo.js';

let app: FastifyInstance;
let property: any;
const staff = { 'x-staff-token': 'demo-staff' };
const call = (method: any, url: string, payload?: any, headers: any = staff) =>
  app.inject({ method, url, headers, ...(payload ? { payload } : {}) });
beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  process.env.STAFF_TOKEN = 'demo-staff';
  await initDb({ memory: true });
  property = (await query<any>("select * from svc_shop.properties where slug='hostia-demo-homestay'"))
    .rows[0];
  app = await buildApp({ initialize: false, property });
});
afterAll(async () => {
  await app.close();
  await closeDb();
});

let n = 0;
async function account(channel: string, token: string | null) {
  const ext = channel + '-acc-' + ++n;
  const id = (
    await query<any>(
      'insert into svc_channel.channel_accounts(property_id,channel,external_account_id,display_name,access_token,app_secret) values($1,$2,$3,$3,$4,$5) returning id',
      [property.id, channel, ext, token, 'secret-' + ext],
    )
  ).rows[0].id;
  return { id, ext, secret: 'secret-' + ext };
}
async function chat(channel: string, accountId: string | null) {
  const external = channel + '-user-' + ++n;
  const id = (
    await query<any>(
      'insert into svc_inbox.conversations(property_id,channel,external_user_id,channel_account_id) values($1,$2,$3,$4) returning id',
      [property.id, channel, external, accountId],
    )
  ).rows[0].id;
  return { id, external };
}
async function message(conversationId: string, role: string, content: string, mid: string | null = null) {
  return (
    await query<any>(
      'insert into svc_inbox.messages(conversation_id,role,direction,content,external_message_id) values($1,$2,$3,$4,$5) returning id',
      [conversationId, role, role === 'guest' ? 'in' : 'out', content, mid],
    )
  ).rows[0].id;
}
const row = async (id: string) =>
  (await query<any>('select reaction,guest_reaction from svc_inbox.messages where id=$1', [id])).rows[0];
// giả lập API của Meta / Zalo: ghi lại mọi lần gọi
function fakeFetch(answer: (url: string, body: any) => { ok: boolean; json: any }) {
  const calls: { url: string; body: any }[] = [];
  const old = globalThis.fetch;
  globalThis.fetch = (async (url: any, init: any) => {
    const body = JSON.parse(init?.body || '{}');
    calls.push({ url: String(url), body });
    const a = answer(String(url), body);
    return { ok: a.ok, status: a.ok ? 200 : 400, json: async () => a.json } as any;
  }) as any;
  return { calls, restore: () => (globalThis.fetch = old) };
}

describe('khung chat web: quán ↔ khách', () => {
  const key = () => ({ 'x-hostia-key': property.public_api_key });
  const poll = async (c: any, after: number, changed: string) =>
    (
      await call(
        'GET',
        `/api/v1/chat/messages?conversation_id=${c.id}&external_user_id=${c.external}&after=${after}&changed_after=${encodeURIComponent(changed)}`,
        undefined,
        key(),
      )
    ).json();
  it('quán thả cảm xúc vào tin của khách → khách thấy ở lần tải tin kế tiếp', async () => {
    const c = await chat('web', null);
    const g = await message(c.id, 'guest', 'Cho mình 2 phở');
    const before = new Date(Date.now() - 1000).toISOString();
    expect((await call('PUT', `/api/v1/inbox/messages/${g}/reaction`, { emoji: '❤️' })).statusCode).toBe(200);
    const rows = await poll(c, 0, before);
    expect(rows.find((x: any) => String(x.id) === String(g))).toMatchObject({
      role: 'guest',
      reaction: '❤️',
    });
  });
  it('khách thả cảm xúc → nhân viên thấy ngay (sự kiện trực tiếp + danh sách chat); chỉ thả được tin của mình', async () => {
    const c = await chat('web', null),
      other = await chat('web', null);
    const ai = await message(c.id, 'ai', 'Dạ quán mở 7h ạ');
    const url = `/api/v1/chat/messages/${ai}/reaction`;
    const events: any[] = [];
    const on = (e: any) => events.push(e);
    inboxEvents.on('event', on);
    const r = await call(
      'POST',
      url,
      { conversation_id: c.id, external_user_id: c.external, emoji: '👍' },
      key(),
    );
    inboxEvents.off('event', on);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ guest_reaction: '👍', reaction: null });
    expect(events.map((e) => e.name)).toEqual(['message.updated', 'conversation.updated']);
    expect(events[1].data.last_message_preview).toBe('Khách đã thả 👍 vào một tin nhắn');
    const list = (await call('GET', `/api/v1/inbox/conversations/${c.id}/messages`)).json();
    expect(list.find((x: any) => String(x.id) === String(ai)).guest_reaction).toBe('👍');
    // bỏ cảm xúc
    expect(
      (
        await call('POST', url, { conversation_id: c.id, external_user_id: c.external, emoji: null }, key())
      ).json().guest_reaction,
    ).toBeNull();
    // khách khác, sai khoá, cảm xúc lạ
    expect(
      (
        await call(
          'POST',
          url,
          { conversation_id: other.id, external_user_id: other.external, emoji: '👍' },
          key(),
        )
      ).statusCode,
    ).toBe(404);
    expect(
      (await call('POST', url, { conversation_id: c.id, external_user_id: 'ke-gian', emoji: '👍' }, key()))
        .statusCode,
    ).toBe(404);
    expect(
      (await call('POST', url, { conversation_id: c.id, external_user_id: c.external, emoji: '👍' }, {}))
        .statusCode,
    ).toBe(401);
    expect(
      (await call('POST', url, { conversation_id: c.id, external_user_id: c.external, emoji: '💩' }, key()))
        .statusCode,
    ).toBe(400);
  });
});

describe('Messenger / Instagram / Zalo: quán thả → gửi sang kênh', () => {
  it('Messenger: react / unreact đúng tin, đúng khách', async () => {
    const acc = await account('messenger', 'page-token');
    const c = await chat('messenger', acc.id);
    const g = await message(c.id, 'guest', 'Cho mình 1 cà phê', 'm-mid-1');
    const f = fakeFetch(() => ({ ok: true, json: { recipient_id: c.external } }));
    try {
      const r = await call('PUT', `/api/v1/inbox/messages/${g}/reaction`, { emoji: '😆' });
      expect(r.json()).toMatchObject({ reaction: '😆' });
      expect(r.json().channel_error).toBeUndefined();
      await call('PUT', `/api/v1/inbox/messages/${g}/reaction`, { emoji: null });
    } finally {
      f.restore();
    }
    expect(f.calls[0].url).toContain(`/${acc.ext}/messages?access_token=page-token`);
    expect(f.calls.map((x) => x.body)).toEqual([
      {
        recipient: { id: c.external },
        sender_action: 'react',
        payload: { message_id: 'm-mid-1', reaction: '😆' },
      },
      { recipient: { id: c.external }, sender_action: 'unreact', payload: { message_id: 'm-mid-1' } },
    ]);
  });
  it('Instagram dùng cùng cách gửi của Meta', async () => {
    const acc = await account('instagram', 'ig-token');
    const c = await chat('instagram', acc.id);
    const g = await message(c.id, 'guest', 'Còn bàn không?', 'ig-mid-1');
    const f = fakeFetch(() => ({ ok: true, json: {} }));
    try {
      await call('PUT', `/api/v1/inbox/messages/${g}/reaction`, { emoji: '❤️' });
    } finally {
      f.restore();
    }
    expect(f.calls[0].body).toEqual({
      recipient: { id: c.external },
      sender_action: 'react',
      payload: { message_id: 'ig-mid-1', reaction: '❤️' },
    });
  });
  it('Zalo: đổi sang mã cảm xúc của Zalo, bỏ = /-remove', async () => {
    const acc = await account('zalo', 'oa-token');
    const c = await chat('zalo', acc.id);
    const g = await message(c.id, 'guest', 'Ship tới Q1 bao nhiêu?', 'z-msg-1');
    const f = fakeFetch(() => ({ ok: true, json: { error: 0, data: { message_id: 'x' } } }));
    try {
      await call('PUT', `/api/v1/inbox/messages/${g}/reaction`, { emoji: '❤️' });
      await call('PUT', `/api/v1/inbox/messages/${g}/reaction`, { emoji: '👍' });
      await call('PUT', `/api/v1/inbox/messages/${g}/reaction`, { emoji: null });
    } finally {
      f.restore();
    }
    expect(f.calls.every((x) => x.url === 'https://openapi.zalo.me/v2.0/oa/message')).toBe(true);
    expect(f.calls.map((x) => x.body.sender_action.react_icon)).toEqual(['/-heart', '/-strong', '/-remove']);
    expect(f.calls[0].body.recipient).toEqual({ user_id: c.external });
    expect(f.calls[0].body.sender_action.react_message_id).toBe('z-msg-1');
  });
  it('kênh báo lỗi: cảm xúc vẫn lưu trong ChatOS, trả kèm lỗi để nhân viên biết', async () => {
    const acc = await account('messenger', 'bad-token');
    const c = await chat('messenger', acc.id);
    const g = await message(c.id, 'guest', 'Hello', 'm-mid-err');
    const f = fakeFetch(() => ({ ok: false, json: { error: { message: 'Invalid OAuth access token' } } }));
    let r: any;
    try {
      r = (await call('PUT', `/api/v1/inbox/messages/${g}/reaction`, { emoji: '😮' })).json();
    } finally {
      f.restore();
    }
    expect(r).toMatchObject({ reaction: '😮', channel_error: 'Invalid OAuth access token' });
    expect((await row(g)).reaction).toBe('😮');
  });
});

describe('Messenger / Instagram / Zalo: khách thả → nhân viên thấy', () => {
  const meta = (object: string, acc: any, c: any, reaction: any) => {
    const raw = JSON.stringify({
      object,
      entry: [
        { id: acc.ext, messaging: [{ sender: { id: c.external }, recipient: { id: acc.ext }, reaction }] },
      ],
    });
    return app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/meta',
      headers: {
        'content-type': 'application/json',
        'x-hub-signature-256': 'sha256=' + metaSignature(raw, acc.secret),
      },
      payload: raw,
    });
  };
  it('Messenger: khách thả vào tin của quán, đổi, rồi bỏ', async () => {
    const acc = await account('messenger', null);
    const c = await chat('messenger', acc.id);
    const ai = await message(c.id, 'ai', 'Dạ em ghi nhận 1 cà phê ạ', 'm-out-1');
    const r = await meta('page', acc, c, { mid: 'm-out-1', action: 'react', reaction: 'love', emoji: '❤️' });
    expect(r.json()).toMatchObject({ processed: 0, reactions: 1 });
    expect((await row(ai)).guest_reaction).toBe('❤️');
    await meta('page', acc, c, { mid: 'm-out-1', action: 'react', reaction: 'wow' }); // không kèm emoji
    expect((await row(ai)).guest_reaction).toBe('😮');
    await meta('page', acc, c, { mid: 'm-out-1', action: 'unreact' });
    expect((await row(ai)).guest_reaction).toBeNull();
    // tin không có trong ChatOS → bỏ qua, không lỗi
    expect((await meta('page', acc, c, { mid: 'khong-co', action: 'react', emoji: '❤️' })).statusCode).toBe(
      200,
    );
  });
  it('Instagram: khách thả cảm xúc', async () => {
    const acc = await account('instagram', null);
    const c = await chat('instagram', acc.id);
    const staffMsg = await message(c.id, 'staff', 'Dạ còn bàn ạ', 'ig-out-1');
    await meta('instagram', acc, c, { mid: 'ig-out-1', action: 'react', reaction: 'love', emoji: '❤' });
    expect((await row(staffMsg)).guest_reaction).toBe('❤');
  });
  it('Zalo: sự kiện user_reacted_message', async () => {
    const acc = await account('zalo', null);
    const c = await chat('zalo', acc.id);
    const ai = await message(c.id, 'ai', 'Dạ ship Q1 là 16.000đ ạ', 'z-out-1');
    const send = (icon: string) => {
      const raw = JSON.stringify({
        oa_id: acc.ext,
        app_id: '123',
        timestamp: '123456',
        event_name: 'user_reacted_message',
        sender: { id: c.external },
        recipient: { id: acc.ext },
        message: { msg_id: 'z-out-1', react_icon: icon },
      });
      return app.inject({
        method: 'POST',
        url: '/api/v1/webhooks/zalo',
        headers: {
          'content-type': 'application/json',
          'x-zevent-signature': zaloSignature('123', raw, '123456', acc.secret),
        },
        payload: raw,
      });
    };
    expect((await send('/-strong')).json()).toMatchObject({ processed: 0, reactions: 1 });
    expect((await row(ai)).guest_reaction).toBe('👍');
    await send('/-remove');
    expect((await row(ai)).guest_reaction).toBeNull();
  });
});

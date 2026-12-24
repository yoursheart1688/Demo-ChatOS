import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/server.js';
import { closeDb, initDb, query } from '../src/db.js';
import { inboxEvents } from '../src/shared/events.js';
import { loadHistory as transcript } from '../src/svc/ai/knowledge.js';

let app: FastifyInstance;
let property: any;
const staff = { 'x-staff-token': 'demo-staff' };
const call = (method: any, url: string, payload?: any, headers: any = staff) =>
  app.inject({ method, url, headers, ...(payload ? { payload } : {}) });
beforeAll(async () => {
  await initDb({ memory: true });
  property = (await query<any>("select * from svc_shop.properties where slug='hostia-demo-homestay'"))
    .rows[0];
  app = await buildApp({ initialize: false, property });
});
afterAll(async () => {
  await app.close();
  await closeDb();
});

async function conversation(channel = 'web', account: string | null = null) {
  const external = 'act-' + crypto.randomUUID();
  return {
    external,
    id: (
      await query<any>(
        'insert into svc_inbox.conversations(property_id,channel,external_user_id,channel_account_id) values($1,$2,$3,$4) returning id',
        [property.id, channel, external, account],
      )
    ).rows[0].id,
  };
}
const send = async (id: string, text: string) =>
  (await call('POST', `/api/v1/inbox/conversations/${id}/messages`, { text })).json();
const list = async (id: string) => (await call('GET', `/api/v1/inbox/conversations/${id}/messages`)).json();
const preview = async (id: string) =>
  (await query<any>('select last_message_preview p from svc_inbox.conversations where id=$1', [id])).rows[0]
    .p;
const guestPoll = async (c: any, after: any, changed = '') =>
  (
    await call(
      'GET',
      `/api/v1/chat/messages?conversation_id=${c.id}&external_user_id=${c.external}&after=${after}&changed_after=${encodeURIComponent(changed)}`,
      undefined,
      { 'x-hostia-key': property.public_api_key },
    )
  ).json();

describe('menu ⋯ của tin nhắn', () => {
  it('thu hồi: xoá nội dung ở cả nhân viên, khách và AI; khách nhận thay đổi đúng một lần', async () => {
    const c = await conversation(),
      m = await send(c.id, 'Giá 99.000đ');
    expect((await guestPoll(c, 0)).map((x: any) => x.content)).toEqual(['Giá 99.000đ']);
    const events: any[] = [];
    const on = (e: any) => events.push(e);
    inboxEvents.on('event', on);
    const r = await call('POST', `/api/v1/inbox/messages/${m.id}/recall`);
    inboxEvents.off('event', on);
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ content: '', attachments: [] });
    expect(r.json().recalled_at).toBeTruthy();
    expect(events.map((e) => e.name)).toEqual(['message.updated', 'conversation.updated']);
    expect((await list(c.id))[0]).toMatchObject({ content: '', recalled_at: expect.any(String) });
    expect(await preview(c.id)).toBe('Tin nhắn đã được thu hồi');
    expect(await transcript(c.id)).toEqual([]);
    const changed = await guestPoll(c, m.id, new Date(0).toISOString());
    expect(changed).toHaveLength(1);
    expect(changed[0]).toMatchObject({ content: '', recalled_at: expect.any(String) });
    expect(await guestPoll(c, m.id, changed[0].changed_at)).toEqual([]);
    expect((await call('POST', `/api/v1/inbox/messages/${m.id}/recall`)).statusCode).toBe(409);
    expect((await call('PATCH', `/api/v1/inbox/messages/${m.id}`, { text: 'x' })).statusCode).toBe(409);
  });
  it('sửa: đổi nội dung, đánh dấu đã sửa, sửa tin cũ không đổi dòng xem trước', async () => {
    const c = await conversation(),
      a = await send(c.id, 'Mở cửa 8h'),
      b = await send(c.id, 'Cảm ơn ạ');
    const r = await call('PATCH', `/api/v1/inbox/messages/${a.id}`, { text: ' Mở cửa 9h ' });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ content: 'Mở cửa 9h', edited_at: expect.any(String) });
    expect(await preview(c.id)).toBe('Cảm ơn ạ');
    expect((await guestPoll(c, b.id, new Date(0).toISOString()))[0]).toMatchObject({ content: 'Mở cửa 9h' });
    await call('PATCH', `/api/v1/inbox/messages/${b.id}`, { text: 'Cảm ơn bạn' });
    expect(await preview(c.id)).toBe('Cảm ơn bạn');
    expect((await call('PATCH', `/api/v1/inbox/messages/${a.id}`, { text: '  ' })).statusCode).toBe(400);
  });
  it('xoá phía bạn: nhân viên không thấy, khách và AI vẫn thấy', async () => {
    const c = await conversation();
    await send(c.id, 'Tin một');
    const b = await send(c.id, 'Tin hai');
    expect((await call('DELETE', `/api/v1/inbox/messages/${b.id}`)).statusCode).toBe(200);
    expect((await list(c.id)).map((x: any) => x.content)).toEqual(['Tin một']);
    expect(await preview(c.id)).toBe('Tin một');
    expect((await guestPoll(c, 0)).map((x: any) => x.content)).toEqual(['Tin một', 'Tin hai']);
    expect((await transcript(c.id)).map((x: any) => x.content)).toEqual(['Tin một', 'Tin hai']);
    expect((await call('DELETE', `/api/v1/inbox/messages/${b.id}`)).statusCode).toBe(404);
  });
  it('không đổi được tin của khách, tin có tệp, tin đã sang kênh ngoài; cần đăng nhập', async () => {
    const c = await conversation(),
      g = (
        await query<any>(
          "insert into svc_inbox.messages(conversation_id,role,content,direction) values($1,'guest','hi','in') returning id",
          [c.id],
        )
      ).rows[0].id;
    expect((await call('POST', `/api/v1/inbox/messages/${g}/recall`)).statusCode).toBe(409);
    expect((await call('DELETE', `/api/v1/inbox/messages/${g}`)).statusCode).toBe(200);
    const f = (
      await query<any>(
        `insert into svc_inbox.messages(conversation_id,role,content,direction,attachments) values($1,'staff','','out','[{"type":"file","name":"a.pdf"}]'::jsonb) returning id`,
        [c.id],
      )
    ).rows[0].id;
    expect((await call('PATCH', `/api/v1/inbox/messages/${f}`, { text: 'x' })).statusCode).toBe(409);
    const account = (
      await query<any>(
        "insert into svc_channel.channel_accounts(property_id,channel,external_account_id,display_name,status) values($1,'zalo',$2,'OA','active') returning id",
        [property.id, crypto.randomUUID()],
      )
    ).rows[0].id;
    const z = await conversation('zalo', account),
      m = (
        await query<any>(
          "insert into svc_inbox.messages(conversation_id,role,content,direction) values($1,'staff','chào','out') returning id",
          [z.id],
        )
      ).rows[0].id;
    const r = await call('POST', `/api/v1/inbox/messages/${m}/recall`);
    expect(r.statusCode).toBe(409);
    expect(r.json().error).toContain('zalo');
    expect((await call('DELETE', `/api/v1/inbox/messages/${m}`)).statusCode).toBe(200);
    expect((await call('POST', `/api/v1/inbox/messages/${f}/recall`, undefined, {})).statusCode).toBe(401);
    expect((await call('POST', '/api/v1/inbox/messages/abc/recall')).statusCode).toBe(400);
  });
  it('câu AI đã học từ tin nhắn đổi theo khi sửa và mất khi thu hồi', async () => {
    const c = await conversation();
    await query(
      "insert into svc_inbox.messages(conversation_id,role,content,direction) values($1,'guest','Có chỗ cho mèo không?','in')",
      [c.id],
    );
    await query(
      "update svc_inbox.conversations set needs_staff_at=now(),needs_staff_reason='AI chưa trả lời được: mèo' where id=$1",
      [c.id],
    );
    const m = await send(c.id, 'Dạ không ạ');
    const kb = async () =>
      (await query<any>('select content from svc_ai.kb_chunks where source_message_id=$1', [m.id])).rows.map(
        (x: any) => x.content,
      );
    expect((await kb())[0]).toMatch(/mèo không\?\nDạ không ạ$/);
    await call('PATCH', `/api/v1/inbox/messages/${m.id}`, { text: 'Dạ có ạ' });
    expect((await kb())[0]).toMatch(/mèo không\?\nDạ có ạ$/);
    await call('POST', `/api/v1/inbox/messages/${m.id}/recall`);
    expect(await kb()).toEqual([]);
  });
});

describe('thả cảm xúc cho tin nhắn (như Messenger)', () => {
  it('thả, đổi, bỏ cảm xúc; mọi màn hình nhận cập nhật; cảm xúc lạ bị từ chối', async () => {
    const c = await conversation();
    const guest = (
      await query<any>(
        "insert into svc_inbox.messages(conversation_id,role,direction,content) values($1,'guest','in','Cho mình 2 phở') returning id",
        [c.id],
      )
    ).rows[0];
    const url = `/api/v1/inbox/messages/${guest.id}/reaction`;
    const events: any[] = [];
    const on = (e: any) => events.push(e);
    inboxEvents.on('event', on);
    const r = await call('PUT', url, { emoji: '❤️' });
    inboxEvents.off('event', on);
    expect(r.statusCode).toBe(200);
    expect(r.json().reaction).toBe('❤️');
    expect(events.map((e) => [e.name, e.data.reaction])).toEqual([['message.updated', '❤️']]);
    expect((await list(c.id)).find((x: any) => String(x.id) === String(guest.id)).reaction).toBe('❤️');
    expect((await call('PUT', url, { emoji: '👍' })).json().reaction).toBe('👍');
    expect((await call('PUT', url, { emoji: null })).json().reaction).toBeNull();
    expect((await call('PUT', url, { emoji: '💩' })).statusCode).toBe(400);
    expect((await call('PUT', url, { emoji: '❤️' }, {})).statusCode).toBe(401);
    expect((await call('PUT', '/api/v1/inbox/messages/999999999/reaction', { emoji: '❤️' })).statusCode).toBe(
      404,
    );
  });
  it('tin đã thu hồi thì không thả cảm xúc được', async () => {
    const c = await conversation(),
      m = await send(c.id, 'Dạ quán mở 7h ạ');
    await call('POST', `/api/v1/inbox/messages/${m.id}/recall`);
    expect((await call('PUT', `/api/v1/inbox/messages/${m.id}/reaction`, { emoji: '❤️' })).statusCode).toBe(
      409,
    );
  });
});

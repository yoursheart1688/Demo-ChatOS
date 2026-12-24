import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/server.js';
import { closeDb, initDb, query } from '../src/db.js';
import { metaSignature, MetaAdapter } from '../src/svc/channel/meta.js';
import { zaloSignature, verifyZaloSignature, ZaloAdapter } from '../src/svc/channel/zalo.js';
import { providerAgent } from '../src/svc/ai/agent.js';
import { broadcast } from '../src/shared/events.js';
import { deliverOutbound, processInbound } from '../src/svc/inbox/pipeline.js';

let app: FastifyInstance;
let property: any;
const staff = { 'x-staff-token': 'demo-staff' };
async function account(channel: string, id: string, secret: string, appId: string | null = null) {
  return (
    await query<any>(
      `insert into svc_channel.channel_accounts(property_id,channel,external_account_id,display_name,app_secret,verify_token,app_id) values($1,$2,$3,$4,$5,$6,$7) returning id`,
      [property.id, channel, id, id, secret, 'verify-' + id, appId],
    )
  ).rows[0].id;
}
async function simulate(channel: string, name: string, text: string, external?: string) {
  return app.inject({
    method: 'POST',
    url: '/api/v1/inbox/dev/simulate',
    headers: staff,
    payload: { channel, sender_name: name, text, external_user_id: external },
  });
}
beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  process.env.STAFF_TOKEN = 'demo-staff';
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.OPENAI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  await initDb({ memory: true });
  property = (await query<any>("select * from svc_shop.properties where slug='hostia-demo-homestay'"))
    .rows[0];
  app = await buildApp({ initialize: false, property });
});
afterAll(async () => {
  try {
    await app?.close();
  } finally {
    await closeDb();
  }
});

describe('production channel delivery safety', () => {
  it('does not report a Meta/Zalo message as sent when credentials are missing in production', async () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    const conversation = {
      external_user_id: 'guest-1',
      channel_account: { access_token: null },
    };
    try {
      const meta = await new MetaAdapter('messenger').send(conversation, 'hello');
      const zalo = await new ZaloAdapter().send(conversation, 'hello');
      expect(meta).toMatchObject({ status: 'failed' });
      expect(zalo).toMatchObject({ status: 'failed' });
      expect(meta.error).toMatch(/access token/i);
      expect(zalo.error).toMatch(/access token/i);
    } finally {
      if (previous === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previous;
    }
  });
});

describe('AI handoff delivery race', () => {
  it('cancels a queued AI reply when staff take over before the channel worker sends it', async () => {
    const conversation = (await query<any>(
      `insert into svc_inbox.conversations(property_id,channel,external_user_id,mode)
       values($1,'web',$2,'human') returning id`,
      [property.id, 'handoff-delivery-' + crypto.randomUUID()],
    )).rows[0];
    const message = (await query<any>(
      `insert into svc_inbox.messages(conversation_id,role,content,direction,delivery_status,assistant_action)
       values($1,'ai','Stale AI reply','out','queued','{"type":"NONE"}'::jsonb) returning id`,
      [conversation.id],
    )).rows[0];
    await deliverOutbound({ messageId: message.id, conversationId: conversation.id, propertyId: property.id });
    const saved = (await query<any>('select delivery_status,error from svc_inbox.messages where id=$1', [message.id])).rows[0];
    expect(saved.delivery_status).toBe('failed');
    expect(saved.error).toMatch(/staff took over/i);
  });
  it('cancels a queued AI reply when staff have already replied to its source guest message', async () => {
    const conversation = (await query<any>(
      `insert into svc_inbox.conversations(property_id,channel,external_user_id,mode)
       values($1,'web',$2,'ai') returning id`,
      [property.id, 'staff-before-ai-send-' + crypto.randomUUID()],
    )).rows[0];
    const guest = (await query<any>(
      `insert into svc_inbox.messages(conversation_id,role,content,direction)
       values($1,'guest','Question','in') returning id`, [conversation.id],
    )).rows[0];
    await query(
      `insert into svc_inbox.messages(conversation_id,role,content,direction)
       values($1,'staff','I will handle this','out')`, [conversation.id],
    );
    const message = (await query<any>(
      `insert into svc_inbox.messages(conversation_id,role,content,direction,delivery_status,reply_to_message_id)
       values($1,'ai','Stale AI reply','out','queued',$2) returning id`, [conversation.id, guest.id],
    )).rows[0];
    await deliverOutbound({ messageId: message.id, conversationId: conversation.id, propertyId: property.id });
    const saved = (await query<any>('select delivery_status,error from svc_inbox.messages where id=$1', [message.id])).rows[0];
    expect(saved.delivery_status).toBe('failed');
    expect(saved.error).toMatch(/staff took over/i);
  });
});

describe('webhook inbound idempotency without provider IDs', () => {
  it('keeps the same durable key across worker retries but does not collapse separate identical messages', async () => {
    const base = {
      propertyId: property.id,
      channel: 'messenger' as const,
      channelAccountId: null,
      externalUserId: 'same-text-' + crypto.randomUUID(),
      externalMessageId: null,
      text: 'Cho mình hỏi còn bàn không?',
      senderName: 'Guest',
      avatarUrl: null,
      attachments: [],
      // Deliberately no provider message ID and no timestamp.
    };
    const first = await processInbound(base, { deferAi: true, inboundMessageKey: 'persisted-key:first' });
    const retry = await processInbound(base, { deferAi: true, inboundMessageKey: 'persisted-key:first' });
    const secondUserAction = await processInbound(base, { deferAi: true, inboundMessageKey: 'persisted-key:second' });
    // processInbound has a union return type because non-deferred calls may return
    // processStoredInbound results, where `duplicate` is not part of every branch.
    // These calls use deferAi:true, so assert the runtime contract without directly
    // accessing a property that is absent from the wider TypeScript union.
    expect(first).toHaveProperty('duplicate', false);
    expect(retry).toHaveProperty('duplicate', true);
    expect(secondUserAction).toHaveProperty('duplicate', false);
    const count = await query<any>(
      `select count(*)::int as n from svc_inbox.messages where conversation_id=$1 and direction='in' and content=$2`,
      [first.conversation.id, base.text],
    );
    expect(count.rows[0].n).toBe(2);
  });
});

describe('Meta webhooks', () => {
  it('answers GET verification only for a configured token', async () => {
    await account('messenger', 'page-test', 'secret');
    const ok = await app.inject({
      url: '/api/v1/webhooks/meta?hub.mode=subscribe&hub.verify_token=verify-page-test&hub.challenge=hello',
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toBe('hello');
    const bad = await app.inject({
      url: '/api/v1/webhooks/meta?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=hello',
    });
    expect(bad.statusCode).toBe(403);
  });
  it('rejects bad HMAC and accepts Messenger/Instagram events idempotently', async () => {
    const page = await account('messenger', 'page-m', 'secret-m');
    const ig = await account('instagram', 'ig-a', 'secret-i');
    const messagePayload = (object: string, id: string, mid: string, text: string) => ({
      object,
      entry: [
        { id, messaging: [{ sender: { id: `user-${id}` }, timestamp: Date.now(), message: { mid, text } }] },
      ],
    });
    const send = async (payload: any, secret: string) => {
      const raw = JSON.stringify(payload);
      return app.inject({
        method: 'POST',
        url: '/api/v1/webhooks/meta',
        headers: {
          'content-type': 'application/json',
          'x-hub-signature-256': 'sha256=' + metaSignature(raw, secret),
        },
        payload: raw,
      });
    };
    const invalid = await app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/meta',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': 'sha256=' + '0'.repeat(64) },
      payload: JSON.stringify(messagePayload('page', 'page-m', 'bad', 'ignored')),
    });
    expect(invalid.statusCode).toBe(401);
    const mp = messagePayload('page', 'page-m', 'mid-page', 'Tôi muốn đặt phòng');
    const first = await send(mp, 'secret-m');
    expect(first.statusCode).toBe(200);
    const duplicate = await send(mp, 'secret-m');
    expect(duplicate.json().queued).toBe(1);
    const ip = messagePayload('instagram', 'ig-a', 'mid-ig', 'Phòng vườn còn không?');
    expect((await send(ip, 'secret-i')).statusCode).toBe(200);
    const queued = await query<any>(
      "select id,payload from svc_platform.jobs where job_type='channel.accept-inbound' and payload->'event'->>'externalMessageId' in ('mid-page','mid-ig') order by id",
    );
    expect(queued.rows).toHaveLength(2); // webhook duplicate chỉ tạo một job cho cùng provider message
    expect(queued.rows.every((job: any) => /^[a-z0-9:_-]{20,200}$/i.test(job.payload.inboundMessageKey))).toBe(true);
    for (const job of queued.rows) await processInbound(job.payload.event, { deferAi: true, inboundMessageKey: job.payload.inboundMessageKey }); // same key as the worker
    const count = await query<any>(
      "select count(*)::int n from svc_inbox.messages where external_message_id in ('mid-page','mid-ig')",
    );
    expect(count.rows[0].n).toBe(2);
    expect(page).toBeTruthy();
    expect(ig).toBeTruthy();
  });
});

describe('Zalo and inbox pipeline', () => {
  it('nút ⋯: lễ tân tự tạo, xem và xoá câu trả lời mẫu; AI không còn tạo nháp', async () => {
    const ext = 'quick-' + crypto.randomUUID();
    const id = (await simulate('web', 'Quick Demo', 'Xin chào', ext)).json().conversation_id;
    const out = (
      await query<any>(
        "select count(*)::int n from svc_inbox.messages where conversation_id=$1 and direction='out'",
        [id],
      )
    ).rows[0].n;
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/inbox/quick-replies',
          headers: staff,
          payload: { title: 'Wifi', text: '   ' },
        })
      ).statusCode,
    ).toBe(400);
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/inbox/quick-replies',
      headers: staff,
      payload: { title: 'Wifi', text: 'Dạ mật khẩu wifi dán ở quầy lễ tân ạ.' },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({ title: 'Wifi', text: 'Dạ mật khẩu wifi dán ở quầy lễ tân ạ.' });
    expect((await app.inject({ url: '/api/v1/inbox/quick-replies' })).statusCode).toBe(401);
    expect(
      (await app.inject({ url: '/api/v1/inbox/quick-replies', headers: staff }))
        .json()
        .some((q: any) => q.id === created.json().id),
    ).toBe(true);
    expect(
      (
        await app.inject({
          method: 'DELETE',
          url: `/api/v1/inbox/quick-replies/${created.json().id}`,
          headers: staff,
          payload: {},
        })
      ).json().deleted,
    ).toBe(true);
    expect(
      (await app.inject({ url: '/api/v1/inbox/quick-replies', headers: staff }))
        .json()
        .some((q: any) => q.id === created.json().id),
    ).toBe(false);
    expect(
      (
        await query<any>(
          "select count(*)::int n from svc_inbox.messages where conversation_id=$1 and direction='out'",
          [id],
        )
      ).rows[0].n,
    ).toBe(out);
    expect(
      (await query<any>("select count(*)::int n from svc_inbox.messages where delivery_status='draft'"))
        .rows[0].n,
    ).toBe(0);
  });
  it('lễ tân nhắn khi AI đang trả lời: gửi được, AI tạm dừng, lễ tân thôi nhắn thì AI tự trả lời lại', async () => {
    const ext = 'staff-ai-' + crypto.randomUUID();
    const id = (await simulate('web', 'Staff AI mode', 'Xin chào', ext)).json().conversation_id;
    await query("update svc_inbox.conversations set mode='human' where id=$1", [id]); // vd. AI đã chuyển lễ tân vì khách khiếu nại
    const sent = await app.inject({
      method: 'POST',
      url: `/api/v1/inbox/conversations/${id}/messages`,
      headers: staff,
      payload: { text: 'Chào anh, em là lễ tân ạ.' },
    });
    expect(sent.statusCode).toBe(201);
    expect(sent.json().delivery_status).toBe('sent');
    expect(
      (await query<any>('select mode from svc_inbox.conversations where id=$1', [id])).rows[0].mode,
    ).toBe('ai');
    expect((await simulate('web', 'Staff AI mode', 'Giá phòng bao nhiêu?', ext)).json().ai_reply).toBeNull(); // lễ tân vừa nhắn → AI im
    await query(
      "update svc_inbox.messages set created_at=now()-interval '11 minutes' where conversation_id=$1 and role='staff'",
      [id],
    );
    expect(
      (await simulate('web', 'Staff AI mode', 'Giá món bao nhiêu?', ext)).json().ai_reply.content,
    ).toMatch(/thực đơn/i);
  });
  it('câu "kiểm tra lại với chủ nhà" tạo câu hỏi mở; chủ nhà trả lời xong thì AI dùng lại đúng chủ đề', async () => {
    const ext = 'owner-q-' + crypto.randomUUID();
    const id = (await simulate('web', 'Owner question', 'Có wifi không ạ?', ext)).json().conversation_id;
    await simulate('web', 'Owner question', 'Wifi mạnh không em?', ext); // cùng chủ đề → không tạo câu trùng
    const open = (await app.inject({ url: '/api/v1/inbox/open-questions', headers: staff }))
      .json()
      .filter((x: any) => x.conversation_id === id);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ topic: 'amen:wifi', question: 'Có wifi không ạ?' });
    const saved = await app.inject({
      method: 'POST',
      url: `/api/v1/inbox/open-questions/${open[0].id}/answer`,
      headers: staff,
      payload: { answer: 'Dạ có wifi miễn phí tốc độ cao ở tất cả các phòng ạ.' },
    });
    expect(saved.json().status).toBe('answered');
    expect(
      (await query<any>("select embedding from svc_ai.kb_chunks where source='owner_answer:amen:wifi'"))
        .rows[0].embedding,
    ).toBeNull();
    const again = (
      await simulate('web', 'Another guest', 'Cho em hỏi có wifi không?', 'owner-q2-' + crypto.randomUUID())
    ).json();
    expect(again.ai_reply.content).toContain('wifi miễn phí tốc độ cao');
    const pool = (
      await simulate('web', 'Another guest', 'Có hồ bơi không?', 'owner-q3-' + crypto.randomUUID())
    ).json(); // chủ đề khác → không dùng câu wifi
    expect(pool.ai_reply.content).toMatch(/hỏi lại quán/); // chủ đề AI chưa biết → nói sẽ hỏi lại, không đoán
    const toGuest = await app.inject({
      method: 'POST',
      url: `/api/v1/inbox/open-questions/${open[0].id}/send`,
      headers: staff,
    });
    expect(toGuest.statusCode).toBe(201);
    expect(toGuest.json().content).toContain('wifi miễn phí');
  });
  it('agent LLM: handoff missing_info ghi câu hỏi mở và đưa câu chủ nhà vào prompt', async () => {
    const ext = 'llm-owner-' + crypto.randomUUID();
    const id = (await simulate('web', 'LLM owner', 'Does the property offer scuba?', ext)).json()
      .conversation_id;
    const oldKey = process.env.ANTHROPIC_API_KEY,
      oldFetch = globalThis.fetch;
    process.env.ANTHROPIC_API_KEY = 'test-key';
    let step = 0;
    let lastBody: any;
    globalThis.fetch = (async (_input: any, init: any) => {
      lastBody = JSON.parse(init.body);
      const content =
        step++ === 0
          ? [
              {
                type: 'tool_use',
                id: 'tool-1',
                name: 'handoff_to_human',
                input: { reason: 'missing_info', summary: 'Guest asks about scuba.' },
              },
            ]
          : [{ type: 'text', text: 'I will check with the owner.' }];
      return new Response(
        JSON.stringify({
          id: 'msg-' + step,
          type: 'message',
          role: 'assistant',
          model: 'test',
          content,
          stop_reason: step === 1 ? 'tool_use' : 'end_turn',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;
    try {
      await providerAgent('Does the property offer scuba?', { property, conversation_id: id });
      expect(
        (await query<any>('select mode from svc_inbox.conversations where id=$1', [id])).rows[0].mode,
      ).toBe('ai');
      expect(
        (
          await query<any>(
            "select question,topic from svc_ai.open_questions where conversation_id=$1 and status='open'",
            [id],
          )
        ).rows[0],
      ).toMatchObject({ question: 'Does the property offer scuba?', topic: 'khac' });
      const saved = await app.inject({
        method: 'POST',
        url: `/api/v1/inbox/open-questions/${(await query<any>("select id from svc_ai.open_questions where conversation_id=$1 and status='open'", [id])).rows[0].id}/answer`,
        headers: staff,
        payload: { answer: 'Chủ nhà xác nhận có tour lặn scuba.' },
      });
      expect(saved.statusCode).toBe(200);
      expect(
        (
          await query<any>(
            "select content from svc_ai.kb_chunks where property_id=$1 and source='owner_answer:khac'",
            [property.id],
          )
        ).rows[0].content,
      ).toContain('Chủ nhà xác nhận có tour lặn scuba.');
      await providerAgent('Does the property offer scuba?', { property, conversation_id: id });
      expect(lastBody.system).toContain('Chủ nhà xác nhận có tour lặn scuba.');
    } finally {
      globalThis.fetch = oldFetch;
      if (oldKey === undefined) delete process.env.ANTHROPIC_API_KEY;
      else process.env.ANTHROPIC_API_KEY = oldKey;
    }
  });
  it('parses Zalo webhook timestamps and verifies the documented raw-body signature formula', async () => {
    await account('zalo', 'oa-1', 'z-secret', '123');
    const secret = 'z-secret', timestamp = String(Date.now()),
      raw = JSON.stringify({
        oa_id: 'oa-1',
        app_id: '123',
        timestamp,
        event_name: 'user_send_text',
        sender: { id: 'zu-1', name: 'Zalo guest' },
        message: { msg_id: 'z-mid', text: 'Còn phòng không?' },
      });
    const accountRow: any = {
      id: 'z-id',
      property_id: property.id,
      channel: 'zalo',
      external_account_id: 'oa-1',
      display_name: 'Zalo',
      access_token: null,
      app_secret: secret,
      app_id: '123',
      verify_token: null,
      status: 'active',
    };
    const signature = zaloSignature('123', raw, timestamp, secret);
    const secondsTimestamp = String(Math.floor(Date.now() / 1000));
    const secondsEvent = new ZaloAdapter().parseWebhook({ body: {
      ...JSON.parse(raw), timestamp: secondsTimestamp,
    } }, accountRow)[0];
    const secondsEventCreatedAt = secondsEvent.createdAt;
    const secondsEventCreatedAtMs =
      secondsEventCreatedAt instanceof Date
        ? secondsEventCreatedAt.getTime()
        : Date.parse(secondsEventCreatedAt ?? '');
    expect(secondsEventCreatedAtMs).toBe(Number(secondsTimestamp) * 1000);
    expect(
      verifyZaloSignature(
        { 'x-zevent-signature': signature },
        { app_id: '123', timestamp },
        raw,
        accountRow,
      ),
    ).toBe(true);
    expect(
      verifyZaloSignature(
        { 'x-zevent-signature': 'bad' },
        { app_id: '123', timestamp },
        raw,
        accountRow,
      ),
    ).toBe(false);
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/zalo',
      headers: { 'content-type': 'application/json', 'x-zevent-signature': signature },
      payload: raw,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().queued).toBe(1);
    const queued = await query<any>(
      "select id,payload from svc_platform.jobs where job_type='channel.accept-inbound' and payload->'event'->>'externalMessageId'='z-mid' order by id desc limit 1",
    );
    expect(queued.rows[0]).toBeTruthy();
    await processInbound(queued.rows[0].payload.event, { deferAi: true }); // same continuation the worker executes
    expect(
      (await query<any>("select count(*)::int n from svc_inbox.messages where external_message_id='z-mid'"))
        .rows[0].n,
    ).toBe(1);
    const durableEvent = await query<any>(
      "select count(*)::int n from svc_platform.outbox_events where event_type='inbox.message.received' and payload->>'messageId' = (select id::text from svc_inbox.messages where external_message_id='z-mid' limit 1)",
    );
    expect(durableEvent.rows[0].n).toBe(1);
  });
  it('simulates Messenger, Instagram and Zalo inbound, lists unread chats, replies, and takes over/releases', async () => {
    for (const [channel, name] of [
      ['messenger', 'Mess Demo'],
      ['instagram', 'Insta Demo'],
      ['zalo', 'Zalo Demo'],
    ] as const) {
      const res = await simulate(channel, name, `Xin chào từ ${channel}`);
      expect(res.statusCode).toBe(200);
    }
    const list = await app.inject({ url: '/api/v1/inbox/conversations?channel=messenger', headers: staff });
    expect(list.statusCode).toBe(200);
    const row = list.json().find((x: any) => x.guest_display_name === 'Mess Demo');
    expect(row.unread_count).toBeGreaterThan(0);
    const sent = await app.inject({
      method: 'POST',
      url: `/api/v1/inbox/conversations/${row.id}/messages`,
      headers: staff,
      payload: { text: 'Lễ tân xin chào' },
    });
    expect(sent.statusCode).toBe(201);
    expect(sent.json().delivery_status).toBe('sent');
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/inbox/conversations/${row.id}/takeover`,
          headers: staff,
        })
      ).json().mode,
    ).toBe('human');
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/inbox/conversations/${row.id}/release`,
          headers: staff,
        })
      ).json().mode,
    ).toBe('ai');
  });
  it('handoff API: chuyển hội thoại AI ↔ nhân viên, AI im khi nhân viên giữ, trả lời lại khi chuyển về AI', async () => {
    const first = await simulate('web', 'Handoff Guest', 'Cho mình hỏi menu', 'handoff-user');
    const id = first.json().conversation_id;
    const url = `/api/v1/inbox/conversations/${id}/handoff`;
    expect((await app.inject({ url })).statusCode).toBe(401);
    expect(
      (await app.inject({ method: 'POST', url, headers: staff, payload: { to: 'boss' } })).statusCode,
    ).toBe(400);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/inbox/conversations/00000000-0000-4000-8000-000000000000/handoff',
          headers: staff,
          payload: { to: 'ai' },
        })
      ).statusCode,
    ).toBe(404);
    const toStaff = (
      await app.inject({
        method: 'POST',
        url,
        headers: staff,
        payload: { to: 'staff', reason: 'Khách muốn đổi đơn' },
      })
    ).json();
    expect(toStaff).toMatchObject({
      id,
      mode: 'human',
      handled_by: 'staff',
      needs_staff_reason: 'Khách muốn đổi đơn',
    });
    expect(toStaff.needs_staff_at).toBeTruthy();
    expect((await app.inject({ url, headers: staff })).json().handled_by).toBe('staff');
    expect(
      (await simulate('web', 'Handoff Guest', 'Còn bàn không?', 'handoff-user')).json().ai_reply,
    ).toBeNull();
    const aiRepliesBeforeResume = Number((await query<any>(
      `select count(*)::int as n from svc_inbox.messages where conversation_id=$1 and role='ai'`, [id],
    )).rows[0].n);
    const toAiResponses = await Promise.all([
      app.inject({ method: 'POST', url, headers: staff, payload: { to: 'ai' } }),
      app.inject({ method: 'POST', url, headers: staff, payload: { to: 'ai' } }),
    ]);
    const toAi = toAiResponses[0].json();
    expect(toAiResponses.every((response) => response.statusCode === 200)).toBe(true);
    expect(toAi).toMatchObject({
      mode: 'ai',
      handled_by: 'ai',
      needs_staff_at: null,
      needs_staff_reason: null,
    });
    let resumedAiReplies = 0;
    for (let attempt = 0; attempt < 40; attempt++) {
      resumedAiReplies = Number((await query<any>(
        `select count(*)::int as n from svc_inbox.messages where conversation_id=$1 and role='ai'`, [id],
      )).rows[0].n);
      if (resumedAiReplies >= 2) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(resumedAiReplies - aiRepliesBeforeResume).toBe(1); // Exactly one reply after concurrent resume requests.
    expect(
      (await simulate('web', 'Handoff Guest', 'Còn bàn không?', 'handoff-user')).json().ai_reply,
    ).toBeTruthy();
  });
  it('requires staff auth, emits SSE message.created, auto-replies only in AI mode, and disables simulator in production', async () => {
    expect((await app.inject({ url: '/api/v1/inbox/conversations' })).statusCode).toBe(401);
    const streamPromise = app.inject({ url: '/api/v1/inbox/stream?once=1', headers: staff });
    await new Promise((r) => setTimeout(r, 20));
    broadcast('conversation.updated', { marker: 'foreign-property-event' }, 'foreign-property-id');
    await new Promise((r) => setTimeout(r, 10));
    const sim = await simulate('web', 'SSE Guest', 'Hello', 'sse-user');
    expect(sim.statusCode).toBe(200);
    const stream = await streamPromise;
    expect(stream.body).toContain('event: message.created');
    expect(stream.body).not.toContain('foreign-property-event');
    expect(sim.json().ai_reply).toBeTruthy();
    const row = (
      await app.inject({ url: '/api/v1/inbox/conversations?channel=web&status=ai', headers: staff })
    )
      .json()
      .find((x: any) => x.external_user_id === 'sse-user');
    await app.inject({
      method: 'POST',
      url: `/api/v1/inbox/conversations/${row.id}/takeover`,
      headers: staff,
    });
    const human = await simulate('web', 'SSE Guest', 'Another question', 'sse-user');
    expect(human.json().ai_reply).toBeNull();
    const old = {
      e: process.env.NODE_ENV,
      d: process.env.DATABASE_URL,
      t: process.env.STAFF_TOKEN,
    };
    let production: any;
    try {
      process.env.NODE_ENV = 'production';
      // buildApp kiểm tra cấu hình production trước khi tạo instance, nhưng test vẫn dùng DB memory đã khởi tạo.
      process.env.DATABASE_URL = 'postgres://localhost/test';
      process.env.STAFF_TOKEN = 'ma-rieng';
      production = await buildApp({ initialize: false, property });
      const denied = await production.inject({
        method: 'POST',
        url: '/api/v1/inbox/dev/simulate',
        headers: staff,
        payload: { channel: 'web', text: 'no' },
      });
      expect(denied.statusCode).toBe(404);
    } finally {
      await production?.close();
      if (old.e === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = old.e;
      if (old.d === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = old.d;
      if (old.t === undefined) delete process.env.STAFF_TOKEN;
      else process.env.STAFF_TOKEN = old.t;
    }
  });
  // chạy cuối file: xoá toàn bộ hộp thư
  it('dev reset (F5) clears every chat and its orders, then restores the 5 sample chats', async () => {
    const sim = (await simulate('web', 'Reset Guest', 'Cho mình 1 phở', 'reset-user')).json();
    await query(
      "insert into svc_order.orders(property_id,conversation_id,code,fulfillment,items,subtotal,total) values($1,$2,'DON-RESET1','takeaway','[]',0,0)",
      [property.id, sim.conversation_id],
    );
    expect((await app.inject({ method: 'POST', url: '/api/v1/inbox/dev/reset' })).statusCode).toBe(401);
    expect(
      (await app.inject({ method: 'POST', url: '/api/v1/inbox/dev/reset', headers: staff, payload: {} }))
        .statusCode,
    ).toBe(200);
    const rows = (
      await query<any>(
        'select external_user_id from svc_inbox.conversations where property_id=$1 order by external_user_id',
        [property.id],
      )
    ).rows.map((r: any) => r.external_user_id);
    expect(rows).toEqual([
      'demo-fnb-delivery',
      'demo-fnb-foreign',
      'demo-fnb-hours',
      'demo-fnb-table',
      'demo-fnb-takeaway',
    ]);
    expect((await query<any>("select 1 from svc_order.orders where code='DON-RESET1'")).rows).toHaveLength(0);
  });
});

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/server.js';
import { closeDb, initDb, query } from '../src/db.js';
import { inboxEvents } from '../src/shared/events.js';
import fs from 'node:fs/promises';
import { findMedia } from '../src/svc/inbox/media.js';
import { createHash } from 'node:crypto';

let app: FastifyInstance;
let property: any;
const auth = { 'x-hostia-key': '' };
async function post(url: string, payload: any) {
  return app.inject({ method: 'POST', url, headers: { ...auth }, payload });
}
beforeAll(async () => {
  await initDb({ memory: true });
  property = (
    await query<any>(
      "select id,name,slug,address,timezone,currency,check_in_time,check_out_time,hold_minutes,max_discount_pct,public_api_key from svc_shop.properties where slug='hostia-demo-homestay'",
    )
  ).rows[0];
  auth['x-hostia-key'] = property.public_api_key;
  app = await buildApp({ initialize: false, property });
});
afterAll(async () => {
  await app.close();
  await closeDb();
});

describe('ChatOS inbox routes', () => {
  it('lets guests and staff send continuously in order', async () => {
    const guest = 'continuous-' + crypto.randomUUID();
    const guestMessages = ['Xin chào', 'Tin gửi nhanh', 'Tin thứ ba'];
    const guestResults = [];
    for (const message of guestMessages) {
      const result = await post('/api/v1/chat/message', { external_user_id: guest, message });
      expect(result.statusCode).toBe(200);
      guestResults.push(result.json());
    }
    expect(new Set(guestResults.map((result) => result.conversation_id)).size).toBe(1);
    expect(
      (
        await query<any>(
          "select content from svc_inbox.messages where conversation_id=$1 and role='guest' order by id",
          [guestResults[0].conversation_id],
        )
      ).rows.map((row) => row.content),
    ).toEqual(guestMessages);
    const id = (
      await query<any>(
        "insert into svc_inbox.conversations(property_id,channel,external_user_id) values($1,'web',$2) returning id",
        [property.id, 'staff-continuous-' + crypto.randomUUID()],
      )
    ).rows[0].id;
    const staff = { 'x-staff-token': 'demo-staff' };
    const staffMessages = ['Chào anh/chị', 'Tin gửi nhanh', 'Tin thứ ba'];
    for (const text of staffMessages) {
      const result = await app.inject({
        method: 'POST',
        url: `/api/v1/inbox/conversations/${id}/messages`,
        headers: staff,
        payload: { text },
      });
      expect(result.statusCode).toBe(201);
    }
    expect(
      (
        await query<any>(
          "select content from svc_inbox.messages where conversation_id=$1 and role='staff' order by id",
          [id],
        )
      ).rows.map((row) => row.content),
    ).toEqual(staffMessages);
  });
  it('authenticates and delivers staff attachments intact with private media headers', async () => {
    const id = (
      await query<any>(
        "insert into svc_inbox.conversations(property_id,channel,external_user_id) values($1,'web',$2) returning id",
        [property.id, 'staff-media-' + crypto.randomUUID()],
      )
    ).rows[0].id;
    const raw = Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      Buffer.from('original-image-bytes'),
    ]);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/inbox/conversations/${id}/attachments?filename=test.png&caption=hello`,
          headers: { 'content-type': 'image/png' },
          payload: raw,
        })
      ).statusCode,
    ).toBe(401);
    const uploaded = await app.inject({
      method: 'POST',
      url: `/api/v1/inbox/conversations/${id}/attachments?filename=test.png&caption=hello`,
      headers: { 'x-staff-token': 'demo-staff', 'content-type': 'image/png' },
      payload: raw,
    });
    expect(uploaded.statusCode, uploaded.body).toBe(201);
    const msg = uploaded.json();
    expect(msg).toMatchObject({
      role: 'staff',
      content: 'hello',
      attachments: [{ type: 'image', name: 'test.png', mime: 'image/png', size: raw.length }],
    });
    const mediaUrl = msg.attachments[0].url,
      mediaResp = await app.inject({ method: 'GET', url: mediaUrl });
    expect(mediaResp.statusCode).toBe(200);
    expect(Buffer.from(mediaResp.rawPayload)).toEqual(raw);
    expect(mediaResp.headers['x-content-type-options']).toBe('nosniff');
    expect(mediaResp.headers['content-disposition']).toContain('inline');
    const row = await findMedia(mediaUrl.split('/').at(-1));
    expect(row).toBeTruthy();
    expect(
      createHash('sha256')
        .update(await fs.readFile(row.storage_path))
        .digest('hex'),
    ).toBe(createHash('sha256').update(raw).digest('hex'));
    for (const mime of [
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/gif',
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ]) {
      const response = await app.inject({
        method: 'POST',
        url: `/api/v1/inbox/conversations/${id}/attachments?filename=upload.dat`,
        headers: { 'x-staff-token': 'demo-staff', 'content-type': mime },
        payload: raw,
      });
      expect(response.statusCode, `${mime}: ${response.body}`).toBe(201);
    }
    // tin nhắn thoại: lễ tân ghi âm trên trình duyệt (webm/ogg/mp4) → lưu thành tệp audio, khách mở nghe được
    const voice = Buffer.from('fake-opus-voice-bytes');
    for (const mime of ['audio/webm', 'audio/ogg', 'audio/mp4']) {
      const r = await app.inject({
        method: 'POST',
        url: `/api/v1/inbox/conversations/${id}/attachments?filename=tin-nhan-thoai-3s.webm`,
        headers: { 'x-staff-token': 'demo-staff', 'content-type': mime },
        payload: voice,
      });
      expect(r.statusCode, `${mime}: ${r.body}`).toBe(201);
      expect(r.json().attachments[0]).toMatchObject({ type: 'audio', mime });
      const played = await app.inject({ method: 'GET', url: r.json().attachments[0].url });
      expect(played.statusCode).toBe(200);
      expect(played.headers['content-type']).toContain(mime);
      expect(played.headers['content-disposition']).toContain('inline');
      expect(Buffer.from(played.rawPayload)).toEqual(voice);
    }
    const bad = await app.inject({
      method: 'POST',
      url: `/api/v1/inbox/conversations/${id}/attachments?filename=bad.txt`,
      headers: { 'x-staff-token': 'demo-staff', 'content-type': 'text/plain' },
      payload: 'bad',
    });
    expect(bad.statusCode).toBe(415);
    const large = await app.inject({
      method: 'POST',
      url: `/api/v1/inbox/conversations/${id}/attachments?filename=large.pdf`,
      headers: { 'x-staff-token': 'demo-staff', 'content-type': 'application/pdf' },
      payload: Buffer.alloc(20 * 1024 * 1024 + 1),
    });
    expect(large.statusCode).toBe(413);
    for (const f of (
      await query<any>('select token,storage_path from svc_inbox.media_files where conversation_id=$1', [id])
    ).rows) {
      await fs.rm(f.storage_path, { force: true });
      await query('delete from svc_inbox.media_files where token=$1', [f.token]);
    }
  });
  it('lưu hồ sơ khách (có địa chỉ), phát sự kiện và giữ giá trị nhân viên đã nhập', async () => {
    const id = (
        await query<any>(
          "insert into svc_inbox.conversations(property_id,channel,external_user_id) values($1,'zalo',$2) returning id",
          [property.id, 'profile-' + crypto.randomUUID()],
        )
      ).rows[0].id,
      H = { 'x-staff-token': 'demo-staff' };
    const ev = new Promise<any>((r) => {
      const f = (e: any) => {
        if (e.name === 'profile.updated' && e.data.conversation_id === id) {
          inboxEvents.off('event', f);
          r(e.data);
        }
      };
      inboxEvents.on('event', f);
    });
    const put = await app.inject({
      method: 'PUT',
      url: '/api/v1/inbox/conversations/' + id + '/profile',
      headers: H,
      payload: { full_name: 'Lan', phone: '0912345678', country: 'VN', address: '12 Trần Phú, Đà Lạt' },
    });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toMatchObject({
      full_name: 'Lan',
      phone: '+84912345678',
      address: '12 Trần Phú, Đà Lạt',
    });
    expect((await ev).address).toBe('12 Trần Phú, Đà Lạt');
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: '/api/v1/inbox/conversations/' + id + '/profile',
          headers: H,
          payload: { country: 'Vietnam' },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (await app.inject({ method: 'GET', url: '/api/v1/inbox/conversations/' + id + '/profile' })).statusCode,
    ).toBe(401);
    expect(
      (
        await app.inject({ method: 'GET', url: '/api/v1/inbox/conversations/' + id + '/profile', headers: H })
      ).json().full_name,
    ).toBe('Lan');
  });
  it('Đã nhận tiền → nhắn khách đã nhận tiền, đang lên món — đúng 1 lần; QR tạo sẵn trước khi gửi', async () => {
    const H = { 'x-staff-token': 'demo-staff' };
    const id = (
      await query<any>(
        "insert into svc_inbox.conversations(property_id,channel,external_user_id) values($1,'web',$2) returning id",
        [property.id, 'paid-' + crypto.randomUUID()],
      )
    ).rows[0].id;
    const menu = (await app.inject({ url: '/api/v1/inbox/menu', headers: H })).json();
    const o = (
      await app.inject({
        method: 'POST',
        url: `/api/v1/inbox/conversations/${id}/orders`,
        headers: H,
        payload: {
          fulfillment: 'takeaway',
          items: [{ menu_item_id: menu[0].id, qty: 2 }],
          guest_name: 'Lan',
          guest_phone: '0901234567',
        },
      })
    ).json();
    const qr = await app.inject({ url: `/api/v1/inbox/orders/${o.id}/qr`, headers: H });
    expect(qr.statusCode).toBe(200);
    expect(qr.json().qr_data_url).toMatch(/^data:image\//);
    const sent = async () =>
      (
        await query<any>(
          "select content from svc_inbox.messages where conversation_id=$1 and role='staff' and content like '%đã nhận được khoản thanh toán%'",
          [id],
        )
      ).rows;
    expect(await sent()).toHaveLength(0);
    const paidResults = await Promise.all([
      app.inject({ method: 'POST', url: `/api/v1/inbox/orders/${o.id}/paid`, headers: H, payload: {} }),
      app.inject({ method: 'POST', url: `/api/v1/inbox/orders/${o.id}/paid`, headers: H, payload: {} }),
    ]);
    expect(paidResults.every((result) => result.statusCode === 200)).toBe(true);
    expect(paidResults.every((result) => result.json().payment_status === 'paid')).toBe(true);
    const m = await sent();
    expect(m).toHaveLength(1);
    expect(m[0].content).toBe(
      'Dạ em đã nhận được khoản thanh toán của mình rồi nha.\nHiện chúng em đã lên món cho mình nha, anh/chị vui lòng đợi để gửi món đến mình ạ.',
    );
    await app.inject({ method: 'POST', url: `/api/v1/inbox/orders/${o.id}/paid`, headers: H, payload: {} }); // bấm lại: không nhắn trùng
    expect(await sent()).toHaveLength(1);
  });
  it('reuses the same persisted outbound message for repeated Idempotency-Key requests', async () => {
    const conversationId = (await query<any>(
      "insert into svc_inbox.conversations(property_id,channel,external_user_id) values($1,'web',$2) returning id",
      [property.id, 'outbound-idempotency-' + crypto.randomUUID()],
    )).rows[0].id;
    const key = 'outbound-retry:' + crypto.randomUUID();
    const headers = { 'x-staff-token': 'demo-staff', 'idempotency-key': key };
    const first = await app.inject({
      method: 'POST', url: `/api/v1/inbox/conversations/${conversationId}/messages`, headers,
      payload: { text: 'Tin chỉ được ghi một lần' },
    });
    expect(first.statusCode, first.body).toBe(201);
    const second = await app.inject({
      method: 'POST', url: `/api/v1/inbox/conversations/${conversationId}/messages`, headers,
      payload: { text: 'Tin chỉ được ghi một lần' },
    });
    expect(second.statusCode, second.body).toBe(201);
    expect(second.json().id).toBe(first.json().id);
    const keyInDb = `staff-message:${property.id}:${key}`;
    const rowCount = (await query<any>(
      'select count(*)::int as n from svc_inbox.messages where conversation_id=$1 and outbound_idempotency_key=$2',
      [conversationId, keyInDb],
    )).rows[0].n;
    expect(rowCount).toBe(1);
    const jobCount = (await query<any>(
      "select count(*)::int as n from svc_platform.jobs where job_type='inbox.deliver-outbound' and idempotency_key=$1",
      [`outbound:${conversationId}:${keyInDb}`],
    )).rows[0].n;
    expect(jobCount).toBe(1);
  });

  it('reconciles uncertain outbound messages without sending them again', async () => {
    const H = { 'x-staff-token': 'demo-staff' };
    const conversationId = (await query<any>(
      "insert into svc_inbox.conversations(property_id,channel,external_user_id) values($1,'web',$2) returning id",
      [property.id, 'reconcile-' + crypto.randomUUID()],
    )).rows[0].id;
    const sentMessageId = (await query<any>(
      "insert into svc_inbox.messages(conversation_id,role,content,direction,delivery_status) values($1,'staff','uncertain sent','out','unknown') returning id",
      [conversationId],
    )).rows[0].id;
    const sent = await app.inject({
      method: 'POST', url: `/api/v1/inbox/messages/${sentMessageId}/reconcile`, headers: H,
      payload: { resolution: 'sent', provider_message_id: 'provider-message-123' },
    });
    expect(sent.statusCode, sent.body).toBe(200);
    expect(sent.json().message).toMatchObject({ delivery_status: 'sent', external_message_id: 'provider-message-123' });
    const duplicateResolution = await app.inject({
      method: 'POST', url: `/api/v1/inbox/messages/${sentMessageId}/reconcile`, headers: H,
      payload: { resolution: 'not_sent' },
    });
    expect(duplicateResolution.statusCode).toBe(409);

    const notSentMessageId = (await query<any>(
      "insert into svc_inbox.messages(conversation_id,role,content,direction,delivery_status) values($1,'staff','uncertain not sent','out','unknown') returning id",
      [conversationId],
    )).rows[0].id;
    const notSent = await app.inject({
      method: 'POST', url: `/api/v1/inbox/messages/${notSentMessageId}/reconcile`, headers: H,
      payload: { resolution: 'not_sent' },
    });
    expect(notSent.statusCode, notSent.body).toBe(200);
    expect(notSent.json().message.delivery_status).toBe('failed');
    const stored = (await query<any>(
      'select delivery_status,error from svc_inbox.messages where id=$1', [notSentMessageId],
    )).rows[0];
    expect(stored.delivery_status).toBe('failed');
    expect(stored.error).toMatch(/Operator confirmed provider did not accept/);
  });

  it('bill QR: tên khách lấy từ Thông tin khách, kiểm tra số liệu, gửi ảnh kèm caption và đánh dấu đã gửi QR', async () => {
    const H = { 'x-staff-token': 'demo-staff' };
    const id = (
      await query<any>(
        "insert into svc_inbox.conversations(property_id,channel,external_user_id) values($1,'web',$2) returning id",
        [property.id, 'bill-' + crypto.randomUUID()],
      )
    ).rows[0].id;
    const menu = (await app.inject({ url: '/api/v1/inbox/menu', headers: H })).json();
    const o = (
      await app.inject({
        method: 'POST',
        url: `/api/v1/inbox/conversations/${id}/orders`,
        headers: H,
        payload: {
          fulfillment: 'delivery',
          items: [{ menu_item_id: menu[0].id, qty: 2 }],
          guest_name: 'Minh Anh',
          guest_phone: '0901234567',
          address: '142 Lê Lợi, Quận 1',
        },
      })
    ).json();
    await app.inject({
      method: 'PUT',
      url: `/api/v1/inbox/conversations/${id}/profile`,
      headers: H,
      payload: { full_name: 'Nguyễn Minh Anh', address: '9 Hai Bà Trưng, Quận 3' },
    }); // AI/nhân viên sửa tên sau khi lên đơn
    const q = (await app.inject({ url: `/api/v1/inbox/orders/${o.id}/qr`, headers: H })).json();
    expect(q.bank).toMatchObject({ account: '525662611', holder: 'LÊ THÁI ĐĂNG' });
    expect(q.bill).toMatchObject({
      customer: 'Nguyễn Minh Anh',
      fulfillment: 'delivery',
      subtotal: o.subtotal,
      total: o.subtotal,
    });
    expect(q.amount).toBe(o.subtotal); // QR chỉ thu tiền món, ship riêng
    expect(JSON.stringify(q.checks)).not.toMatch(/ship|Giao tới/);
    expect(q.bill.address).toBeUndefined(); // bill QR không in địa chỉ
    expect(q.description).toBe('NGUYEN MINH ANH ' + o.code.replace(/-/g, ''));
    expect(q.ready).toBe(true);
    expect(q.checks.every((c: any) => c.ok)).toBe(true);
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    );
    const r = await app.inject({
      method: 'POST',
      url: `/api/v1/inbox/orders/${o.id}/send-bill`,
      headers: { ...H, 'content-type': 'image/png' },
      payload: png,
    });
    expect(r.statusCode).toBe(200);
    expect(r.json().order.payment_status).toBe('qr_sent');
    expect(r.json().message.content).toBe(
      'Dạ em gửi anh/chị mã QR kèm theo bill ở bên dưới, anh/chị xem xét rồi thanh toán giúp em ạ.',
    );
    expect(r.json().message.attachments[0]).toMatchObject({ type: 'image', mime: 'image/png' });
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/inbox/orders/${o.id}/send-bill`,
          headers: { ...H, 'content-type': 'image/gif' },
          payload: png,
        })
      ).statusCode,
    ).toBe(415);
  });
});

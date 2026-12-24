import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/server.js';
import { closeDb, initDb, query } from '../src/db.js';

let app: FastifyInstance;
let property: any;
const keys = ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY'];
let saved: (string | undefined)[] = [];
beforeAll(async () => {
  saved = keys.map((k) => process.env[k]);
  keys.forEach((k) => delete process.env[k]);
  await initDb({ memory: true });
  property = (await query<any>("select * from svc_shop.properties where slug='hostia-demo-homestay'"))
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
  const uid = 'sim-rec-' + crypto.randomUUID();
  return async (text: string) => {
    const r = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/inbox/dev/simulate',
        headers: { 'x-staff-token': 'demo-staff' },
        payload: { channel: 'messenger', sender_name: 'Khách', text, external_user_id: uid },
      })
    ).json();
    return String(r.ai_reply?.content || '');
  };
};

describe('AI dự phòng (không có khoá AI) cho quán F&B', () => {
  it('đưa thực đơn có giá thật, không giảm giá, chuyển người khi khách yêu cầu', async () => {
    const say = chat();
    const menu = await say('Quán có món gì vậy em?');
    expect(menu).toMatch(/Phở bò tái: 65.000đ/);
    expect(await say('Giảm giá cho mình được không?')).toMatch(/giá niêm yết|giảm giá/);
    expect(await say('Cho mình gặp nhân viên')).toMatch(/nhân viên/);
  });
  it('trả lời giờ mở cửa, địa chỉ; hỏi ngày/giờ/số người khi khách muốn đặt bàn; không bịa', async () => {
    const say = chat();
    expect(await say('Quán mở cửa mấy giờ?')).toMatch(/07:00.*22:00/);
    expect(await say('Địa chỉ quán ở đâu vậy?')).toContain('Nguyễn Trãi');
    expect(await say('Mình muốn đặt bàn')).toMatch(/ngày, giờ.*số người/);
  });
  it('không hiểu / không trả lời được → báo nhân viên (cờ Cần nhân viên); nhân viên nhắn thì cờ tắt', async () => {
    const uid = 'sim-flag-' + crypto.randomUUID(),
      H = { 'x-staff-token': 'demo-staff' };
    const say = async (text: string) =>
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/inbox/dev/simulate',
          headers: H,
          payload: { channel: 'messenger', sender_name: 'Khách', text, external_user_id: uid },
        })
      ).json();
    const hi = await say('Chào em');
    expect(hi.ai_reply.content).toMatch(/chào/i);
    const flag = async (id: string) =>
      (
        await query<any>(
          'select needs_staff_at,needs_staff_reason from svc_inbox.conversations where id=$1',
          [id],
        )
      ).rows[0];
    expect((await flag(hi.conversation_id)).needs_staff_at).toBeNull(); // lời chào: không làm phiền nhân viên
    const odd = await say('Hôm qua mình để quên cái áo khoác ở quán');
    expect(odd.ai_reply.content).toMatch(/nhờ nhân viên quán/); // luôn trả lời khách, không đoán, và gắn cờ
    const f = await flag(odd.conversation_id);
    expect(f.needs_staff_at).not.toBeNull();
    expect(f.needs_staff_reason).toContain('áo khoác');
    const list = (await app.inject({ url: '/api/v1/inbox/conversations', headers: H }))
      .json()
      .find((c: any) => c.id === odd.conversation_id);
    expect(list.needs_staff_reason).toContain('áo khoác');
    await app.inject({
      method: 'POST',
      url: '/api/v1/inbox/conversations/' + odd.conversation_id + '/messages',
      headers: H,
      payload: { text: 'Dạ quán giữ áo giúp anh/chị rồi ạ.' },
    });
    expect((await flag(odd.conversation_id)).needs_staff_at).toBeNull();
  });
  it('AI hứa báo nhân viên, khách dị ứng / khiếu nại → phải có cờ; chuyện thường thì không', async () => {
    const { staffFlagFor } = await import('../src/svc/inbox/pipeline.js');
    expect(
      staffFlagFor(
        'Quán có chỗ đậu ô tô không?',
        'Dạ câu này để em hỏi lại quán cho chắc rồi báo anh/chị ngay nha 😊',
      ),
    ).toBe('unknown');
    expect(staffFlagFor('Is there parking?', 'Let me check with the shop and get back to you soon!')).toBe(
      'unknown',
    );
    expect(staffFlagFor('Mình dị ứng đậu phộng', 'Dạ vâng ạ')).toBe('care');
    expect(staffFlagFor('Đồ ăn hôm qua nguội ngắt, tệ quá', 'Dạ em xin lỗi ạ')).toBe('care');
    expect(staffFlagFor('Cho anh gặp quản lý', 'Dạ em nhờ nhân viên liên hệ anh ngay ạ')).toBe('care');
    for (const [g, r] of [
      ['Phở bò bao nhiêu?', 'Dạ phở bò tái 65.000đ ạ 🍜'],
      ['Em là người hay robot?', 'Dạ em là trợ lý AI của quán ạ 😄'],
      ['Quán mở mấy giờ?', 'Dạ quán mở 07:00–22:00 mỗi ngày ạ 😊'],
      ['Ngon quá em ơi', 'Dạ em cảm ơn anh/chị ạ 🥰'],
    ])
      expect(staffFlagFor(g, r)).toBeNull();
  });
  it('AI tự học chữ viết tắt mới (lưu DB, lần sau hiểu ngay) và tự tra đơn / bàn của khách', async () => {
    const { executeTool } = await import('../src/svc/ai/agent.js');
    const { expandShort } = await import('../src/svc/ai/extract.js');
    const H = { 'x-staff-token': 'demo-staff' },
      uid = 'sim-learn-' + crypto.randomUUID();
    const id = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/inbox/dev/simulate',
        headers: H,
        payload: {
          channel: 'zalo',
          sender_name: 'Khách',
          text: 'cho e 2 phần pho bo nhoa',
          external_user_id: uid,
        },
      })
    ).json().conversation_id;
    const property = (
      await query<any>(
        'select p.* from svc_shop.properties p join svc_inbox.conversations c on c.property_id=p.id where c.id=$1',
        [id],
      )
    ).rows[0];
    const ctx = { property, conversation_id: id };
    expect(await executeTool('learn_shorthand', { term: 'nhoa', meaning: 'nha' }, ctx)).toMatchObject({
      saved: true,
    });
    expect(expandShort('ok nhoa')).toBe('ok nha');
    expect(
      (await query<any>('select meaning from svc_ai.ai_shorthand where term=$1', ['nhoa'])).rows[0].meaning,
    ).toBe('nha');
    expect(await executeTool('learn_shorthand', { term: 'xyz', meaning: 'gì đó' }, ctx)).toMatchObject({
      error: expect.any(String),
    }); // không có trong tin khách → không lưu bừa
    expect(await executeTool('learn_shorthand', { term: 'pho bo', meaning: 'phở bò' }, ctx)).toMatchObject({
      error: expect.any(String),
    }); // chỉ 1 chữ
    expect(await executeTool('my_orders', {}, ctx)).toMatchObject({ orders: [], bookings: [] });
    const menu = (await app.inject({ url: '/api/v1/inbox/menu', headers: H })).json();
    await app.inject({
      method: 'POST',
      url: '/api/v1/inbox/conversations/' + id + '/orders',
      headers: H,
      payload: {
        fulfillment: 'takeaway',
        items: [{ menu_item_id: menu[0].id, qty: 2 }],
        guest_name: 'An',
        guest_phone: '0911222333',
      },
    });
    const mine: any = await executeTool('my_orders', {}, ctx);
    expect(mine.orders[0]).toMatchObject({
      status: expect.stringContaining('bếp CHƯA làm'),
      payment: expect.stringContaining('chưa thanh toán'),
      fulfillment: 'takeaway',
      items: '2 ' + menu[0].name,
    });
    expect(mine.orders[0].code).toMatch(/^DON-/);
    const { fixStatusClaims } = await import('../src/svc/ai/agent.js');
    const fixed = await fixStatusClaims('đơn của mình tới đâu rồi', 'Dạ đơn của anh bếp đang chuẩn bị ạ', id);
    expect(fixed).toContain('bếp sẽ làm ngay');
    expect(fixed).toContain('chưa thanh toán');
    expect(
      await fixStatusClaims('đơn của mình tới đâu rồi', 'Dạ quán đã nhận đơn, chưa thanh toán ạ', id),
    ).toBe('Dạ quán đã nhận đơn, chưa thanh toán ạ');
    expect(await fixStatusClaims('cho thêm 1 phở', 'Dạ bếp đang chuẩn bị', id)).toBe('Dạ bếp đang chuẩn bị');
  });
  it('nhân viên can thiệp → AI tạm dừng; bấm "AI trả lời tiếp" → AI trả lời ngay tin khách đang chờ và các tin sau', async () => {
    const uid = 'sim-resume-' + crypto.randomUUID(),
      H = { 'x-staff-token': 'demo-staff' };
    const say = async (text: string) =>
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/inbox/dev/simulate',
          headers: H,
          payload: { channel: 'zalo', sender_name: 'Khách', text, external_user_id: uid },
        })
      ).json();
    const id = (await say('Chào em')).conversation_id;
    await app.inject({
      method: 'POST',
      url: '/api/v1/inbox/conversations/' + id + '/messages',
      headers: H,
      payload: { text: 'Dạ chị chờ em chút nha' },
    });
    expect((await say('Quán mở cửa mấy giờ?')).ai_reply).toBeNull(); // nhân viên vừa nhắn → AI im
    const row = (await app.inject({ url: '/api/v1/inbox/conversations', headers: H }))
      .json()
      .find((c: any) => c.id === id);
    expect(row.last_staff_at).toBeTruthy();
    expect(row.ai_resumed_at).toBeNull();
    const r = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/inbox/conversations/' + id + '/handoff',
        headers: H,
        payload: { to: 'ai' },
      })
    ).json();
    expect(r).toMatchObject({ mode: 'ai', handled_by: 'ai' });
    expect(r.ai_resumed_at).toBeTruthy();
    const ai = async () =>
      (
        await query<any>(
          "select content from svc_inbox.messages where conversation_id=$1 and role='ai' order by id",
          [id],
        )
      ).rows.map((m: any) => m.content);
    for (let i = 0; i < 50 && (await ai()).length < 2; i++) await new Promise((ok) => setTimeout(ok, 100));
    expect((await ai()).at(-1)).toMatch(/07:00.*22:00/); // trả lời ngay câu khách đang chờ
    expect((await say('Quán ở đâu vậy?')).ai_reply.content).toContain('Nguyễn Trãi'); // tin sau: AI trả lời bình thường
  });
  it('AI chưa biết → nói sẽ hỏi lại quán + cờ; nhân viên tự gõ trả lời → AI học, lần sau khách khác hỏi thì AI trả lời đúng như nhân viên', async () => {
    const H = { 'x-staff-token': 'demo-staff' };
    const ask = async (text: string, uid: string) =>
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/inbox/dev/simulate',
          headers: H,
          payload: { channel: 'zalo', sender_name: 'Khách', text, external_user_id: uid },
        })
      ).json();
    const first = await ask('Quán có chỗ đậu xe ô tô không?', 'sim-learn-a-' + crypto.randomUUID());
    expect(first.ai_reply.content).toMatch(/hỏi lại quán/);
    const list = (await app.inject({ url: '/api/v1/inbox/conversations', headers: H }))
      .json()
      .find((c: any) => c.id === first.conversation_id);
    expect(list.needs_staff_reason).toMatch(/^AI chưa trả lời được/);
    await app.inject({
      method: 'POST',
      url: '/api/v1/inbox/conversations/' + first.conversation_id + '/messages',
      headers: H,
      payload: { text: 'Dạ quán có bãi đậu ô tô miễn phí ngay trước cửa ạ.' },
    });
    expect(
      (await query<any>("select content from svc_ai.kb_chunks where content like '%bãi đậu ô tô miễn phí%'"))
        .rows,
    ).toHaveLength(1);
    const again = await ask('Cho hỏi quán có chỗ đậu xe ô tô không ạ?', 'sim-learn-b-' + crypto.randomUUID());
    expect(again.ai_reply.content).toContain('bãi đậu ô tô miễn phí');
    // tin tự động / chat không bị cờ "AI chưa…" thì không học
    const plain = await ask('Chào em', 'sim-learn-c-' + crypto.randomUUID());
    await app.inject({
      method: 'POST',
      url: '/api/v1/inbox/conversations/' + plain.conversation_id + '/messages',
      headers: H,
      payload: { text: 'Dạ chào anh ạ' },
    });
    expect(
      (await query<any>("select 1 from svc_ai.kb_chunks where content like '%Dạ chào anh ạ%'")).rows,
    ).toHaveLength(0);
  });
});

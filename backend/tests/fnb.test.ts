import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb, initDb, query } from '../src/db.js';
import { FnbError } from '../src/shared/errors.js';
import { getMenu } from '../src/svc/shop/index.js';
import { checkTables, bookTable, updateBooking } from '../src/svc/booking/index.js';
import { createOrder, updateOrder, markOrder } from '../src/svc/order/index.js';
import { latestForConversation } from '../src/gateway/composite-routes.js';

const P = '10000000-0000-4000-8000-000000000001';
// ngày mai theo giờ Việt Nam (luôn ở tương lai, trong giờ mở cửa 07:00–22:00)
const tomorrow = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date(Date.now() + 86400000));
let conv = '';
beforeAll(async () => {
  await initDb({ memory: true });
  conv = (
    await query<any>(
      "insert into svc_inbox.conversations(property_id,channel,external_user_id) values($1,'web',$2) returning id",
      [P, 'fnb-' + crypto.randomUUID()],
    )
  ).rows[0].id;
});
afterAll(async () => {
  await closeDb();
});

describe('F&B: thực đơn, đặt bàn, đơn món, shipper', () => {
  it('thực đơn demo có món và giá', async () => {
    const m = await getMenu(P);
    expect(m.length).toBeGreaterThanOrEqual(8);
    expect(m.find((x) => x.name === 'Phở bò tái')?.price).toBe(65000);
  });

  it('đặt bàn: chọn bàn nhỏ nhất đủ chỗ, không cho trùng giờ khi hết bàn, chặn ngoài giờ mở cửa', async () => {
    const d = tomorrow();
    const free = await checkTables(P, d, '19:00', 4);
    expect(free.available).toBe(true);
    const b = await bookTable(P, {
      conversation_id: conv,
      guest_name: 'Lan',
      guest_phone: '0912345678',
      party_size: 8,
      date: d,
      time: '19:00',
    });
    expect(b.table_code).toBe('P01');
    expect(b.code).toMatch(/^BAN-/);
    await expect(
      bookTable(P, { guest_name: 'Minh', guest_phone: '0900000000', party_size: 9, date: d, time: '20:00' }),
    ).rejects.toBeInstanceOf(FnbError); // phòng riêng đã kín
    await expect(checkTables(P, d, '23:30', 2)).rejects.toThrow(/giờ mở cửa/);
  });

  it('không cho hai request đồng thời giữ cùng một bàn', async () => {
    const d = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(
      new Date(Date.now() + 2 * 86400000),
    );
    const payload = {
      date: d,
      time: '18:00',
      party_size: 10,
      area: 'Phòng riêng',
      guest_name: 'Khách đặt đồng thời',
      guest_phone: '0900000000',
    };
    const results = await Promise.allSettled([bookTable(P, payload), bookTable(P, payload)]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    const booked = (
      await query<any>(
        `select count(*)::int as count from svc_booking.table_bookings
         where property_id=$1 and booked_at=$2::timestamptz and table_id=(
           select id from svc_booking.dining_tables where property_id=$1 and code='P01'
         ) and status in ('booked','seated')`,
        [P, `${d}T11:00:00.000Z`],
      )
    ).rows[0].count;
    expect(booked).toBe(1);
  });

  it('đặt bàn tự ghim hội thoại; khách đến → bỏ ghim + ghi chú nội bộ khách không thấy; huỷ → bỏ ghim + ghi chú', async () => {
    const c = (
      await query<any>(
        "insert into svc_inbox.conversations(property_id,channel,external_user_id) values($1,'web',$2) returning id",
        [P, 'pin-' + crypto.randomUUID()],
      )
    ).rows[0].id;
    const pinned = async () =>
      (await query<any>('select is_pinned from svc_inbox.conversations where id=$1', [c])).rows[0].is_pinned;
    const count = async () =>
      (await query<any>('select count(*)::int n from svc_inbox.messages where conversation_id=$1', [c]))
        .rows[0].n;
    const b = await bookTable(P, {
      conversation_id: c,
      date: tomorrow(),
      time: '12:00',
      party_size: 2,
      guest_name: 'Lan',
      guest_phone: '0901234567',
    });
    expect(await pinned()).toBe(true);
    await updateBooking(P, b.id, { status: 'seated' });
    expect(await pinned()).toBe(false);
    const notes = (
      await query<any>('select role,direction,content from svc_inbox.messages where conversation_id=$1', [c])
    ).rows;
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ role: 'note', direction: 'in' });
    expect(notes[0].content).toContain('Khách đã đến');
    await updateBooking(P, b.id, { status: 'seated' }); // bấm lại không ghi trùng
    expect(await count()).toBe(1);
    const b2 = await bookTable(P, {
      conversation_id: c,
      date: tomorrow(),
      time: '13:00',
      party_size: 2,
      guest_name: 'Lan',
      guest_phone: '0901234567',
    });
    expect(await pinned()).toBe(true);
    await updateBooking(P, b2.id, { status: 'cancelled' });
    await updateBooking(P, b2.id, { status: 'cancelled' }); // bấm lại không ghi trùng
    expect(await pinned()).toBe(false);
    expect(await count()).toBe(2);
    const last = (
      await query<any>(
        'select role,direction,content from svc_inbox.messages where conversation_id=$1 order by id desc limit 1',
        [c],
      )
    ).rows[0];
    expect(last).toMatchObject({ role: 'note', direction: 'in' });
    expect(last.content).toContain('Khách huỷ đặt bàn — ' + b2.code); // direction 'in' → API khách không trả về
  });

  it('đơn giao hàng: giá lấy từ thực đơn, bill chỉ tính tiền món (ship riêng), bắt buộc địa chỉ; shipper trước khi "đang giao"', async () => {
    await expect(
      createOrder(P, {
        fulfillment: 'delivery',
        guest_name: 'An',
        guest_phone: '0911',
        items: [{ name: 'Phở bò tái', qty: 1 }],
      }),
    ).rejects.toThrow(/địa chỉ/);
    await expect(
      createOrder(P, { guest_name: 'An', guest_phone: '0911', items: [{ name: 'Pizza hải sản', qty: 1 }] }),
    ).rejects.toThrow(/thực đơn/);
    const o = await createOrder(P, {
      conversation_id: conv,
      fulfillment: 'delivery',
      guest_name: 'An',
      guest_phone: '0911222333',
      address: '5 Hai Bà Trưng, Đà Lạt',
      items: [
        { name: 'pho bo tai', qty: 2, price: 1 },
        { name: 'Cà phê sữa đá', qty: 1 },
      ],
    });
    expect(o.subtotal).toBe(65000 * 2 + 35000);
    expect(o.delivery_fee).toBe(16000);
    expect(o.total).toBe(o.subtotal);
    await expect(updateOrder(P, o.id, { status: 'delivering' })).rejects.toThrow(/shipper/);
    const u = await updateOrder(P, o.id, {
      shipper_name: 'Tuấn',
      shipper_phone: '0988',
      status: 'delivering',
    });
    expect(u).toMatchObject({ status: 'delivering', shipper_name: 'Tuấn' });
    const fee = await updateOrder(P, o.id, { delivery_fee: 25000 });
    expect(fee.delivery_fee).toBe(25000);
    expect(fee.total).toBe(o.subtotal);
    await expect(updateOrder(P, o.id, { delivery_fee: -1 })).rejects.toThrow(/Tiền ship/);
    expect((await markOrder(P, o.id, 'paid')).payment_status).toBe('paid');
    // đã trả tiền món: vẫn đổi được địa chỉ / tiền ship, không đổi được món
    expect(await updateOrder(P, o.id, { address: '9 Hàm Nghi', delivery_fee: 30000 })).toMatchObject({
      address: '9 Hàm Nghi',
      delivery_fee: 30000,
      total: o.subtotal,
    });
    await expect(updateOrder(P, o.id, { items: [{ name: 'Phở bò tái', qty: 1 }] })).rejects.toThrow(
      /đã thanh toán/,
    );
    const last = await latestForConversation(conv);
    expect(last.order?.code).toBe(o.code);
    expect(last.booking?.table_code).toBe('P01');
  });

  it('đổi sang mang về thì bỏ phí ship', async () => {
    const o = await createOrder(P, {
      fulfillment: 'delivery',
      guest_name: 'B',
      guest_phone: '0922',
      address: 'x',
      items: [{ name: 'Bánh flan caramel', qty: 1 }],
    });
    const t = await updateOrder(P, o.id, { fulfillment: 'takeaway' });
    expect(t.delivery_fee).toBe(0);
    expect(t.total).toBe(25000);
  });
  it('AI không lên đơn / giữ bàn trùng khi khách nhắn "chốt" lần nữa', async () => {
    const { executeTool } = await import('../src/svc/ai/agent.js');
    const c = (
      await query<any>(
        "insert into svc_inbox.conversations(property_id,channel,external_user_id) values($1,'web',$2) returning id",
        [P, 'dup-' + crypto.randomUUID()],
      )
    ).rows[0].id;
    const ctx = { property: { id: P }, conversation_id: c };
    const args = {
      fulfillment: 'takeaway',
      items: [{ name: 'Phở bò tái', qty: 2 }],
      guest_name: 'An',
      guest_phone: '0911222333',
    };
    const a: any = await executeTool('create_order', args, ctx),
      b: any = await executeTool('create_order', { ...args, items: [{ name: 'pho bo tai', qty: 2 }] }, ctx);
    expect(b.code).toBe(a.code);
    expect(b.already_created).toBe(true);
    const other: any = await executeTool(
      'create_order',
      { ...args, items: [{ name: 'Phở bò tái', qty: 3 }] },
      ctx,
    );
    expect(other.code).not.toBe(a.code);
    const flan: any = await executeTool(
        'create_order',
        { ...args, items: [{ name: 'bánh flan', qty: 1 }] },
        ctx,
      ),
      flan2: any = await executeTool(
        'create_order',
        { ...args, items: [{ name: 'Bánh flan caramel', qty: 1 }] },
        ctx,
      );
    expect(flan2.code).toBe(flan.code); // gọi tắt tên món vẫn là một đơn
    const d = tomorrow(),
      bk = { date: d, time: '12:00', party_size: 2, guest_name: 'An', guest_phone: '0911222333' };
    const x: any = await executeTool('book_table', bk, ctx),
      y: any = await executeTool('book_table', bk, ctx);
    expect(y.code).toBe(x.code);
  });
  it('không cho AI tạo đơn hoặc giữ bàn sau khi nhân viên tiếp quản hội thoại', async () => {
    const { executeTool } = await import('../src/svc/ai/agent.js');
    const c = (
      await query<any>(
        "insert into svc_inbox.conversations(property_id,channel,external_user_id) values($1,'web',$2) returning id",
        [P, 'handoff-guard-' + crypto.randomUUID()],
      )
    ).rows[0].id;
    await query("update svc_inbox.conversations set mode='human' where id=$1", [c]);
    const ctx = { property: { id: P }, conversation_id: c, mustConfirm: false };
    const order = await executeTool('create_order', {
      fulfillment: 'takeaway',
      items: [{ name: 'Phở bò tái', qty: 1 }],
      guest_name: 'Minh',
      guest_phone: '0987654321',
    }, ctx);
    const booking = await executeTool('book_table', {
      date: tomorrow(), time: '15:00', party_size: 2,
      guest_name: 'Minh', guest_phone: '0987654321',
    }, ctx);
    expect(order).toMatchObject({ error: expect.stringMatching(/nhân viên phụ trách/) });
    expect(booking).toMatchObject({ error: expect.stringMatching(/nhân viên phụ trách/) });
    expect((await query<any>('select id from svc_order.orders where conversation_id=$1', [c])).rows).toHaveLength(0);
    expect((await query<any>('select id from svc_booking.table_bookings where conversation_id=$1', [c])).rows).toHaveLength(0);
  });

  it('blocks AI business tools when staff has replied after the triggering guest message', async () => {
    const { executeTool } = await import('../src/svc/ai/agent.js');
    const c = (await query<any>(
      "insert into svc_inbox.conversations(property_id,channel,external_user_id,mode) values($1,'web',$2,'ai') returning id",
      [P, 'staff-after-guest-' + crypto.randomUUID()],
    )).rows[0].id;
    const guest = (await query<any>(
      "insert into svc_inbox.messages(conversation_id,role,content,direction) values($1,'guest','Đặt một món','in') returning id",
      [c],
    )).rows[0];
    await query(
      "insert into svc_inbox.messages(conversation_id,role,content,direction) values($1,'staff','Để tôi xử lý','out')",
      [c],
    );
    const result = await executeTool('create_order', {
      fulfillment: 'takeaway', items: [{ name: 'Phở bò tái', qty: 1 }],
      guest_name: 'Minh', guest_phone: '0987654321',
    }, { property: { id: P }, conversation_id: c, messageId: guest.id });
    expect(result).toMatchObject({ error: expect.stringMatching(/nhân viên phụ trách/) });
    expect((await query<any>('select id from svc_order.orders where conversation_id=$1', [c])).rows).toHaveLength(0);
  });

  it('AI chỉ giữ bàn / lên đơn khi khách đã xác nhận; đặt bàn kèm món thì món thành đơn tại quán; lỗi trả về cho AI đọc', async () => {
    const { executeTool } = await import('../src/svc/ai/agent.js');
    const c = (
      await query<any>(
        "insert into svc_inbox.conversations(property_id,channel,external_user_id) values($1,'web',$2) returning id",
        [P, 'cf-' + crypto.randomUUID()],
      )
    ).rows[0].id;
    const say = (role: string, t: string) =>
      query('insert into svc_inbox.messages(conversation_id,role,content) values($1,$2,$3)', [c, role, t]);
    const ctx = { property: { id: P }, conversation_id: c, mustConfirm: true };
    const bk = {
      date: tomorrow(),
      time: '15:00',
      party_size: 2,
      guest_name: 'Minh',
      guest_phone: '0987654321',
      items: [{ name: 'Cơm gà xối mỡ', qty: 2 }],
    };
    await say('guest', 'Đặt bàn 15h mai 2 người kèm 2 cơm gà, Minh 0987654321');
    expect(await executeTool('book_table', bk, ctx)).toMatchObject({ need_confirmation: true });
    expect(
      await executeTool('book_table', { ...bk, items: [{ name: 'Pizza hải sản', qty: 1 }] }, ctx),
    ).toMatchObject({ error: expect.stringMatching(/thực đơn/) });
    expect(await executeTool('book_table', { ...bk, time: '23:30' }, ctx)).toMatchObject({
      error: expect.stringMatching(/mở cửa/),
    });
    expect(
      (await query<any>('select 1 from svc_booking.table_bookings where conversation_id=$1', [c])).rows,
    ).toHaveLength(0);
    await say('ai', 'Dạ bàn 2 người 15h mai, anh/chị xác nhận giúp em nha?');
    await say('guest', 'ok em');
    const done: any = await executeTool('book_table', bk, ctx);
    expect(done.code).toMatch(/^BAN-/);
    expect(done.preorder).toMatchObject({ items: [{ name: 'Cơm gà xối mỡ', qty: 2 }], total: 118000 });
    await executeTool('book_table', bk, ctx); // gọi lại: không trùng
    // AI đọc sai tổng tiền → không lên đơn, trả lại tổng đúng
    const od = {
      fulfillment: 'takeaway',
      items: [{ name: 'Phở bò tái', qty: 2 }],
      guest_name: 'Minh',
      guest_phone: '0987654321',
    };
    await say('ai', 'Dạ tổng 195.000đ, anh/chị xác nhận nhé?');
    await say('guest', 'ok');
    expect(await executeTool('create_order', od, ctx)).toMatchObject({
      need_confirmation: true,
      total_vnd: 130000,
    });
    expect(
      (await query<any>('select fulfillment from svc_order.orders where conversation_id=$1', [c])).rows,
    ).toEqual([{ fulfillment: 'dine_in' }]);
  });
});

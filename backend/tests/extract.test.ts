import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/server.js';
import { closeDb, initDb, query } from '../src/db.js';
import { extractFromChat, findCountry } from '../src/svc/ai/extract.js';
import { inferDates } from '../src/svc/ai/agent.js';
import { orderDraftFromText, wantedFulfillment } from '../src/svc/order/index.js';
import { findAddress, findHomeAddress } from '../src/svc/inbox/pipeline.js';

const rooms = [
  {
    room_type_id: 'r-doi',
    name: 'Phòng Đôi Tiêu Chuẩn',
    max_adults: 2,
    tags: ['đôi', 'tiêu chuẩn', 'ban công'],
  },
  {
    room_type_id: 'r-gd',
    name: 'Phòng Gia Đình view đồi',
    max_adults: 4,
    tags: ['gia đình', 'view đồi', 'rộng'],
  },
  {
    room_type_id: 'r-bg',
    name: 'Bungalow có bồn tắm',
    max_adults: 2,
    tags: ['bungalow', 'bồn tắm', 'riêng tư'],
  },
];
const g = (content: string) => ({ role: 'guest', content }),
  ai = (content: string) => ({ role: 'ai', content });

describe('chat extraction for the Tích hợp panel', () => {
  it('reads short answers in context and keeps real Vietnamese names intact', () => {
    const ex = extractFromChat(
      [
        ai('Mình cho em xin họ tên và số điện thoại người nhận phòng nhé ạ.'),
        g('Nguyễn Tuấn Anh'),
        ai('Cho em xin số điện thoại nhé ạ.'),
        g('0901 234 567'),
        ai('Anh/chị là người Việt Nam hay quốc tịch khác ạ?'),
        g('Hàn Quốc'),
      ],
      rooms,
      inferDates,
    );
    expect(ex).toMatchObject({
      full_name: 'Nguyễn Tuấn Anh',
      phone: '+84901234567',
      country: 'KR',
      id_type: 'passport',
    });
    expect(extractFromChat([g('Mình tên Nhật Minh, sđt 0912345678')], rooms, inferDates)).toMatchObject({
      full_name: 'Nhật Minh',
      phone: '+84912345678',
    });
    expect(extractFromChat([g('Họ tên: trần thị hồng nhung')], rooms, inferDates).full_name).toBe(
      'Trần Thị Hồng Nhung',
    );
  });
  it('does not mistake ordinary words for names or nationalities', () => {
    const ex = extractFromChat(
      [
        g('Mình là người Việt nhé'),
        g('Khách hàng cập nhật giúp mình lịch nhé'),
        ai('Cho em xin họ tên ạ'),
        g('Giờ nhận phòng mấy giờ vậy?'),
      ],
      rooms,
      inferDates,
    );
    expect(ex.full_name).toBeUndefined();
    expect(ex.country).toBe('VN');
    expect(findCountry('cập nhật thông tin khách hàng')).toBeUndefined();
    expect(findCountry('I am from Japan')).toBe('JP');
    expect(findCountry('Vietnamese', true)).toBe('VN');
  });
  it('takes stay dates, people and the chosen room; later corrections win', () => {
    const ex = extractFromChat(
      [
        g('Cho mình đặt 20/12 đến 22/12 cho 2 người'),
        ai('Dạ bên em còn ạ: ... Anh/chị ưng phòng nào em giữ luôn nhé'),
        g('Lấy phòng gia đình nha'),
        g('À đi 3 người nhé'),
        g('Số mình 0901234567'),
        g('Nhầm, số đúng là 0987654321'),
      ],
      rooms,
      inferDates,
    );
    expect(ex.check_in_date).toMatch(/-12-20$/);
    expect(ex.check_out_date).toMatch(/-12-22$/);
    expect(ex.adults).toBe(3);
    expect(ex.room_type_id).toBe('r-gd');
    expect(ex.phone).toBe('+84987654321');
  });
  it('ignores flight dates while arranging an airport pickup', () => {
    const ex = extractFromChat(
      [
        g('Đặt 20/12 đến 22/12 2 người'),
        ai('Anh/chị gửi giúp em: ngày đến, giờ hạ cánh và số người đi cùng nhé ạ.'),
        g('Bay ngày 19/12 lúc 14h30'),
      ],
      rooms,
      inferDates,
    );
    expect(ex.check_in_date).toMatch(/-12-20$/);
  });
});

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
  try {
    await app?.close();
  } finally {
    await closeDb();
  }
});
const future = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return {
    dm: `${d.getDate()}/${d.getMonth() + 1}`,
    iso: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
  };
};

describe('Tích hợp đọc đúng thông tin khách F&B (không cần khoá AI)', () => {
  it('quán xin tên + SĐT, khách gõ liền một dòng (tên trước hay sau số, có dấu gạch, xuống dòng) → tách đúng họ tên và SĐT', () => {
    const ask = ai('Dạ anh/chị cho em xin họ tên và số điện thoại ạ.');
    const read = (t: string) => {
      const r: any = extractFromChat([ask, g(t)], [], inferDates);
      return [r.full_name, r.phone];
    };
    for (const t of ['thái đăng 0932915390', '0932915390 thái đăng', 'thái đăng\n0932915390'])
      expect(read(t)).toEqual(['Thái Đăng', '+84932915390']);
    expect(read('Lê Thái Đăng - 0932 915 390')).toEqual(['Lê Thái Đăng', '+84932915390']);
    expect(read('đăng, 0932.915.390')).toEqual(['Đăng', '+84932915390']);
  });

  // address = ô Địa chỉ của khách (nơi ở); delivery = địa chỉ giao (tab Giao hàng) — hai thứ tách riêng
  const facts = (h: any[]) => ({
    ...extractFromChat(h, [], inferDates),
    address: findHomeAddress(h),
    delivery: findAddress(h),
  });
  it('tên trả lời khi quán xin tên, kể cả viết liền SĐT', () => {
    const f = facts([
      g('Cho mình 2 phở bò tái giao tới 45 Lê Thánh Tôn, Bến Nghé, Q1 nhé'),
      ai('Dạ anh/chị cho em xin tên và số điện thoại ạ'),
      g('Trần Văn Hùng 0903 456 789'),
    ]);
    expect(f).toMatchObject({
      full_name: 'Trần Văn Hùng',
      phone: '+84903456789',
      delivery: '45 Lê Thánh Tôn, Bến Nghé, Q1',
    });
    expect(f.address).toBeUndefined(); // địa chỉ giao không vào ô địa chỉ khách
    expect(
      facts([
        g('Cho mình 2 phở bò tái giao tới 45 Lê Thánh Tôn, Bến Nghé, Q1 nhé'),
        ai('Dạ em ghi nhận rồi ạ.'),
        g('Trần Văn Hùng 0903 456 789'),
      ]).full_name,
    ).toBe('Trần Văn Hùng'); // khách tự gửi, chưa ai hỏi
    expect(facts([g('Gọi 0903 456 789 nha'), g('Ok Shop 0903456789')]).full_name).toBeUndefined();
    expect(
      facts([
        ai('Dạ anh/chị cho em xin tên ạ'),
        g('Ngọc Lan'),
        ai('Dạ cho em xin số điện thoại ạ'),
        g('sdt 0987.654.321'),
      ]),
    ).toMatchObject({ full_name: 'Ngọc Lan', phone: '+84987654321' });
  });
  it('khách nước ngoài: "I\'m from the US" là quốc tịch, không phải tên', () => {
    const f = facts([
      g("Hi, I'd like 2 banh mi delivered to Rex Hotel, 141 Nguyen Hue"),
      ai('Sure! May I have your name and phone number?'),
      g("John Smith, +1 415 555 0123. I'm from the US"),
    ]);
    expect(f).toMatchObject({
      full_name: 'John Smith',
      phone: '+14155550123',
      country: 'US',
      delivery: 'Rex Hotel, 141 Nguyen Hue',
    });
    expect(f.address).toBeUndefined();
    // khách tự gửi "Tên, SĐT. câu khác" khi chưa ai hỏi tên
    expect(facts([g("John Smith, +1 415 555 0123. I'm from the US")])).toMatchObject({
      full_name: 'John Smith',
      phone: '+14155550123',
      country: 'US',
    });
  });
  it('địa chỉ khách = nơi ở khách tự nói; địa chỉ giao chỉ ở tab Giao hàng (đổi thì lấy cái sau); chỉ hỏi giờ thì không điền gì', () => {
    expect(
      facts([
        g(
          'Chào quán, mình là chị Hạnh ở chung cư Sunrise City, 23 Nguyễn Hữu Thọ, Q7. Đặt giúp mình 3 cơm tấm sườn, gọi số 0778 123 456 khi tới nha',
        ),
      ]),
    ).toMatchObject({
      full_name: 'Hạnh',
      phone: '+84778123456',
      address: 'chung cư Sunrise City, 23 Nguyễn Hữu Thọ, Q7',
    });
    expect(
      facts([
        g('nhà mình ở 12 Trần Phú, Phường 4, Đà Lạt'),
        g('giao về 88 Võ Văn Tần, phường 6, quận 3 giúp em'),
      ]),
    ).toMatchObject({
      address: '12 Trần Phú, Phường 4, Đà Lạt',
      delivery: '88 Võ Văn Tần, phường 6, quận 3',
    });
    // khách nói nơi ở SAU địa chỉ giao → địa chỉ giao vẫn là chỗ giao, không bị nơi ở đè (trước đây tính ship tới Đà Lạt 300 km)
    expect(
      facts([
        g('Giao tới 88 Võ Văn Tần, phường 6, quận 3 nha'),
        g('Mình là Ngọc Lan 0987 654 321, nhà mình ở 12 Trần Phú, Phường 4, Đà Lạt'),
      ]),
    ).toMatchObject({
      delivery: '88 Võ Văn Tần, phường 6, quận 3',
      address: '12 Trần Phú, Phường 4, Đà Lạt',
    });
    expect(facts([g('giao tới nhà mình ở 12 Trần Phú, Phường 4 nha')]).delivery).toBe(
      'nhà mình ở 12 Trần Phú, Phường 4',
    ); // giao về nhà thì vẫn là địa chỉ giao
    const changed = facts([
      g('giao tới 10 Pasteur Q3 nha'),
      g('à nhầm, giao về 88 Võ Văn Tần, phường 6, quận 3 giúp em'),
    ]);
    expect([changed.delivery, changed.address]).toEqual(['88 Võ Văn Tần, phường 6, quận 3', undefined]);
    const none = facts([
      g('quán mở cửa tới mấy giờ vậy'),
      ai('Dạ quán mở tới 22:00 ạ'),
      g('ok cảm ơn, tối mình ghé ở đây nha'),
    ]);
    expect([none.full_name, none.phone, none.country, none.address]).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });
});

describe('Tích hợp fills the F&B panel from a real chat', () => {
  it('fills name, phone, nationality và địa chỉ khách đưa; never overwriting staff edits', async () => {
    const uid = 'sim-int-' + crypto.randomUUID(),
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
    const id = (await say('Cho mình 2 phở bò tái giao tận nơi nhé')).conversation_id;
    await say('Mình tên Lê Hoàng Việt, sđt 0901234567');
    await say('Người Việt ạ');
    await say('Giao tới 25 Phan Đình Phùng, Phường 1, Đà Lạt nhé');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 404 })),
    ); // bản đồ không gọi mạng thật trong test
    const r = await app
      .inject({ method: 'POST', url: `/api/v1/inbox/conversations/${id}/analyze`, headers: H, payload: {} })
      .finally(() => vi.unstubAllGlobals());
    expect(r.statusCode).toBe(200);
    expect(r.json().profile).toMatchObject({
      full_name: 'Lê Hoàng Việt',
      phone: '+84901234567',
      country: 'VN',
    });
    expect(r.json().profile.address).toBe('25 Phan Đình Phùng, Phường 1, Đà Lạt'); // địa chỉ khách đưa → Thông tin khách
    // Nhân viên sửa tay tên → bấm Tích hợp lại không bị ghi đè.
    await app.inject({
      method: 'PUT',
      url: `/api/v1/inbox/conversations/${id}/profile`,
      headers: H,
      payload: { full_name: 'Lê Hoàng Việt (VIP)' },
    });
    const again = (
      await app.inject({
        method: 'POST',
        url: `/api/v1/inbox/conversations/${id}/analyze`,
        headers: H,
        payload: {},
      })
    ).json().profile;
    expect(again.full_name).toBe('Lê Hoàng Việt (VIP)');
  });

  it('có khoá AI: AI đọc cả chat và được ưu tiên; tên/SĐT AI bịa (không có trong chat) bị loại, quay về quy tắc', async () => {
    const uid = 'sim-ai-' + crypto.randomUUID(),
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
    const id = (await say('Mình tên Lê Hoàng Việt, sđt 0901234567')).conversation_id;
    await say('à tên đầy đủ là Lê Hoàng Việt Anh nha, nhà mình ở 25 Phan Đình Phùng, Đà Lạt');
    const ai = {
      full_name: 'Lê Hoàng Việt Anh',
      phone: '0999888777',
      country: null,
      address: '25 Phan Đình Phùng, Phường 1, Đà Lạt',
    };
    const fetchMock = vi.fn(async (_u: any, init: any) => {
      const body = String(init?.body || '');
      return body.includes('lấy thông tin của KHÁCH')
        ? new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(ai) } }] }), {
            status: 200,
          })
        : new Response('{}', { status: 500 });
    });
    vi.stubGlobal('fetch', fetchMock);
    process.env.OPENAI_API_KEY = 'test-key';
    process.env.OPENAI_BASE_URL = 'http://ai.test/v1';
    try {
      const profile = (
        await app.inject({
          method: 'POST',
          url: `/api/v1/inbox/conversations/${id}/analyze`,
          headers: H,
          payload: {},
        })
      ).json().profile;
      expect(fetchMock).toHaveBeenCalled();
      expect(profile).toMatchObject({
        full_name: 'Lê Hoàng Việt Anh',
        phone: '+84901234567',
        address: '25 Phan Đình Phùng, Phường 1, Đà Lạt',
      });
    } finally {
      vi.unstubAllGlobals();
      delete process.env.OPENAI_API_KEY;
      delete process.env.OPENAI_BASE_URL;
    }
  });

  it('AI hỏi lần lượt: món → mang về hay giao tận nơi → địa chỉ → báo nhân viên; Tích hợp điền Thông tin khách + giỏ món, không điền giao hàng, không tạo đơn', async () => {
    const uid = 'sim-draft-' + crypto.randomUUID(),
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
    const a = await say('Cho mình 2 phở bò tái với 1 cơm gà xối mỡ'),
      id = a.conversation_id;
    expect(a.ai_reply.content).toMatch(/mang về hay giao tận nơi/);
    expect((await say('giao tận nơi nha')).ai_reply.content).toMatch(/xin địa chỉ giao hàng/);
    expect((await say('45 Lê Thánh Tôn, Bến Nghé, Q1')).ai_reply.content).toMatch(
      /Nhân viên quán sẽ xác nhận đơn/,
    );
    const r = (
      await app.inject({
        method: 'POST',
        url: `/api/v1/inbox/conversations/${id}/analyze`,
        headers: H,
        payload: {},
      })
    ).json();
    expect(r.profile.address).toBe('45 Lê Thánh Tôn, Bến Nghé, Q1'); // địa chỉ khách đưa → Thông tin khách
    expect(r.cart.map((x: any) => [x.name, x.qty]).sort()).toEqual([
      ['Cơm gà xối mỡ', 1],
      ['Phở bò tái', 2],
    ]);
    expect(
      (await query<any>('select count(*)::int n from svc_order.orders where conversation_id=$1', [id]))
        .rows[0].n,
    ).toBe(0);
    // món đã lên đơn rồi thì bấm Tích hợp lại không chọn lại; chỉ lấy món khách gọi thêm, không lấy món chỉ hỏi giá
    await app.inject({
      method: 'POST',
      url: `/api/v1/inbox/conversations/${id}/orders`,
      headers: H,
      payload: {
        items: r.cart.map(({ menu_item_id, qty }: any) => ({ menu_item_id, qty })),
        guest_name: 'An',
        guest_phone: '0901234567',
      },
    });
    const cart = async () =>
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/inbox/conversations/${id}/analyze`,
          headers: H,
          payload: {},
        })
      )
        .json()
        .cart.map((x: any) => [x.name, x.qty]);
    expect(await cart()).toEqual([]);
    await say('Bánh flan caramel bao nhiêu vậy?');
    await say('cho thêm 1 phở bò tái');
    expect(await cart()).toEqual([['Phở bò tái', 1]]);
  });

  it('có khoá AI: giỏ lấy món AI đọc được, bỏ món không có trong thực đơn và số lượng sai', async () => {
    const uid = 'sim-cart-' + crypto.randomUUID(),
      H = { 'x-staff-token': 'demo-staff' };
    const id = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/inbox/dev/simulate',
        headers: H,
        payload: { channel: 'zalo', sender_name: 'Khách', text: '2 pho tai nha', external_user_id: uid },
      })
    ).json().conversation_id;
    const items = [
      { name: 'phở bò tái', qty: 2 },
      { name: 'Pizza hải sản', qty: 1 },
      { name: 'Bánh flan caramel', qty: 0 },
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_u: any, init: any) =>
        String(init?.body || '').includes('MÓN KHÁCH MUỐN ĐẶT')
          ? new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ items }) } }] }), {
              status: 200,
            })
          : new Response('{}', { status: 500 }),
      ),
    );
    process.env.OPENAI_API_KEY = 'test-key';
    process.env.OPENAI_BASE_URL = 'http://ai.test/v1';
    try {
      const r = (
        await app.inject({
          method: 'POST',
          url: `/api/v1/inbox/conversations/${id}/analyze`,
          headers: H,
          payload: {},
        })
      ).json();
      expect(r.cart.map((x: any) => [x.name, x.qty, x.price])).toEqual([['Phở bò tái', 2, 65000]]);
    } finally {
      vi.unstubAllGlobals();
      delete process.env.OPENAI_API_KEY;
      delete process.env.OPENAI_BASE_URL;
    }
  });
});

describe('orderDraftFromText', () => {
  const menu = [
    { id: 'a', name: 'Phở bò', price: 55000 },
    { id: 'b', name: 'Phở bò tái', price: 65000 },
    { id: 'c', name: 'Trà đá', price: 5000 },
  ];
  it('lấy số lượng (số hoặc chữ), tên dài trước, lần nhắc cuối thắng', () => {
    const d = orderDraftFromText('cho em hai phở bò tái, 3 ly trà đá\nà thôi 1 trà đá thôi', menu);
    expect(d.items.map((x) => [x.menu_item_id, x.qty])).toEqual([
      ['b', 2],
      ['c', 1],
    ]);
  });
  it('giỏ chỉ có món (không kèm hình thức nhận)', () => {
    expect(orderDraftFromText('1 phở bò giao tận nơi nhé', menu)).toEqual({
      items: [{ menu_item_id: 'a', name: 'Phở bò', price: 55000, qty: 1 }],
    });
  });
  it('wantedFulfillment: hình thức nhận theo lời nói sau cùng; chưa nói thì null', () => {
    expect(wantedFulfillment('giao tận nơi nhé... à thôi mình mang về')).toBe('takeaway');
    expect(wantedFulfillment('ăn tại quán')).toBe('dine_in');
    expect(wantedFulfillment('ship về 12 Nguyễn Huệ')).toBe('delivery');
    expect(wantedFulfillment('1 phở bò')).toBeNull();
  });
});

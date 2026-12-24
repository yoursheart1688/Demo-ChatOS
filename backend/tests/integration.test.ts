import { describe, it, expect } from 'vitest';
import { extractProfile, normalizePhone } from '../src/svc/customer/profile.js';
import { crc16ccitt, buildVietQrPayload } from '../src/svc/payment/vietqr.js';
import { mockAgent, guestQuestions } from '../src/svc/ai/agent.js';

describe('ChatOS guest profile and payments', () => {
  it('extracts names, international and Vietnamese phones, countries and ID type', () => {
    expect(
      extractProfile('Tên mình là Nguyễn An, số +1 415 555 2671, mình từ Mỹ dùng passport'),
    ).toMatchObject({ full_name: 'Nguyễn An', phone: '+14155552671', country: 'US', id_type: 'passport' });
    expect(normalizePhone('0912 345 678')).toBe('+84912345678');
    expect(extractProfile('Mình là Hana, quốc tịch Nhật, CCCD')).toMatchObject({
      full_name: 'Hana',
      country: 'JP',
      id_type: 'cccd',
    });
  });
  it('protects the CRC-16/CCITT-FALSE known vector and emits a valid VietQR checksum', () => {
    expect(crc16ccitt('123456789')).toBe('29B1');
    const payload = buildVietQrPayload({
      bin: '970436',
      account: '0000000000',
      amount: 123000,
      addInfo: 'BOOK123 COC',
      holder: 'HOSTIA DEMO HOMESTAY',
    });
    expect(payload.endsWith(crc16ccitt(payload.slice(0, -4)))).toBe(true);
    expect(payload).toContain('5406123000');
    expect(
      buildVietQrPayload({
        bin: '970436',
        account: '0000000000',
        amount: 123000,
        addInfo: 'BOOK123 COC',
        holder: 'Nguyễn Văn A',
      }),
    ).toBe(
      '00020101021238540010A00000072701240006970436011000000000000208QRIBFTTA530370454061230005802VN5912NGUYEN VAN A6007VIETNAM62150811BOOK123 COC63043968',
    );
  });
  it('uses the approved fixed-price response and does not negotiate', async () => {
    const answer = await mockAgent('Cho mình xin giảm giá', {});
    expect(answer.content).toBe(guestQuestions.vi.fixed);
    expect(answer.action.type).toBe('NONE');
  });
  it('xin giảm theo % / bớt tiền cũng là xin giảm giá — không gửi thực đơn', async () => {
    for (const ask of [
      'Giảm 20% được không quán',
      '10% được không shop',
      'Bớt cho mình 20k nha',
      'bớt giá chút đi quán',
    ])
      expect((await mockAgent(ask, {})).content, ask).toBe(guestQuestions.vi.fixed);
  });
  it('khách viết tắt / không dấu / gõ dư chữ: hiểu như viết đủ', async () => {
    const { expandShort } = await import('../src/svc/ai/extract.js');
    expect(expandShort('ko dc j z')).toBe('khong duoc gi vay');
    expect(expandShort('Phở bò bn tiền vậy shop')).toBe('pho bo bao nhieu tien vay shop');
    expect(expandShort('bn ơi cho mik hỏi')).toBe('ban oi cho minh hoi');
    expect(expandShort('mún đặt bàn 7h30 tối nay cho 4 ng')).toBe(
      'muon dat ban 7 gio 30 toi nay cho 4 nguoi',
    );
    expect(expandShort('bớt 20k đc ko')).toBe('bot 20k duoc khong'); // "20k" vẫn là 20 nghìn
    expect(expandShort('okkkk')).toBe('ok');
    for (const ask of ['bớt 20k đc ko', 'giam gia dc hok shop'])
      expect((await mockAgent(ask, {})).content, ask).toBe(guestQuestions.vi.fixed);
    expect((await mockAgent('tks nhìu nha', {})).content).toContain('không có gì');
    expect(
      (await mockAgent('quán mở cửa mấy h', { property: { open_time: '07:00:00', close_time: '22:00:00' } }))
        .content,
    ).toMatch(/07:00/);
    const { menuMatches } = await import('../src/svc/ai/agent.js');
    const menu = [
      { name: 'Cà phê sữa đá', price: 35000 },
      { name: 'Phở bò tái', price: 65000 },
      { name: 'Gỏi cuốn tôm thịt (3 cuốn)', price: 45000 },
      { name: 'Trà đào cam sả', price: 45000 },
    ];
    expect(menuMatches(expandShort('cho mik 2 cf sua da'), menu).map((m: any) => m.name)).toEqual([
      'Cà phê sữa đá',
    ]);
    expect(menuMatches(expandShort('pho bo bn tien'), menu).map((m: any) => m.name)).toEqual(['Phở bò tái']);
    expect(menuMatches(expandShort('goi cuon 2 phan'), menu).map((m: any) => m.name)).toEqual([
      'Gỏi cuốn tôm thịt (3 cuốn)',
    ]);
    expect(menuMatches(expandShort('tra sua co ko'), menu)).toEqual([]); // không có trà sữa → không bịa món
  });
  it('xưng hô theo tên (ý chủ quán): rõ nam → anh, rõ nữ → chị, không rõ → anh/chị', async () => {
    const { titleFor } = await import('../src/svc/ai/extract.js');
    const { nameNextToPhone } = await import('../src/svc/ai/agent.js');
    for (const [n, t] of [
      ['tuấn', 'anh'],
      ['tuan', 'anh'],
      ['Lê Thái Đăng', 'anh'],
      ['Trần Văn Anh', 'anh'],
      ['Lan', 'chị'],
      ['Hoàng Yến', 'chị'],
      ['Nguyễn Thị Minh', 'chị'],
      ['Dũng', 'anh'],
      ['Minh', null],
      ['Linh', null],
      ['Hà', null],
      ['Đức Anh', null],
      ['dung', null] /* Dũng hay Dung */,
      ['Khách', null],
    ] as const)
      expect(titleFor(n), n).toBe(t);
    expect(nameNextToPhone('tuấn 0987654321')).toBe('tuấn');
    expect(nameNextToPhone('0932.915.390 - Lê Thái Đăng')).toBe('Lê Thái Đăng');
    expect(nameNextToPhone('tên mình là Hương, sđt 0909111222 nha')).toBe('Hương');
    expect(nameNextToPhone('cho 2 phở bò')).toBe('');
    expect(nameNextToPhone('tên Khánh')).toBe('Khánh');
    const { ambiguousHour } = await import('../src/svc/ai/agent.js');
    const { expandShort } = await import('../src/svc/ai/extract.js');
    const shop = { open_time: '07:00:00', close_time: '22:00:00' };
    expect(ambiguousHour(expandShort('mai 7h còn bàn 2 ng ko'), '', shop)).toContain(
      '7 giờ sáng hay 7 giờ tối',
    );
    expect(ambiguousHour(expandShort('tối nay 7h còn bàn ko'), '', shop)).toBe('');
    expect(ambiguousHour(expandShort('mai 3h chiều'), '', shop)).toBe('');
    expect(ambiguousHour(expandShort('mai 3h'), '', shop)).toBe(''); // 3 giờ sáng quán đóng → rõ là chiều
    expect(ambiguousHour(expandShort('mai 11h'), '', shop)).toBe(''); // 23 giờ quán đã đóng → rõ là trưa
    const { asksOwnStatus } = await import('../src/svc/ai/agent.js');
    for (const t of [
      'đơn của mình tới đâu rồi shop, trả tiền chưa',
      'ủa bàn mình đặt mấy giờ vậy em',
      'DON-M5W7UG sao rồi',
      'chuyển khoản rồi nhận tiền chưa shop',
    ])
      expect(asksOwnStatus(expandShort(t)), t).toBe(true);
    for (const t of ['cho 1 phở bò mang về', 'đặt bàn tối mai 7h 2 người', 'quán mở cửa mấy giờ'])
      expect(asksOwnStatus(expandShort(t)), t).toBe(false);
    const { guestSaysYes } = await import('../src/svc/ai/agent.js');
    for (const t of [
      'ok',
      'okkk chốt nha',
      'đúng rồi chốt giúp anh',
      'oke',
      'xác nhận',
      'dc',
      'yes please',
      '네',
      '好的',
      'ừ',
    ])
      expect(guestSaysYes(t), t).toBe(true);
    for (const t of [
      'tên Khánh',
      '0905666777',
      'thôi khỏi',
      'đổi sang 8h được ko',
      'chưa, để mình xem lại',
      'Hùng 0977888999',
    ])
      expect(guestSaysYes(t), t).toBe(false);
    const { validPhone } = await import('../src/svc/ai/agent.js');
    for (const p of [
      '0912345678',
      '0912 345 678',
      '0912.345.678',
      '+84912345678',
      '84912345678',
      '+1 415 555 2671',
    ])
      expect(validPhone(p), p).toBe(true);
    for (const p of ['09123', '091234567', '09123456789', '+8491234', '12345678', ''])
      expect(validPhone(p), p).toBe(false);
    const { selfTitle } = await import('../src/svc/ai/agent.js');
    expect(selfTitle(['a muốn đặt bàn tối nay 8h cho 2 ng', 'Lan 0911222333'])).toBe('anh');
    expect(selfTitle(['c lấy 2 phần phở nha'])).toBe('chị');
    expect(selfTitle(['ok chị chốt nha'])).toBe('chị');
    expect(selfTitle(['anh ơi cho em hỏi', 'a ơi'])).toBeNull(); // khách gọi AI là anh, không phải tự xưng
    expect(selfTitle(['cho 1 cà phê sữa đá'])).toBeNull();
  });
  it('Gemini quá tải (503) → hỏi lại rồi hỏi mẫu dự phòng, không vội dùng câu soạn sẵn; lỗi khác thì thôi luôn', async () => {
    const { geminiGenerate } = await import('../src/svc/ai/agent.js');
    const asked: string[] = [];
    const busy = Object.assign(
      new Error('{"error":{"code":503,"message":"This model is currently experiencing high demand."}}'),
      { status: 503 },
    );
    const client = (fail: number, err: any = busy) => ({
      models: {
        generateContent: async (r: any) => {
          asked.push(r.model);
          if (asked.length <= fail) throw err;
          return { text: 'ok ' + r.model };
        },
      },
    });
    const now = async () => {};
    expect((await geminiGenerate(client(2), { contents: [] }, now)).text).toBe('ok gemini-3.1-flash-lite');
    expect(asked).toEqual(['gemini-3.5-flash-lite', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']);
    asked.length = 0;
    expect((await geminiGenerate(client(1), { contents: [] }, now)).text).toBe('ok gemini-3.5-flash-lite');
    asked.length = 0;
    await expect(geminiGenerate(client(3), { contents: [] }, now)).rejects.toThrow('high demand');
    expect(asked).toHaveLength(3);
    asked.length = 0;
    await expect(
      geminiGenerate(
        client(1, Object.assign(new Error('API key not valid'), { status: 400 })),
        { contents: [] },
        now,
      ),
    ).rejects.toThrow('API key');
    expect(asked).toHaveLength(1);
  });
});

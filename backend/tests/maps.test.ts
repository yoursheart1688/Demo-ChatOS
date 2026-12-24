import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { closeDb, initDb, query } from '../src/db.js';
import { buildApp } from '../src/server.js';
import { grabShipFee } from '../src/svc/shipping/maps.js';

let app: any;
const H = { 'x-staff-token': 'demo-staff' };
const realFetch = globalThis.fetch;
beforeAll(async () => {
  await initDb({ memory: true });
  app = await buildApp({ initialize: false } as any);
});
afterEach(() => {
  globalThis.fetch = realFetch;
});
afterAll(async () => {
  await app?.close();
  await closeDb();
});

describe('bản đồ giao hàng + tiền ship kiểu Grab', () => {
  it('tiền ship: 16.000đ cho 2 km đầu, +5.000đ/km, làm tròn lên 1.000đ', () => {
    expect(grabShipFee(0.8)).toBe(16000);
    expect(grabShipFee(2)).toBe(16000);
    expect(grabShipFee(3.05)).toBe(22000); // 16.000 + 1,05×5.000 = 21.250 → 22.000
    expect(grabShipFee(6.2)).toBe(37000);
  });

  it('OpenStreetMap (Photon + OSRM): km theo đường đi từ quán, tiền ship theo km', async () => {
    const shop = (await app.inject({ url: '/api/v1/inbox/shop', headers: H })).json();
    expect(shop.address).toBe('212B/2B Nguyễn Trãi, Cầu Ông Lãnh, Hồ Chí Minh 700000, Việt Nam');
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (url: any) => {
      const u = String(url);
      calls.push(u);
      const ok = (j: any) =>
        new Response(JSON.stringify(j), { status: 200, headers: { 'content-type': 'application/json' } });
      if (u.includes('photon.komoot.io'))
        return ok({
          features: [
            {
              properties: {
                countrycode: 'VN',
                housenumber: '142',
                street: 'Lê Lợi',
                district: 'Bến Thành',
                city: 'Thành phố Hồ Chí Minh',
              },
              geometry: { coordinates: [106.699, 10.7724] },
            },
            {
              properties: { countrycode: 'TH', name: 'Le Loi Bangkok' },
              geometry: { coordinates: [100.5, 13.7] },
            },
          ],
        });
      if (u.includes('router.project-osrm.org'))
        return ok({ code: 'Ok', routes: [{ distance: 4321, duration: 600 }] });
      return new Response('{}', { status: 404 });
    }) as any;
    const s = (await app.inject({ url: '/api/v1/inbox/maps/suggest?q=142%20Le%20Loi', headers: H })).json();
    expect(s).toHaveLength(1); // bỏ gợi ý khác tên đường đã gõ
    expect(s[0]).toMatchObject({
      place_id: 'osm:10.7724,106.699',
      main: '142 Lê Lợi',
      secondary: 'Bến Thành, Thành phố Hồ Chí Minh',
    });
    const q = (
      await app.inject({
        url:
          '/api/v1/inbox/maps/quote?' +
          new URLSearchParams({ place_id: s[0].place_id, address: s[0].address }),
        headers: H,
      })
    ).json();
    expect(q).toMatchObject({
      address: '142 Lê Lợi, Bến Thành, Thành phố Hồ Chí Minh, Việt Nam',
      km: 4.3,
      minutes: 10,
      fee: 28000,
      shop: { lat: 10.7651858, lon: 106.6871501 },
      to: { lat: 10.7724, lon: 106.699 }, // toạ độ để ghim bản đồ
    });
    expect(q.out_of_zone).toBeUndefined();
    expect(calls.find((u) => u.includes('osrm'))).toContain('/106.6871501,10.7651858;106.699,10.7724'); // xuất phát từ quán
    expect(
      (await app.inject({ url: '/api/v1/inbox/maps/quote?place_id=osm:abc', headers: H })).statusCode,
    ).toBe(400);
  });

  it('AI không tự lên đơn giao hàng, chỉ báo nhân viên; vẫn báo được phí ship theo km; AI dự phòng trả lời cách tính phí ship', async () => {
    globalThis.fetch = vi.fn(async (url: any) => {
      const u = String(url);
      const ok = (j: any) =>
        new Response(JSON.stringify(j), { status: 200, headers: { 'content-type': 'application/json' } });
      if (u.includes('photon.komoot.io'))
        return ok({
          features: [
            {
              properties: {
                countrycode: 'VN',
                housenumber: '25',
                street: 'Nguyễn Thị Minh Khai',
                city: 'Thành phố Hồ Chí Minh',
              },
              geometry: { coordinates: [106.698, 10.783] },
            },
          ],
        });
      if (u.includes('router.project-osrm.org'))
        return ok({ code: 'Ok', routes: [{ distance: 3200, duration: 540 }] });
      return new Response('{}', { status: 404 });
    }) as any;
    const { executeTool, mockAgent } = await import('../src/svc/ai/agent.js');
    const id = (
      await query<any>(
        "insert into svc_inbox.conversations(property_id,channel,external_user_id) values('10000000-0000-4000-8000-000000000001','web',$1) returning id",
        ['ai-ship-' + crypto.randomUUID()],
      )
    ).rows[0].id;
    const ctx = {
      property: { id: '10000000-0000-4000-8000-000000000001', name: 'ChatOS Bistro' },
      conversation_id: id,
    };
    const q = await executeTool('quote_delivery', { address: '25 Nguyễn Thị Minh Khai, Q1' }, ctx);
    expect(q).toMatchObject({ km: 3.2, delivery_fee: 22000 });
    const o = await executeTool(
      'create_order',
      {
        fulfillment: 'delivery',
        items: [{ name: 'Phở bò tái', qty: 1 }],
        guest_name: 'Tâm',
        guest_phone: '0938444555',
        address: '25 Nguyễn Thị Minh Khai, Q1',
      },
      ctx,
    );
    expect(o).toMatchObject({ created: false, staff_notified: true });
    expect(
      (await query<any>('select 1 from svc_order.orders where conversation_id=$1', [id])).rows,
    ).toHaveLength(0);
    expect(
      (await query<any>('select needs_staff_reason r from svc_inbox.conversations where id=$1', [id])).rows[0]
        .r,
    ).toBe('Khách đặt giao tận nơi: 1 Phở bò tái · 25 Nguyễn Thị Minh Khai, Q1 · Tâm · 0938444555');
    // đơn mang về AI vẫn lên được; phí / nguồn đơn AI gửi kèm bị bỏ qua
    const t = await executeTool(
      'create_order',
      {
        fulfillment: 'takeaway',
        items: [{ name: 'Phở bò tái', qty: 1 }],
        guest_name: 'Tâm',
        guest_phone: '0938444555',
        delivery_fee: 1,
        source: 'staff',
      },
      ctx,
    );
    expect(t).toMatchObject({ delivery_fee: 0, total: 65000 });
    expect((await query<any>('select source from svc_order.orders where id=$1', [t.id])).rows[0].source).toBe(
      'ai_chat',
    );
    const a = await mockAgent('Ship tới Quận 7 bao nhiêu tiền vậy shop?', ctx);
    expect(JSON.stringify(a)).toContain('16.000đ cho 2 km đầu, mỗi km tiếp theo 5.000đ');
    expect(JSON.stringify(a)).not.toContain('Phở bò tái'); // không gửi cả thực đơn
  });

  it('có GOOGLE_MAPS_API_KEY → gợi ý + km theo Google (xe máy); khoá lỗi → quay về OpenStreetMap', async () => {
    const { suggestPlaces, deliveryQuote } = await import('../src/svc/shipping/maps.js');
    process.env.GOOGLE_MAPS_API_KEY = 'k-test';
    const calls: any[] = [];
    let broken = false;
    globalThis.fetch = vi.fn(async (url: any, o: any) => {
      const u = String(url);
      calls.push({ u, o });
      const ok = (j: any) => new Response(JSON.stringify(j), { status: 200 });
      if (u.includes('places:autocomplete'))
        return broken
          ? new Response('{}', { status: 403 })
          : ok({
              suggestions: [
                {
                  placePrediction: {
                    placeId: 'ChIJ142',
                    text: { text: '142 Lê Lợi, Bến Thành, Quận 1, Hồ Chí Minh' },
                    structuredFormat: {
                      mainText: { text: '142 Lê Lợi' },
                      secondaryText: { text: 'Bến Thành, Quận 1, Hồ Chí Minh' },
                    },
                  },
                },
              ],
            });
      if (u.includes('computeRoutes')) return ok({ routes: [{ distanceMeters: 3050, duration: '540s' }] });
      if (u.includes('photon'))
        return ok({
          features: [
            {
              properties: { countrycode: 'VN', name: 'Chợ Bến Thành', street: 'Lê Lợi', city: 'Hồ Chí Minh' },
              geometry: { coordinates: [106.698, 10.772] },
            },
          ],
        });
      return new Response('{}', { status: 404 });
    }) as any;
    try {
      const s = await suggestPlaces('142 Lê Lợi');
      expect(s).toEqual([
        {
          place_id: 'g:ChIJ142',
          main: '142 Lê Lợi',
          secondary: 'Bến Thành, Quận 1, Hồ Chí Minh',
          address: '142 Lê Lợi, Bến Thành, Quận 1, Hồ Chí Minh',
        },
      ]);
      expect(calls[0].o.headers['X-Goog-Api-Key']).toBe('k-test');
      expect(await deliveryQuote(s[0].place_id, s[0].address)).toMatchObject({
        address: s[0].address,
        km: 3.1,
        minutes: 9,
        fee: 22000,
      });
      const body = JSON.parse(calls[1].o.body);
      expect(body).toMatchObject({ travelMode: 'TWO_WHEELER', destination: { placeId: 'ChIJ142' } });
      broken = true;
      expect((await suggestPlaces('Chợ Bến Thành'))[0].place_id).toMatch(/^osm:/);
    } finally {
      delete process.env.GOOGLE_MAPS_API_KEY;
    }
  });
  it('/version cho biết bản đang chạy', async () => {
    expect((await app.inject({ url: '/version' })).json()).toMatchObject({
      commit: 'local',
      ai: expect.any(String),
      last_error: null,
    });
  });
  it('trang + chatos.js/css gửi cache-control: no-cache → sửa xong, tải lại là có bản mới', async () => {
    for (const u of ['/', '/chatos.js', '/chatos.css'])
      expect((await app.inject({ url: u })).headers['cache-control']).toBe('no-cache');
  });
  it('bản đồ chặn máy chủ → báo link cần lấy; trình duyệt gửi dữ liệu lấy giúp → máy chủ tìm + tính km như thường', async () => {
    globalThis.fetch = vi.fn(async () => new Response('', { status: 403 })) as any; // máy chủ bị chặn hết
    const ask = async (url: string, payload: any) => app.inject({ method: 'POST', url, headers: H, payload });
    let r = await ask('/api/v1/inbox/maps/suggest', { q: 'Chợ Bến Thành' });
    expect(r.statusCode).toBe(502);
    const need = r.json().need as string[];
    expect(need.map((u) => new URL(u).host)).toEqual(['photon.komoot.io', 'nominatim.openstreetmap.org']);
    const fetched = {
      [need[0]!]: {
        features: [
          {
            properties: { countrycode: 'VN', name: 'Chợ Bến Thành', street: 'Lê Lợi', city: 'Hồ Chí Minh' },
            geometry: { coordinates: [106.698, 10.772] },
          },
        ],
      },
      [need[1]!]: null,
    };
    r = await ask('/api/v1/inbox/maps/suggest', { q: 'Chợ Bến Thành', fetched });
    expect(r.statusCode).toBe(200);
    const s = r.json()[0];
    expect(s).toMatchObject({ place_id: 'osm:10.772,106.698', main: 'Lê Lợi' });
    r = await ask('/api/v1/inbox/maps/quote', { place_id: s.place_id, address: s.address });
    const route = r.json().need[0];
    expect(new URL(route).host).toBe('router.project-osrm.org');
    r = await ask('/api/v1/inbox/maps/quote', {
      place_id: s.place_id,
      address: s.address,
      fetched: { [route]: { routes: [{ distance: 2500, duration: 420 }] } },
    });
    expect(r.json()).toMatchObject({ km: 2.5, minutes: 7, fee: 19000 });
    expect(
      (
        await ask('/api/v1/inbox/maps/suggest', {
          q: 'Chợ Bến Thành',
          fetched: { [need[0]!]: null, [need[1]!]: null },
        })
      ).json(),
    ).toMatchObject({ error: expect.stringContaining('Bản đồ') }); // trình duyệt cũng không lấy được → báo lỗi, không lặp mãi
  });
  it('Photon chặn máy chủ (403) → thử lại rồi tìm bằng Nominatim', async () => {
    const { suggestPlaces } = await import('../src/svc/shipping/maps.js');
    const hosts: string[] = [];
    globalThis.fetch = vi.fn(async (url: any) => {
      const u = new URL(String(url));
      hosts.push(u.host);
      if (u.host === 'photon.komoot.io') return new Response('{}', { status: 403 });
      return new Response(
        JSON.stringify([
          {
            lat: '10.7553',
            lon: '106.6741',
            name: 'Gia Bảo',
            address: {
              house_number: '383',
              road: 'Nguyễn Trãi',
              suburb: 'Phường An Đông',
              city: 'Thành phố Hồ Chí Minh',
            },
          },
        ]),
        { status: 200 },
      );
    }) as any;
    const s = await suggestPlaces('Gia Bảo Nguyễn Trãi');
    expect(hosts).toEqual(['photon.komoot.io', 'photon.komoot.io', 'nominatim.openstreetmap.org']);
    expect(s[0]).toMatchObject({
      place_id: 'osm:10.7553,106.6741',
      main: '383 Nguyễn Trãi',
      secondary: 'Gia Bảo, Phường An Đông, Thành phố Hồ Chí Minh',
    });
  });
  it('miễn phí mà chính xác: dán link Google Maps / toạ độ → đúng vị trí ghim; số nhà chưa có → ước lượng giữa 2 số cùng dãy', async () => {
    const { suggestPlaces, coordsIn, expandGoogleMapsLink, isGoogleMapsUrl } = await import('../src/svc/shipping/maps.js');
    expect(
      coordsIn(
        'https://www.google.com/maps/place/X/@10.77,106.69,17z/data=!4m6!3m5!8m2!3d10.772542!4d106.698021',
      ),
    ).toEqual({ lat: 10.772542, lon: 106.698021 }); // lấy điểm ghim, không lấy tâm khung nhìn
    expect(coordsIn('https://maps.google.com/?q=10.7553,106.6741')).toEqual({ lat: 10.7553, lon: 106.6741 });
    expect(coordsIn('10.7553, 106.6741')).toEqual({ lat: 10.7553, lon: 106.6741 });
    expect(coordsIn('48.8584, 2.2945')).toEqual({ lat: 48.8584, lon: 2.2945 }); // mọi nước (Paris)
    expect(coordsIn('123.4567, 2.2945')).toBeNull(); // vĩ độ không có thật
    expect(() => coordsIn('https://maps.google.com/?q=%E0%A4%A')).not.toThrow(); // percent escape lỗi không làm hỏng API
    expect(isGoogleMapsUrl('https://maps.app.goo.gl/AbC123')).toBe(true);
    expect(isGoogleMapsUrl('https://www.google.com/maps?q=1,2')).toBe(true);
    expect(isGoogleMapsUrl('https://google.com@127.0.0.1/admin')).toBe(false);
    expect(isGoogleMapsUrl('https://google.com.evil.example/maps')).toBe(false);
    expect(isGoogleMapsUrl('https://maps.google.evil.example/maps')).toBe(false);
    let redirectCalls = 0;
    const expanded = await expandGoogleMapsLink('https://maps.app.goo.gl/AbC123', async () => {
      redirectCalls++;
      return {
        statusCode: 302,
        location: 'https://www.google.com/maps/place/Nha/data=!3d10.761!4d106.682',
        body: Buffer.alloc(0),
      };
    });
    expect(coordsIn(expanded)).toEqual({ lat: 10.761, lon: 106.682 });
    expect(redirectCalls).toBe(1);
    let unsafeRedirectCalls = 0;
    const blockedRedirect = await expandGoogleMapsLink('https://maps.app.goo.gl/AbC123', async () => {
      unsafeRedirectCalls++;
      return { statusCode: 302, location: 'https://127.0.0.1/admin', body: Buffer.alloc(0) };
    });
    expect(blockedRedirect).toBe('https://maps.app.goo.gl/AbC123');
    expect(unsafeRedirectCalls).toBe(1); // redirect sang host không thuộc Google không được request tiếp
    const unsafeLink = await expandGoogleMapsLink('https://google.com@127.0.0.1/admin', async () => {
      unsafeRedirectCalls++;
      return { statusCode: 302, location: null, body: Buffer.alloc(0) };
    });
    expect(unsafeLink).toBe('https://google.com@127.0.0.1/admin');
    expect(unsafeRedirectCalls).toBe(1); // URL giả mạo bị từ chối trước request
    const seen: string[] = [];
    globalThis.fetch = vi.fn(async (url: any) => {
      const u = String(url);
      seen.push(u);
      const ok = (j: any) => new Response(JSON.stringify(j), { status: 200 });
      if (u.includes('/reverse?'))
        return ok({
          display_name: '383, Nguyễn Trãi, Phường An Đông, Thành phố Hồ Chí Minh, 72721, Việt Nam',
        });
      if (u.includes('photon'))
        return ok({
          features: [375, 391, 384].map((n, i) => ({
            properties: {
              countrycode: 'VN',
              housenumber: String(n),
              street: 'Nguyễn Trãi',
              city: 'Hồ Chí Minh',
            },
            geometry: { coordinates: [106.67 + i * 0.008, 10.75 + i * 0.008] },
          })),
        });
      return new Response('{}', { status: 404 });
    }) as any;
    const pin = await suggestPlaces('khách gửi nè https://www.google.com/maps/place/Nha/data=!3d10.761!4d106.682');
    expect(pin).toEqual([
      {
        place_id: 'osm:10.761,106.682',
        main: '📍 Vị trí chính xác (đã ghim)',
        secondary: '383, Nguyễn Trãi, Phường An Đông, Thành phố Hồ Chí Minh',
        address: '383, Nguyễn Trãi, Phường An Đông, Thành phố Hồ Chí Minh, Việt Nam',
      },
    ]);
    const s = await suggestPlaces('383 Nguyễn Trãi');
    expect(s[0]).toMatchObject({ main: '383 Nguyễn Trãi', place_id: 'osm:10.754,106.674' }); // 375 → 391 (bỏ 384 khác dãy): 383 ở giữa
    expect(s[0].secondary).toContain('số 375 và 391');
  });
  it('bản đồ toàn cầu: tìm được nước khác; xa quá 50 km → ngoài vùng giao, không tính tiền, AI không báo phí', async () => {
    const { suggestPlaces, deliveryQuote, quoteAddress } = await import('../src/svc/shipping/maps.js');
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (url: any) => {
      const u = String(url);
      calls.push(u);
      if (u.includes('photon'))
        return new Response(
          JSON.stringify({
            features: [
              {
                properties: { countrycode: 'FR', country: 'France', name: 'Tour Eiffel', city: 'Paris' },
                geometry: { coordinates: [2.2945, 48.8584] },
              },
            ],
          }),
          { status: 200 },
        );
      return new Response('{}', { status: 404 });
    }) as any;
    const s = await suggestPlaces('Tour Eiffel');
    expect(s).toEqual([
      {
        place_id: 'osm:48.8584,2.2945',
        main: 'Tour Eiffel',
        secondary: 'Paris',
        address: 'Tour Eiffel, Paris, France',
      },
    ]);
    const q = await deliveryQuote(s[0].place_id, s[0].address);
    expect(q).toMatchObject({
      fee: null,
      out_of_zone: true,
      straight_line: true,
      minutes: null,
      to: { lat: 48.8584 },
    });
    expect(q.km).toBeGreaterThan(10000); // ~10.000 km đường chim bay TP.HCM → Paris
    expect(calls.some((u) => u.includes('osrm'))).toBe(false); // không hỏi đường xuyên lục địa
    expect(await quoteAddress('Tour Eiffel')).toMatchObject({ fee: null, out_of_zone: true });
    // trong nước nhưng quá 50 km đường đi (Vũng Tàu) → cũng ngoài vùng giao
    globalThis.fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ routes: [{ distance: 62000, duration: 5400 }] }), { status: 200 }),
    ) as any;
    expect(await deliveryQuote('osm:10.6,107.0', 'Bà Rịa')).toMatchObject({
      km: 62,
      minutes: 90,
      fee: null,
      out_of_zone: true,
    });
  });

  it('chỉ có quận / phường → chưa đủ tính phí ship; có số nhà / toà nhà thì được', async () => {
    const { vagueAddress } = await import('../src/svc/shipping/maps.js');
    for (const t of [
      'q7',
      'Quận 7',
      'ship qua q7 dc hok',
      'Quận Bình Thạnh',
      'Thủ Đức',
      'phường Bến Thành, quận 1',
      'TP HCM',
    ])
      expect(vagueAddress(t), t).toBe(true);
    for (const t of [
      '142 Lê Lợi, Quận 1',
      '25 Lê Thánh Tôn Q1',
      'Landmark 81',
      'chung cư Sunrise City quận 7',
      'Bệnh viện Chợ Rẫy',
    ])
      expect(vagueAddress(t), t).toBe(false);
  });
  it('gõ số nhà + tên đường mà bản đồ không có số nhà → gợi ý đầu là đúng chữ đã gõ; bỏ gợi ý sai tên đường', async () => {
    const { suggestPlaces, splitAddress } = await import('../src/svc/shipping/maps.js');
    expect(splitAddress('142 Lê Lợi Bến Thành')).toMatchObject({ number: '142', street: 'Lê Lợi Bến Thành' });
    expect(splitAddress('12/3 Trần Hưng Đạo, Q5')).toEqual({ number: '12/3', street: 'Trần Hưng Đạo' });
    expect(splitAddress('142 le loi quan 1')).toEqual({ number: '142', street: 'le loi' });
    expect(splitAddress('Landmark 81')).toBeNull();
    globalThis.fetch = vi.fn(async (url: any) => {
      const q = new URL(String(url)).searchParams.get('q') || '';
      const f = (street: string, hn: string | undefined, lon: number, lat: number, district: string) => ({
        properties: { countrycode: 'VN', housenumber: hn, street, district, city: 'Thành phố Hồ Chí Minh' },
        geometry: { coordinates: [lon, lat] },
      });
      return new Response(
        JSON.stringify({
          features: q.startsWith('25')
            ? [f('Đường Lê Duẩn', '25', 106.7, 10.78, 'Sài Gòn')]
            : [
                f('Lê Thánh Tôn', undefined, 106.701, 10.776, 'Bến Thành'),
                f('Lê Thánh Tôn', undefined, 106.8, 10.9, 'Thủ Đức'),
              ],
        }),
        { status: 200 },
      );
    }) as any;
    const s = await suggestPlaces('25 Lê Thánh Tôn, Bến Nghé, Quận 1');
    expect(s[0]).toMatchObject({
      main: '25 Lê Thánh Tôn, Bến Nghé, Quận 1',
      address: '25 Lê Thánh Tôn, Bến Nghé, Quận 1',
      place_id: 'osm:10.776,106.701',
    }); // đoạn đường gần quán
    expect(s[0].secondary).toContain('gần đúng');
    expect(s.some((x: any) => x.main.includes('Lê Duẩn'))).toBe(false);
  });
  it('tra địa chỉ cả câu không khớp (tên phường/quận cũ) → thử lại với "số nhà + tên đường"; vẫn không đoán', async () => {
    const asked: string[] = [];
    globalThis.fetch = vi.fn(async (url: any) => {
      const u = String(url);
      const ok = (j: any) =>
        new Response(JSON.stringify(j), { status: 200, headers: { 'content-type': 'application/json' } });
      if (u.includes('photon.komoot.io')) {
        const q = new URL(u).searchParams.get('q') || '';
        asked.push(q);
        return ok({
          features: [
            q === '25 Lê Thánh Tôn'
              ? {
                  properties: {
                    countrycode: 'VN',
                    housenumber: '25',
                    street: 'Lê Thánh Tôn',
                    city: 'Thành phố Hồ Chí Minh',
                  },
                  geometry: { coordinates: [106.7, 10.777] },
                }
              : {
                  properties: {
                    countrycode: 'VN',
                    housenumber: '25',
                    street: 'Đường Lê Duẩn',
                    city: 'Thành phố Hồ Chí Minh',
                  },
                  geometry: { coordinates: [106.699, 10.781] },
                },
          ],
        });
      }
      if (u.includes('router.project-osrm.org'))
        return ok({ code: 'Ok', routes: [{ distance: 2500, duration: 300 }] });
      return new Response('{}', { status: 404 });
    }) as any;
    const { quoteAddress } = await import('../src/svc/shipping/maps.js');
    expect(await quoteAddress('25 Lê Thánh Tôn, Bến Nghé, Quận 1')).toMatchObject({
      km: 2.5,
      matched: expect.stringMatching(/^25 Lê Thánh Tôn/),
    });
    expect(asked).toEqual([
      '25 Lê Thánh Tôn, Bến Nghé, Quận 1',
      'Lê Thánh Tôn, Bến Nghé, Quận 1',
      '25 Lê Thánh Tôn',
      'Lê Thánh Tôn',
    ]); // AI không lấy vị trí gần đúng
    expect(await quoteAddress('99 Hai Bà Trưng, Quận 1')).toBeNull(); // chỉ có "Lê Duẩn" → không đoán
  });

  it('đơn lưu số km; đổi địa chỉ tay mà không kèm km thì xoá km cũ', async () => {
    const id = (
      await query<any>(
        "insert into svc_inbox.conversations(property_id,channel,external_user_id) values('10000000-0000-4000-8000-000000000001','web',$1) returning id",
        ['km-' + crypto.randomUUID()],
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
          items: [{ menu_item_id: menu[0].id, qty: 1 }],
          guest_name: 'Lan',
          guest_phone: '0901234567',
          address: '1 Lê Lợi',
        },
      })
    ).json();
    const a = (
      await app.inject({
        method: 'PATCH',
        url: `/api/v1/inbox/orders/${o.id}`,
        headers: H,
        payload: { address: '142 Lê Lợi, Q1', delivery_fee: 28000, delivery_km: 4.3 },
      })
    ).json();
    expect(a).toMatchObject({ address: '142 Lê Lợi, Q1', delivery_fee: 28000, delivery_km: 4.3 });
    expect(
      (await app.inject({ url: `/api/v1/inbox/conversations/${id}/fnb`, headers: H })).json().order
        .delivery_km,
    ).toBe(4.3); // tải lại vẫn còn
    expect(
      (
        await app.inject({
          method: 'PATCH',
          url: `/api/v1/inbox/orders/${o.id}`,
          headers: H,
          payload: { address: '9 Hàm Nghi' },
        })
      ).json().delivery_km,
    ).toBeNull();
    // nhân viên lên đơn kèm tiền ship theo km đã chọn trên bản đồ
    const o2 = (
      await app.inject({
        method: 'POST',
        url: `/api/v1/inbox/conversations/${id}/orders`,
        headers: H,
        payload: {
          fulfillment: 'delivery',
          items: [{ menu_item_id: menu[0].id, qty: 1 }],
          guest_name: 'Lan',
          guest_phone: '0901234567',
          address: '142 Lê Lợi, Q1',
          delivery_fee: 28000,
          delivery_km: 4.3,
        },
      })
    ).json();
    expect(o2).toMatchObject({ delivery_fee: 28000, delivery_km: 4.3, total: o2.subtotal });
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/inbox/conversations/${id}/orders`,
          headers: H,
          payload: {
            fulfillment: 'delivery',
            items: [{ menu_item_id: menu[0].id, qty: 1 }],
            guest_name: 'Lan',
            guest_phone: '0901234567',
            address: 'x',
            delivery_fee: -5,
          },
        })
      ).statusCode,
    ).toBe(400);
  });
});

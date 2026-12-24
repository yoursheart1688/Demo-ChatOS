// Shipping-service: API gợi ý địa chỉ + báo giá ship trên bản đồ (OpenStreetMap / Google Maps).
import type { FastifyInstance } from 'fastify';
import { staffOnly as staff, run } from '../../shared/http.js';
import { suggestPlaces, deliveryQuote, withBrowserHelp } from './maps.js';

// Bản đồ giao hàng (OpenStreetMap): gợi ý địa chỉ khách → quãng đường từ quán + tiền ship theo kiểu Grab
export async function registerShippingRoutes(app: FastifyInstance) {
  app.get('/api/v1/inbox/maps/suggest', async (r: any, p) => {
    if (!staff(r, p)) return;
    return run(p, () => suggestPlaces(String(r.query?.q || '')));
  });
  app.get('/api/v1/inbox/maps/quote', async (r: any, p) => {
    if (!staff(r, p)) return;
    return run(p, () => deliveryQuote(String(r.query?.place_id || ''), String(r.query?.address || '')));
  });
  // bản đồ chặn máy chủ → trả {need:[link]} (mã 502); trình duyệt lấy giúp rồi gửi lại {fetched:{link:json}} qua POST
  const helped = async (p: any, fetched: any, fn: () => Promise<any>) =>
    run(p, async () => {
      const out: any = await withBrowserHelp(fetched, fn);
      return out && out.need ? p.code(502).send(out) : out;
    });
  app.post('/api/v1/inbox/maps/suggest', async (r: any, p) => {
    if (!staff(r, p)) return;
    return helped(p, r.body?.fetched, () => suggestPlaces(String(r.body?.q || '')));
  });
  app.post('/api/v1/inbox/maps/quote', async (r: any, p) => {
    if (!staff(r, p)) return;
    return helped(p, r.body?.fetched, () =>
      deliveryQuote(String(r.body?.place_id || ''), String(r.body?.address || '')),
    );
  });
}

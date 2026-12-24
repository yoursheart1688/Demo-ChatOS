// Shop-service: API thực đơn và thông tin quán cho trang nhân viên.
import type { FastifyInstance } from 'fastify';
import { staffOnly as staff, run } from '../../shared/http.js';
import { getMenu, getShop } from './shop.js';
import { SHIP_PRICE } from '../shipping/index.js';

export async function registerShopRoutes(app: FastifyInstance, property: any) {
  app.get('/api/v1/inbox/menu', async (r: any, p) => {
    if (!staff(r, p)) return;
    return getMenu(property.id);
  });
  const shopRow = async () => {
    const s = await getShop(property.id);
    return {
      name: s.name,
      address: s.address,
      open_time: s.open_time,
      close_time: s.close_time,
      delivery_fee: s.delivery_fee,
    };
  };
  app.get('/api/v1/inbox/shop', async (r: any, p) => {
    if (!staff(r, p)) return;
    return { ...(await shopRow()), ship_price: SHIP_PRICE };
  });
}

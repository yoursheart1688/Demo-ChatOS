// Order-service: API lên đơn và sửa đơn (trạng thái, món, địa chỉ, shipper, tiền ship), chỉ nhân viên.
import type { FastifyInstance } from 'fastify';
import { staffOnly as staff, run } from '../../shared/http.js';
import { createOrder, updateOrder } from './order.js';
import { getConversationOf } from '../inbox/index.js';

export async function registerOrderRoutes(app: FastifyInstance, property: any) {
  const conv = (id: string) => getConversationOf(property.id, id);
  app.post('/api/v1/inbox/conversations/:id/orders', async (r: any, p) => {
    if (!staff(r, p)) return;
    const c = await conv(r.params.id);
    if (!c) return p.code(404).send({ error: 'Conversation not found' });
    return run(p, async () =>
      p
        .code(201)
        .send(
          await createOrder(
            property.id,
            { ...(r.body || {}), conversation_id: c.id, source: 'staff' },
            { delivery_fee: r.body?.delivery_fee, delivery_km: r.body?.delivery_km },
          ),
        ),
    );
  });
  app.patch('/api/v1/inbox/orders/:id', async (r: any, p) => {
    if (!staff(r, p)) return;
    return run(p, () => updateOrder(property.id, r.params.id, r.body || {}));
  });
}

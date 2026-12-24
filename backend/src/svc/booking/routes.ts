// Booking-service: API tìm bàn trống, giữ bàn, đổi trạng thái đặt bàn (chỉ nhân viên).
import type { FastifyInstance } from 'fastify';
import { staffOnly as staff, run } from '../../shared/http.js';
import { checkTables, bookTable, updateBooking } from './booking.js';
import { getConversationOf } from '../inbox/index.js';

export async function registerBookingRoutes(app: FastifyInstance, property: any) {
  const conv = (id: string) => getConversationOf(property.id, id);
  app.get('/api/v1/inbox/tables', async (r: any, p) => {
    if (!staff(r, p)) return;
    const { date, time, party_size, area } = r.query || {};
    return run(p, () => checkTables(property.id, date, time, Number(party_size), area || undefined));
  });
  app.post('/api/v1/inbox/conversations/:id/bookings', async (r: any, p) => {
    if (!staff(r, p)) return;
    const c = await conv(r.params.id);
    if (!c) return p.code(404).send({ error: 'Conversation not found' });
    return run(p, async () =>
      p
        .code(201)
        .send(await bookTable(property.id, { ...(r.body || {}), conversation_id: c.id, source: 'staff' })),
    );
  });
  app.patch('/api/v1/inbox/bookings/:id', async (r: any, p) => {
    if (!staff(r, p)) return;
    return run(p, () => updateBooking(property.id, r.params.id, r.body || {}));
  });
}

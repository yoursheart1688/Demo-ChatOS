// API gateway: endpoint gộp dữ liệu của nhiều service (không đọc database trực tiếp).
import type { FastifyInstance } from 'fastify';
import { staffOnly as staff } from '../shared/http.js';
import { getConversationOf } from '../svc/inbox/index.js';
import { latestOrder } from '../svc/order/index.js';
import { latestBooking } from '../svc/booking/index.js';

// Đơn + đặt bàn mới nhất của 1 hội thoại: gộp kết quả của order-service và booking-service
export async function latestForConversation(conversationId: string) {
  return { order: await latestOrder(conversationId), booking: await latestBooking(conversationId) };
}

export async function registerGatewayRoutes(app: FastifyInstance, property: any) {
  // đơn + đặt bàn mới nhất của cuộc chat (panel hiện sau khi nhân viên bấm "Tích hợp")
  app.get('/api/v1/inbox/conversations/:id/fnb', async (r: any, p) => {
    if (!staff(r, p)) return;
    const c = await getConversationOf(property.id, r.params.id);
    if (!c) return p.code(404).send({ error: 'Conversation not found' });
    return latestForConversation(c.id);
  });
}

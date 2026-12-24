// Hồ sơ khách cho panel "Tích hợp" (nhân viên): đọc và lưu họ tên, SĐT, quốc gia, địa chỉ, ghi chú.
import { isStaffRequest } from '../../shared/http.js';
import type { FastifyInstance } from 'fastify';
import { getConversationOf } from '../inbox/index.js';
import { ensureProfile, mergeProfile, profilePayload, purgePrivateFiles } from './profile.js';

export async function registerIntegrationRoutes(app: FastifyInstance, property: any) {
  const staff = (r: any, p: any) => {
    if (!isStaffRequest(r)) {
      p.code(401).send({ error: 'Unauthorized' });
      return false;
    }
    return true;
  };
  const conv = async (id: string) => getConversationOf(property.id, id);
  app.get('/api/v1/inbox/conversations/:id/profile', async (r: any, p) => {
    if (!staff(r, p)) return;
    const c = await conv(r.params.id);
    if (!c) return p.code(404).send({ error: 'Conversation not found' });
    return profilePayload(await ensureProfile(c.id, property.id));
  });
  app.put('/api/v1/inbox/conversations/:id/profile', async (r: any, p) => {
    if (!staff(r, p)) return;
    const c = await conv(r.params.id);
    if (!c) return p.code(404).send({ error: 'Conversation not found' });
    const b = r.body || {};
    if (b.country && !/^[A-Za-z]{2}$/.test(b.country))
      return p.code(400).send({ error: 'country must be ISO-3166 alpha-2' });
    return profilePayload(await mergeProfile(c.id, property.id, b, 'staff'));
  });
  // ảnh giấy tờ cũ (bản khách sạn) vẫn được xoá đúng hạn lưu trữ
  void purgePrivateFiles();
  const timer = setInterval(() => void purgePrivateFiles(), 3600_000);
  timer.unref();
}

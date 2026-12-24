// AI-service: câu khách hỏi mà AI chưa biết → chủ quán trả lời một lần, AI học, nhân viên bấm gửi cho khách.
import type { FastifyInstance } from 'fastify';
import { isStaffRequest } from '../../shared/http.js';
import { withConversationLock } from '../../db.js';
import { openQuestions, answerOpenQuestion, answeredQuestion } from './knowledge.js';
import { conversationsByIds, getConversation, sendOutbound } from '../inbox/index.js';

export async function registerAiRoutes(app: FastifyInstance, property: any) {
  const guard = (req: any, reply: any) => {
    if (!isStaffRequest(req)) {
      reply.code(401).send({ error: 'Unauthorized' });
      return false;
    }
    return true;
  };
  app.get('/api/v1/inbox/open-questions', async (req: any, reply) => {
    if (!guard(req, reply)) return;
    const qs = await openQuestions(property.id);
    const cs = await conversationsByIds(qs.map((q: any) => q.conversation_id));
    return qs
      .filter((q: any) => cs.has(q.conversation_id))
      .map((q: any) => ({
        ...q,
        guest_display_name: cs.get(q.conversation_id).guest_display_name,
        channel: cs.get(q.conversation_id).channel,
      }));
  });
  // Lưu câu trả lời của chủ nhà vào kb_chunks; các câu đang mở cùng chủ đề (trừ 'khac') được đóng luôn — chủ nhà chỉ trả lời một lần.
  app.post('/api/v1/inbox/open-questions/:id/answer', async (req: any, reply) => {
    if (!guard(req, reply)) return;
    const answer = String(req.body?.answer || '').trim();
    if (!answer) return reply.code(400).send({ error: 'answer is required' });
    const r = await answerOpenQuestion(property.id, req.params.id, answer);
    if (!r) return reply.code(404).send({ error: 'Question not found' });
    return r;
  });
  // Chỉ gửi khi nhân viên bấm "Gửi cho khách".
  app.post('/api/v1/inbox/open-questions/:id/send', async (req: any, reply) => {
    if (!guard(req, reply)) return;
    const q = await answeredQuestion(property.id, req.params.id);
    if (!q) return reply.code(404).send({ error: 'Answered question not found' });
    const c = await getConversation(q.conversation_id);
    const sent = await withConversationLock(c.id, () => sendOutbound(c, q.answer, 'staff', null));
    return reply.code(sent.delivery_status === 'failed' ? 502 : 201).send(sent);
  });
}

// Inbox-service: chép lời tin nhắn thoại của khách thành chữ (để nhân viên đọc và AI hiểu).
import { readFileRow } from '../../shared/file-store.js';
import { query } from '../../db.js';
import { broadcast } from '../../shared/events.js';
import { findMedia } from './media.js';
import { fetchSafeExternalUrl } from '../../shared/security.js';
import { reserveAiOperationQuota, recordAiUsage } from '../tenant/tenant.js';

// Chép lời tin nhắn thoại (speech-to-text).
// OPENAI_API_KEY → endpoint /audio/transcriptions kiểu OpenAI (OpenAI Whisper, hoặc FreeLLMAPI qua OPENAI_BASE_URL);
// không có thì GEMINI_API_KEY → Gemini nghe file âm thanh. Không có khoá nào → null (không bịa lời).

export async function transcribeAudio(data: Buffer, mime: string, name: string): Promise<string | null> {
  if (process.env.OPENAI_API_KEY) {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(data)], { type: mime }), name);
    form.append('model', process.env.TRANSCRIBE_MODEL || 'whisper-1');
    form.append('response_format', 'json');
    const r = await fetch(
      (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1') + '/audio/transcriptions',
      {
        method: 'POST',
        headers: { authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
        body: form,
        signal: AbortSignal.timeout(60_000),
      },
    );
    if (!r.ok) throw new Error(`Transcription provider HTTP ${r.status}`);
    const d: any = await r.json();
    return typeof d.text === 'string' ? d.text.trim() : null;
  }
  const geminiKey = process.env.GEMINI_API_KEY || process.env.GCP_API_KEY;
  if (geminiKey) {
    const model = process.env.TRANSCRIBE_MODEL || 'gemini-3.5-flash-lite';
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': geminiKey },
        signal: AbortSignal.timeout(60_000),
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { inline_data: { mime_type: mime, data: data.toString('base64') } },
                {
                  text: 'Chép lại nguyên văn lời nói trong đoạn âm thanh, giữ đúng ngôn ngữ người nói. Chỉ trả về lời nói; nếu không nghe được lời nào thì trả về chuỗi rỗng.',
                },
              ],
            },
          ],
        }),
      },
    );
    if (!r.ok) throw new Error(`Transcription provider HTTP ${r.status}`);
    const d: any = await r.json();
    return String(d.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
  }
  return null;
}

const isAudio = (a: any) => a && (a.type === 'audio' || /^audio\//.test(String(a.mime || '')));
async function audioBytes(a: any): Promise<{ data: Buffer; mime: string; name: string } | null> {
  const url = String(a.url || a.payload?.url || '');
  if (url.startsWith('/media/')) {
    const m = await findMedia(url.split('/').pop() || '');
    if (!m) return null;
    return { data: await readFileRow(m), mime: m.mime, name: m.original_filename || 'voice.webm' };
  }
  if (/^https:\/\//i.test(url)) {
    try {
      const downloaded = await fetchSafeExternalUrl(url, { maxBytes: 25 * 1024 * 1024, timeoutMs: 30_000 });
      const mime = downloaded.mime || 'audio/mpeg';
      return { data: downloaded.data, mime, name: 'voice.' + (mime.split('/')[1] || 'mp3') };
    } catch {
      return null; // chặn localhost, mạng nội bộ, DNS rebinding và file vượt giới hạn
    }
  }
  return null;
}

// Chép lời mọi tin thoại chưa có lời trong hội thoại. Kết quả provider không chắc chắn được giữ trạng thái unknown; không tự gọi lại mù để tránh tính phí trùng.
export async function transcribePending(conversationId: string, transcribe = transcribeAudio) {
  const propertyId = (await query<any>('select property_id from svc_inbox.conversations where id=$1', [conversationId])).rows[0]?.property_id;
  const rows = (
    await query<any>(
      "select id,attachments from svc_inbox.messages where conversation_id=$1 and transcript is null and attachments::text ilike '%audio%' order by created_at,id",
      [conversationId],
    )
  ).rows;
  const pending = rows.filter((r) => (Array.isArray(r.attachments) ? r.attachments : []).some(isAudio));
  const out = { done: 0, failed: 0, missingProvider: 0, quotaExceeded: 0 };
  for (const row of pending) {
    let activeReservation: string | null = null;
    try {
      const parts: string[] = [];
      let missing = false;
      let audioIndex = 0;
      for (const a of row.attachments.filter(isAudio)) {
        if (!(process.env.OPENAI_API_KEY || process.env.GEMINI_API_KEY || process.env.GCP_API_KEY)) {
          out.missingProvider++;
          missing = true;
          break;
        }
        const audio = await audioBytes(a);
        if (!audio) throw new Error('audio not found');
        const idempotencyKey = `ai_transcription:${conversationId}:${row.id}:${audioIndex++}`;
        const allowed = propertyId && await reserveAiOperationQuota(propertyId, 'transcription', idempotencyKey, {
          conversationId, messageId: row.id, audioBytes: audio.data.length,
        });
        if (!allowed) { out.quotaExceeded++; missing = true; break; }
        activeReservation = idempotencyKey;
        const text = await transcribe(audio.data, audio.mime, audio.name);
        const provider = process.env.OPENAI_API_KEY ? 'openai' : process.env.GEMINI_API_KEY || process.env.GCP_API_KEY ? 'gemini' : 'none';
        const model = process.env.TRANSCRIBE_MODEL || (provider === 'openai' ? 'whisper-1' : 'gemini-3.5-flash-lite');
        await recordAiUsage({ propertyId: propertyId!, idempotencyKey, provider, model,
          audioBytes: audio.data.length, conversationId, messageId: row.id,
          metadata: { metering: 'audio_bytes', mime: audio.mime },
        });
        if (text === null) {
          missing = true;
          break;
        }
        if (text) parts.push(text);
      }
      if (missing) {
        out.missingProvider++;
        continue;
      }
      const saved = (
        await query<any>(
          'update svc_inbox.messages set transcript=$2 where id=$1 returning id,conversation_id,role,content,translation_vi,transcript,direction,external_message_id,delivery_status,error,attachments,sender_name,reply_to_message_id,created_at',
          [row.id, parts.join(' ')],
        )
      ).rows[0];
      if (saved && propertyId) await broadcast('message.updated', saved, propertyId);
      out.done++;
    } catch (error) {
      console.error('Voice transcription failed', error);
      if (propertyId && activeReservation) {
        try {
          const prior = (await query<any>(
            'select status from svc_platform.ai_usage_events where property_id=$1 and idempotency_key=$2 limit 1',
            [propertyId, activeReservation],
          )).rows[0];
          if (prior?.status === 'reserved') {
            const provider = process.env.OPENAI_API_KEY ? 'openai' : process.env.GEMINI_API_KEY || process.env.GCP_API_KEY ? 'gemini' : 'unknown';
            await recordAiUsage({ propertyId, idempotencyKey: activeReservation, provider,
              model: process.env.TRANSCRIBE_MODEL || 'provider-default', conversationId, messageId: row.id,
              status: 'unknown', metadata: { error: String(error).slice(0, 500), outcome: 'provider_or_pipeline_uncertain' } });
          }
        } catch (ledgerError) {
          console.error('Transcription usage uncertainty write failed', ledgerError);
        }
      }
      out.failed++;
    }
  }
  return out;
}

// Inbox-service: dịch tin của khách nước ngoài sang tiếng Việt, dịch câu trả lời sang ngôn ngữ của khách.
import { query } from '../../db.js';
import { broadcast } from '../../shared/events.js';
import { reserveAiOperationQuota, recordAiUsage } from '../tenant/index.js';

export async function translateToLanguage(text: string, language: string): Promise<string | null> {
  const target =
    language === 'vi'
      ? 'Vietnamese'
      : language === 'ko'
        ? 'Korean'
        : language === 'zh'
          ? 'Chinese'
          : language === 'ja'
            ? 'Japanese'
            : 'English';
  const prompt = `Translate this guest-facing message into natural ${target}. Keep names, numbers, links and placeholders unchanged. Return only the translation:\n\n${text}`;
  if (process.env.ANTHROPIC_API_KEY) {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': process.env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
      },
      signal: AbortSignal.timeout(30_000),
      body: JSON.stringify({
        model: process.env.LLM_MODEL || 'claude-haiku-5-5',
        max_tokens: 900,
        messages: [{ role: 'user', content: prompt }],
      }),
    });
    if (!r.ok) throw new Error('Translation provider failed');
    const d: any = await r.json();
    return d.content?.find((x: any) => x.type === 'text')?.text?.trim() || null;
  }
  if (process.env.OPENAI_API_KEY) {
    const r = await fetch(
      (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1') + '/chat/completions',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        },
        signal: AbortSignal.timeout(30_000),
        body: JSON.stringify({
          model: process.env.LLM_MODEL || 'gpt-4o-mini',
          max_tokens: 900,
          messages: [{ role: 'user', content: prompt }],
        }),
      },
    );
    if (!r.ok) throw new Error('Translation provider failed');
    const d: any = await r.json();
    return d.choices?.[0]?.message?.content?.trim() || null;
  }
  const geminiKey = process.env.GEMINI_API_KEY || process.env.GCP_API_KEY;
  if (geminiKey) {
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${process.env.LLM_MODEL || 'gemini-3.5-flash-lite'}:generateContent`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': geminiKey },
        signal: AbortSignal.timeout(30_000),
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: 900 } }),
      },
    );
    if (!r.ok) throw new Error('Translation provider failed');
    const d: any = await r.json();
    return d.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
  }
  return null;
}
export const translateToVietnamese = (text: string) => translateToLanguage(text, 'vi');
export function translateMessageInBackground(
  message: any,
  language: string,
  translate = translateToVietnamese,
): Promise<void> {
  if (
    language === 'vi' ||
    !(
      process.env.ANTHROPIC_API_KEY || process.env.OPENAI_API_KEY || process.env.GEMINI_API_KEY || process.env.GCP_API_KEY
    )
  ) return Promise.resolve();
  return (async () => {
    const propertyId = (await query<any>(
      'select property_id from svc_inbox.conversations where id=$1', [message.conversation_id],
    )).rows[0]?.property_id;
    if (!propertyId) return;
    const revision = message.edited_at ? new Date(message.edited_at).toISOString() : 'initial';
    const idempotencyKey = `ai_translation:${message.conversation_id}:${message.id}:vi:${revision}`;
    const source = String(message.content || message.transcript || '').slice(0, 5000);
    if (!source.trim()) return;
    // If a previous worker persisted the translation but crashed before settling usage,
    // do not call the provider again. The reservation will remain conservatively visible.
    const existing = await query<any>(
      `select translation_vi from svc_inbox.messages
        where id=$1 and content=$2 and transcript is not distinct from $3
          and edited_at is not distinct from $4 and recalled_at is null and hidden_at is null`,
      [message.id, message.content, message.transcript ?? null, message.edited_at ?? null],
    );
    if (!existing.rows[0] || String(existing.rows[0].translation_vi || '').trim()) return;
    const allowed = await reserveAiOperationQuota(propertyId, 'translation', idempotencyKey, {
      conversationId: message.conversation_id, messageId: message.id, language,
    });
    if (!allowed) {
      console.warn('Translation skipped: AI credit or monthly budget limit reached', { conversationId: message.conversation_id });
      return;
    }
    try {
      const translation = await translate(source);
      if (!translation) {
        await recordAiUsage({ propertyId, idempotencyKey, provider: 'none', model: 'translation-unavailable', status: 'unknown', metadata: { reason: 'empty_translation_or_provider_outcome_unknown' } });
        return;
      }
      const provider = process.env.ANTHROPIC_API_KEY ? 'anthropic' : process.env.OPENAI_API_KEY ? 'openai' : 'gemini';
      const model = process.env.LLM_MODEL || (provider === 'openai' ? 'gpt-4o-mini' : provider === 'gemini' ? 'gemini-3.5-flash-lite' : 'claude-haiku-5-5');
      // Persist the provider result before settling its usage reservation. If the worker
      // crashes after this write, a retry sees translation_vi and won't pay for a duplicate call.
      const saved = await query<any>(
        'update svc_inbox.messages set translation_vi=$2 where id=$1 and content=$3 and transcript is not distinct from $4 and edited_at is not distinct from $5 and recalled_at is null and hidden_at is null returning *',
        [message.id, translation, message.content, message.transcript ?? null, message.edited_at ?? null],
      );
      // Provider adapters do not expose token usage uniformly here; these are conservative text-token estimates.
      await recordAiUsage({ propertyId, idempotencyKey, provider, model,
        inputTokens: Math.ceil(source.length / 4), outputTokens: Math.ceil(String(translation).length / 4),
        conversationId: message.conversation_id, messageId: message.id,
        metadata: { metering: 'character_based_estimate', source_characters: source.length, output_characters: String(translation).length, result_persisted: !!saved.rows[0] },
      });
      if (saved.rows[0]) await broadcast('message.updated', saved.rows[0], propertyId);
    } catch (error) {
      await recordAiUsage({ propertyId, idempotencyKey, provider: 'unknown', model: process.env.LLM_MODEL || 'provider-default', status: 'unknown', metadata: { error: String(error).slice(0, 500) } }).catch(() => {});
      throw error;
    }
  })().catch((error) => { console.error('Message translation failed', error); });
}

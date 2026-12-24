// Channel-service: Messenger + Instagram (Meta). Kiểm tra chữ ký webhook, đọc tin đến, gửi tin đi qua Graph API.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { query } from '../../db.js';
import type { ChannelAccount, ChannelAdapter, NormalizedInbound, NormalizedReaction } from './types.js';
import { decryptSecret } from '../../shared/secrets.js';

// Cảm xúc Meta gửi về có thể chỉ ghi tên (love, like…) mà không kèm emoji
const META_REACTIONS: Record<string, string> = {
  love: '❤️',
  like: '👍',
  haha: '😆',
  smile: '😆',
  wow: '😮',
  sad: '😢',
  angry: '😠',
};

function safeEqualHex(left: string, right: string) {
  try {
    const a = Buffer.from(left, 'hex'),
      b = Buffer.from(right, 'hex');
    return a.length === b.length && timingSafeEqual(a, b);
  } catch {
    return false;
  }
}
export function metaSignature(rawBody: string, appSecret: string) {
  return createHmac('sha256', appSecret).update(rawBody, 'utf8').digest('hex');
}

export class MetaAdapter implements ChannelAdapter {
  readonly channel: 'messenger' | 'instagram';
  constructor(channel: 'messenger' | 'instagram') {
    this.channel = channel;
  }
  async verify(req: any, account: ChannelAccount) {
    const signature = String(req.headers?.['x-hub-signature-256'] || '');
    const match = signature.match(/^sha256=([a-f0-9]{64})$/i);
    const raw = String(req.rawBody ?? '');
    if (!match || !account.app_secret || !raw) return false;
    return safeEqualHex(metaSignature(raw, account.app_secret), match[1]);
  }
  parseWebhook(req: any, account: ChannelAccount): NormalizedInbound[] {
    const body = req.body || {};
    const out: NormalizedInbound[] = [];
    if (!['page', 'instagram'].includes(body.object)) return out;
    for (const entry of body.entry || []) {
      if (String(entry.id) !== String(account.external_account_id)) continue;
      for (const event of entry.messaging || []) {
        if (event.message?.is_echo || !event.message) continue;
        const message = event.message;
        out.push({
          propertyId: account.property_id,
          channel: this.channel,
          channelAccountId: account.id,
          externalUserId: String(event.sender?.id || ''),
          externalMessageId: message.mid ? String(message.mid) : null,
          text: String(message.text || ''),
          senderName: event.sender?.name || null,
          avatarUrl: event.sender?.profile_pic || null,
          attachments: (message.attachments || []).map((a: any) => ({
            type: a.type,
            url: a.payload?.url,
            payload: a.payload,
          })),
          replyToExternalId: message.reply_to?.mid || null,
          createdAt: event.timestamp ? new Date(Number(event.timestamp)) : undefined,
        });
      }
    }
    return out.filter((e) => e.externalUserId);
  }
  async send(conversation: any, text: string) {
    const account = conversation.channel_account as ChannelAccount | undefined;
    if (!account?.access_token) {
      if (process.env.NODE_ENV === 'production')
        return { status: 'failed' as const, error: 'Meta access token is not configured.' };
      console.info(`[MOCK ${this.channel}] -> ${conversation.external_user_id}: ${text}`);
      return { status: 'sent' as const };
    }
    const version = process.env.META_GRAPH_VERSION || 'v27.0';
    const host =
      this.channel === 'instagram' && process.env.INSTAGRAM_API_HOST === 'graph.instagram.com'
        ? 'https://graph.instagram.com'
        : 'https://graph.facebook.com';
    try {
      const response = await fetch(
        `${host}/${version}/${account.external_account_id}/messages?access_token=${encodeURIComponent(account.access_token)}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          signal: AbortSignal.timeout(30_000),
          body: JSON.stringify({
            recipient: { id: conversation.external_user_id },
            messaging_type: 'RESPONSE',
            message: { text },
          }),
        },
      );
      const data: any = await response.json().catch(() => ({}));
      if (!response.ok) {
        const error = data.error?.message || `Meta HTTP ${response.status}`;
        if (response.status === 429) return { status: 'failed' as const, retryable: true, error };
        if (response.status >= 500) return { status: 'unknown' as const, error };
        return { status: 'failed' as const, error };
      }
      return { status: 'sent' as const, externalMessageId: data.message_id };
    } catch (error: any) {
      return { status: 'unknown' as const, error: error.message };
    }
  }
  async sendImage(conversation: any, imageUrl: string) {
    const account = conversation.channel_account as ChannelAccount | undefined;
    if (!account?.access_token) {
      if (process.env.NODE_ENV === 'production')
        return { status: 'failed' as const, error: 'Meta access token is not configured.' };
      console.info(`[MOCK ${this.channel}] image -> ${conversation.external_user_id}: ${imageUrl}`);
      return { status: 'sent' as const };
    }
    const version = process.env.META_GRAPH_VERSION || 'v27.0',
      host =
        this.channel === 'instagram' && process.env.INSTAGRAM_API_HOST === 'graph.instagram.com'
          ? 'https://graph.instagram.com'
          : 'https://graph.facebook.com';
    try {
      const response = await fetch(
        `${host}/${version}/${account.external_account_id}/messages?access_token=${encodeURIComponent(account.access_token)}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          signal: AbortSignal.timeout(30_000),
          body: JSON.stringify({
            recipient: { id: conversation.external_user_id },
            messaging_type: 'RESPONSE',
            message: { attachment: { type: 'image', payload: { url: imageUrl, is_reusable: true } } },
          }),
        },
      );
      const data: any = await response.json().catch(() => ({}));
      if (!response.ok) {
        const error = data.error?.message || `Meta HTTP ${response.status}`;
        if (response.status === 429) return { status: 'failed' as const, retryable: true, error };
        if (response.status >= 500) return { status: 'unknown' as const, error };
        return { status: 'failed' as const, error };
      }
      return { status: 'sent' as const, externalMessageId: data.message_id };
    } catch (error: any) {
      return { status: 'unknown' as const, error: error.message };
    }
  }
  async sendAttachment(
    conversation: any,
    attachment: { url: string; name: string; mime: string; caption?: string },
  ) {
    const account = conversation.channel_account as ChannelAccount | undefined;
    if (!account?.access_token) {
      if (process.env.NODE_ENV === 'production')
        return { status: 'failed' as const, error: 'Meta access token is not configured.' };
      console.info(
        `[MOCK ${this.channel}] attachment -> ${conversation.external_user_id}: ${attachment.url}`,
      );
      return { status: 'sent' as const };
    }
    const version = process.env.META_GRAPH_VERSION || 'v27.0',
      host =
        this.channel === 'instagram' && process.env.INSTAGRAM_API_HOST === 'graph.instagram.com'
          ? 'https://graph.instagram.com'
          : 'https://graph.facebook.com',
      type = attachment.mime.startsWith('image/')
        ? 'image'
        : attachment.mime.startsWith('audio/')
          ? 'audio'
          : 'file';
    try {
      const response = await fetch(
        `${host}/${version}/${account.external_account_id}/messages?access_token=${encodeURIComponent(account.access_token)}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          signal: AbortSignal.timeout(30_000),
          body: JSON.stringify({
            recipient: { id: conversation.external_user_id },
            messaging_type: 'RESPONSE',
            message: {
              ...(attachment.caption ? { text: attachment.caption } : {}),
              attachment: { type, payload: { url: attachment.url, is_reusable: true } },
            },
          }),
        },
      );
      const data: any = await response.json().catch(() => ({}));
      if (!response.ok) {
        const error = data.error?.message || `Meta HTTP ${response.status}`;
        if (response.status === 429) return { status: 'failed' as const, retryable: true, error };
        if (response.status >= 500) return { status: 'unknown' as const, error };
        return { status: 'failed' as const, error };
      }
      return { status: 'sent' as const, externalMessageId: data.message_id };
    } catch (error: any) {
      return { status: 'unknown' as const, error: error.message };
    }
  }
  // Khách thả / bỏ cảm xúc (webhook message_reactions: phải bật mục này trong cài đặt webhook của ứng dụng Meta)
  parseReactions(req: any, account: ChannelAccount): NormalizedReaction[] {
    const body = req.body || {};
    const out: NormalizedReaction[] = [];
    if (!['page', 'instagram'].includes(body.object)) return out;
    for (const entry of body.entry || []) {
      if (String(entry.id) !== String(account.external_account_id)) continue;
      for (const event of entry.messaging || []) {
        const r = event.reaction;
        if (!r?.mid) continue;
        const emoji =
          r.action === 'unreact'
            ? null
            : String(r.emoji || META_REACTIONS[r.reaction] || '').slice(0, 16) || null;
        if (r.action !== 'unreact' && !emoji) continue;
        out.push({
          propertyId: account.property_id,
          channel: this.channel,
          channelAccountId: account.id,
          externalUserId: String(event.sender?.id || ''),
          externalMessageId: String(r.mid),
          emoji,
        });
      }
    }
    return out.filter((e) => e.externalUserId);
  }
  // Quán thả / bỏ cảm xúc lên một tin: Send API, sender_action react / unreact
  async react(conversation: any, externalMessageId: string, emoji: string | null) {
    const account = conversation.channel_account as ChannelAccount | undefined;
    if (!account?.access_token) {
      if (process.env.NODE_ENV === 'production')
        return { ok: false, error: 'Meta access token is not configured.' };
      console.info(`[MOCK ${this.channel}] react ${emoji ?? '(bỏ)'} -> ${externalMessageId}`);
      return { ok: true };
    }
    const version = process.env.META_GRAPH_VERSION || 'v27.0',
      host =
        this.channel === 'instagram' && process.env.INSTAGRAM_API_HOST === 'graph.instagram.com'
          ? 'https://graph.instagram.com'
          : 'https://graph.facebook.com';
    try {
      const response = await fetch(
        `${host}/${version}/${account.external_account_id}/messages?access_token=${encodeURIComponent(account.access_token)}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          signal: AbortSignal.timeout(30_000),
          body: JSON.stringify({
            recipient: { id: conversation.external_user_id },
            sender_action: emoji ? 'react' : 'unreact',
            payload: emoji
              ? { message_id: externalMessageId, reaction: emoji }
              : { message_id: externalMessageId },
          }),
        },
      );
      const data: any = await response.json();
      if (!response.ok) throw new Error(data.error?.message || `Meta HTTP ${response.status}`);
      return { ok: true };
    } catch (error: any) {
      return { ok: false, error: error.message };
    }
  }
}

export async function verifyMetaHandshake(queryParams: any) {
  if (
    queryParams['hub.mode'] !== 'subscribe' ||
    !queryParams['hub.verify_token'] ||
    !queryParams['hub.challenge']
  )
    return null;
  const matches = await query<any>(
    `select verify_token from svc_channel.channel_accounts where channel in ('messenger','instagram') and status='active'`,
  );
  const supplied = String(queryParams['hub.verify_token']);
  return matches.rows.some((row: any) => decryptSecret(row.verify_token) === supplied)
    ? String(queryParams['hub.challenge']) : null;
}
export async function metaAccounts(body: any) {
  const objectChannel = body?.object === 'instagram' ? 'instagram' : 'messenger';
  const ids = [...new Set((body?.entry || []).map((e: any) => String(e.id)))];
  if (!ids.length) return [];
  const rows = (await query<ChannelAccount>(
    `select id,property_id,channel,external_account_id,display_name,access_token,app_secret,verify_token,app_id,status from svc_channel.channel_accounts where channel=$1 and external_account_id=any($2::text[]) and status='active'`,
    [objectChannel, ids],
  )).rows;
  return rows.map((account) => ({ ...account,
    access_token: decryptSecret(account.access_token), app_secret: decryptSecret(account.app_secret), verify_token: decryptSecret(account.verify_token),
  }));
}

// Payment-service: lưu ảnh thẻ thanh toán (PNG) thành tệp đính kèm.
import { storeMedia } from '../inbox/index.js';

export function parsePaymentCard(dataUrl: string) {
  const match = String(dataUrl || '').match(/^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!match) throw Object.assign(new Error('Payment card must be a PNG data URL'), { statusCode: 415 });
  const data = Buffer.from(match[1], 'base64');
  if (!data.length || data.length > 2 * 1024 * 1024)
    throw Object.assign(new Error('Payment card must be up to 2 MB'), { statusCode: 413 });
  if (
    data.toString('base64').replace(/=+$/, '') !== match[1].replace(/=+$/, '') ||
    !data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  )
    throw Object.assign(new Error('Invalid PNG image'), { statusCode: 415 });
  return data;
}
export async function storePaymentCard(dataUrl: string, propertyId: string, conversationId: string) {
  return storeMedia(propertyId, conversationId, parsePaymentCard(dataUrl), 'image/png', 'qr-dat-coc.png');
}

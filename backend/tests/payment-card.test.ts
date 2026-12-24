import { describe, expect, it } from 'vitest';
import { parsePaymentCard } from '../src/svc/payment/payment-card.js';

const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.from('demo')]);
describe('payment card image validation', () => {
  it('accepts a valid PNG and preserves decoded bytes', () => {
    expect(parsePaymentCard(`data:image/png;base64,${png.toString('base64')}`)).toEqual(png);
  });
  it('rejects non-PNG and images over 2 MB', () => {
    for (const [value, statusCode] of [
      ['data:image/jpeg;base64,AAAA', 415],
      [`data:image/png;base64,${Buffer.alloc(2 * 1024 * 1024 + 1).toString('base64')}`, 413],
    ] as const) {
      try {
        parsePaymentCard(value);
        throw new Error('expected image validation to reject');
      } catch (error: any) {
        expect(error.statusCode).toBe(statusCode);
      }
    }
  });
});

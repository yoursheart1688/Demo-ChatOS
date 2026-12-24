import { describe, expect, it } from 'vitest';
import { findPhone, extractProfile } from '../src/svc/customer/profile.js';

describe('phone extraction', () => {
  it('reads Vietnamese and international numbers', () => {
    expect(findPhone('sđt của mình 0987 654 321 nhé')).toBe('+84987654321');
    expect(findPhone('call me +81 90-1234-5678')).toBe('+819012345678');
    expect(findPhone('84912345678')).toBe('+84912345678');
  });
  it('does not treat dates or counts as phone numbers', () => {
    expect(findPhone('Cho mình phòng 2 người từ 2026-12-20 đến 2026-12-22')).toBeNull();
    expect(findPhone('nhận phòng 20/12/2026 trả 22/12/2026')).toBeNull();
    expect(extractProfile('phòng 2 người từ 2026-12-20 đến 2026-12-22').phone).toBeUndefined();
  });
});

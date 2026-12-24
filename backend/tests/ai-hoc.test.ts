import { describe, expect, it } from 'vitest';
import { aiKnowledge, aiSection, systemPrompt } from '../src/svc/ai/agent.js';

describe('docs/AI-HOC.md', () => {
  it('feeds the AI prompt: rules kept, owner notes and empty sections stripped', () => {
    const k = aiKnowledge();
    expect(k).toContain('SERVICES: (1) order food online for TAKEAWAY');
    expect(k).toContain('No discounts.');
    expect(k).toContain('TABLE flow:');
    expect(k).not.toContain('<!--');
    expect(k).not.toContain('CÁCH DÙNG');
    expect(k).not.toMatch(/## Quy tắc thêm của chủ quán\s*(##|$)/);
    const p = systemPrompt({ name: 'ChatOS Bistro' });
    expect(p).toContain('named "ChatOS Bistro"');
    expect(p).toContain(k);
  });
  it('mục "Đọc tên và số điện thoại khách" có ví dụ để Tích hợp học', () => {
    const t = aiSection('Đọc tên và số điện thoại khách');
    expect(t).toContain('"thái đăng 0932915390" → họ tên: Thái Đăng · SĐT: 0932915390');
    expect(t).not.toContain('## ');
    expect(aiSection('Không có mục này')).toBe('');
  });
});

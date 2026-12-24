import { describe, expect, it } from 'vitest';
import { broadcast, eventBelongsToProperty, inboxEvents } from '../src/shared/events.js';

describe('tenant-scoped inbox events', () => {
  it('requires a property scope and never matches a different workspace', () => {
    const received: any[] = [];
    const listener = (event: any) => received.push(event);
    inboxEvents.on('event', listener);
    try {
      expect(() => broadcast('conversation.updated', { id: 'conversation-a' }, '')).toThrow(/propertyId/);
      broadcast('conversation.updated', { id: 'conversation-a' }, 'property-a');
    } finally {
      inboxEvents.off('event', listener);
    }
    expect(received).toHaveLength(1);
    expect(eventBelongsToProperty(received[0], 'property-a')).toBe(true);
    expect(eventBelongsToProperty(received[0], 'property-b')).toBe(false);
  });
});

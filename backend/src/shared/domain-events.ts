import { EventEmitter } from 'node:events';
export type DomainEvent = {
  id: number; organization_id?: string | null; property_id?: string | null;
  aggregate_type: string; aggregate_id: string; event_type: string; payload: Record<string, any>;
};
export const domainEvents = new EventEmitter();
domainEvents.setMaxListeners(0);
const handlers = new Map<string, Array<(event: DomainEvent) => Promise<void> | void>>();
export function onDomainEvent(type: string, handler: (event: DomainEvent) => Promise<void> | void) {
  const list = handlers.get(type) || [];
  list.push(handler);
  handlers.set(type, list);
}
export async function dispatchDomainEvent(event: DomainEvent) {
  const consumers = handlers.get(event.event_type) || [];
  const genericListeners = domainEvents.rawListeners('event') as Array<(event: DomainEvent) => Promise<void> | void>;
  if (!consumers.length && !genericListeners.length)
    throw new Error(`No consumer registered for domain event: ${event.event_type}`);
  // Await generic listeners explicitly: EventEmitter.emit() does not await async consumers,
  // which could otherwise mark an event published before a listener has actually completed.
  for (const listener of genericListeners) await listener.call(domainEvents, event);
  for (const handler of consumers) await handler(event);
}

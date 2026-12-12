// we can only communicate with java using this queue, can't call anything directly
// the java side will poll for events in a separate thread
//
// FunJar fix: the original version shared one promise and only refreshed it
// after a waiter woke up, so an event queued in that window could sit in the
// queue until some other event arrived (a "stuck" key or ignored tap). This
// version hands a queued event out immediately and only waits when the queue
// is really empty, with one resolver per waiter.
export class EventQueue {
    started = false;
    queue = [];
    waiters = [];

    // Keep a runaway producer from growing the queue without bound while the
    // game is busy. Media events and releases are never dropped, because the
    // Java side waits for them / would otherwise think a key is still held.
    static MAX_INPUT_EVENTS = 256;

    queueEvent(evt, skipIfExists=null) {
        if (!this.started) return false;
        if (skipIfExists && this.queue.some(skipIfExists)) {
            return false;
        }
        const critical = evt.kind === 'keyup' || evt.kind === 'pointerreleased' ||
            (typeof evt.kind === 'string' && evt.kind.startsWith('player-'));
        if (!critical && this.queue.length >= EventQueue.MAX_INPUT_EVENTS) {
            return false;
        }

        const waiter = this.waiters.shift();
        if (waiter) {
            waiter(evt);
        } else {
            this.queue.push(evt);
        }
        return true;
    }

    waitForEvent() {
        this.started = true;
        if (this.queue.length > 0) {
            return Promise.resolve(this.queue.shift());
        }
        return new Promise(resolve => this.waiters.push(resolve));
    }
}

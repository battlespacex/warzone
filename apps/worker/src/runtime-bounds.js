// Shared worker-only bounds; invalid delays must never become Node's 1ms timer.
export function pollingDelay(value, fallback, minimum = 1) {
    const n = Number(value);
    return value !== '' && value != null && Number.isFinite(n) && n >= minimum && n <= 2147483647
        ? Math.floor(n) : fallback;
}

export class ExpiringCache extends Map {
    constructor({capacity = 2048, ttlMs = 3600000, now = Date.now} = {}) {
        super();
        this.capacity = capacity;
        this.ttlMs = ttlMs;
        this.now = now;
        this.expiry = new Map();
    }

    has(key) {
        if (super.has(key) && this.expiry.get(key) <= this.now()) this.delete(key);
        return super.has(key);
    }

    get(key) {
        return this.has(key) ? super.get(key) : undefined;
    }

    set(key, value) {
        this.delete(key);
        super.set(key, value);
        this.expiry.set(key, this.now() + this.ttlMs);
        while (this.size > this.capacity) this.delete(this.keys().next().value);
        return this;
    }

    delete(key) {
        this.expiry.delete(key);
        return super.delete(key);
    }

    clear() {
        this.expiry.clear();
        super.clear();
    }
}

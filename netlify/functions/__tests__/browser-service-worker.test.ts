import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync('public/sw.js', 'utf8');
const createWorker = (cached?: Response) => {
    const handlers = new Map();
    const network = vi.fn();
    const cache = { match: vi.fn().mockResolvedValue(cached), put: vi.fn().mockResolvedValue(undefined) };
    runInNewContext(source, {
        self: { location: { origin: 'https://hostelone.netlify.app' }, addEventListener: (name, callback) => handlers.set(name, callback) },
        caches: { open: async () => cache }, fetch: network, URL, Response, Promise,
    });
    const fetchAsset = (path = '/assets/Dashboard-abcdefgh.js', destination = 'script') => {
        let response: Promise<Response>;
        handlers.get('fetch')({
            request: { method: 'GET', destination, url: `https://hostelone.netlify.app${path}` },
            respondWith: (result: Promise<Response>) => { response = result; },
        });
        return response!;
    };
    return { fetchAsset, network };
};

describe('browser service worker asset loading', () => {
    it('serves cached hashed routes without waiting for the network', async () => {
        const cached = new Response('export default {}');
        const worker = createWorker(cached);
        expect(await worker.fetchAsset()).toBe(cached);
        expect(worker.network).not.toHaveBeenCalled();
    });
    it('preserves a missing asset error instead of returning JavaScript which reloads the page', async () => {
        const worker = createWorker();
        worker.network.mockResolvedValue(new Response('Not found', { status: 404 }));
        const response = await worker.fetchAsset();
        expect(response.status).toBe(404);
        expect(await response.text()).not.toContain('location.reload');
    });
    it('lets a failed optional preload reject instead of reloading a room selection offline', async () => {
        const worker = createWorker();
        worker.network.mockRejectedValue(new Error('network failed'));
        await expect(worker.fetchAsset()).rejects.toThrow('offline');
    });
});

it('uses the network for resident bookings and only uses the saved response offline', async () => {
    const saved = Response.json({ weekBookings: [] });
    const latest = Response.json({ weekBookings: [{ id: 'confirmed' }] });
    const worker = createWorker(saved);
    const path = '/.netlify/functions/resident-bootstrap?weeks=2026-W53';
    worker.network.mockResolvedValueOnce(latest).mockRejectedValueOnce(new Error('offline'));

    expect(await worker.fetchAsset(path, '')).toBe(latest);
    expect(await worker.fetchAsset(path, '')).toBe(saved);
});

it('drops the previous release caches when the new worker activates', async () => {
    const handlers = new Map();
    const previous = ['app-static-v14', 'banner-images-v14', 'resident-api-v14'];
    const current = ['app-static-v16', 'banner-images-v16', 'resident-api-v16'];
    const remove = vi.fn().mockResolvedValue(true);
    const claim = vi.fn().mockResolvedValue(undefined);
    runInNewContext(source, {
        self: { addEventListener: (name, callback) => handlers.set(name, callback), clients: { claim } },
        caches: { keys: async () => [...previous, ...current], delete: remove },
        Promise,
    });

    let activation: Promise<void>;
    handlers.get('activate')({ waitUntil: (result: Promise<void>) => { activation = result; } });
    await activation!;

    expect(remove.mock.calls.map(([name]) => name)).toEqual(previous);
    expect(claim).toHaveBeenCalledOnce();
});

it('displays push notifications and opens or focuses the target page on click', async () => {
    const handlers = new Map();
    const showNotification = vi.fn().mockResolvedValue(undefined);
    const focus = vi.fn().mockResolvedValue(undefined);
    const navigate = vi.fn().mockResolvedValue({ focus });
    const openWindow = vi.fn().mockResolvedValue(undefined);
    const matchAll = vi.fn().mockResolvedValue([
        { url: 'https://hostelone.netlify.app/', focus, navigate },
    ]);

    runInNewContext(source, {
        self: {
            location: { origin: 'https://hostelone.netlify.app' },
            addEventListener: (name, callback) => handlers.set(name, callback),
            registration: { showNotification },
            clients: { matchAll, openWindow },
        },
        URL,
        Promise,
    });

    let pushDone: Promise<void>;
    handlers.get('push')({
        data: {
            json: () => ({
                title: 'Laundry starts in 15 min',
                body: 'Machine 2 at 16:30',
                tag: 'booking-start-1',
                url: '/book?status=1',
            }),
        },
        waitUntil: (result: Promise<void>) => { pushDone = result; },
    });
    await pushDone!;

    expect(showNotification).toHaveBeenCalledWith('Laundry starts in 15 min', {
        body: 'Machine 2 at 16:30',
        icon: '/icons/icon-192.png?v=2',
        badge: '/icons/badge-72.png?v=2',
        tag: 'booking-start-1',
        renotify: true,
        data: { url: '/book?status=1' },
    });

    const close = vi.fn();
    let clickDone: Promise<void>;
    handlers.get('notificationclick')({
        notification: { close, data: { url: '/book?status=1' } },
        waitUntil: (result: Promise<void>) => { clickDone = result; },
    });
    await clickDone!;

    expect(close).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledWith('https://hostelone.netlify.app/book?status=1');
    expect(focus).toHaveBeenCalledOnce();
    expect(openWindow).not.toHaveBeenCalled();

    matchAll.mockResolvedValueOnce([]);
    let newWindowDone: Promise<void>;
    handlers.get('notificationclick')({
        notification: { close, data: { url: '/book' } },
        waitUntil: (result: Promise<void>) => { newWindowDone = result; },
    });
    await newWindowDone!;
    expect(openWindow).toHaveBeenCalledWith('https://hostelone.netlify.app/book');

    navigate.mockClear();
    openWindow.mockClear();
    matchAll.mockResolvedValueOnce([{ url: 'https://hostelone.netlify.app/manager', focus, navigate }]);
    handlers.get('notificationclick')({
        notification: { close, data: { url: '//outside.example/path' } },
        waitUntil: (result: Promise<void>) => { clickDone = result; },
    });
    await clickDone!;
    expect(navigate).not.toHaveBeenCalled();
    expect(openWindow).toHaveBeenCalledWith('https://hostelone.netlify.app/');
});

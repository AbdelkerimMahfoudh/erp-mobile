/**
 * Apple In-App Purchase on the phone (docs/123 §4.1, §4.2): StoreKit is faked; the rules are real.
 * A transaction is finished only after the server recorded it; anything else leaves it for the next launch.
 */
import { ApiError } from '../lib/api-client';
import { restore, settle, settleUnfinished, startPurchase, type Kit, type KitPurchase } from '../lib/apple-iap/storekit';
import { planLine } from '../lib/apple-iap/plan-lines';

function fakeKit(over: Partial<Kit> = {}): Kit & { finished: string[]; bought: [string, string][] } {
  const finished: string[] = [];
  const bought: [string, string][] = [];
  return {
    finished,
    bought,
    connect: async () => {},
    products: async () => [],
    buy: async (sku, token) => {
      bought.push([sku, token]);
    },
    onPurchase: () => () => {},
    onError: () => () => {},
    unfinished: async () => [],
    owned: async () => [],
    jwsOf: async (id) => `jws-of-${id}`,
    finish: async (p) => {
      finished.push(p.id);
    },
    ...over,
  };
}
const p = (id: string, token: string | null = `jws-${id}`): KitPurchase => ({ id, productId: 'mr.tsxmr.dukanerp.store.electronics.1m', purchaseToken: token });
const granted = { status: 'granted' as const, fresh: true };

describe('a purchase reaching the server', () => {
  it('is finished once the server recorded it', async () => {
    const kit = fakeKit();
    const deliver = jest.fn(async () => granted);
    await expect(settle(kit, p('1'), deliver)).resolves.toEqual({ kind: 'recorded', outcome: granted });
    expect(deliver).toHaveBeenCalledWith('jws-1');
    expect(kit.finished).toEqual(['1']);
  });

  it('no answer, a server error or an unconfigured server: NOT finished — StoreKit gives it back at next launch', async () => {
    for (const err of [new TypeError('Network request failed'), new ApiError('down', 503), new ApiError('oops', 500)]) {
      const kit = fakeKit();
      await expect(settle(kit, p('1'), async () => { throw err; })).resolves.toEqual({ kind: 'retry_later' });
      expect(kit.finished).toEqual([]);
    }
  });

  it('a refused, rejected or someone else’s transaction is still finished once the server has recorded it', async () => {
    for (const outcome of [{ status: 'rejected' as const, fresh: true }, { status: 'not_yours' as const, fresh: false }]) {
      const kit = fakeKit();
      await settle(kit, p('9'), async () => outcome);
      expect(kit.finished).toEqual(['9']);
    }
  });

  it('without a token on the purchase, the signed transaction is fetched from StoreKit', async () => {
    const kit = fakeKit();
    const deliver = jest.fn(async () => granted);
    await settle(kit, p('7', null), deliver);
    expect(deliver).toHaveBeenCalledWith('jws-of-7');
  });
});

describe('the app killed after Apple charged (recovery at launch)', () => {
  it('every unfinished transaction is delivered; those the server could not take stay unfinished', async () => {
    const kit = fakeKit({ unfinished: async () => [p('a'), p('b')] });
    const deliver = jest.fn(async (jws: string) => {
      if (jws === 'jws-b') throw new ApiError('down', 502);
      return granted;
    });
    const r = await settleUnfinished(kit, deliver);
    expect(r.map((x) => x.kind)).toEqual(['recorded', 'retry_later']);
    expect(kit.finished).toEqual(['a']);
  });
});

describe('starting a purchase', () => {
  it('asks the server for an intent first, then opens Apple’s sheet with its token', async () => {
    const kit = fakeKit();
    const intent = jest.fn(async () => ({ appAccountToken: 'tok-1', expiresAt: '' }));
    await startPurchase(kit, 'mr.tsxmr.dukanerp.store.agent.3m', { targetKind: 'store', branchId: 'b1' }, intent);
    expect(intent).toHaveBeenCalledWith('mr.tsxmr.dukanerp.store.agent.3m', { targetKind: 'store', branchId: 'b1' });
    expect(kit.bought).toEqual([['mr.tsxmr.dukanerp.store.agent.3m', 'tok-1']]);
  });

  it('no intent (offline, not the Owner): Apple’s sheet never opens', async () => {
    const kit = fakeKit();
    await expect(startPurchase(kit, 'x', { targetKind: 'store', branchId: 'b1' }, async () => { throw new ApiError('no', 403); })).rejects.toThrow();
    expect(kit.bought).toEqual([]);
  });
});

describe('restore purchases', () => {
  it('sends every signed transaction the device holds, fetching any that came without one', async () => {
    const kit = fakeKit({ owned: async () => [p('1'), p('2', null)] });
    const send = jest.fn(async () => ({ device: [], apple: null, purchases: [] }));
    await restore(kit, send);
    expect(send).toHaveBeenCalledWith(['jws-1', 'jws-of-2']);
  });
});

describe('the sentence before Apple’s sheet', () => {
  it('says what the store has and where the months go', () => {
    expect(planLine({ kind: 'request', id: 'r', name: 'B', until: null }, 1)).toEqual({ key: 'plans.confirm.opens', params: { months: 1 } });
    expect(planLine({ kind: 'store', id: 's', name: 'A', until: null }, 3)).toEqual({ key: 'plans.confirm.now', params: { months: 3 } });
    expect(planLine({ kind: 'store', id: 's', name: 'A', until: '2027-01-14T00:00:00Z' }, 12).key).toBe('plans.confirm.after');
  });
});

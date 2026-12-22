import { describe, expect, it } from 'vitest';
import { parseOptions } from '../../scripts/chaos/options.ts';

describe('parseOptions', () => {
  it('AC4: the address is --url, else localhost on PORT, else port 3000', () => {
    const url = (args: string[], env: NodeJS.ProcessEnv) => parseOptions(args, env).url;

    expect(url(['--url', 'http://127.0.0.1:4000/'], { PORT: '3100' })).toBe(
      'http://127.0.0.1:4000',
    );
    expect(url([], { PORT: '3100' })).toBe('http://localhost:3100');
    expect(url([], {})).toBe('http://localhost:3000');
  });

  it('AC3: defaults to 1000 events and a random seed', () => {
    const seeds = Array.from({ length: 5 }, () => parseOptions([], {}).seed);

    expect(parseOptions([], {}).events).toBe(1000);
    expect(new Set(seeds).size).toBeGreaterThan(1);
    expect(seeds.every((seed) => Number.isInteger(seed) && seed >= 0 && seed < 2 ** 32)).toBe(true);
  });

  it('AC4: accepts both ends of each range', () => {
    expect(parseOptions(['--events', '1', '--seed', '0'], {})).toMatchObject({
      events: 1,
      seed: 0,
    });
    expect(parseOptions(['--events', '10000', '--seed', '4294967295'], {})).toMatchObject({
      events: 10_000,
      seed: 4_294_967_295,
    });
  });

  it.each([
    [['--events', '0']],
    [['--events', '10001']],
    [['--events', '1.5']],
    [['--events', '1e3']],
    [['--events', '']],
    [['--events']],
    [['--seed', 'abc']],
    [['--seed', '-1']],
    [['--seed=-1']],
    [['--seed', '4294967296']],
    [['--url', 'localhost:3000']],
    [['--url', 'ftp://localhost']],
    [['--url', 'http://localhost:3000/api']],
    [['--url', 'http://localhost:3000/?a=1']],
    [['--url', 'http://user:secret@localhost:3000']],
    [['--verbose']],
    [['1000']],
  ])('AC4: rejects %j', (args) => {
    expect(() => parseOptions(args, {})).toThrow();
  });

  it('AC4: rejects an invalid PORT', () => {
    expect(() => parseOptions([], { PORT: 'abc' })).toThrow();
  });
});

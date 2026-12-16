# Cloudflare Regression Meter

Measure resource usage during tests and detect increases after code changes. Set usage budgets for your workloads, compare snapshots, and catch regressions before deployment.

## Install

```sh
npm install -D github:hibari-Python/cloudflare-regression-meter
```

Requires Node.js 22 or later for the CLI. The meter itself uses standard JavaScript APIs and can run inside Workers. It has no runtime dependencies.

## Quick start

Create a scenario module using your application's test environment:

```js
// usage.mjs
import { getTestEnv, worker, createTestContext } from './test-harness.mjs';

export const scenarios = {
  home: {
    iterations: 10,
    async run(meter) {
      const env = meter.env(await getTestEnv(), {
        DB: 'd1',
        STORE: 'kv',
        FILES: 'r2',
        JOBS: 'queue',
      });
      const response = await meter.invoke(
        worker.fetch.bind(worker),
        new Request('https://example.test/'),
        env,
        createTestContext(),
      );
      if (!response.ok) throw new Error('Unexpected response');
      await response.arrayBuffer();
    },
  },
};
```

Adapt the example harness imports, binding names, execution context and workload to your application. Await background work that belongs to the scenario. Use isolated test resources, representative data and identical initial state for both versions.

```sh
# Before a code change
npx cf-regression capture usage.mjs --out before.snapshot.json
# After the change, with the same workload
npx cf-regression capture usage.mjs --out after.snapshot.json
npx cf-regression compare before.snapshot.json after.snapshot.json
```

Comparison fails if any measured metric increases, if scenario or metric coverage changes, if iteration counts differ, or if a measurement is incomplete. Use `--allow-percent 5` to permit a 5% increase. A zero baseline still permits no increase. Add `--json` for machine-readable results.

## Usage budgets

Create `limits.json` with maximum totals for each workload:

```json
{
  "home": {
    "worker.invocations": 10,
    "kv.reads": 20,
    "r2.get": 10,
    "d1.rows_read": 1000
  }
}
```

```sh
npx cf-regression budget after.snapshot.json limits.json
```

Only the metrics in the budget are checked. Missing or incomplete budget metrics fail the check. Exit status: **0** pass, **1** regression or incomplete measurement, **2** invalid input or execution error.

## Meter API

```js
import { createMeter } from 'cloudflare-regression-meter';

const meter = createMeter();
const kv = meter.binding(env.MY_KV, 'kv');
await kv.get('settings');
console.log(meter.snapshot());
```

| Binding type | Metrics |
| --- | --- |
| `kv` | Reads, writes, deletes, lists; bulk reads count keys |
| `r2` | Get, head, put, delete, list, multipart creation; bulk deletes count keys |
| `queue` | Messages submitted (including batch size) |
| `service` | Service binding fetch calls |
| `cache` | Match, put, delete calls |
| `d1` | Execution calls, statements, reported rows read and written |

Use `meter.env(env, { NAME: 'type' })` to wrap selected bindings together, `meter.wrapFetch(fetch)` to count explicit outbound fetch calls, and `meter.invoke(handler, ...args)` to count explicit handler invocations. For other numeric metrics, use `meter.track('custom.metric')` to initialize a counter, `meter.record('custom.metric', value)` to increment it, or `meter.missing('custom.metric')` to flag incomplete coverage.

Snapshots contain only scenario names, iteration counts, metric names, numeric totals and incomplete counts. They do not include arguments, SQL, credentials, response bodies or resource identifiers. The CLI runs the specified JavaScript module with your own permissions: use trusted modules.

### Measurement scope

The meter counts **observed application operations**, not account-wide billed usage. Only wrapped operations and explicit counters are measured. Local emulators may report different row counts from deployed databases. D1 `all()`, `run()` and `batch()` use returned metadata; `first()`, `raw()`, failed queries and `exec()` cannot provide complete row or statement counts through these wrappers. The original return values and errors are preserved; missing measurements are marked rather than estimated. Other APIs, such as multipart part uploads, Durable Object internals, service RPC, background operations outside the test, storage duration, CPU and platform retries, are not automatically metered.

These counters are not a pricing calculator. Cloudflare billing rules, caching, retries, operation categories and production workloads can differ. Use Cloudflare's analytics and official pricing to validate actual account usage. Do not run write-heavy scenarios against production unless that is explicitly intended.

References: [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/), [D1 result metadata](https://developers.cloudflare.com/d1/worker-api/return-object/), [Workers testing](https://developers.cloudflare.com/workers/testing/).

## Run the demo

```sh
git clone https://github.com/hibari-Python/cloudflare-regression-meter.git
cd cloudflare-regression-meter
npm ci
npm test
node bin/cli.js capture examples/scenarios.mjs --out before.snapshot.json
node bin/cli.js compare before.snapshot.json before.snapshot.json
```

The demo uses synthetic bindings so it needs no Cloudflare account or credentials. It demonstrates the CLI workflow, not real Cloudflare billing. To measure actual bindings in a local Cloudflare runtime, run:

```sh
node bin/cli.js capture examples/miniflare.mjs --out local.snapshot.json
node bin/cli.js compare local.snapshot.json local.snapshot.json
```

The Miniflare example uses isolated local resources.

## License

MIT.

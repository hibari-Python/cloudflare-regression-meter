export const scenarios = {
  catalog: {
    iterations: 5,
    async run(meter) {
      const env = meter.env({
        CACHE: {async get(key) { return key === 'catalog' ? '[]' : null; }},
        OBJECTS: {async get() { return null; }},
        QUEUE: {async send() {}},
      }, {CACHE:'kv',OBJECTS:'r2',QUEUE:'queue'});
      const result = await meter.invoke(async () => {
        const data = await env.CACHE.get('catalog');
        if (data === null) return env.OBJECTS.get('catalog.json');
        return data;
      });
      if (result !== '[]') throw Error('Unexpected catalog');
    },
  },
};

import assert from 'node:assert/strict';
import test from 'node:test';
import worker from './index.js';
import config from './wrangler.json' with { type: 'json' };

for (const scheme of ['http', 'https']) {
  for (const path of ['/', '/ti-84/?utm_source=test', '/a%2Fb/?q=a+b&q=%2B&empty=', '//example.org/path']) {
    test(`${scheme} www redirect preserves ${path}`, () => {
      const request = new Request(`${scheme}://www.scientificcalc.org${path}`);
      const response = worker.fetch(request, config.vars);
      assert.equal(response.status, 301);
      assert.equal(response.headers.get('location'), `https://scientificcalc.org${path}`);
    });
  }
}

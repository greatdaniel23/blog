import assert from 'node:assert/strict';
import test from 'node:test';
import { address, readRoute } from '../deploy/client-dashboard/editorial-navigation.js';

const base='https://website.alphadigitalagency.id/website?site=alpha';
test('editorial links restore the correct native tools, inventory filter and card, including legacy URLs',()=>{
  assert.equal(readRoute(base).page,'overview');
  assert.equal(readRoute(base+'&tab=gsc').page,'gsc');
  assert.equal(readRoute(base+'&tab=keywords').native,'dataset');
  assert.equal(readRoute(base+'&tab=pillars').native,'hub');
  assert.equal(readRoute(base+'&tab=board').native,'view_kanban');
  const path=address('warehouse',{state:'needs_review'},base+'&tab=production&item=164');
  assert.equal(readRoute(path).state,'needs_review');
  assert.equal(new URL(path).searchParams.get('item'),null);
  const card=address('production',{item:164},path);
  assert.equal(readRoute(card).item,164);
  assert.equal(new URL(card).searchParams.get('site'),'alpha');
  assert.equal(readRoute(address('distribution',{section:'discovery'},card)).section,'discovery');
  assert.equal(readRoute(base+'&tab=constructor&item=7').page,'overview');
  assert.equal(readRoute(base+'&tab=warehouse&state=__proto__').state,'');
  assert.equal(readRoute(base+'&tab=production&item=-9').item,0);
});

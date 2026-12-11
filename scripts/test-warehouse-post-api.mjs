import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { build } from 'esbuild';

test('public post reads expose released articles and keep authenticated draft responses out of shared caches', async () => {
  const compiled=await build({entryPoints:[fileURLToPath(new URL('../src/pages/api/posts/[id].ts',import.meta.url))],
    bundle:true,platform:'node',format:'esm',write:false});
  const {GET,PUT}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].contents).toString('base64'));
  const sql=new DatabaseSync(':memory:');
  sql.exec("CREATE TABLE posts(id INTEGER PRIMARY KEY,is_published INTEGER); INSERT INTO posts VALUES(1,0),(2,1)");
  const sample='editorial-fixture-credential-used-only-in-tests';
  const DB={prepare:statement=>({bind:(...params)=>({first:async()=>sql.prepare(statement).get(...params)})})};
  const locals={runtime:{env:{BLOG_MCP_TOKEN:sample,DB}}};
  const read=(id,bearer)=>GET({locals,params:{id},request:new Request('https://example.test/api/posts/'+id,
    {headers:bearer ? {Authorization:'Bearer '+bearer} : {}})});
  assert.equal((await read('2')).status,200);
  assert.equal((await read('1')).status,404);
  assert.equal((await read('1','invalid')).status,404);
  const draft=await read('1',sample);assert.equal(draft.status,200);
  assert.equal((await draft.json()).post.is_published,0);
  assert.match(draft.headers.get('Cache-Control'),/private, no-store/);
  assert.equal(draft.headers.get('Vary'),'Authorization');
  const guarded={runtime:{env:{BLOG_MCP_TOKEN:sample,DB:{prepare:()=>({bind:()=>({run:async()=>{throw Error('BLOG_WAREHOUSE_DISPATCH_REQUIRED');}})})}}}};
  const response=await PUT({locals:guarded,params:{id:'1'},request:new Request('https://example.test/api/posts/1',{
    method:'PUT',headers:{Authorization:'Bearer '+sample,'Content-Type':'application/json'},
    body:JSON.stringify({title:'Fixture',slug:'fixture',content:'Fixture',hero_image:'/fixture.jpg',is_published:true})
  })});
  assert.equal(response.status,409);assert.equal((await response.json()).code,'WAREHOUSE_REQUIRED');
});

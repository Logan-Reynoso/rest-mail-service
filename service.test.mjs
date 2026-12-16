import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {mkdtemp, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {once} from 'node:events';
import {createService} from './server.mjs';

async function open(file){
  const {app,db}=createService(file);
  const server=app.listen(0,'127.0.0.1');
  await once(server,'listening');
  return {
    request:(p,method='GET',body)=>fetch('http://127.0.0.1:'+server.address().port+p,{method, ...(body!==undefined?{headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{})}),
    async close(){await new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve())); db.close();}
  };
}
const sample={recipient:'demo@example.test',subject:'Campus meetup',body:'Coffee at 10?'};
test('create a mailbox, queue sent mail, move/mark it, reopen persisted DB, delete',async()=>{
 const folder=await mkdtemp(join(tmpdir(),'rest-mail-'));
 let server;
 try {
   const db=join(folder,'mail.sqlite');
   server=await open(db);
   const initial=await (await server.request('/mailboxes')).json();
   assert.deepEqual(initial.map(x=>x.name),['inbox','sent','trash']);
   assert.equal((await server.request('/mailboxes','POST',{name:'later'})).status,201);
   assert.equal((await server.request('/mailboxes','POST',{name:'later'})).status,409);
   const response=await server.request('/messages','POST',sample);
   assert.equal(response.status,201);
   const mail=await response.json(), path='/messages/'+mail.id;
   assert.equal(response.headers.get('location'),path);
   assert.equal(mail.mailbox,'sent');
   const moved=await server.request(path,'PATCH',{mailbox:'later',read:false});
   assert.equal(moved.status,200);
   assert.equal((await moved.json()).read,false);
   assert.deepEqual(await(await server.request('/messages?mailbox=sent')).json(),[]);
   await server.close();server=null;
   server=await open(db);
   const filtered=await(await server.request('/messages?mailbox=later')).json();
   assert.equal(filtered.length,1); assert.equal(filtered[0].id,mail.id);
   assert.equal((await(await server.request(path)).json()).subject,sample.subject);
   assert.equal((await server.request(path,'DELETE')).status,204);
   assert.equal((await server.request(path)).status,404);
 } finally { if(server)await server.close(); await rm(folder,{recursive:true,force:true}); }
});
test('validation reports HTTP errors and rejected writes leave service unchanged',async()=>{
 const server=await open(':memory:');
 try{
  assert.equal((await server.request('/messages','POST',{...sample,recipient:'invalid'})).status,400);
  assert.equal((await server.request('/messages','POST',{...sample,isAdmin:true})).status,400);
  assert.equal((await server.request('/messages','POST')).status,415);
  assert.equal((await server.request('/mailboxes','POST',{name:'Invalid Space'})).status,400);
  assert.equal((await server.request('/messages?mailbox=missing')).status,404);
  assert.equal((await server.request('/messages?mailbox=inbox&mailbox=sent')).status,400);
  assert.deepEqual(await (await server.request('/messages')).json(),[]);
 } finally {await server.close();}
});

test('OpenAPI success paths agree with the exercised HTTP entry points',async()=>{
 const {readFile}=await import('node:fs/promises');
 const spec=JSON.parse(await readFile(new URL('./openapi.json',import.meta.url)));
 const server=await open(':memory:');
 try {
  const operations=[];
  operations.push(['/mailboxes','/mailboxes','GET',undefined]);
  operations.push(['/mailboxes','/mailboxes','POST',{name:'custom'}]);
  const post=await server.request('/messages','POST',sample);
  assert.ok(spec.paths['/messages'].post.responses[post.status]);
  const {id}=await post.json();
  operations.push(['/messages','/messages?mailbox=sent','GET',undefined]);
  operations.push(['/messages/{id}','/messages/'+id,'GET',undefined]);
  operations.push(['/messages/{id}','/messages/'+id,'PATCH',{mailbox:'custom'}]);
  operations.push(['/messages/{id}','/messages/'+id,'DELETE',undefined]);
  for(const [declared,path,method,body] of operations){
    const result=await server.request(path,method,body);
    assert.ok(result.ok);
    assert.ok(spec.paths[declared][method.toLowerCase()].responses[result.status]);
  }
 } finally {await server.close();}
});

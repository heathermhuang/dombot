import { expect, it } from 'vitest';
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

it('dispatches the capped fixture once using a Workers-compatible redirect policy', async () => {
  const script = (
    await build({
      stdin: {
        resolveDir: process.cwd(),
        contents: `
 import {cappedRenewalFetch} from './src/core/services/capped-renewal';
 export default { async fetch(){
   let posts=0
   const send=cappedRenewalFetch(async(input,init)=>{
     const r=new Request(input,init)
     if(r.redirect!=='manual')throw Error('Expected a single hop')
     if((await r.json()).cost===1499)posts++
     return Response.json({status:'SUCCESS'})
   },'fixture.com',1500)
   const submit=()=>send('https://api.porkbun.com/api/json/v3/domain/renew/fixture.com',{method:'POST',body:JSON.stringify({cost:1499})})
   try{await submit()}catch{return Response.json({dispatched:false})}
   try{await submit()}catch{return Response.json({dispatched:posts===1})}
   return Response.json({dispatched:false})
 }}`,
      },
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'browser',
      target: 'es2022',
    })
  ).outputFiles[0].text;
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      cf: false,
      modules: true,
      script,
      outboundService: () => new Response(null, { status: 403 }),
    }),
  );
  try {
    expect(
      await (await mf.dispatchFetch('https://fixture.invalid/')).json(),
    ).toEqual({ dispatched: true });
  } finally {
    await mf.dispose();
  }
});

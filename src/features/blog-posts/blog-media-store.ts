import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {db} from '../../lib/db.ts';
import {requirePermission} from '../../lib/access.ts';
import {sessionUserId} from '../../lib/session.ts';
import {AccessError} from '../../lib/errors.ts';
import {messages as m} from '../../lib/messages.ts';
import {blogMedia} from './blog-media.ts';
import {enforceRateLimit} from '../../lib/rate-limit.ts';
import {renderBlog} from './blog-render.ts';
import {blogContent} from './blog-validation.ts';
import {mediaStorage} from './blog-media-storage.ts';
export const uploadId=/^upload-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const metadata=z.object({id:z.string().regex(uploadId),src:z.string(),label:z.string().max(160),mime:z.enum(['image/png','image/jpeg','image/webp']),createdAt:z.string()});
export function decodeImage(raw:unknown){
 const input=z.object({filename:z.string().min(1).max(160),data:z.string().min(4).max(2796204).regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/)}).strict().parse(raw);
 const bytes=Buffer.from(input.data,'base64');let mime='';
 if(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&bytes.length>=24&&bytes.toString('ascii',12,16)==='IHDR'&&bytes.readUInt32BE(16)>0&&bytes.readUInt32BE(20)>0&&bytes.readUInt32BE(16)<=12000&&bytes.readUInt32BE(20)<=12000)mime='image/png';
 else if(bytes.length>=4&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255&&bytes.at(-2)===255&&bytes.at(-1)===217)mime='image/jpeg';
 else if(bytes.length>=16&&bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP'&&bytes.readUInt32LE(4)+8===bytes.length)mime='image/webp';
 if(!mime||bytes.length>2*1024*1024)throw new AccessError(m.imageUploadInvalid,400,'IMAGE_INVALID');
 return{bytes,mime,label:input.filename};
}
async function uploads(){
 const store=mediaStorage(),items:z.infer<typeof metadata>[]=[];
 for(const id of await store.list()){if(!uploadId.test(id))continue;items.push(metadata.parse(JSON.parse((await store.metadata(id)).toString('utf8'))));}return items;
}
export async function listMedia(userId:string){await requirePermission(db,userId,'cms.blog.read');return{items:[...(await uploads()).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).slice(0,25),...blogMedia]};}
export async function uploadMedia(userId:string,raw:unknown){
 await requirePermission(db,userId,'cms.blog.edit');await enforceRateLimit(db,'blog-upload:'+userId,30);const{bytes,mime,label}=decodeImage(raw);
 const id='upload-'+randomUUID(),asset=metadata.parse({id,src:'/blog-media/'+id,label,mime,createdAt:new Date().toISOString()});
 await mediaStorage().write(id,bytes,mime,JSON.stringify(asset));return asset;
}
export async function readMedia(id:string,credential?:string){
 if(!uploadId.test(id))throw new AccessError(m.notFound,404);const src='/blog-media/'+id;
 const published=await db.$queryRaw<{content:unknown}[]>`SELECT r.content FROM BlogPost p JOIN BlogRevision r ON r.id=p.publishedRevisionId WHERE JSON_SEARCH(r.content,'one',${src}) IS NOT NULL LIMIT 100`;
 const referencesImage=(value:unknown)=>{
  const content=blogContent.parse(value);
  const html=renderBlog(content);
  const variants=[...html.matchAll(/\bsrcset="([^"]*)"/g)].flatMap(match=>match[1].split(',').map(item=>item.trim().split(/\s+/)[0]));
  return html.includes(`src="${src}"`) || variants.includes(src)
   || content.featuredImage?.src===src || content.featuredImage?.variants?.some(item=>item.src===src)
   || content.openGraphImage?.src===src
   || content.twitterImage?.src===src;
 };
 const publicVisible=published.some(row=>referencesImage(row.content));
 if(!publicVisible){
  const privateDrafts=await db.$queryRaw<{content:unknown}[]>`SELECT p.draft AS content FROM BlogPost p JOIN WordpressBlogSource s ON s.targetPostId=p.id WHERE p.publishedRevisionId IS NULL AND p.trashedAt IS NULL AND s.sourceSite='thefinch.design' AND s.sourceStatus='private' AND JSON_SEARCH(p.draft,'one',${src}) IS NOT NULL LIMIT 100`;
  const privateVisible=privateDrafts.some(row=>referencesImage(row.content));
  if(privateVisible)await sessionUserId(credential);
  else await requirePermission(db,await sessionUserId(credential),'cms.blog.read');
 }
 try{const store=mediaStorage(),asset=metadata.parse(JSON.parse((await store.metadata(id)).toString('utf8')));return new Response(await store.content(id),{headers:{'Content-Type':asset.mime,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')throw new AccessError(m.notFound,404);throw error;}
}

import {mkdir,opendir,readFile,writeFile,unlink} from 'node:fs/promises';
import {join} from 'node:path';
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
const root=()=>process.env.BLOG_MEDIA_ROOT??join(process.cwd(),'.local','cms-uploads');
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
 await mkdir(root(),{recursive:true});const items:z.infer<typeof metadata>[]=[];
 // shortcut: this local gallery holds 1,000 uploads; use indexed object storage before increasing capacity.
 const directory=await opendir(root());for await(const file of directory){if(!file.isFile()||!file.name.endsWith('.json')||!uploadId.test(file.name.slice(0,-5)))continue;if(items.length>=1000)break;items.push(metadata.parse(JSON.parse(await readFile(join(root(),file.name),'utf8'))));}return items;
}
export async function listMedia(userId:string){await requirePermission(db,userId,'cms.blog.read');return{items:[...(await uploads()).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).slice(0,25),...blogMedia]};}
export async function uploadMedia(userId:string,raw:unknown){
 await requirePermission(db,userId,'cms.blog.edit');await enforceRateLimit(db,'blog-upload:'+userId,30);const{bytes,mime,label}=decodeImage(raw);if((await uploads()).length>=1000)throw new AccessError(m.imageGalleryFull,409,'GALLERY_FULL');
 const id='upload-'+randomUUID(),asset=metadata.parse({id,src:'/blog-media/'+id,label,mime,createdAt:new Date().toISOString()});
 await writeFile(join(root(),id),bytes,{flag:'wx'});try{await writeFile(join(root(),id+'.json'),JSON.stringify(asset),{flag:'wx'});}catch(error){await unlink(join(root(),id));throw error;}return asset;
}
export async function readMedia(id:string,credential?:string){
 if(!uploadId.test(id))throw new AccessError(m.notFound,404);const src='/blog-media/'+id;
 const published=await db.$queryRaw<{content:unknown}[]>`SELECT r.content FROM BlogPost p JOIN BlogRevision r ON r.id=p.publishedRevisionId WHERE JSON_SEARCH(r.content,'one',${src}) IS NOT NULL LIMIT 100`;
 const visible=published.some(row=>renderBlog(blogContent.parse(row.content)).includes('src="'+src+'"'));
 if(!visible)await requirePermission(db,await sessionUserId(credential),'cms.blog.read');
 try{const asset=metadata.parse(JSON.parse(await readFile(join(root(),id+'.json'),'utf8')));return new Response(await readFile(join(root(),id)),{headers:{'Content-Type':asset.mime,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')throw new AccessError(m.notFound,404);throw error;}
}

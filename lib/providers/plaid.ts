import {createHash,createPublicKey,timingSafeEqual,verify as verifySignature} from 'node:crypto';
import {Configuration,PlaidApi,PlaidEnvironments,Products,CountryCode} from 'plaid';

export function plaidClient(){
  const env=process.env.PLAID_ENV==='production'?PlaidEnvironments.production:process.env.PLAID_ENV==='development'?PlaidEnvironments.development:PlaidEnvironments.sandbox;
  return new PlaidApi(new Configuration({basePath:env,baseOptions:{headers:{'PLAID-CLIENT-ID':process.env.PLAID_CLIENT_ID,'PLAID-SECRET':process.env.PLAID_SECRET}}}));
}

export async function makeLinkToken(){
  if(!process.env.PLAID_CLIENT_ID||!process.env.PLAID_SECRET)return null;
  const webhook=process.env.APP_URL?`${process.env.APP_URL.replace(/\/$/,'')}/api/plaid/webhook`:undefined;
  const r=await plaidClient().linkTokenCreate({user:{client_user_id:'owner'},client_name:'Northstar Money',products:[Products.Transactions],country_codes:[CountryCode.Ca],language:'en',webhook,transactions:{days_requested:730}});
  return r.data.link_token;
}

type PlaidWebhookJwtHeader={alg?:string;kid?:string};
type PlaidWebhookJwtPayload={iat?:number;request_body_sha256?:string};
const webhookKeys=new Map<string,{key:Record<string,unknown>;refreshAt:number}>();
const keyCacheSeconds=300;
const maxCachedKeys=32;

function record(value:unknown):value is Record<string,unknown>{
  return value!==null&&typeof value==='object'&&!Array.isArray(value);
}

function usableKey(key:unknown,kid:string,now:number):key is Record<string,unknown>{
  return record(key)&&key.alg==='ES256'&&key.kty==='EC'&&key.crv==='P-256'&&key.kid===kid
    &&(key.expired_at===undefined||key.expired_at===null
      ||(typeof key.expired_at==='number'&&Number.isSafeInteger(key.expired_at)&&key.expired_at>now));
}

function decodeJwtPart<T>(part:string):T{
  return JSON.parse(Buffer.from(part,'base64url').toString('utf8')) as T;
}

export async function verifyPlaidWebhook(rawBody:string,signedJwt:string|null|undefined){
  if(!signedJwt||signedJwt.length>8192||!process.env.PLAID_CLIENT_ID||!process.env.PLAID_SECRET)return false;
  const parts=signedJwt.split('.');
  if(parts.length!==3)return false;

  let header:PlaidWebhookJwtHeader;
  let payload:PlaidWebhookJwtPayload;
  try{
    header=decodeJwtPart<PlaidWebhookJwtHeader>(parts[0]);
    payload=decodeJwtPart<PlaidWebhookJwtPayload>(parts[1]);
  }catch{return false}

  if(!record(header)||!record(payload))return false;
  if(header.alg!=='ES256'||typeof header.kid!=='string'||!header.kid||header.kid.length>200)return false;
  if(typeof payload.iat!=='number'||!Number.isSafeInteger(payload.iat)||typeof payload.request_body_sha256!=='string'||!/^[a-f0-9]{64}$/.test(payload.request_body_sha256))return false;
  const now=Math.floor(Date.now()/1000);
  if(payload.iat<now-300||payload.iat>now+300)return false;

  // Include the provider environment and client in the namespace: a process
  // must not reuse a key fetched under another account or environment.
  const cacheId=JSON.stringify([process.env.PLAID_ENV||'sandbox',process.env.PLAID_CLIENT_ID,header.kid]);
  const cached=webhookKeys.get(cacheId);
  let jwk=cached&&cached.refreshAt>now&&usableKey(cached.key,header.kid,now)?cached.key:undefined;
  if(!jwk){
    webhookKeys.delete(cacheId);
    try{
      const response=await plaidClient().webhookVerificationKeyGet({key_id:header.kid});
      const key=response.data.key as unknown as Record<string,unknown>;
      if(!usableKey(key,header.kid,now))return false;
      jwk=key;
      for(const [id,entry] of webhookKeys)if(entry.refreshAt<=now)webhookKeys.delete(id);
      if(webhookKeys.size>=maxCachedKeys)webhookKeys.delete(webhookKeys.keys().next().value!);
      webhookKeys.set(cacheId,{key,refreshAt:now+keyCacheSeconds});
    }catch{return false}
  }

  try{
    const key=createPublicKey({key:jwk,format:'jwk'} as any);
    const signature=Buffer.from(parts[2],'base64url');
    const signed=Buffer.from(`${parts[0]}.${parts[1]}`);
    if(!verifySignature('sha256',signed,{key,dsaEncoding:'ieee-p1363'},signature))return false;
  }catch{return false}

  const actualHash=createHash('sha256').update(rawBody).digest('hex');
  const expectedHash=payload.request_body_sha256;
  const actual=Buffer.from(actualHash,'utf8');
  const expected=Buffer.from(expectedHash,'utf8');
  return actual.length===expected.length&&timingSafeEqual(actual,expected);
}

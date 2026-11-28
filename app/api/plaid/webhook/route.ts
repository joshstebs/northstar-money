import {NextRequest,NextResponse} from 'next/server';
import {db} from '@/lib/db';
import {syncPlaidConnection} from '@/lib/finance/sync-plaid';
import {verifyPlaidWebhook} from '@/lib/providers/plaid';
import {readWebhookBody} from '@/lib/security/webhook-body';

export async function POST(req:NextRequest){
  // Missing signatures never need a body read or a provider key lookup.
  const signature=req.headers.get('plaid-verification');
  if(!signature||signature.length>8192)return NextResponse.json({error:'Unauthorized'},{status:401});
  let rawBody:string;
  try{rawBody=await readWebhookBody(req)}catch(error){
    return NextResponse.json({error:error instanceof RangeError?'Webhook body too large':'Invalid webhook body'},
      {status:error instanceof RangeError?413:400});
  }
  const verified=await verifyPlaidWebhook(rawBody,signature);
  if(!verified)return NextResponse.json({error:'Unauthorized'},{status:401});

  let body:any=null;
  try{body=JSON.parse(rawBody)}catch{return NextResponse.json({error:'Invalid JSON'},{status:400})}

  if(body?.webhook_type==='TRANSACTIONS'&&body?.webhook_code==='SYNC_UPDATES_AVAILABLE'&&typeof body.item_id==='string'){
    const c=await db.connection.findUnique({where:{provider_providerItemId:{provider:'plaid',providerItemId:body.item_id}}});
    if(c)await syncPlaidConnection(c.id);
  }
  return NextResponse.json({received:true});
}

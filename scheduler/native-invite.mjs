// Explicit, owner-only enrollment for a Linux account without its own Desktop.
// The invitation is short-lived and printed only to the requesting terminal.
// Never run this as root or paste the invitation into logs/chat.
import {NativeClient} from './native-client.mjs';
import {parseInvitation} from './native-crypto.mjs';
const args=process.argv.slice(2);
if(args.includes('--help')){
  console.log('Usage: node scheduler/native-invite.mjs [local-account-id]\nGenerate a private, one-use invitation for the current Linux owner. Paste it only into Scheduler > Accounts > One-time invitation.');
}else{
  try{
    if(args.length>1||args[0]?.startsWith('-'))throw Error('Invalid arguments');
    if(process.getuid?.()===0)throw Error('Run as the owning Linux user, not root');
    const client=new NativeClient({accountId:args[0]});
    const account=await client.localId();
    if(!account)throw Error('No local account');
    const result=await client.ownerAction('invite',{});
    if(parseInvitation(result.code).account!==account)throw Error('Account mismatch');
    process.stdout.write(result.code+'\n');
  }catch{
    // Do not dump private credential paths, keys or transport responses.
    console.error('Cannot create an invitation. Run as the intended Linux user, verify its Scheduler service is active, and specify its account ID if needed.');
    process.exitCode=1;
  }
}

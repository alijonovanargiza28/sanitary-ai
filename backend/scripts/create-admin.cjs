// Deliberately local-only provisioning; password arrives via stdin, never arguments.
require('dotenv').config();
const {PrismaClient}=require('@prisma/client');const {scryptSync,randomBytes}=require('node:crypto');
async function main(){
 if(process.env.SAFEVISION_DATABASE_CONFIRMED!=='true'||!process.env.DATABASE_URL)throw new Error('Confirm dedicated SafeVision database first');
 const [email,role]=process.argv.slice(2);if(!email||email.length>254||!email.includes('@')||!['ADMIN','SUPERVISOR'].includes(role))throw new Error('Usage: node scripts/create-admin.cjs EMAIL ADMIN|SUPERVISOR < private-password-file');
 let input='';for await(const chunk of process.stdin){input+=chunk;if(input.length>256)throw new Error('Password too long');}const password=input.replace(/\r?\n$/,'');if(password.length<12||password.length>128)throw new Error('Use a unique 12–128 character password');
 const salt=randomBytes(16).toString('hex');const passwordHash=`scrypt$${salt}$${scryptSync(password,salt,64).toString('hex')}`;
 const db=new PrismaClient();try{await db.admin.create({data:{email:email.trim().toLowerCase(),displayName:role,role,passwordHash}});console.log('Created SafeVision account; no existing account was changed.');}finally{await db.$disconnect();}
}
main().catch(()=>{console.error('Provisioning failed. Verify dedicated DB, input and unique email. No existing account was overwritten.');process.exitCode=1;});

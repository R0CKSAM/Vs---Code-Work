"""Local administrator bootstrap/recovery. Passwords never enter command arguments."""
import argparse
import getpass
from pathlib import Path
import secrets
import sys
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from access import AccessStore,valid_email

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    group=parser.add_mutually_exclusive_group(required=True)
    group.add_argument('--bootstrap',action='store_true');group.add_argument('--reset',metavar='EMAIL')
    group.add_argument('--set-email',metavar='CURRENT_LOGIN')
    parser.add_argument('--email',default='smarth.sarin@vetostreaming.com',help='Administrator email for bootstrap, or new email for --set-email')
    args=parser.parse_args();(ROOT/'data').mkdir(exist_ok=True)
    access=AccessStore(ROOT/'data'/'access.sqlite')
    try:
        if args.bootstrap:
            if access.users():print('Accounts already exist. Bootstrap skipped.')
            else:
                password=secrets.token_urlsafe(24)
                dest=ROOT/'data'/'initial-admin.txt'
                # Exclusive create: do not replace an existing recovery handoff.
                with dest.open('x',encoding='utf-8') as handoff:
                    email=valid_email(args.email)
                    access.create(email,'Workspace Administrator',password,'admin')
                    handoff.write('STREAM initial administrator\nEmail: '+email+'\nTemporary password: '+password+'\n\nOpen http://127.0.0.1:8788/login on this PC.\nChange the temporary password at first sign-in, then delete this file.\nDo not send this file to users or commit it to Git.\n')
                print('Administrator created. Read the temporary password locally in: '+str(dest))
        elif args.set_email:
            user=next((u for u in access.users() if u['email']==args.set_email.strip().lower()),None)
            if not user:raise SystemExit('Account not found.')
            access.update(user['id'],{'email':args.email},'local account migration')
            print('Login email updated. Password and permissions preserved; previous sessions revoked.')
        else:
            user=next((u for u in access.users() if u['email']==args.reset.strip().lower()),None)
            if not user:raise SystemExit('Account not found.')
            password=getpass.getpass('New temporary password (12–128 characters): ')
            if password!=getpass.getpass('Repeat password: '):raise SystemExit('Passwords did not match.')
            access.reset_password(user['id'],password,'local recovery')
            print('Password reset; existing sessions revoked. Password change required at next sign-in.')
    finally:access.close()

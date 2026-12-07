"""LAN account management with revocable, server-side sessions."""
from contextlib import contextmanager
import hashlib
import re
import secrets
import sqlite3
import threading
import time
from argon2 import PasswordHasher
from argon2.exceptions import VerificationError,InvalidHashError

PASSWORDS=PasswordHasher(time_cost=2,memory_cost=19456,parallelism=1)


class AccessError(ValueError):
    def __init__(self,message,status=400):super().__init__(message);self.status=status


def password_valid(value):
    if not isinstance(value,str) or not 12<=len(value)<=128:
        raise AccessError('Use a password with 12 to 128 characters.')
    return value


def valid_email(value):
    value=str(value or '').strip().lower()
    if len(value)>254 or value.count('@')!=1:
        raise AccessError('Enter a valid email address.')
    local,domain=value.split('@');labels=domain.split('.')
    if (not 1<=len(local)<=64 or not re.fullmatch(r"[a-z0-9.!#$%&'*+/=?^_`{|}~-]+",local)
        or local.startswith('.') or local.endswith('.') or '..' in local or len(labels)<2
        or any(not re.fullmatch(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?',label) for label in labels)):
        raise AccessError('Enter a valid email address.')
    return value


class AccessStore:
    def __init__(self,path,clock=time.time):
        self.clock=clock;self.lock=threading.RLock()
        self.con=sqlite3.connect(path,check_same_thread=False,isolation_level=None,timeout=10)
        self.con.row_factory=sqlite3.Row
        self.con.executescript('''PRAGMA journal_mode=WAL;
          PRAGMA foreign_keys=ON;
          CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY,username TEXT UNIQUE NOT NULL,name TEXT NOT NULL,
            password_hash TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN ('admin','viewer')),
            active INTEGER NOT NULL DEFAULT 1,must_change INTEGER NOT NULL DEFAULT 1,
            created_at REAL NOT NULL,last_login REAL);
          CREATE TABLE IF NOT EXISTS sessions (
            token_hash TEXT PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            csrf TEXT NOT NULL,created_at REAL NOT NULL,last_seen REAL NOT NULL,expires_at REAL NOT NULL);
          CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
          CREATE TABLE IF NOT EXISTS attempts (ip TEXT NOT NULL,username TEXT NOT NULL,at REAL NOT NULL);
          CREATE INDEX IF NOT EXISTS attempts_time ON attempts(at);
          CREATE TABLE IF NOT EXISTS audit (
            id INTEGER PRIMARY KEY,at REAL NOT NULL,actor TEXT NOT NULL,action TEXT NOT NULL,target TEXT NOT NULL,ip TEXT NOT NULL);
        ''')
        self.dummy=PASSWORDS.hash(secrets.token_urlsafe(24))

    @contextmanager
    def transaction(self):
        with self.lock:
            self.con.execute('BEGIN IMMEDIATE')
            try:yield;self.con.execute('COMMIT')
            except Exception:self.con.execute('ROLLBACK');raise

    def close(self):self.con.close()

    def audit(self,actor,action,target='',ip=''):
        self.con.execute('INSERT INTO audit(at,actor,action,target,ip) VALUES (?,?,?,?,?)',
                         [self.clock(),str(actor)[:254],action,str(target)[:254],str(ip)[:64]])
        self.con.execute('DELETE FROM audit WHERE id<(SELECT coalesce(max(id),0)-10000 FROM audit)')

    @staticmethod
    def public(row):
        # Retain the existing SQLite column to preserve account IDs and foreign keys.
        return {'email':row['username'],**{k:row[k] for k in ('id','name','role','active','must_change','created_at','last_login')}}

    def users(self):
        with self.lock:return [self.public(r) for r in self.con.execute('SELECT * FROM users ORDER BY username')]

    def history(self):
        with self.lock:return [dict(r) for r in self.con.execute('SELECT at,actor,action,target,ip FROM audit ORDER BY id DESC LIMIT 100')]

    def create(self,email,name,password,role='viewer',actor='local setup',ip='',must_change=True):
        username=valid_email(email);name=str(name or '').strip()
        if not 1<=len(name)<=80:raise AccessError('Enter a display name of up to 80 characters.')
        if role not in ('admin','viewer'):raise AccessError('Choose Admin or Viewer.')
        encoded=PASSWORDS.hash(password_valid(password))
        with self.transaction():
            try:
                result=self.con.execute('INSERT INTO users(username,name,password_hash,role,must_change,created_at) VALUES (?,?,?,?,?,?)',
                                        [username,name,encoded,role,int(must_change),self.clock()])
            except sqlite3.IntegrityError:raise AccessError('That email address already has an account.') from None
            self.audit(actor,'user.created',username,ip)
            return result.lastrowid

    def login(self,email,password,ip):
        username=str(email or '').strip().lower()[:255];ip=str(ip)[:64];now=self.clock()
        if not isinstance(password,str) or len(password)>128:raise AccessError('Incorrect email or password.',401)
        with self.lock:
            self.con.execute('DELETE FROM attempts WHERE at<?',[now-900])
            ip_count,user_count=self.con.execute('SELECT count(*) FILTER (WHERE ip=?),count(*) FILTER (WHERE username=?) FROM attempts',[ip,username]).fetchone()
            if ip_count>=30 or user_count>=10:raise AccessError('Too many sign-in attempts. Try again in 15 minutes.',429)
            row=self.con.execute('SELECT * FROM users WHERE username=?',[username]).fetchone()
            try:valid=PASSWORDS.verify(row['password_hash'] if row else self.dummy,password)
            except (VerificationError,InvalidHashError):valid=False
            try:valid_email(username);valid_address=True
            except AccessError:valid_address=False
            if not row or not valid or not row['active'] or not valid_address:
                self.con.execute('INSERT INTO attempts VALUES (?,?,?)',[ip,username,now]);self.audit(username,'login.failed','',ip)
                raise AccessError('Incorrect email or password.',401)
            with self.transaction():
                self.con.execute('DELETE FROM attempts WHERE username=?',[username])
                self.con.execute('DELETE FROM sessions WHERE expires_at<=? OR last_seen<?',[now,now-1800])
                self.con.execute('DELETE FROM sessions WHERE token_hash IN (SELECT token_hash FROM sessions WHERE user_id=? ORDER BY created_at DESC LIMIT -1 OFFSET 4)',[row['id']])
                token=secrets.token_urlsafe(32);csrf=secrets.token_urlsafe(32)
                self.con.execute('INSERT INTO sessions VALUES (?,?,?,?,?,?)',[hashlib.sha256(token.encode()).hexdigest(),row['id'],csrf,now,now,now+43200])
                self.con.execute('UPDATE users SET last_login=? WHERE id=?',[now,row['id']]);self.audit(username,'login.success','',ip)
            return token,{'user':self.public(row),'csrf':csrf}

    def session(self,token):
        if not token or not re.fullmatch(r'[A-Za-z0-9_-]{43}',token):return None
        key=hashlib.sha256(token.encode()).hexdigest();now=self.clock()
        with self.lock:
            row=self.con.execute('''SELECT u.*,s.csrf,s.last_seen,s.expires_at FROM sessions s JOIN users u ON u.id=s.user_id
              WHERE s.token_hash=? AND u.active=1''',[key]).fetchone()
            if not row:return None
            if row['expires_at']<=now or row['last_seen']<=now-1800:
                self.con.execute('DELETE FROM sessions WHERE token_hash=?',[key]);return None
            if now-row['last_seen']>=60:self.con.execute('UPDATE sessions SET last_seen=? WHERE token_hash=?',[now,key])
            return {'user':self.public(row),'csrf':row['csrf']}

    def logout(self,token,actor,ip):
        with self.transaction():
            self.con.execute('DELETE FROM sessions WHERE token_hash=?',[hashlib.sha256(token.encode()).hexdigest()])
            self.audit(actor,'logout','',ip)

    def update(self,user_id,changes,actor,ip=''):
        with self.transaction():
            row=self.con.execute('SELECT * FROM users WHERE id=?',[user_id]).fetchone()
            if not row:raise AccessError('User not found.',404)
            role=changes.get('role',row['role']);active=changes.get('active',bool(row['active']));name=str(changes.get('name',row['name'])).strip()
            email=valid_email(changes['email']) if 'email' in changes else row['username']
            if role not in ('viewer','admin') or not isinstance(active,bool) or not 1<=len(name)<=80:raise AccessError('Check the name, role and account status.')
            if row['role']=='admin' and row['active'] and (role!='admin' or not active):
                count=self.con.execute("SELECT count(*) FROM users WHERE active=1 AND role='admin'").fetchone()[0]
                if count<=1:raise AccessError('Keep at least one active administrator.')
            try:self.con.execute('UPDATE users SET role=?,active=?,name=?,username=? WHERE id=?',[role,int(active),name,email,user_id])
            except sqlite3.IntegrityError:raise AccessError('That email address already has an account.') from None
            if role!=row['role'] or active!=bool(row['active']) or email!=row['username']:self.con.execute('DELETE FROM sessions WHERE user_id=?',[user_id])
            if email!=row['username']:self.audit(row['username'],'email.changed',email,ip)
            self.audit(actor,'user.updated',email,ip)

    def reset_password(self,user_id,password,actor,ip=''):
        encoded=PASSWORDS.hash(password_valid(password))
        with self.transaction():
            row=self.con.execute('SELECT username FROM users WHERE id=?',[user_id]).fetchone()
            if not row:raise AccessError('User not found.',404)
            self.con.execute('UPDATE users SET password_hash=?,must_change=1 WHERE id=?',[encoded,user_id])
            self.con.execute('DELETE FROM attempts WHERE username IN (?,?)',[row['username'],'change:'+row['username']])
            self.con.execute('DELETE FROM sessions WHERE user_id=?',[user_id]);self.audit(actor,'password.reset',row['username'],ip)

    def change_password(self,user_id,old,new,ip=''):
        password_valid(new)
        if old==new:raise AccessError('Choose a different password from your current password.')
        with self.lock:
            row=self.con.execute('SELECT * FROM users WHERE id=?',[user_id]).fetchone()
            if not row or not row['active']:raise AccessError('Please sign in to continue.',401)
            now=self.clock();key='change:'+row['username']
            self.con.execute('DELETE FROM attempts WHERE at<?',[now-900])
            if self.con.execute('SELECT count(*) FROM attempts WHERE username=?',[key]).fetchone()[0]>=10:
                raise AccessError('Too many password attempts. Try again in 15 minutes.',429)
            try:valid=PASSWORDS.verify(row['password_hash'],str(old)) if row else False
            except (VerificationError,InvalidHashError):valid=False
            if not valid:
                self.con.execute('INSERT INTO attempts VALUES (?,?,?)',[str(ip)[:64],key,now])
                self.audit(row['username'],'password.change_failed','',ip)
                raise AccessError('Current password is incorrect.')
            with self.transaction():
                self.con.execute('UPDATE users SET password_hash=?,must_change=0 WHERE id=?',[PASSWORDS.hash(new),user_id])
                self.con.execute('DELETE FROM attempts WHERE username=?',[key])
                self.con.execute('DELETE FROM sessions WHERE user_id=?',[user_id]);self.audit(row['username'],'password.changed','',ip)

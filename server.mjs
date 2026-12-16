import express from 'express';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';

const mailboxName = /^[a-z][a-z0-9-]{0,31}$/;
const validAddress = s => typeof s === 'string' && s.length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s);
const present = (s, max) => typeof s === 'string' && s.trim().length > 0 && s.length <= max;
const bad = (status, message) => Object.assign(new Error(message), {status});
export function createService(file) {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS mailboxes (name TEXT PRIMARY KEY) STRICT;
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY, mailbox TEXT NOT NULL REFERENCES mailboxes(name),
      recipient TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL,
      is_read INTEGER NOT NULL CHECK(is_read IN (0, 1)), created_at TEXT NOT NULL
    ) STRICT;
    INSERT OR IGNORE INTO mailboxes VALUES ('inbox'), ('sent'), ('trash');
    CREATE INDEX IF NOT EXISTS mailbox_time ON messages(mailbox, created_at DESC, id DESC);
  `);
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({limit:'32kb'}));
  app.use((req,res,next) => {
    res.set('Cache-Control','no-store');
    if (['POST','PATCH'].includes(req.method) && !req.is('application/json')) return next(bad(415,'Expected application/json'));
    next();
  });
  const row = db.prepare('SELECT * FROM messages WHERE id = ?');
  const exists = db.prepare('SELECT 1 FROM mailboxes WHERE name = ?');
  const message = id => {
    const result = row.get(id);
    if (!result) throw bad(404,'Message not found');
    return serialize(result);
  };
  const serialize = ({is_read, created_at, ...other}) => ({...other, read:Boolean(is_read), createdAt:created_at});
  const object = (req, keys) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body) ||
        Object.keys(req.body).some(k => !keys.includes(k))) throw bad(400,'Invalid JSON fields');
    return req.body;
  };
  app.get('/mailboxes', (_,res) => res.json(db.prepare('SELECT name FROM mailboxes ORDER BY name').all()));
  app.post('/mailboxes',(req,res) => {
    const {name} = object(req,['name']);
    if (typeof name !== 'string' || !mailboxName.test(name)) throw bad(400,'Use a lower-case mailbox slug');
    if (!db.prepare('INSERT OR IGNORE INTO mailboxes VALUES (?)').run(name).changes) throw bad(409,'Mailbox already exists');
    res.status(201).json({name});
  });
  app.get('/messages',(req,res) => {
    const {mailbox} = req.query;
    if (mailbox !== undefined && (typeof mailbox !== 'string' || !mailboxName.test(mailbox))) throw bad(400,'Invalid mailbox filter');
    if (mailbox !== undefined && !exists.get(mailbox)) throw bad(404,'Mailbox not found');
    const results = mailbox === undefined ?
      db.prepare('SELECT * FROM messages ORDER BY created_at DESC, id DESC').all() :
      db.prepare('SELECT * FROM messages WHERE mailbox = ? ORDER BY created_at DESC, id DESC').all(mailbox);
    res.json(results.map(serialize));
  });
  app.get('/messages/:id',(req,res) => res.json(message(req.params.id)));
  app.post('/messages',(req,res) => {
    const {recipient,subject,body} = object(req,['recipient','subject','body']);
    if (!validAddress(recipient) || !present(subject,200) || !present(body,10000)) throw bad(400,'Invalid recipient, subject, or body');
    const id = randomUUID();
    db.prepare("INSERT INTO messages VALUES (?, 'sent', ?, ?, ?, 1, ?)").run(id,recipient,subject,body,new Date().toISOString());
    res.location('/messages/'+id).status(201).json(message(id));
  });
  app.patch('/messages/:id',(req,res) => {
    const {mailbox, read} = object(req,['mailbox','read']);
    if (mailbox === undefined && read === undefined) throw bad(400,'Supply mailbox or read');
    if (read !== undefined && typeof read !== 'boolean') throw bad(400,'Invalid read value');
    if (mailbox !== undefined && (typeof mailbox !== 'string' || !mailboxName.test(mailbox))) throw bad(400,'Invalid mailbox name');
    if (mailbox !== undefined && !exists.get(mailbox)) throw bad(404,'Mailbox not found');
    const current = message(req.params.id);
    db.prepare('UPDATE messages SET mailbox = ?, is_read = ? WHERE id = ?').run(mailbox ?? current.mailbox, Number(read ?? current.read),current.id);
    res.json(message(current.id));
  });
  app.delete('/messages/:id',(req,res) => {
    if (!db.prepare('DELETE FROM messages WHERE id = ?').run(req.params.id).changes) throw bad(404,'Message not found');
    res.status(204).end();
  });
  app.use((_,res) => res.status(404).json({error:'Route not found'}));
  app.use((err,req,res,next) => {
    if (res.headersSent) return next(err);
    const status = [400,404,409,413,415].includes(err.status) ? err.status : 500;
    res.status(status).json({error: status >= 500 ? 'Unexpected service error' : err.type ? 'Invalid request body' : err.message});
  });
  return {app, db};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const {app,db} = createService(process.env.DB_FILE ?? 'mail.sqlite');
  const server = app.listen(Number(process.env.PORT ?? 4317),'127.0.0.1',() => console.log('Mail service: http://127.0.0.1:'+server.address().port));
  for (const name of ['SIGINT','SIGTERM']) process.on(name,() => server.close(() => {db.close(); process.exit(0);}));
}

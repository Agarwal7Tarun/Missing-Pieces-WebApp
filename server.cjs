const express = require('express');
const cors = require('cors');
const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const isProduction = process.env.NODE_ENV === 'production';
const allowedOrigins = (process.env.CORS_ORIGINS || (isProduction ? '' : 'http://localhost:5173,http://127.0.0.1:5173'))
  .split(',').map(origin => origin.trim()).filter(Boolean);
const corsOptions = {
  origin(origin,callback) { callback(null,Boolean(origin && allowedOrigins.includes(origin))); },
};
const matchesRequestOrigin = (origin,host,protocol) => {
  try {
    return new URL(origin).origin === `${protocol}://${host}`;
  } catch {
    return false;
  }
};
const io = new Server(server, {
  cors:corsOptions,
  allowRequest(req,callback) {
    const origin=req.headers.origin;
    if (!origin) return callback(null,true);
    const protocol=(req.headers['x-forwarded-proto'] || (req.connection.encrypted?'https':'http')).split(',')[0].trim();
    return callback(null,matchesRequestOrigin(origin,req.headers.host,protocol) || allowedOrigins.includes(origin));
  },
});
const databasePath = path.resolve(process.env.DB_PATH || path.join(__dirname, 'missing_pieces.sqlite'));
fs.mkdirSync(path.dirname(databasePath), { recursive:true });
const db = new Database(databasePath);
db.pragma('journal_mode = WAL');
db.pragma('busy_timeout = 5000');

app.disable('x-powered-by');
app.set('trust proxy',process.env.TRUST_PROXY==='true' ? 1 : false);
app.use((req,res,next) => {
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Referrer-Policy','no-referrer');
  next();
});
app.use((req,res,next) => {
  const origin=req.get('origin');
  if (!origin) return next();
  const protocol=(req.get('x-forwarded-proto') || req.protocol).split(',')[0].trim();
  if (matchesRequestOrigin(origin,req.get('host'),protocol)) return next();
  if (!allowedOrigins.includes(origin)) return res.status(403).json({ error:'Origin is not allowed' });
  return cors(corsOptions)(req,res,next);
});
app.use(express.json({ limit: '5mb' }));

const hashPassword = password => {
  const salt = crypto.randomBytes(16).toString('hex');
  return `scrypt$${salt}$${crypto.scryptSync(password,salt,64).toString('hex')}`;
};
const isPasswordHash = value => typeof value === 'string' && value.startsWith('scrypt$');
const verifyPassword = (password,stored) => {
  if (isPasswordHash(stored)) {
    const [,salt,expected] = stored.split('$');
    const actual = crypto.scryptSync(password,salt,64);
    const expectedBuffer = Buffer.from(expected,'hex');
    return expectedBuffer.length === actual.length && crypto.timingSafeEqual(actual,expectedBuffer);
  }
  return typeof stored === 'string' && stored === password;
};

db.exec(`
CREATE TABLE IF NOT EXISTS event (id INTEGER PRIMARY KEY, name TEXT, status TEXT, elapsed INTEGER, duration INTEGER, mission_update TEXT, credit_transfer_enabled INTEGER NOT NULL DEFAULT 1, vault_unlocked INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS teams (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE, name TEXT, department TEXT, credits INTEGER, active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE, password TEXT, role TEXT, team_code TEXT, display_name TEXT, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS vault (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT, detail TEXT, cost INTEGER, reliability TEXT, department TEXT, active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS transactions (id INTEGER PRIMARY KEY AUTOINCREMENT, from_team TEXT, to_team TEXT, amount INTEGER, note TEXT, created_at TEXT);
CREATE TABLE IF NOT EXISTS invites (id INTEGER PRIMARY KEY AUTOINCREMENT, from_team TEXT, to_team TEXT, slot TEXT, status TEXT, created_at TEXT);
CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, team TEXT, content TEXT, created_at TEXT);
CREATE TABLE IF NOT EXISTS submissions (id INTEGER PRIMARY KEY AUTOINCREMENT, team_code TEXT, decision TEXT, evidence TEXT, risks TEXT, submitted_at TEXT);
CREATE TABLE IF NOT EXISTS submission_drafts (team_code TEXT PRIMARY KEY, decision TEXT NOT NULL, evidence TEXT NOT NULL, risks TEXT NOT NULL, saved_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS purchased_items (id INTEGER PRIMARY KEY AUTOINCREMENT, team_code TEXT, vault_id INTEGER, purchased_at TEXT);
CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY, case_title TEXT, case_study TEXT, question TEXT);
CREATE TABLE IF NOT EXISTS team_members (id INTEGER PRIMARY KEY AUTOINCREMENT, team_code TEXT, member_name TEXT, member_order INTEGER);
CREATE TABLE IF NOT EXISTS team_questions (team_code TEXT PRIMARY KEY, question TEXT);
CREATE TABLE IF NOT EXISTS team_case_extensions (team_code TEXT PRIMARY KEY, case_extension TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS judging_criteria (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, description TEXT, display_order INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS team_scores (team_code TEXT NOT NULL, criterion_id INTEGER NOT NULL, judged_by TEXT NOT NULL, score INTEGER NOT NULL, updated_at TEXT, PRIMARY KEY(team_code, criterion_id, judged_by));
`);
db.exec(`
CREATE TABLE IF NOT EXISTS team_security_violations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  team_code TEXT,
  violation_type TEXT NOT NULL,
  detected_at TEXT NOT NULL
);
`);
const userColumns = db.prepare('PRAGMA table_info(users)').all().map(column => column.name);
if (!userColumns.includes('display_name')) db.exec('ALTER TABLE users ADD COLUMN display_name TEXT');
if (!userColumns.includes('active')) db.exec('ALTER TABLE users ADD COLUMN active INTEGER NOT NULL DEFAULT 1');
if (!userColumns.includes('locked')) db.exec('ALTER TABLE users ADD COLUMN locked INTEGER NOT NULL DEFAULT 0');
if (!userColumns.includes('lock_reason')) db.exec('ALTER TABLE users ADD COLUMN lock_reason TEXT');
if (!userColumns.includes('lock_count')) db.exec('ALTER TABLE users ADD COLUMN lock_count INTEGER NOT NULL DEFAULT 0');
if (!userColumns.includes('locked_at')) db.exec('ALTER TABLE users ADD COLUMN locked_at TEXT');

const eventColumns = db.prepare('PRAGMA table_info(event)').all().map(column => column.name);
if (!eventColumns.includes('mission_update_id')) db.exec('ALTER TABLE event ADD COLUMN mission_update_id INTEGER DEFAULT 0');
if (!eventColumns.includes('credit_transfer_enabled')) db.exec('ALTER TABLE event ADD COLUMN credit_transfer_enabled INTEGER NOT NULL DEFAULT 1');
if (!eventColumns.includes('vault_unlocked')) db.exec('ALTER TABLE event ADD COLUMN vault_unlocked INTEGER NOT NULL DEFAULT 1');

if (!db.prepare('SELECT 1 FROM event').get()) {
  db.prepare('INSERT INTO event (name,status,elapsed,duration,mission_update) VALUES (?,?,?,?,?)')
    .run('The Missing 40%', 'ready', 0, 5400, 'Mission Update: A supplier breach has been confirmed. Reassess all cyber and financial assumptions.');
}
if (!db.prepare('SELECT 1 FROM settings').get()) {
  db.prepare('INSERT INTO settings (id,case_title,case_study,question) VALUES (?,?,?,?)').run(1,
    'The Critical Operation',
    'A regional company has detected an interruption across its customer service, infrastructure, and payment operations. Leadership has 90 minutes to decide whether to pause operations, isolate affected systems, continue with controls, or move to a fully manual response. No team holds the complete picture. Trust, timing, and resource allocation will determine the outcome.',
    'What should the company do now, and why? Submit a defensible decision supported by evidence and a risk assessment.'
  );
}
if (!db.prepare('SELECT 1 FROM teams').get()) {
  // No demo teams are seeded. Teams are registered only through the Admin or Organizer.
}
db.prepare("DELETE FROM teams WHERE (code=? AND name=? AND department=?) OR (code=? AND name=? AND department=?) OR (code=? AND name=? AND department=?) OR (code=? AND name=? AND department=? )")
  .run('A','Team A','Weather & Customer Intelligence','B','Team B','Infrastructure & Government','C','Team C','Cybersecurity & Finance','D','Team D','Social, Operations & AI');
const adminUsername = process.env.ADMIN_USERNAME || 'admin';
const configuredAdminPassword = process.env.ADMIN_PASSWORD || (!isProduction ? 'admin123' : '');
if (isProduction && configuredAdminPassword && configuredAdminPassword.length<12) {
  throw new Error('ADMIN_PASSWORD must contain at least 12 characters');
}
if (!db.prepare("SELECT id FROM users WHERE role='admin' AND active=1").get()) {
  if (!configuredAdminPassword) throw new Error('Set ADMIN_PASSWORD before starting production without an active Admin account');
  db.prepare('INSERT INTO users (username,password,role,team_code,display_name) VALUES (?,?,?,?,?)')
    .run(adminUsername,hashPassword(configuredAdminPassword),'admin',null,'Master Admin');
}
const defaultAdmin = db.prepare("SELECT id,password FROM users WHERE username='admin' AND role='admin'").get();
if (isProduction && defaultAdmin?.password==='admin123') {
  if (!process.env.ADMIN_PASSWORD) throw new Error('Set ADMIN_PASSWORD to replace the insecure default Admin password');
  db.prepare('UPDATE users SET password=? WHERE id=?').run(hashPassword(process.env.ADMIN_PASSWORD),defaultAdmin.id);
}
for (const user of db.prepare('SELECT id,password FROM users').all()) {
  if (!isPasswordHash(user.password)) {
    db.prepare('UPDATE users SET password=? WHERE id=?').run(hashPassword(String(user.password)),user.id);
  }
}
if (!db.prepare('SELECT 1 FROM vault').get()) {
  const insert = db.prepare('INSERT INTO vault (title,detail,cost,reliability,department) VALUES (?,?,?,?,?)');
  insert.run('Weather Risk Brief','Storm conditions may affect two distribution centres within the next six hours.','4','UNVERIFIED','Weather & Customer');
  insert.run('Grid Stability Record','The regional utility reports stable primary supply, with local redundancy active.','4','VERIFIED','Infrastructure');
  insert.run('Payment Gateway Audit','Three failed controls were identified in the payment gateway integration.','4','INCOMPLETE','Cybersecurity & Finance');
  insert.run('AI Prediction Snapshot','The predictive model suggests a 68% chance of escalation if no action is taken.','4','OUTDATED','Operations & AI');
  insert.run('Customer Sentiment Sample','12,400 customer records show a sharp rise in failed-order complaints.','4','VERIFIED','Customer Intelligence');
  insert.run('Emergency Procurement Option','A manual fulfilment partner is available, but requires 15 minutes to activate.','4','VERIFIED','Operations');
}
db.prepare('DELETE FROM submissions WHERE id NOT IN (SELECT MAX(id) FROM submissions GROUP BY team_code)').run();
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS submissions_team_unique ON submissions(team_code)');

db.prepare('DELETE FROM purchased_items WHERE id NOT IN (SELECT MAX(id) FROM purchased_items GROUP BY team_code,vault_id)').run();
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS purchased_team_vault_unique ON purchased_items(team_code,vault_id)');

const eventRow = () => db.prepare('SELECT * FROM event WHERE id=1').get();
const settingsRow = () => db.prepare('SELECT * FROM settings WHERE id=1').get();
const isEventTimerRunning = () => {
  const event = eventRow();
  return event.status === 'running' && event.elapsed < event.duration;
};
const activeSessions = new Map();
const emitTeamCaseExtension = (teamCode,caseExtension) => io.to(`team-extension:${teamCode}`).emit('teamCaseExtension',{caseExtension});
const clearTeamCaseExtensions = () => {
  const teamsWithExtensions = db.prepare('SELECT team_code FROM team_case_extensions').all();
  db.prepare('DELETE FROM team_case_extensions').run();
  teamsWithExtensions.forEach(({team_code}) => emitTeamCaseExtension(team_code,''));
};
const requestSession = req => {
  const sessionToken = req.get('authorization')?.replace(/^Bearer\s+/i,'');
  const session = sessionToken ? activeSessions.get(sessionToken) : null;
  if (!session) return null;
  if (session.expiresAt <= Date.now() || !db.prepare('SELECT 1 FROM users WHERE id=? AND active=1').get(session.userId)) {
    activeSessions.delete(sessionToken);
    return null;
  }
  return session;
};
app.use('/api', (req,res,next) => {
  res.setHeader('Cache-Control','no-store');
  next();
});
app.use('/api', (req,res,next) => {
  if (req.method !== 'POST' || req.path === '/login') return next();
  const session = requestSession(req);
  if (!session) return res.status(401).json({ error:'A valid login is required' });
  const pathName = req.path;
  let allowed = [];
  if (pathName === '/logout') allowed = ['admin','organizer','judge','team'];
  else if (pathName === '/event/control' || pathName.startsWith('/admin/')) allowed = ['admin'];
  else if (pathName === '/event/update' || pathName === '/settings' || pathName === '/teams' ||
      pathName.startsWith('/teams/') || pathName === '/vault' || pathName === '/team-questions') allowed = ['admin','organizer'];
  else if (pathName.startsWith('/reset/')) {
    const scope = pathName.slice('/reset/'.length);
    allowed = ['admin'];
    if (['case','vault','teams','logs','submissions'].includes(scope)) allowed.push('organizer');
  } else if (pathName.startsWith('/judging-criteria')) allowed = ['admin'];
  else if (pathName === '/team-scores') allowed = ['judge'];
  else if (pathName === '/team-security/violation') allowed = ['team'];
  else if (/^\/vault\/[^/]+\/purchase$/.test(pathName)) allowed = ['team'];
  else if (['/transfer','/invites','/messages','/submission-draft','/submissions'].includes(pathName) ||
      /^\/invites\/[^/]+\/status$/.test(pathName)) allowed = ['team'];
  else return res.status(404).json({ error:'Unknown API operation' });
  if (!allowed.includes(session.role)) return res.status(403).json({ error:`This operation requires ${allowed.join(' or ')} access` });
  const originalJson = res.json.bind(res);
  res.json = data => {
    if (data && data.event && data.teams) {
      const projected = snapshotForSession(session);
      if (data.issuedCredential) projected.issuedCredential = data.issuedCredential;
      return originalJson(projected);
    }
    return originalJson(data);
  };
  req.session = session;
  next();
});
const snapshot = () => ({
  event: eventRow(),
  settings: settingsRow(),
  teams: db.prepare('SELECT * FROM teams ORDER BY code').all(),
  users: db.prepare('SELECT id, username, role, team_code, display_name, active, locked, lock_reason, lock_count, locked_at FROM users ORDER BY role, username').all(),
  teamMembers: db.prepare('SELECT team_code, member_name, member_order FROM team_members ORDER BY team_code, member_order').all(),
  vault: db.prepare('SELECT id,title,cost,reliability,department FROM vault WHERE active=1').all(),
  invites: db.prepare('SELECT * FROM invites ORDER BY id DESC').all(),
  messages: db.prepare('SELECT * FROM messages ORDER BY id DESC LIMIT 100').all(),
  transactions: db.prepare('SELECT * FROM transactions ORDER BY id DESC LIMIT 100').all(),
  submissions: db.prepare('SELECT * FROM submissions ORDER BY id DESC').all(),
  purchases: db.prepare('SELECT * FROM purchased_items ORDER BY id DESC').all(),
  teamQuestions: db.prepare('SELECT team_code, question FROM team_questions').all(),
  judgingCriteria: db.prepare('SELECT id,title,description,display_order,active FROM judging_criteria WHERE active=1 ORDER BY display_order,id').all(),
  teamScores: db.prepare('SELECT team_code,criterion_id,score,judged_by,updated_at FROM team_scores').all(),
});
const snapshotForSession = session => {
  const state = snapshot();
  if (!session) return { event:state.event };
  if (session.role === 'admin' || session.role === 'organizer') return state;
  if (session.role === 'judge') {
    return {
      event:state.event,settings:state.settings,
      teams:state.teams.map(({code,name,department,credits})=>({code,name,department,credits})),
      submissions:state.submissions,judgingCriteria:state.judgingCriteria,
      teamScores:state.teamScores.filter(item=>item.judged_by===session.username)
    };
  }
  const code = session.teamCode;
  return {
    event:state.event,settings:state.settings,
    teams:state.teams.map(({code,name,department,credits})=>({code,name,department,credits})),
    teamMembers:state.teamMembers.filter(item=>item.team_code===code),
    vault:state.vault, invites:state.invites.filter(item=>item.from_team===code||item.to_team===code),
    messages:state.messages,
    transactions:state.transactions.filter(item=>item.from_team===code||item.to_team===code),
    submissions:state.submissions.filter(item=>item.team_code===code),
    purchases:state.purchases.filter(item=>item.team_code===code),
    teamQuestions:state.teamQuestions.filter(item=>item.team_code===code),
    judgingCriteria:state.judgingCriteria,
    teamScores:state.teamScores.filter(item=>item.team_code===code)
  };
};
const emitState = () => {
  for (const socket of io.sockets.sockets.values()) {
    const session = requestSession({get:()=>socket.data.sessionToken ? `Bearer ${socket.data.sessionToken}` : ''});
    if (socket.data.sessionToken && !session) {
      socket.emit('sessionExpired');
      if (socket.data.teamExtensionCode) socket.leave(`team-extension:${socket.data.teamExtensionCode}`);
      delete socket.data.teamExtensionCode;
      delete socket.data.teamExtensionUserId;
      delete socket.data.sessionUserId;
      delete socket.data.sessionToken;
    }
    socket.emit('state', snapshotForSession(session));
  }
};
setInterval(() => {
  const now=Date.now();
  for (const [token,session] of activeSessions) {
    if (session.expiresAt<=now) activeSessions.delete(token);
  }
  for (const socket of io.sockets.sockets.values()) {
    if (!socket.data.sessionToken || activeSessions.has(socket.data.sessionToken)) continue;
    socket.emit('sessionExpired');
    if (socket.data.teamExtensionCode) socket.leave(`team-extension:${socket.data.teamExtensionCode}`);
    delete socket.data.teamExtensionCode;
    delete socket.data.teamExtensionUserId;
    delete socket.data.sessionUserId;
    delete socket.data.sessionToken;
    socket.emit('state',snapshotForSession(null));
  }
},60*1000).unref();

const loginAttempts = new Map();
app.post('/api/login', (req,res) => {
  const ip = req.ip;
  const attempt = loginAttempts.get(ip) || { count:0, since:Date.now() };
  if (Date.now()-attempt.since > 15*60*1000) { attempt.count=0; attempt.since=Date.now(); }
  if (attempt.count>=10) return res.status(429).json({ error:'Too many login attempts. Try again in 15 minutes.' });
  const { username, password, role } = req.body;
  const user = db.prepare('SELECT * FROM users WHERE username=?').get(username);
  if (!user || typeof password !== 'string' || !verifyPassword(password,user.password)) {
    attempt.count++;
    loginAttempts.set(ip,attempt);
    return res.status(401).json({ error:'Invalid credentials' });
  }
  loginAttempts.delete(ip);
  if (!isPasswordHash(user.password)) db.prepare('UPDATE users SET password=? WHERE id=?').run(hashPassword(password),user.id);
  if (!user.active) return res.status(403).json({ error:'This account is deactivated' });
  if (user.locked) return res.status(423).json({ error:`This Team profile is locked: ${user.lock_reason || 'a tab-switch violation was detected'}` });
  if (role && user.role !== role) return res.status(403).json({ error:`Credentials do not have the ${role} role` });
  if (user.role === 'team' && !user.team_code) return res.status(403).json({ error:'Team account is missing a team assignment' });
  if (user.role === 'team' && !isEventTimerRunning()) {
    return res.status(403).json({ error:'Team accounts can sign in only while the event timer is running' });
  }
  const sessionToken = crypto.randomBytes(32).toString('hex');
  activeSessions.set(sessionToken,{userId:user.id,username:user.username,role:user.role,teamCode:user.team_code,expiresAt:Date.now()+8*60*60*1000});
  res.json({ username:user.username, displayName:user.display_name, role:user.role, teamCode:user.team_code, sessionToken });
});
app.post('/api/logout', (req,res) => {
  const token=req.get('authorization')?.replace(/^Bearer\s+/i,'');
  activeSessions.delete(token);
  for (const socket of io.sockets.sockets.values()) {
    if (socket.data.sessionToken!==token) continue;
    if (socket.data.teamExtensionCode) socket.leave(`team-extension:${socket.data.teamExtensionCode}`);
    delete socket.data.teamExtensionCode;
    delete socket.data.teamExtensionUserId;
    delete socket.data.sessionUserId;
    delete socket.data.sessionToken;
    socket.emit('state',snapshotForSession(null));
  }
  res.json({ok:true});
});
app.post('/api/team-security/violation', (req,res) => {
  const session = req.session;
  const violationType = String(req.body.type || '').trim();
  if (!['tab_hidden','window_blur','fullscreen_exit'].includes(violationType)) {
    return res.status(400).json({ error:'Unknown tab security violation' });
  }
  const detectedAt = new Date().toISOString();
  db.prepare('INSERT INTO team_security_violations (user_id,team_code,violation_type,detected_at) VALUES (?,?,?,?)')
    .run(session.userId,session.teamCode,violationType,detectedAt);
  const lockReason = violationType === 'tab_hidden'
    ? 'Tab switch or hidden window detected'
    : violationType === 'fullscreen_exit'
      ? 'Fullscreen mode exited'
      : 'Window focus was lost';
  db.prepare('UPDATE users SET locked=1,lock_reason=?,lock_count=lock_count+1,locked_at=? WHERE id=?')
    .run(lockReason,detectedAt,session.userId);
  for (const [token,activeSession] of activeSessions) {
    if (activeSession.userId===session.userId) activeSessions.delete(token);
  }
  for (const socket of io.sockets.sockets.values()) {
    if (socket.data.sessionUserId===session.userId) {
      socket.emit('accountLocked',{reason:lockReason});
      if (socket.data.teamExtensionCode) socket.leave(`team-extension:${socket.data.teamExtensionCode}`);
      delete socket.data.teamExtensionCode;
      delete socket.data.teamExtensionUserId;
      delete socket.data.sessionUserId;
      delete socket.data.sessionToken;
    }
  }
  emitState();
  res.json({locked:true,reason:lockReason});
});
app.get('/api/state', (req,res) => res.json(snapshotForSession(requestSession(req))));
app.get('/api/team-vault/:code', (req,res) => {
  const session = requestSession(req);
  if (!session || session.role !== 'team') {
    return res.status(403).json({ error:'A Team login is required to view purchased Data Vault details' });
  }
  const code = String(req.params.code || '').trim().toUpperCase();
  if (session.teamCode !== code) {
    return res.status(403).json({ error:'Teams can view only their own purchased Data Vault details' });
  }
  if (!eventRow().vault_unlocked) {
    return res.status(409).json({ error:'The Data Vault is locked by the Admin' });
  }
  const details = db.prepare(`
    SELECT vault.id,vault.detail
    FROM vault
    JOIN purchased_items ON purchased_items.vault_id=vault.id
    WHERE purchased_items.team_code=? AND vault.active=1
  `).all(code);
  res.json(details);
});
app.get('/api/health', (req,res) => res.json({ ok:true }));

app.get('/api/team-case-extensions/:code', (req,res) => {
  const session = requestSession(req);
  if (!session) return res.status(401).json({ error:'A login is required to view this case extension' });
  const code = String(req.params.code || '').trim().toUpperCase();
  if (session.role === 'team' && session.teamCode !== code) {
    return res.status(403).json({ error:'This case extension belongs to another team' });
  }
  if (!['team','organizer','admin'].includes(session.role)) {
    return res.status(403).json({ error:'This role cannot view team case extensions' });
  }
  if (!db.prepare('SELECT 1 FROM teams WHERE code=?').get(code)) {
    return res.status(404).json({ error:'Team not found' });
  }
  const extension = db.prepare('SELECT case_extension FROM team_case_extensions WHERE team_code=?').get(code);
  res.json({ caseExtension:extension?.case_extension || '' });
});

app.post('/api/event/control', (req,res) => {
  const { action } = req.body;
  if (!['start','pause','end','reset'].includes(action)) return res.status(400).json({ error:'Unknown event control action' });
  if (action === 'start') db.prepare('UPDATE event SET status=? WHERE id=1').run('running');
  if (action === 'pause') db.prepare('UPDATE event SET status=? WHERE id=1').run('paused');
  if (action === 'end') db.prepare('UPDATE event SET status=? WHERE id=1').run('ended');
  if (action === 'reset') db.prepare('UPDATE event SET elapsed=0,status=?,mission_update_id=0 WHERE id=1').run('ready');
  emitState(); res.json(snapshot());
});

app.post('/api/event/update', (req,res) => {
  const { elapsed, mission_update } = req.body;
  if (elapsed === undefined && mission_update === undefined) return res.status(400).json({ error:'An event update is required' });
  if (elapsed !== undefined && (!Number.isSafeInteger(elapsed) || elapsed<0 || elapsed>eventRow().duration)) {
    return res.status(400).json({ error:'Elapsed time must be a whole number within the event duration' });
  }
  if (mission_update !== undefined && (typeof mission_update!=='string' || mission_update.length>5000)) {
    return res.status(400).json({ error:'Mission update must be text no longer than 5000 characters' });
  }
  if (elapsed !== undefined) db.prepare('UPDATE event SET elapsed=? WHERE id=1').run(elapsed);
  if (mission_update !== undefined) {
    db.prepare('UPDATE event SET mission_update=?,mission_update_id=mission_update_id+1 WHERE id=1').run(mission_update);
  }
  emitState(); res.json(snapshot());
});

app.post('/api/admin/time', (req,res) => {
  const session = requestSession(req);
  if (!session || session.role !== 'admin') {
    return res.status(403).json({ error:'An Admin login is required to add event time' });
  }
  const minutes = Number(req.body.minutes);
  if (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > 1440) {
    return res.status(400).json({ error:'Enter a whole number of minutes from 1 to 1440' });
  }
  const event = eventRow();
  const duration = event.duration + minutes * 60;
  if (!Number.isSafeInteger(duration)) return res.status(400).json({ error:'Event duration is too large to extend' });
  db.prepare('UPDATE event SET duration=? WHERE id=1').run(duration);
  emitState(); res.json(snapshot());
});

app.post('/api/admin/trading-controls', (req,res) => {
  const session = requestSession(req);
  if (!session || session.role !== 'admin') {
    return res.status(403).json({ error:'An Admin login is required to change trading and Data Vault access' });
  }
  const { creditTransferEnabled,vaultUnlocked } = req.body;
  if (creditTransferEnabled === undefined && vaultUnlocked === undefined) {
    return res.status(400).json({ error:'At least one access setting must be provided' });
  }
  if (creditTransferEnabled !== undefined && typeof creditTransferEnabled !== 'boolean') {
    return res.status(400).json({ error:'Credit transfer access must be enabled or disabled' });
  }
  if (vaultUnlocked !== undefined && typeof vaultUnlocked !== 'boolean') {
    return res.status(400).json({ error:'Data Vault access must be locked or unlocked' });
  }
  const event = eventRow();
  db.prepare('UPDATE event SET credit_transfer_enabled=?,vault_unlocked=? WHERE id=1')
    .run(
      creditTransferEnabled === undefined ? event.credit_transfer_enabled : Number(creditTransferEnabled),
      vaultUnlocked === undefined ? event.vault_unlocked : Number(vaultUnlocked)
    );
  emitState(); res.json(snapshot());
});

app.post('/api/admin/credit', (req,res) => {
  const { code, amount, action } = req.body;
  if (!['set','add'].includes(action) || !Number.isSafeInteger(amount) || amount<0) return res.status(400).json({ error:'Credit amount and action are invalid' });
  const team = db.prepare('SELECT * FROM teams WHERE code=?').get(code);
  if (!team) return res.status(404).json({ error:'Team not found' });
  const delta = action === 'set' ? Number(amount) - team.credits : Number(amount);
  db.prepare('UPDATE teams SET credits=? WHERE code=?').run(team.credits + delta, code);
  db.prepare('INSERT INTO transactions (from_team,to_team,amount,note,created_at) VALUES (?,?,?,?,?)')
    .run('ADMIN',code,Number(amount),'Admin credit adjustment',new Date().toISOString());
  emitState(); res.json(snapshot());
});

app.post('/api/settings', (req,res) => {
  const { case_title, case_study, question } = req.body;
  if (typeof case_title!=='string' || typeof case_study!=='string' || case_title.length>300 || case_study.length>50000 ||
      (question!==undefined && (typeof question!=='string' || question.length>5000))) {
    return res.status(400).json({ error:'Case title, study, or question is invalid or too long' });
  }
  const current = db.prepare('SELECT question FROM settings WHERE id=1').get();
  db.prepare('UPDATE settings SET case_title=?,case_study=?,question=? WHERE id=1')
    .run(case_title,case_study,question !== undefined ? question : current.question);
  emitState(); res.json(snapshot());
});

app.post('/api/teams', (req,res) => {
  const { code,name,department,credits } = req.body;
  const normalizedCode = String(code || '').trim().toUpperCase();
  if (!normalizedCode || !name || !department) return res.status(400).json({ error:'Code, name, and department are required' });
  if ([name,department].some(value=>typeof value!=='string') || !Number.isSafeInteger(Number(credits ?? 10)) || Number(credits ?? 10)<0) {
    return res.status(400).json({ error:'Team name, department, or starting credits are invalid' });
  }
  const existing = db.prepare('SELECT id FROM teams WHERE code=?').get(normalizedCode);
  if (existing) return res.status(409).json({ error:'Team code already exists' });
  const username = `team${normalizedCode.toLowerCase()}`;
  if (db.prepare('SELECT id FROM users WHERE username=?').get(username)) return res.status(409).json({ error:'Generated team username already exists; choose a different team code' });
  const password = crypto.randomBytes(18).toString('base64url');
  const createTeam = db.transaction(() => {
    db.prepare('INSERT INTO teams (code,name,department,credits) VALUES (?,?,?,?)').run(normalizedCode,name.trim(),department.trim(),Number(credits ?? 10));
    db.prepare('INSERT INTO users (username,password,role,team_code,display_name) VALUES (?,?,?,?,?)')
      .run(username,hashPassword(password),'team',normalizedCode,name.trim());
  });
  createTeam();
  emitState(); res.json({...snapshot(),issuedCredential:{username,password}});
});
app.post('/api/teams/:code/remove', (req,res) => {
  const code = String(req.params.code || '').toUpperCase();
  const team = db.prepare('SELECT id FROM teams WHERE code=?').get(code);
  if (!team) return res.status(404).json({ error:'Team not found' });
  emitTeamCaseExtension(code,'');
  db.prepare('DELETE FROM teams WHERE code=?').run(code);
  db.prepare('DELETE FROM users WHERE role=? AND team_code=?').run('team',code);
  db.prepare('DELETE FROM purchased_items WHERE team_code=?').run(code);
  db.prepare('DELETE FROM submissions WHERE team_code=?').run(code);
  db.prepare('DELETE FROM submission_drafts WHERE team_code=?').run(code);
  db.prepare('DELETE FROM team_scores WHERE team_code=?').run(code);
  db.prepare('DELETE FROM invites WHERE from_team=? OR to_team=?').run(code,code);
  db.prepare('DELETE FROM messages WHERE team=?').run(code);
  db.prepare('DELETE FROM team_members WHERE team_code=?').run(code);
  db.prepare('DELETE FROM team_questions WHERE team_code=?').run(code);
  db.prepare('DELETE FROM team_case_extensions WHERE team_code=?').run(code);
  emitState(); res.json(snapshot());
});
app.post('/api/teams/:code', (req,res) => {
  const { name,department } = req.body;
  db.prepare('UPDATE teams SET name=?,department=? WHERE code=?').run(name,department,req.params.code);
  emitState(); res.json(snapshot());
});

app.post('/api/vault', (req,res) => {
  const { title,detail,cost,reliability,department } = req.body;
  if ([title,detail,reliability,department].some(value=>typeof value!=='string') || !title.trim() ||
      !Number.isSafeInteger(cost) || cost<0 || title.length>300 || detail.length>50000) {
    return res.status(400).json({ error:'Vault item details or cost are invalid' });
  }
  db.prepare('INSERT INTO vault (title,detail,cost,reliability,department) VALUES (?,?,?,?,?)').run(title,detail,cost,reliability,department);
  emitState(); res.json(snapshot());
});
app.post('/api/vault/:id/purchase', (req,res) => {
  const session = requestSession(req);
  if (!session || session.role!=='team' || String(req.body.teamCode || '').trim().toUpperCase()!==session.teamCode) {
    return res.status(403).json({ error:'Teams can purchase Data Vault items only for their own account' });
  }
  if (!eventRow().vault_unlocked) {
    return res.status(409).json({ error:'The Data Vault is locked by the Admin' });
  }
  const item = db.prepare('SELECT * FROM vault WHERE id=?').get(req.params.id);
  const team = db.prepare('SELECT * FROM teams WHERE code=?').get(session.teamCode);
  if (!item || !team) return res.status(404).json({ error:'Item or team not found' });

  const alreadyPurchased = db.prepare('SELECT id FROM purchased_items WHERE team_code=? AND vault_id=?').get(team.code,item.id);
  if (alreadyPurchased) return res.status(409).json({ error:'This item has already been purchased' });
  if (team.credits < item.cost) return res.status(400).json({ error:'Not enough credits' });

  db.prepare('UPDATE teams SET credits=credits-? WHERE code=?').run(item.cost,team.code);
  db.prepare('INSERT INTO purchased_items (team_code,vault_id,purchased_at) VALUES (?,?,?)').run(team.code,item.id,new Date().toISOString());
  db.prepare('INSERT INTO transactions (from_team,to_team,amount,note,created_at) VALUES (?,?,?,?,?)')
    .run(team.code,'DATA VAULT',item.cost,item.title,new Date().toISOString());

  emitState();
  res.json(snapshot());
});

app.post('/api/transfer', (req,res) => {
  const session = requestSession(req);
  if (!session) return res.status(401).json({ error:'A Team login is required to transfer credits' });
  if (session.role !== 'team' || !session.teamCode) {
    return res.status(403).json({ error:'Only a Team account can transfer credits' });
  }
  if (!eventRow().credit_transfer_enabled) {
    return res.status(409).json({ error:'Time for trading data is over' });
  }
  const { to,amount,note } = req.body;
  const receiverCode = typeof to === 'string' ? to.trim().toUpperCase() : '';
  if (!receiverCode) return res.status(400).json({ error:'Choose a team to receive the credits' });
  if (receiverCode === session.teamCode) {
    return res.status(400).json({ error:'You cannot transfer credits to your own team' });
  }
  if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount < 1) {
    return res.status(400).json({ error:'Transfer amount must be a positive whole number' });
  }
  const sender = db.prepare('SELECT * FROM teams WHERE code=?').get(session.teamCode);
  const receiver = db.prepare('SELECT * FROM teams WHERE code=?').get(receiverCode);
  if (!sender || !receiver) return res.status(404).json({ error:'Team not found' });
  if (sender.credits < amount) return res.status(400).json({ error:'Insufficient credits' });
  const transferCredits = db.transaction(() => {
    const debit = db.prepare('UPDATE teams SET credits=credits-? WHERE code=? AND credits>=?')
      .run(amount,session.teamCode,amount);
    if (!debit.changes) return false;
    db.prepare('UPDATE teams SET credits=credits+? WHERE code=?').run(amount,receiverCode);
    db.prepare('INSERT INTO transactions (from_team,to_team,amount,note,created_at) VALUES (?,?,?,?,?)')
      .run(session.teamCode,receiverCode,amount,note || 'Information exchange',new Date().toISOString());
    return true;
  });
  if (!transferCredits()) return res.status(400).json({ error:'Insufficient credits' });
  emitState(); res.json(snapshot());
});

app.post('/api/invites', (req,res) => {
  const { from,to,slot } = req.body;
  const sender = String(from || '').trim().toUpperCase();
  const receiver = String(to || '').trim().toUpperCase();
  if (!req.session.teamCode || sender!==req.session.teamCode || !db.prepare('SELECT 1 FROM teams WHERE code=?').get(receiver) || receiver===sender) {
    return res.status(403).json({ error:'Teams can invite another team only from their own account' });
  }
  db.prepare('INSERT INTO invites (from_team,to_team,slot,status,created_at) VALUES (?,?,?,?,?)').run(sender,receiver,String(slot || ''),'pending',new Date().toISOString());
  emitState(); res.json(snapshot());
});
app.post('/api/invites/:id/status', (req,res) => {
  const status = req.body.status;
  if (!['accepted','rejected'].includes(status)) return res.status(400).json({ error:'Invite status must be accepted or rejected' });
  const invite = db.prepare('SELECT * FROM invites WHERE id=?').get(req.params.id);
  if (!invite) return res.status(404).json({ error:'Invite not found' });
  if (invite.to_team!==req.session.teamCode) return res.status(403).json({ error:'Only the invited team can respond to this invite' });
  db.prepare('UPDATE invites SET status=? WHERE id=?').run(status,req.params.id);
  emitState(); res.json(snapshot());
});
app.post('/api/messages', (req,res) => {
  if (String(req.body.team || '').trim().toUpperCase()!==req.session.teamCode) return res.status(403).json({ error:'Teams can post messages only as themselves' });
  if (typeof req.body.content!=='string' || !req.body.content.trim()) return res.status(400).json({ error:'Message content is required' });
  db.prepare('INSERT INTO messages (team,content,created_at) VALUES (?,?,?)').run(req.session.teamCode,req.body.content.trim(),new Date().toISOString());
  emitState(); res.json(snapshot());
});
app.get('/api/submission-draft', (req,res) => {
  const session = requestSession(req);
  if (!session) return res.status(401).json({ error:'A Team login is required to load a draft' });
  if (session.role !== 'team' || !session.teamCode) {
    return res.status(403).json({ error:'Only a Team account can load a submission draft' });
  }
  const draft = db.prepare('SELECT decision,evidence,risks,saved_at FROM submission_drafts WHERE team_code=?')
    .get(session.teamCode);
  res.json({ draft:draft || null });
});
app.post('/api/submission-draft', (req,res) => {
  const session = requestSession(req);
  if (!session) return res.status(401).json({ error:'A Team login is required to save a draft' });
  if (session.role !== 'team' || !session.teamCode) {
    return res.status(403).json({ error:'Only a Team account can save a submission draft' });
  }
  const { decision,evidence,risks } = req.body;
  if ([decision,evidence,risks].some(value => typeof value !== 'string')) {
    return res.status(400).json({ error:'Draft fields must be text' });
  }
  if (!db.prepare('SELECT 1 FROM teams WHERE code=?').get(session.teamCode)) {
    return res.status(404).json({ error:'Team not found' });
  }
  if (db.prepare('SELECT 1 FROM submissions WHERE team_code=?').get(session.teamCode)) {
    return res.status(409).json({ error:'This team has already submitted a final decision' });
  }
  db.prepare(`
    INSERT INTO submission_drafts (team_code,decision,evidence,risks,saved_at) VALUES (?,?,?,?,?)
    ON CONFLICT(team_code) DO UPDATE SET
      decision=excluded.decision,
      evidence=excluded.evidence,
      risks=excluded.risks,
      saved_at=excluded.saved_at
  `).run(session.teamCode,decision,evidence,risks,new Date().toISOString());
  res.json(snapshot());
});
app.post('/api/submissions', (req,res) => {
  const session = requestSession(req);
  if (!session) return res.status(401).json({ error:'A team login is required to submit a decision' });
  const { teamCode,decision,evidence,risks } = req.body;
  const normalizedCode = String(teamCode || '').trim().toUpperCase();
  if (session.role !== 'team' || session.teamCode !== normalizedCode) {
    return res.status(403).json({ error:'Teams can submit only their own decision' });
  }
  if (!isEventTimerRunning()) {
    return res.status(409).json({ error:'Team submissions are available only while the event timer is running' });
  }
  if ([decision,evidence,risks].some(value => typeof value !== 'string' || !value.trim())) {
    return res.status(400).json({ error:'Complete the decision, evidence, and risk fields' });
  }
  const saveFinalSubmission = db.transaction(() => {
    if (db.prepare('SELECT id FROM submissions WHERE team_code=?').get(normalizedCode)) return false;
    db.prepare('INSERT INTO submissions (team_code,decision,evidence,risks,submitted_at) VALUES (?,?,?,?,?)')
      .run(normalizedCode,decision,evidence,risks,new Date().toISOString());
    db.prepare('DELETE FROM submission_drafts WHERE team_code=?').run(normalizedCode);
    return true;
  });
  if (!saveFinalSubmission()) return res.status(409).json({ error:'This team has already submitted a final decision' });
  emitState(); res.json(snapshot());
});
app.post('/api/admin/users', (req,res) => {
  const session = requestSession(req);
  if (!session || session.role !== 'admin') {
    return res.status(403).json({ error:'An Admin login is required to issue credentials' });
  }
  const { username,password,role,displayName,teamCode,teamName,department,credits,members } = req.body;
  if (typeof username!=='string' || typeof password!=='string' || !username.trim() || !password || !role) return res.status(400).json({ error:'Username, password, and role are required' });
  if (password.length<12) return res.status(400).json({ error:'Passwords must be at least 12 characters' });
  if (username.trim().length>80 || password.length>256) return res.status(400).json({ error:'Username or password is too long' });
  if (!['admin','organizer','judge','team'].includes(role)) return res.status(400).json({ error:'Invalid role' });
  if (role === 'team' && (!teamName || !teamCode)) return res.status(400).json({ error:'Team name and team code are required' });
  const existing = db.prepare('SELECT id FROM users WHERE username=?').get(username);
  if (existing) return res.status(409).json({ error:'Username already exists' });

  let finalTeamCode = null;
  if (role === 'team') {
    finalTeamCode = String(teamCode).trim().toUpperCase();
    const existingTeam = db.prepare('SELECT id FROM teams WHERE code=?').get(finalTeamCode);
    if (existingTeam) {
      db.prepare('UPDATE teams SET name=?,department=?,credits=? WHERE code=?').run(teamName,department || 'General',Number(credits ?? 10),finalTeamCode);
    } else {
      db.prepare('INSERT INTO teams (code,name,department,credits) VALUES (?,?,?,?)').run(finalTeamCode,teamName,department || 'General',Number(credits ?? 10));
    }
    db.prepare('DELETE FROM team_members WHERE team_code=?').run(finalTeamCode);
    const insertMember = db.prepare('INSERT INTO team_members (team_code,member_name,member_order) VALUES (?,?,?)');
    (Array.isArray(members) ? members : []).filter(name => String(name).trim()).forEach((name,index) => insertMember.run(finalTeamCode,String(name).trim(),index + 1));
  }

  db.prepare('INSERT INTO users (username,password,role,team_code,display_name) VALUES (?,?,?,?,?)')
    .run(username.trim(),hashPassword(password),role,finalTeamCode,displayName || (role === 'team' ? teamName : null));
  emitState(); res.json({...snapshot(),issuedCredential:{username:username.trim(),password}});
});

app.post('/api/admin/users/:id', (req,res) => {
  const session = requestSession(req);
  if (!session || session.role !== 'admin') {
    return res.status(403).json({ error:'An Admin login is required to edit credentials' });
  }
  const id = Number(req.params.id);
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(id);
  if (!user) return res.status(404).json({ error:'Credential not found' });

  const username = String(req.body.username ?? user.username).trim();
  const displayName = req.body.displayName === undefined
    ? user.display_name
    : String(req.body.displayName).trim();
  const password = String(req.body.password ?? '');
  const activeInput = req.body.active;
  const active = activeInput === undefined
    ? user.active
    : activeInput === true || activeInput === 1 || activeInput === '1'
      ? 1
      : activeInput === false || activeInput === 0 || activeInput === '0'
        ? 0
        : null;
  const lockedInput = req.body.locked;
  const locked = lockedInput === undefined
    ? user.locked
    : lockedInput === true || lockedInput === 1 || lockedInput === '1'
      ? 1
      : lockedInput === false || lockedInput === 0 || lockedInput === '0'
        ? 0
        : null;

  if (!username) return res.status(400).json({ error:'Username is required' });
  if (password && password.length<12) return res.status(400).json({ error:'Passwords must be at least 12 characters' });
  if (password.length>256 || username.length>80) return res.status(400).json({ error:'Username or password is too long' });
  if (active === null) return res.status(400).json({ error:'Active status must be enabled or disabled' });
  if (locked === null) return res.status(400).json({ error:'Locked status must be enabled or disabled' });
  if (db.prepare('SELECT 1 FROM users WHERE username=? AND id<>?').get(username,id)) {
    return res.status(409).json({ error:'Username already exists' });
  }
  if (user.role === 'admin' && active === 0) {
    if (user.id === session.userId) return res.status(409).json({ error:'You cannot deactivate your own Admin account' });
    const remainingAdmins = db.prepare("SELECT COUNT(*) AS count FROM users WHERE role='admin' AND active=1 AND id<>?").get(id).count;
    if (!remainingAdmins) return res.status(409).json({ error:'At least one active Admin account must remain' });
  }

  const updateCredential = db.transaction(() => {
    db.prepare(`UPDATE users SET username=?,display_name=?,active=?,locked=?,
      lock_reason=CASE WHEN ?=0 THEN NULL ELSE lock_reason END,
      locked_at=CASE WHEN ?=0 THEN NULL ELSE locked_at END
      WHERE id=?`)
      .run(username,displayName || null,active,locked,locked,locked,id);
    if (password) db.prepare('UPDATE users SET password=? WHERE id=?').run(hashPassword(password),id);
  });
  updateCredential();
  for (const [token,activeSession] of activeSessions) {
    if (activeSession.userId===id && (password || username!==user.username)) activeSessions.delete(token);
  }
  if (!active) {
    for (const [token,activeSession] of activeSessions) {
      if (activeSession.userId === id) activeSessions.delete(token);
    }
    for (const socket of io.sockets.sockets.values()) {
      if (socket.data.sessionUserId === id) {
        socket.emit('accountDisabled');
        if (socket.data.teamExtensionCode) socket.leave(`team-extension:${socket.data.teamExtensionCode}`);
        delete socket.data.sessionUserId;
        delete socket.data.teamExtensionUserId;
        delete socket.data.teamExtensionCode;
        delete socket.data.sessionToken;
      }
    }
  }
  emitState(); res.json(snapshot());
});

app.post('/api/reset/:scope', (req,res) => {
  const scope = req.params.scope;
  if (scope === 'master') {
    db.prepare('DELETE FROM users WHERE role<>?').run('admin');
    db.prepare('DELETE FROM teams').run();
    db.prepare('DELETE FROM team_members').run();
    db.prepare('DELETE FROM vault').run();
    db.prepare('DELETE FROM transactions').run();
    db.prepare('DELETE FROM invites').run();
    db.prepare('DELETE FROM messages').run();
    db.prepare('DELETE FROM submissions').run();
    db.prepare('DELETE FROM submission_drafts').run();
    db.prepare('DELETE FROM team_scores').run();
    db.prepare('DELETE FROM purchased_items').run();
    clearTeamCaseExtensions();
    db.prepare('UPDATE settings SET case_title=?,case_study=?,question=? WHERE id=1').run('The Critical Operation','A regional company has detected an interruption across its customer service, infrastructure, and payment operations. Leadership has 90 minutes to decide whether to pause operations, isolate affected systems, continue with controls, or move to a fully manual response. No team holds the complete picture. Trust, timing, and resource allocation will determine the outcome.','What should the company do now, and why? Submit a defensible decision supported by evidence and a risk assessment.');
    db.prepare('UPDATE event SET name=?,status=?,elapsed=?,duration=?,mission_update=?,mission_update_id=0,credit_transfer_enabled=1,vault_unlocked=1 WHERE id=1').run('The Missing 40%','ready',0,5400,'Mission Update: A supplier breach has been confirmed. Reassess all cyber and financial assumptions.');
    db.prepare('DELETE FROM team_questions').run();
  } else if (scope === 'credentials') {
    db.prepare('DELETE FROM users WHERE role<>?').run('admin');
  } else if (scope === 'wallet') {
    db.prepare('UPDATE teams SET credits=10').run();
  } else if (scope === 'case') {
    db.prepare('UPDATE settings SET case_title=?,case_study=?,question=? WHERE id=1').run('The Critical Operation','A regional company has detected an interruption across its customer service, infrastructure, and payment operations. Leadership has 90 minutes to decide whether to pause operations, isolate affected systems, continue with controls, or move to a fully manual response. No team holds the complete picture. Trust, timing, and resource allocation will determine the outcome.','What should the company do now, and why? Submit a defensible decision supported by evidence and a risk assessment.');
    db.prepare('DELETE FROM team_questions').run();
    clearTeamCaseExtensions();
  } else if (scope === 'logs') {
    const teamCode = String(req.body.teamCode || '').trim().toUpperCase();
    if (teamCode) {
      db.prepare('DELETE FROM transactions WHERE from_team=? OR to_team=?').run(teamCode,teamCode);
      db.prepare('DELETE FROM invites WHERE from_team=? OR to_team=?').run(teamCode,teamCode);
      db.prepare('DELETE FROM messages WHERE team=?').run(teamCode);
      db.prepare('DELETE FROM purchased_items WHERE team_code=?').run(teamCode);
    } else {
      db.prepare('DELETE FROM transactions').run();
      db.prepare('DELETE FROM invites').run();
      db.prepare('DELETE FROM messages').run();
    }
  } else if (scope === 'submissions') {
    db.prepare('DELETE FROM submissions').run();
    db.prepare('DELETE FROM submission_drafts').run();
    db.prepare('DELETE FROM team_scores').run();
  } else if (scope === 'vault') {
    db.prepare('DELETE FROM vault').run();
    db.prepare('DELETE FROM purchased_items').run();
  } else if (scope === 'teams') {
    db.prepare('DELETE FROM users WHERE role=?').run('team');
    db.prepare('DELETE FROM team_scores').run();
    db.prepare('DELETE FROM submissions').run();
    db.prepare('DELETE FROM submission_drafts').run();
  } else {
    return res.status(400).json({ error:'Unknown reset scope' });
  }
  emitState(); res.json(snapshot());
});

setInterval(() => {
  const e = eventRow();
  if (e.status === 'running' && e.elapsed < e.duration) {
    db.prepare('UPDATE event SET elapsed=elapsed+1 WHERE id=1').run();
    emitState();
  }
},1000);

io.on('connection', socket => {
  socket.emit('state', snapshotForSession(null));
  socket.on('register-session', sessionToken => {
    const token = String(sessionToken || '');
    const session = activeSessions.get(token);
    if (!session || session.expiresAt<=Date.now()) return;
    socket.data.sessionToken = token;
    socket.data.sessionUserId = session.userId;
    socket.emit('state',snapshotForSession(session));
  });
  socket.on('subscribe-team-extension', sessionToken => {
    if (socket.data.teamExtensionCode) socket.leave(`team-extension:${socket.data.teamExtensionCode}`);
    delete socket.data.teamExtensionCode;
    const session = activeSessions.get(String(sessionToken || ''));
    if (session?.role !== 'team' || !session.teamCode || session.expiresAt<=Date.now()) return;
    socket.data.teamExtensionCode = session.teamCode;
    socket.data.teamExtensionUserId = session.userId;
    socket.data.sessionToken = String(sessionToken);
    socket.data.sessionUserId = session.userId;
    socket.join(`team-extension:${session.teamCode}`);
  });
  socket.on('unsubscribe-team-extension', sessionToken => {
    const session = activeSessions.get(String(sessionToken || ''));
    if (!session?.teamCode || session.teamCode !== socket.data.teamExtensionCode) return;
    socket.leave(`team-extension:${session.teamCode}`);
    delete socket.data.teamExtensionCode;
    delete socket.data.teamExtensionUserId;
  });
});

app.post('/api/team-questions', (req,res) => {
  const session = requestSession(req);
  if (!session || !['admin','organizer'].includes(session.role)) {
    return res.status(403).json({ error:'An Admin or Organizer login is required to assign team case content' });
  }
  const { teamCode,question,caseExtension } = req.body;
  const normalizedCode = String(teamCode || '').trim().toUpperCase();
  if (!normalizedCode || !String(question || '').trim()) return res.status(400).json({ error:'Team and question are required' });
  const team = db.prepare('SELECT code FROM teams WHERE code=?').get(normalizedCode);
  if (!team) return res.status(404).json({ error:'Team not found' });
  const saveAssignment = db.transaction(() => {
    db.prepare(`INSERT INTO team_questions (team_code,question) VALUES (?,?)
      ON CONFLICT(team_code) DO UPDATE SET question=excluded.question`).run(normalizedCode,String(question).trim());
    db.prepare(`INSERT INTO team_case_extensions (team_code,case_extension) VALUES (?,?)
      ON CONFLICT(team_code) DO UPDATE SET case_extension=excluded.case_extension`)
      .run(normalizedCode,String(caseExtension || '').trim());
  });
  saveAssignment();
  emitTeamCaseExtension(normalizedCode,String(caseExtension || '').trim());
  emitState(); res.json(snapshot());
});

app.post('/api/judging-criteria', (req,res) => {
  const title = String(req.body.title || '').trim();
  const description = String(req.body.description || '').trim();
  if (!title) return res.status(400).json({ error:'Criterion title is required' });
  const maxOrder = db.prepare('SELECT COALESCE(MAX(display_order),0) AS max_order FROM judging_criteria').get().max_order;
  db.prepare('INSERT INTO judging_criteria (title,description,display_order,active) VALUES (?,?,?,1)').run(title,description,Number(maxOrder)+1);
  emitState(); res.json(snapshot());
});

app.post('/api/judging-criteria/:id', (req,res) => {
  const id = Number(req.params.id);
  const title = String(req.body.title || '').trim();
  const description = String(req.body.description || '').trim();
  if (!title) return res.status(400).json({ error:'Criterion title is required' });
  const result = db.prepare('UPDATE judging_criteria SET title=?,description=? WHERE id=?').run(title,description,id);
  if (!result.changes) return res.status(404).json({ error:'Criterion not found' });
  emitState(); res.json(snapshot());
});

app.post('/api/judging-criteria/:id/remove', (req,res) => {
  const id = Number(req.params.id);
  db.prepare('DELETE FROM team_scores WHERE criterion_id=?').run(id);
  db.prepare('UPDATE judging_criteria SET active=0 WHERE id=?').run(id);
  emitState(); res.json(snapshot());
});

app.post('/api/team-scores', (req,res) => {
  const sessionToken = req.get('authorization')?.replace(/^Bearer\s+/i,'');
  const judge = activeSessions.get(sessionToken);
  if (!judge || judge.role !== 'judge') return res.status(401).json({ error:'A judge login is required to save scores' });
  const teamCode = String(req.body.teamCode || '').trim().toUpperCase();
  const scores = Array.isArray(req.body.scores) ? req.body.scores : [];
  const team = db.prepare('SELECT code FROM teams WHERE code=?').get(teamCode);
  if (!team) return res.status(404).json({ error:'Team not found' });
  if (!scores.length) return res.status(400).json({ error:'At least one criterion score is required' });

  const save = db.prepare(`INSERT INTO team_scores (team_code,criterion_id,score,judged_by,updated_at) VALUES (?,?,?,?,?)
    ON CONFLICT(team_code,criterion_id,judged_by) DO UPDATE SET score=excluded.score,updated_at=excluded.updated_at`);
  const timestamp = new Date().toISOString();
  const transaction = db.transaction(() => {
    for (const item of scores) {
      const criterionId = Number(item.criterionId);
      const score = Number(item.score);
      const criterion = db.prepare('SELECT id FROM judging_criteria WHERE id=? AND active=1').get(criterionId);
      if (!criterion) throw new Error('One or more judging criteria no longer exist');
      if (!Number.isInteger(score) || score < 1 || score > 5) throw new Error('Every score must be an integer from 1 to 5');
      save.run(teamCode,criterionId,score,judge.username,timestamp);
    }
  });
  try { transaction(); } catch (error) { return res.status(400).json({ error:error.message }); }
  emitState(); res.json(snapshot());
});

if (!db.prepare('SELECT 1 FROM judging_criteria').get()) {
  const insertCriteria = db.prepare('INSERT INTO judging_criteria (title,description,display_order,active) VALUES (?,?,?,1)');
  insertCriteria.run('Defensibility','Is the recommended action logically supported?',1);
  insertCriteria.run('Evidence strength','How strongly does the evidence support the decision?',2);
  insertCriteria.run('Risk awareness','Are uncertainty and consequences identified?',3);
  insertCriteria.run('Reliability','Are sources and confidence levels assessed?',4);
  insertCriteria.run('Resource management','Are remaining credits and resources used effectively?',5);
}

const scoreColumns = db.prepare('PRAGMA table_info(team_scores)').all().map(column => column.name);
const scorePrimaryKey = db.prepare('PRAGMA table_info(team_scores)').all()
  .filter(column => column.pk > 0)
  .sort((left,right) => left.pk-right.pk)
  .map(column => column.name);
if (!scoreColumns.includes('criterion_id') || scorePrimaryKey.join(',') !== 'team_code,criterion_id,judged_by') {
  const firstCriterion = db.prepare('SELECT id FROM judging_criteria ORDER BY display_order,id LIMIT 1').get();
  const legacyRows = db.prepare('SELECT * FROM team_scores').all();
  db.exec('DROP TABLE IF EXISTS team_scores_v2; CREATE TABLE team_scores_v2 (team_code TEXT NOT NULL, criterion_id INTEGER NOT NULL, judged_by TEXT NOT NULL, score INTEGER NOT NULL, updated_at TEXT, PRIMARY KEY(team_code, criterion_id, judged_by));');
  const migrateScore = db.prepare('INSERT OR REPLACE INTO team_scores_v2 (team_code,criterion_id,judged_by,score,updated_at) VALUES (?,?,?,?,?)');
  for (const row of legacyRows) {
    const criterionId = row.criterion_id || firstCriterion?.id;
    if (criterionId) migrateScore.run(row.team_code,criterionId,row.judged_by || 'judge',row.score,row.updated_at);
  }
  db.exec('DROP TABLE team_scores; ALTER TABLE team_scores_v2 RENAME TO team_scores;');
}

const distDirectory = path.join(__dirname,'dist');
if (isProduction && !fs.existsSync(path.join(distDirectory,'index.html'))) {
  throw new Error('Production frontend build not found. Run npm run build before starting the server.');
}
app.use(express.static(distDirectory,{ fallthrough:true, index:false }));
app.use((req,res,next) => {
  if ((req.method==='GET' || req.method==='HEAD') && !req.path.startsWith('/api/')) {
    return res.sendFile(path.join(distDirectory,'index.html'),error=>{
      if (error) next(error);
    });
  }
  next();
});

const PORT = Number(process.env.PORT || 3001);
if (!Number.isInteger(PORT) || PORT<1 || PORT>65535) throw new Error('PORT must be a valid TCP port');
server.listen(PORT,'0.0.0.0',() => console.log(`Missing Pieces server listening on port ${PORT}`));
for (const signal of ['SIGINT','SIGTERM']) {
  process.once(signal,() => server.close(() => {
    db.close();
    process.exit(0);
  }));
}
